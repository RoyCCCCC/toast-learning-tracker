'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { test } = require('node:test');
const { DraftStore, RandomSession, captureReadingPosition, modalKeyAction, readLegacySettings, registerCommands } =
  require('../src/workflow.js');

class File {}
class MarkdownView {}
class Modal { open() {} }
const notices = [];
const obsidian = {
  Plugin: class {}, ItemView: class {}, Modal, PluginSettingTab: class {}, TFile: File, MarkdownView,
  normalizePath: path => path, Notice: class { constructor(message) { notices.push(message); } },
};
const originalLoad = Module._load;
Module._load = function (id, ...args) {
  return id === 'obsidian' ? obsidian : originalLoad.call(this, id, ...args);
};
const Tracker = require('../src/main.js');
Module._load = originalLoad;
const { change, filterNotes, randomCandidates } = Tracker._test;

const value = (body, anchor = body.length, head = anchor) => ({ body, anchor, head });
const newStore = (entries = [], save = async () => {}) => new DraftStore(entries, save, error => { throw error; });
const date = '2026-12-02';

test('Obsidian commands register once, use Mod, and require an active Markdown view where appropriate', () => {
  const commands = [];
  const actions = [];
  let active = null;
  registerCommands({
    addCommand: command => commands.push(command), activeMarkdown: () => active,
    noteAction: (file, action) => actions.push([file, action]),
    globalAction: action => actions.push(action),
  });
  assert.equal(new Set(commands.map(command => command.id)).size, commands.length);
  const record = commands.find(command => command.id === 'record');
  const quick = commands.find(command => command.id === 'quick-record');
  assert.deepEqual(record.hotkeys, [{ modifiers: ['Mod', 'Alt'], key: 'L' }]);
  assert.deepEqual(quick.hotkeys, [{ modifiers: ['Mod', 'Alt', 'Shift'], key: 'L' }]);
  assert.equal(record.checkCallback(false), false);
  active = 'a.md';
  assert.equal(record.checkCallback(true), true);
  assert.deepEqual(actions, []);
  record.checkCallback(false);
  quick.checkCallback(false);
  commands.find(command => command.id === 'random-study').callback();
  assert.deepEqual(actions, [['a.md', 'memo'], ['a.md', 'quick-record'], 'random-study']);
});

test('keyboard handling leaves unrelated keys alone and suppresses IME submission and close', () => {
  assert.equal(modalKeyAction({ key: 'Escape', isComposing: true }, false, false), 'ime');
  assert.equal(modalKeyAction({ key: 'Escape' }, true, false), 'ime');
  assert.equal(modalKeyAction({ key: 'Enter', keyCode: 229 }, false, true), 'ime');
  assert.equal(modalKeyAction({ key: 'Enter', repeat: true }, false, true), 'ignore');
  assert.equal(modalKeyAction({ key: 'Enter', altKey: true }, false, true), null);
  assert.equal(modalKeyAction({ key: 'b' }, false, true), null);
  assert.equal(modalKeyAction({ key: 'Enter' }, false, true), 'save');
  assert.equal(modalKeyAction({ key: 'Escape' }, false, false), 'close');
});

test('draft autosave debounces notes independently and restores both cursor and reverse selection', async () => {
  let resolveSaved;
  const saved = new Promise(resolve => { resolveSaved = resolve; });
  let calls = 0;
  const store = newStore([], async () => {
    calls++;
    resolveSaved(JSON.parse(JSON.stringify(store.snapshot())));
  });
  store.update('A.md', null, '', value('旧'), 50);
  store.update('A.md', null, '', value('中文 **稿**', 4, 1), 50);
  store.update('B.md', null, '', value('another'), 50);
  assert.equal(calls, 0);
  const reloaded = newStore(await saved);
  assert.equal(calls, 1);
  assert.equal(reloaded.get('A.md').body, '中文 **稿**');
  assert.deepEqual([reloaded.get('A.md').anchor, reloaded.get('A.md').head], [4, 1]);
  assert.equal(reloaded.get('B.md').body, 'another');
  assert.equal(reloaded.get('missing.md'), undefined);
});

test('closing flushes pending drafts and folder renames move drafts without touching other paths', async () => {
  let persisted;
  const store = newStore([], async () => { persisted = store.snapshot(); });
  store.update('Notes/A.md', null, '', value('note A'), 5000);
  store.update('NotesOld/B.md', null, '', value('note B'), 5000);
  await store.flush();
  assert.equal(newStore(persisted).get('Notes/A.md').body, 'note A');
  store.rename('Notes', 'Archive');
  await store.flush();
  const reloaded = newStore(persisted);
  assert.equal(reloaded.get('Notes/A.md'), undefined);
  assert.equal(reloaded.get('Archive/A.md').body, 'note A');
  assert.equal(reloaded.get('NotesOld/B.md').body, 'note B');
});

