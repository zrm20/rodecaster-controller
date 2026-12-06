import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.mts';
import { parseShortcut } from '../src/shortcut.mts';

const base = { defaultChannel: 1, midiOutput: 'RODECaster Duo' };
const binding = { name: 'mic-toggle', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 };

test('configuration supports existing files without macros and resolves default channels', () => {
  assert.deepEqual(parseConfig(base).macros, []);
  const config = parseConfig({ ...base, defaultChannel: 2, macros: [{ ...binding, channel: undefined }] });
  assert.equal(config.macros?.[0].channel, 2);
  assert.equal(config.macros?.[0].action, 'toggle');
});

test('configuration accepts a separate exact MIDI input name', () => {
  assert.equal(parseConfig({ ...base, midiInput: 'Duo MIDI In' }).midiInput, 'Duo MIDI In');
  for (const midiInput of ['', '   ', false, null]) {
    assert.throws(() => parseConfig({ ...base, midiInput }), /midiInput must be an exact MIDI input name/);
  }
});

test('modifier aliases, order, whitespace, and case have the same shortcut identity', () => {
  assert.equal(parseShortcut(' Alt + control + m ').canonical, 'Ctrl+Alt+M');
  assert.equal(parseShortcut('Option+Cmd+M').canonical, parseShortcut('Meta+Alt+M').canonical);
  assert.equal(parseShortcut('Win+Shift+f24').canonical, 'Shift+Meta+F24');
  assert.equal(parseShortcut('F13').key, 'F13');
  assert.equal(parseShortcut('Control+ArrowLeft').key, 'ArrowLeft');
});

test('duplicate names or equivalent shortcuts are rejected before starting the listener', () => {
  assert.throws(() => parseConfig({ ...base, macros: [binding, { ...binding, keys: 'Ctrl+Alt+U' }] }), /Duplicate macro name/);
  assert.throws(() => parseConfig({ ...base, macros: [binding, { ...binding, name: 'other', keys: 'alt+control+m' }] }), /Duplicate shortcut/);
});

test('malformed bindings, unsupported actions, and invalid keys fail with config locations', () => {
  for (const change of [
    { name: '' }, { keys: '' }, { keys: 'Ctrl++M' }, { keys: 'Ctrl+Control+M' },
    { keys: 'Ctrl+Unknown' }, { keys: 'M' }, { keys: 'Ctrl' }, { keys: 'Ctrl+M+U' },
    { keys: 'Ctrl+F25' }, { keys: 'toString+M' }, { action: 'listen' }, { action: ['mute', 'unmute'] },
    { channel: 0 }, { channel: 5 }, { channel: '1' }, { channel: null },
  ]) {
    assert.throws(() => parseConfig({ ...base, macros: [{ ...binding, ...change }] }), /macros\[0\]/);
  }
  assert.throws(() => parseConfig({ ...base, macros: null }), /macros must be an array/);
  assert.throws(() => parseConfig({ ...base, macros: [null] }), /macros\[0\]/);
});
