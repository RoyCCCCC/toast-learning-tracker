'use strict';

const OLD_ID = 'toast-obsidian-learning-tracker';
const LEGACY_KEYS = [
  'include', 'exclude', 'autoInitialize', 'minDays', 'hideProperties',
  'showToolbar', 'modalLearning', 'showNotice', 'showStatus', 'randomSkipToday',
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readLegacySettings(adapter, configDir, current, defaults, normalizePath) {
  const fileName = normalizePath(`${configDir}/plugins/${OLD_ID}/data.json`);
  try {
    if (!await adapter.exists(fileName)) return { status: 'missing' };
    if (current !== null && current !== undefined) return { status: 'existing' };
    const legacy = JSON.parse(await adapter.read(fileName));
    if (!isObject(legacy)) return { status: 'invalid' };
    const settings = {};
    for (const key of LEGACY_KEYS) {
      const value = legacy[key];
      if (!Object.hasOwn(legacy, key) || !Object.hasOwn(defaults, key) || typeof value !== typeof defaults[key]) continue;
      if (key === 'minDays' && (!Number.isInteger(value) || value < 1 || value > 3650)) continue;
      settings[key] = value;
    }
    return Object.keys(settings).length ? { status: 'copied', settings } : { status: 'invalid' };
  } catch {
    return { status: 'invalid' };
  }
}

function sameTarget(left, right) {
  return left === right || Boolean(left && right && left.index === right.index && left.expected === right.expected);
}

function validSelection(selection, length) {
  const clamp = value => Number.isInteger(value) ? Math.max(0, Math.min(value, length)) : length;
  return { anchor: clamp(selection?.anchor), head: clamp(selection?.head) };
}

class DraftStore {
  constructor(entries, save, onError) {
    this.entries = new Map();
    this.save = save;
    this.onError = onError;
    for (const draft of Array.isArray(entries) ? entries : []) {
      if (typeof draft?.path !== 'string' || typeof draft.body !== 'string') continue;
      this.entries.set(draft.path, {
        path: draft.path,
        body: draft.body,
        ...validSelection(draft, draft.body.length),
        target: draft.target ?? null,
        updatedAt: draft.updatedAt,
      });
    }
  }

  get(path, target = null) {
    const draft = this.entries.get(path);
    return draft && sameTarget(draft.target, target) ? draft : undefined;
  }

  update(path, target, initial, value, delay) {
    const previous = this.entries.get(path);
    if (value.body === initial) {
      if (!this.get(path, target)) return;
      this.entries.delete(path);
    } else {
      if (previous && sameTarget(previous.target, target) &&
          previous.body === value.body && previous.anchor === value.anchor && previous.head === value.head) return;
      this.entries.set(path, { path, target, ...value, updatedAt: Date.now() });
    }
    this.schedule(delay);
  }

  remove(path, target) {
    if (target !== undefined && !this.get(path, target)) return false;
    if (!this.entries.delete(path)) return false;
    this.dirty = true;
    return true;
  }

  rename(from, to) {
    const moved = this.snapshot().filter(draft => draft.path === from || draft.path.startsWith(from + '/'));
    for (const old of moved) {
      const path = to + old.path.slice(from.length);
      const current = this.entries.get(path);
      this.entries.delete(old.path);
      if (!current || (old.updatedAt ?? 0) > (current.updatedAt ?? 0)) {
        this.entries.set(path, { ...old, path });
      }
    }
    if (moved.length) this.schedule(0);
  }

  schedule(delay) {
    this.dirty = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush().catch(this.onError), delay);
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty) return this.inFlight;
    this.dirty = false;
    this.inFlight = this.save();
    try {
      await this.inFlight;
    } catch (error) {
      this.dirty = true;
      throw error;
    }
  }

  snapshot() {
    return [...this.entries.values()];
  }
}

