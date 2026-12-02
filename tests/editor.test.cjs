'use strict';

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { JSDOM } = require('jsdom');
const { parse: fromYaml, stringify: toYaml } = require('yaml');
const Module = require('node:module');

const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
for (const key of ['window', 'document', 'navigator', 'MutationObserver', 'Window', 'HTMLElement', 'getComputedStyle']) {
  const property = key === 'window' ? dom.window : dom.window[key];
  Object.defineProperty(globalThis, key, { value: property, configurable: true });
}
after(() => dom.window.close());

const alerts = [];
class Modal {
  constructor(app) {
    this.app = app;
    const createElement = () => {
      const element = document.createElement('div');
      element.empty = () => element.replaceChildren();
      element.addClass = value => element.classList.add(value);
      return element;
    };
    this.modalEl = createElement();
    this.contentEl = this.modalEl.appendChild(createElement());
  }
  open() { document.body.appendChild(this.modalEl); this.onOpen(); }
  close() { this.onClose(); this.modalEl.remove(); }
}
const obsidian = {
  Plugin: class {}, ItemView: class {}, Modal, PluginSettingTab: class {},
  Keymap: { isModifier: event => event.ctrlKey },
  Notice: class { constructor(message) { alerts.push(message); } },
};
const originalLoad = Module._load;
Module._load = function (id, ...args) {
  return id === 'obsidian' ? obsidian : originalLoad.call(this, id, ...args);
};
const { change, parse, reflectionRows, TextModal } = require('../dist/build/main.js')._test;
Module._load = originalLoad;

const keyboard = (target, key, options = {}) => {
  const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
};
function create(body = '', anchor = body.length, head = anchor) {
  const modal = new TextModal({}, 'title', 'help', async () => true, {
    optional: true, draft: { body, anchor, head },
  });
  modal.open();
  const target = modal.modalEl.querySelector('.cm-content');
  return { editor: modal.editor, target, dispose: () => modal.close() };
}

test('real CodeMirror uses Mod+B/I/K and preserves the active selection and cursor', () => {
  const instance = create('hello world', 0, 11);
  try {
    const { editor, target } = instance;
    editor.focus();
    assert.equal(document.activeElement, target);
    assert.equal(keyboard(target, 'b', { ctrlKey: true }).defaultPrevented, true);
    assert.deepEqual(editor.value(), { body: '**hello world**', anchor: 2, head: 13 });
    editor.reset({ body: '', anchor: 0, head: 0 });
    keyboard(target, 'b', { ctrlKey: true });
    assert.deepEqual(editor.value(), { body: '****', anchor: 2, head: 2 });
    editor.reset({ body: 'word', anchor: 4, head: 0 });
    keyboard(target, 'i', { ctrlKey: true });
    assert.deepEqual(editor.value(), { body: '*word*', anchor: 5, head: 1 });
    editor.reset({ body: 'word', anchor: 0, head: 4 });
    keyboard(target, 'k', { ctrlKey: true });
    assert.deepEqual(editor.value(), { body: '[word]()', anchor: 7, head: 7 });
    assert.equal(keyboard(target, 'j', { ctrlKey: true }).defaultPrevented, false);
  } finally {
    instance.dispose();
  }
});

test('CodeMirror continues Markdown lists and uses Mod+Z and Mod+Shift+Z', () => {
  const instance = create('- item');
  try {
    const { editor, target } = instance;
    keyboard(target, 'Enter');
    assert.equal(editor.value().body, '- item\n- ');
    keyboard(target, 'z', { ctrlKey: true });
    assert.equal(editor.value().body, '- item');
    // CodeMirror uses the physical letter's legacy key code to resolve shifted Mod shortcuts.
    keyboard(target, 'Z', { code: 'KeyZ', keyCode: 90, ctrlKey: true, shiftKey: true });
    assert.equal(editor.value().body, '- item\n- ');
  } finally {
    instance.dispose();
  }
});

const nextFrame = () => new Promise(resolve => dom.window.requestAnimationFrame(resolve));

