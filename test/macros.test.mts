import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { GlobalMacros, type KeyEvent } from '../src/macros.mts';
import { formatResult } from '../src/commands.mts';
import { fixture } from './helpers.mts';
import type { Macro } from '../src/config.mts';

const M = 50;
const U = 22;
const CTRL = 29;
const keys = { M, U };
const binding: Macro = { name: 'mic-toggle', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 };
const event = (keycode = M, overrides: Partial<KeyEvent> = {}): KeyEvent => ({
  keycode, ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, ...overrides,
});

class FakeHook extends EventEmitter {
  starts = 0;
  stops = 0;
  failure: Error | undefined;
  start() { this.starts++; if (this.failure) throw this.failure; }
  stop() { this.stops++; }
  down(key = M, modifiers: Partial<KeyEvent> = {}) { this.emit('keydown', event(key, modifiers)); }
  up(key = M, modifiers: Partial<KeyEvent> = {}) { this.emit('keyup', event(key, modifiers)); }
}

function setup(t: { after(fn: () => void): void }, bindings = [binding]) {
  const fixtureData = fixture();
  const hook = new FakeHook();
  const listener = new GlobalMacros(bindings, request => fixtureData.controller.handle(request), fixtureData.log,
    async () => ({ uIOhook: hook, UiohookKey: keys }));
  t.after(() => { listener.close(); fixtureData.controller.close(); });
  return { ...fixtureData, hook, listener };
}

test('one activation per press, including holds and modifier release/repress while held', async t => {
  const { listener, hook, output } = setup(t);
  await listener.start();
  hook.down();
  for (let index = 0; index < 50; index++) hook.down();
  hook.up(CTRL, { ctrlKey: false });
  hook.down(M, { ctrlKey: false });
  hook.down(CTRL);
  hook.down();
  assert.deepEqual(output.messages, [[0xb0, 27, 1]]);
  hook.up();
  hook.down();
  hook.up();
  assert.deepEqual(output.messages, [[0xb0, 27, 1], [0xb0, 27, 0]]);
});

test('a trigger pressed before its modifiers must be released before it can activate', async t => {
  const { listener, hook, output } = setup(t);
  await listener.start();
  hook.down(M, { ctrlKey: false, altKey: false });
  hook.down(CTRL);
  hook.down();
  assert.deepEqual(output.messages, []);
  hook.up();
  hook.down();
  assert.deepEqual(output.messages, [[0xb0, 27, 1]]);
});

test('modifier matching is exact, and rapid complete presses are not debounced', async t => {
  const { listener, hook, output } = setup(t);
  await listener.start();
  hook.down(M, { shiftKey: true });
  hook.up();
  hook.down(M, { metaKey: true });
  hook.up();
  assert.deepEqual(output.messages, []);
  for (let index = 0; index < 10; index++) { hook.down(); hook.up(); }
  assert.equal(output.messages.length, 10);
});

test('manual commands and multiple macros share per-channel toggle tracking', async t => {
  const explicit: Macro = { name: 'mic-unmute', keys: 'Ctrl+Alt+U', action: 'unmute', channel: 1 };
  const { listener, hook, output, controller, logs } = setup(t, [binding, explicit]);
  await listener.start();
  controller.handle({ action: 'mute' });
  hook.down(); hook.up();
  controller.handle({ action: 'mute' });
  hook.down(U); hook.up(U);
  hook.down(); hook.up();
  assert.deepEqual(output.messages.map(message => message[2]), [1, 0, 1, 0, 1]);
  assert.ok(logs.some(line => line.includes('Macro "mic-toggle" activated')));
  const status = controller.handle({ action: 'status' });
  assert.ok(status.action === 'status');
  status.shortcuts = listener.status();
  assert.match(formatResult(status), /Global shortcuts: active/);
  assert.match(formatResult(status), /mic-toggle: Ctrl\+Alt\+M/);
});

test('disconnected macro activations are dropped and holding through reconnect does not replay them', async t => {
  const { listener, hook, output, controller, logs } = setup(t);
  output.ports = [];
  await listener.start();
  hook.down();
  output.ports = ['RODECaster Duo'];
  controller.refresh();
  hook.down();
  assert.deepEqual(output.messages, []);
  hook.up(); hook.down();
  assert.deepEqual(output.messages, [[0xb0, 27, 1]]);
  assert.ok(logs.some(line => line.includes('Macro "mic-toggle" failed')));
});

test('permission failures disable shortcuts and leave manual actions working', async t => {
  const { listener, hook, output, controller, logs } = setup(t);
  hook.failure = new Error('Accessibility permission denied');
  await listener.start();
  assert.equal(listener.status().state, 'unavailable');
  assert.match(listener.status().error!, /Accessibility/);
  assert.equal(hook.listenerCount('keydown'), 0);
  controller.handle({ action: 'mute' });
  assert.deepEqual(output.messages, [[0xb0, 27, 1]]);
  assert.ok(logs.some(line => line.includes('Manual commands are still available')));
});

test('stopping detaches the hook, prevents further activations, and is idempotent', async t => {
  const { listener, hook, output } = setup(t);
  await listener.start();
  await listener.start();
  assert.equal(hook.starts, 1);
  listener.close();
  listener.close();
  hook.down();
  assert.deepEqual(output.messages, []);
  assert.equal(hook.stops, 1);
  assert.equal(hook.listenerCount('keydown'), 0);
  assert.equal(hook.listenerCount('keyup'), 0);
});

test('empty configuration does not load the native keyboard dependency', async () => {
  const listener = new GlobalMacros([], () => {}, () => {}, async () => { throw new Error('Should not load'); });
  await listener.start();
  assert.equal(listener.status().state, 'disabled');
  listener.close();
});

test('shutdown during native module loading cannot start a late hook', async () => {
  const hook = new FakeHook();
  let finish!: (module: { uIOhook: FakeHook; UiohookKey: typeof keys }) => void;
  const listener = new GlobalMacros([binding], () => {}, () => {}, () => new Promise(resolve => { finish = resolve; }));
  const starting = listener.start();
  listener.close();
  finish({ uIOhook: hook, UiohookKey: keys });
  await starting;
  assert.equal(hook.starts, 0);
});

test('native module load failures are reported without escaping startup', async () => {
  const listener = new GlobalMacros([binding], () => {}, () => {}, async () => { throw new Error('No native binary'); });
  await listener.start();
  assert.equal(listener.status().state, 'unavailable');
  assert.match(listener.status().error!, /No native binary/);
  listener.close();
});