function captureReadingPosition(workspace, file, isAlive) {
  const leaf = workspace.getMostRecentLeaf();
  const view = leaf?.view;
  if (view?.getViewType() !== 'markdown' || view.file !== file) return () => {};
  const mode = view.getMode();
  const editor = mode === 'source' ? view.editor : null;
  const selections = editor?.listSelections();
  const scroll = editor?.getScrollInfo();
  const ephemeral = mode === 'preview' ? leaf.getEphemeralState?.() : undefined;
  const previewScroll = () => view.containerEl?.querySelector('.markdown-preview-view');
  const preview = mode === 'preview' ? previewScroll() : null;
  const previewOffset = preview ? { top: preview.scrollTop, left: preview.scrollLeft } : null;

  return (focus = true) => {
    const matches = () => isAlive() && leaf.view === view && view.file === file &&
      view.getMode() === mode && workspace.getMostRecentLeaf() === leaf &&
      workspace.getLeavesOfType('markdown').includes(leaf);
    if (!matches()) return;
    if (focus) workspace.setActiveLeaf(leaf, { focus: true });
    if (selections?.length) editor.setSelections(selections);
    if (ephemeral && Object.keys(ephemeral).length) leaf.setEphemeralState?.(ephemeral);
    const restoreScroll = () => {
      if (!matches()) return;
      if (scroll) editor.scrollTo(scroll.left, scroll.top);
      if (previewOffset) {
        const scroller = previewScroll();
        if (scroller) {
          scroller.scrollTop = previewOffset.top;
          scroller.scrollLeft = previewOffset.left;
        }
      }
    };
    restoreScroll();
    view.containerEl?.ownerDocument?.defaultView?.requestAnimationFrame(restoreScroll);
  };
}

class RandomSession {
  constructor() {
    this.seen = new Set();
  }

  reset() {
    this.seen = new Set();
  }

  async open(rows, deduplicate, openFile, pick = Math.random) {
    if (this.opening) return 'busy';
    if (!rows.length) return 'empty';
    const candidates = deduplicate ? rows.filter(row => !this.seen.has(row.file)) : rows;
    if (!candidates.length) return 'finished';
    const file = candidates[Math.floor(pick() * candidates.length)].file;
    const round = this.seen;
    this.opening = true;
    try {
      await openFile(file);
      round.add(file);
      return 'opened';
    } finally {
      this.opening = false;
    }
  }
}

const COMMANDS = [
  { id: 'record', name: '记录当前笔记学习', action: 'memo', key: 'L', modifiers: ['Mod', 'Alt'], note: true },
  { id: 'quick-record', name: '快速记录学习', action: 'quick-record', key: 'L', modifiers: ['Mod', 'Alt', 'Shift'], note: true },
  { id: 'random-study', name: '随机学习', action: 'random-study', key: 'R', modifiers: ['Mod', 'Alt'] },
  { id: 'history', name: '查看当前笔记学习记录', action: 'history', key: 'H', modifiers: ['Mod', 'Alt'], note: true },
  { id: 'open-center', name: '打开知识学习中心', action: 'open-center', key: 'K', modifiers: ['Mod', 'Alt'] },
  { id: 'memo', name: '添加学习感悟', action: 'memo', note: true },
  { id: 'undo', name: '撤销今日学习', action: 'undo', note: true },
  { id: 'pause', name: '暂停当前笔记学习追踪', action: 'pause', note: true },
  { id: 'resume', name: '恢复当前笔记学习追踪', action: 'resume', note: true },
  { id: 'reset-random', name: '重新开始本轮随机学习', action: 'reset-random' },
  { id: 'bulk-init', name: '预览并初始化历史笔记', action: 'bulk-init' },
];

function registerCommands(plugin) {
  for (const { id, name, action, key, modifiers, note } of COMMANDS) {
    const command = { id, name };
    if (key) command.hotkeys = [{ modifiers, key }];
    if (note) {
      command.checkCallback = checking => {
        const file = plugin.activeMarkdown();
        if (!file) return false;
        if (!checking) plugin.noteAction(file, action);
        return true;
      };
    } else {
      command.callback = () => plugin.globalAction(action);
    }
    plugin.addCommand(command);
  }
}

function modalKeyAction(event, composing, mod) {
  if (event.key === 'Escape') return composing || event.isComposing || event.keyCode === 229 ? 'ime' : 'close';
  if (event.key !== 'Enter' || !mod || event.altKey || event.shiftKey) return null;
  if (composing || event.isComposing || event.keyCode === 229) return 'ime';
  return event.repeat ? 'ignore' : 'save';
}

module.exports = {
  readLegacySettings, DraftStore, validSelection, captureReadingPosition, RandomSession,
  COMMANDS, registerCommands, modalKeyAction,
};