test('modal reclaims editor focus after the host focuses the modal during opening', async () => {
  const draft = { body: '待保存草稿', anchor: 4, head: 1 };
  const modal = new TextModal({}, 'title', 'help', async () => true, { optional: true, draft });
  modal.modalEl.tabIndex = -1;
  modal.open();
  try {
    const editor = modal.modalEl.querySelector('.cm-content');
    modal.modalEl.focus();
    assert.equal(document.activeElement, modal.modalEl);
    await Promise.resolve();
    assert.equal(document.activeElement, editor);
    dom.window.requestAnimationFrame(() => modal.modalEl.focus());
    await nextFrame();
    await nextFrame();
    assert.equal(document.activeElement, editor);
    assert.deepEqual(modal.editor.value(), draft);
  } finally {
    modal.close();
  }
});

test('modal opening focus never overrides a deliberate move to a button', async () => {
  const modal = new TextModal({}, 'title', 'help', async () => true, { optional: true });
  modal.open();
  try {
    const editor = modal.modalEl.querySelector('.cm-content');
    const button = modal.modalEl.querySelector('.tlt-modal-footer button');
    keyboard(editor, 'Tab');
    button.focus();
    await nextFrame();
    await nextFrame();
    assert.equal(document.activeElement, button);
  } finally {
    modal.close();
  }
});

test('modal preserves drafts on Escape, guards IME, and serializes repeated saves', async () => {
  const body = '**待保存草稿**';
  let closeCount = 0;
  let writes = 0;
  let resolveWrite;
  const write = new Promise(resolve => { resolveWrite = resolve; });
  const modal = new TextModal({}, 'title', 'help', async text => {
    assert.equal(text, body);
    writes++;
    return write;
  }, { optional: true, draft: { body, anchor: 2, head: 4 }, onClose: () => { closeCount++; } });
  modal.open();
  const editor = modal.modalEl.querySelector('.cm-content');
  assert.equal(document.activeElement, editor);
  assert.match(modal.modalEl.textContent, /已恢复未提交草稿/);
  editor.dispatchEvent(new dom.window.CompositionEvent('compositionstart', { bubbles: true }));
  assert.equal(keyboard(editor, 'Escape', { isComposing: true }).defaultPrevented, false);
  assert.equal(keyboard(editor, 'Enter', { ctrlKey: true, isComposing: true }).defaultPrevented, false);
  assert.equal(writes, 0);
  assert.equal(closeCount, 0);
  editor.dispatchEvent(new dom.window.CompositionEvent('compositionend', { bubbles: true }));
  keyboard(editor, 'Enter', { ctrlKey: true });
  keyboard(editor, 'Enter', { ctrlKey: true, repeat: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes, 1);
  assert.equal(closeCount, 0);
  resolveWrite(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closeCount, 1);

  const canceled = new TextModal({}, 'title', 'help', () => assert.fail('Escape cannot submit'), {
    optional: true, draft: { body, anchor: 2, head: 4 }, onClose: () => { closeCount++; },
  });
  canceled.open();
  keyboard(canceled.modalEl.querySelector('.cm-content'), 'Escape');
  assert.equal(closeCount, 2);
  assert.deepEqual(alerts, []);
});

test('multiline Markdown and special characters survive editor, YAML round-trip and renderer input extraction', () => {
  const body = [
    '中文 English, \"double\" and \'single\': a | b',
    '',
    '| 一 | two |',
    '| --- | --- |',
    '| a | b |',
    '',
    '\x60\x60\x60js',
    'const text = \"x:y | z\";',
    '\x60\x60\x60',
    '',
    '[[原笔记|显示名称]]',
    '> [!note] Callout',
    '> 正文',
    '$x^2 + y^2$',
    '',
  ].join('\n');
  const instance = create(body);
  try {
    const frontmatter = {};
    change(frontmatter, 'record', '2026-12-02', instance.editor.value().body);
    const saved = parse(fromYaml(toYaml(frontmatter)));
    assert.equal(saved.notes[0], '2026-12-02 | ' + body);
    const rows = reflectionRows([{ s: saved, file: { path: 'notes/example.md' }, tags: [] }]);
    assert.equal(rows[0].body, body);
    assert.equal(rows[0].file.path, 'notes/example.md');
  } finally {
    instance.dispose();
  }
});