test('drafts from editing a historical reflection cannot spill into a new entry', async () => {
  const target = { index: 0, expected: '2026-11-01 | old' };
  const store = newStore();
  store.update('A.md', target, 'old', value('modified'), 800);
  assert.equal(store.get('A.md'), undefined);
  assert.equal(store.remove('A.md', null), false);
  assert.equal(store.get('A.md', { ...target }).body, 'modified');
  assert.equal(store.remove('A.md'), true);
  await store.flush();
  assert.deepEqual(store.snapshot(), []);
});

test('draft persistence retries on failure and retains text', async () => {
  let attempts = 0;
  const store = newStore([], async () => {
    if (attempts++ === 0) throw Error('disk unavailable');
  });
  store.update('A.md', null, '', value('keep me'), 800);
  await assert.rejects(store.flush(), /disk unavailable/);
  assert.equal(store.get('A.md').body, 'keep me');
  await store.flush();
  assert.equal(attempts, 2);
});

test('record flow preserves the draft when the YAML write fails, then clears it after successful save', async () => {
  const tracker = new Tracker();
  tracker.app = { workspace: { getMostRecentLeaf: () => null } };
  tracker.settings = { draftEnabled: true, draftDelay: 800 };
  tracker.drafts = newStore();
  tracker.learningModals = new Map();
  let fail = true;
  const frontmatter = {};
  const file = { path: 'A.md', basename: 'A' };
  tracker.openReflection(file, 'title', 'description', async content => {
    if (fail) return false;
    change(frontmatter, 'record', date, content);
    return true;
  }, { optional: true });
  const modal = tracker.learningModals.get(file);
  modal.options.onDraft(value('save later'));
  assert.deepEqual(frontmatter, {});
  await modal.options.beforeSave(value('save later'));
  assert.equal(await modal.submit('save later'), false);
  assert.equal(tracker.drafts.get(file.path).body, 'save later');
  fail = false;
  assert.equal(await modal.submit('save later'), true);
  await modal.options.afterSave();
  assert.equal(tracker.drafts.get(file.path), undefined);
  assert.deepEqual(frontmatter.study_notes, [date + ' | save later']);
});

test('quick record calls the shared record action without a reflection or extra tally', async () => {
  const tracker = new Tracker();
  tracker.app = { workspace: { getMostRecentLeaf: () => null } };
  const file = { path: 'A.md' };
  const frontmatter = {};
  change(frontmatter, 'init-new', '2026-12-01');
  change(frontmatter, 'record', date, 'existing');
  const seen = [];
  tracker.run = async (...args) => {
    seen.push(args);
    change(frontmatter, args[1], date);
    return true;
  };
  await tracker.quickRecord(file);
  await tracker.quickRecord(file);
  assert.deepEqual(seen, [[file, 'record'], [file, 'record']]);
  assert.equal(frontmatter.study_count, 2);
  assert.deepEqual(frontmatter.study_notes, [date + ' | existing']);
});

test('reading restore preserves active source leaf, reverse selection and scroll', () => {
  const file = {};
  const expected = [{ anchor: { line: 3, ch: 6 }, head: { line: 2, ch: 1 } }];
  const calls = [];
  const editor = {
    listSelections: () => expected, getScrollInfo: () => ({ left: 18, top: 930 }),
    setSelections: selections => calls.push(selections), scrollTo: (left, top) => calls.push([left, top]),
  };
  const leaf = { view: { editor, file, getViewType: () => 'markdown', getMode: () => 'source' } };
  let recent = leaf;
  const workspace = {
    getMostRecentLeaf: () => recent, getLeavesOfType: () => [leaf],
    setActiveLeaf: (selected, options) => { assert.equal(selected, leaf); assert.equal(options.focus, true); },
  };
  const restore = captureReadingPosition(workspace, file, () => true);
  restore();
  assert.deepEqual(calls, [expected, [18, 930]]);
  recent = {};
  restore();
  leaf.view.file = {};
  recent = leaf;
  restore();
  assert.equal(calls.length, 2);
});

test('reading mode restores the same preview pane and skips a changed mode', () => {
  const file = {};
  const initial = { scrollLeft: 17, scrollTop: 972 };
  let scroller = initial;
  let mode = 'preview';
  const events = [];
  const leaf = {
    getEphemeralState: () => ({ line: 12 }),
    setEphemeralState: state => events.push(state),
    view: { file, getViewType: () => 'markdown', getMode: () => mode, containerEl: { querySelector: () => scroller } },
  };
  const workspace = { getMostRecentLeaf: () => leaf, getLeavesOfType: () => [leaf] };
  const restore = captureReadingPosition(workspace, file, () => true);
  scroller = { scrollLeft: 0, scrollTop: 0 };
  restore(false);
  assert.deepEqual(scroller, initial);
  assert.deepEqual(events, [{ line: 12 }]);
  mode = 'source';
  restore(false);
  assert.equal(events.length, 1);
});

test('random selection shares a round across both entry points and stops when exhausted', async () => {
  const rows = ['A', 'B', 'C'].map(path => ({ file: { path } }));
  const seen = [];
  const session = new RandomSession();
  const open = async file => seen.push(file.path);
  await session.open(rows.slice(0, 2), true, open, () => 0);
  await session.open(rows, true, open, () => 0);
  assert.equal(await session.open(rows.slice(0, 2), true, open, () => 0), 'finished');
  await session.open(rows, true, open, () => 0);
  assert.equal(await session.open(rows, true, open, () => 0), 'finished');
  assert.deepEqual(seen, ['A', 'B', 'C']);
  session.reset();
  await session.open(rows, true, open, () => 0);
  assert.deepEqual(seen, ['A', 'B', 'C', 'A']);
});

test('failed random opens do not consume the note and concurrent opens are blocked', async () => {
  const rows = [{ file: {} }];
  let rejectOpen;
  const session = new RandomSession();
  const opening = session.open(rows, true, () => new Promise((_, reject) => { rejectOpen = reject; }));
  assert.equal(await session.open(rows, true, async () => {}), 'busy');
  rejectOpen(Error('could not open'));
  await assert.rejects(opening, /could not open/);
  assert.equal(await session.open(rows, true, async () => {}), 'opened');
});

test('random applies the live filters before excluding notes learned today', () => {
  const row = (path, tag, folder, count, days, dates) => ({
    file: { path, parent: { path: folder } }, tags: [tag], days,
    s: { exists: true, tracking: true, count, dates },
  });
  const rows = [
    row('School/A.md', '#topic', 'School', 2, 2, ['2026-11-30']),
    row('Other/A.md', '#topic', 'Other', 2, 1, ['2026-12-01']),
    row('School/A2.md', '#topic', 'School', 2, 0, [date]),
    row('School/A3.md', '#topic', 'School', 1, 2, ['2026-11-30']),
    row('School/A4.md', '#topic', 'School', 2, 10, ['2026-11-22']),
    row('School/A5.md', '#different', 'School', 2, 2, ['2026-11-30']),
    row('School/B.md', '#topic', 'School', 2, 2, ['2026-11-30']),
  ];
  const filters = { count: '2', tag: '#topic', folder: 'School', q: 'School/A', period: 'week', sort: 'name' };
  const candidates = randomCandidates(filterNotes(rows, filters, date, 30), date, true);
  assert.deepEqual(candidates.map(candidate => candidate.file.path), ['School/A.md']);
});

test('random defaults to a new tab and can reuse the current Markdown tab', async () => {
  const tracker = new Tracker();
  const calls = [];
  const file = {};
  const recent = { view: new MarkdownView(), openFile: async note => calls.push(['existing', note]) };
  const next = { openFile: async note => calls.push(['new', note]) };
  tracker.app = { workspace: {
    getMostRecentLeaf: () => recent, getLeavesOfType: () => [recent],
    getLeaf: type => { assert.equal(type, 'tab'); return next; },
    setActiveLeaf: leaf => calls.push(['active', leaf]),
  } };
  tracker.settings = { randomOpen: 'tab' };
  await tracker.openRandomNote(file);
  tracker.settings.randomOpen = 'current';
  await tracker.openRandomNote(file);
  assert.deepEqual(calls, [['new', file], ['active', next], ['existing', file], ['active', recent]]);
});

test('migration reads only legacy settings from the actual config directory, preserves old files, and is idempotent', async () => {
  const log = [];
  const adapter = {
    exists: async path => { log.push(['exists', path]); return true; },
    read: async path => {
      log.push(['read', path]);
      return JSON.stringify({ randomSkipToday: false, include: 'Work', minDays: 'bad', drafts: ['unknown'] });
    },
  };
  const defaults = { randomSkipToday: true, include: '', minDays: 30 };
  const fresh = await readLegacySettings(adapter, 'CustomConfig', null, defaults, s => s);
  assert.deepEqual(fresh, { status: 'copied', settings: { include: 'Work', randomSkipToday: false } });
  const existing = await readLegacySettings(adapter, 'CustomConfig', { include: 'keep' }, defaults, s => s);
  assert.deepEqual(existing, { status: 'existing' });
  assert.deepEqual(log, [
    ['exists', 'CustomConfig/plugins/toast-obsidian-learning-tracker/data.json'],
    ['read', 'CustomConfig/plugins/toast-obsidian-learning-tracker/data.json'],
    ['exists', 'CustomConfig/plugins/toast-obsidian-learning-tracker/data.json'],
  ]);
});

test('unreadable current configuration stays untouched', async () => {
  const tracker = new Tracker();
  tracker.manifest = { id: 'toast-learning-tracker', dir: '.custom/plugins/toast-learning-tracker' };
  const paths = [];
  tracker.app = { vault: { configDir: '.custom', adapter: {
    exists: async path => { paths.push(path); return true; },
    read: async () => { throw Error('legacy must not be loaded'); },
  } } };
  tracker.loadData = async () => null;
  tracker.saveData = () => assert.fail('unreadable file must not be overwritten');
  await tracker.loadSettings();
  assert.equal(tracker.migrationStatus, 'existing');
  await assert.rejects(tracker.persistData(), /data.json/);
  assert.deepEqual(paths, [
    '.custom/plugins/toast-learning-tracker/data.json',
    '.custom/plugins/toast-obsidian-learning-tracker/data.json',
  ]);
});
