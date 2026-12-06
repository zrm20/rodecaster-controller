import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MacroProcess } from '../src/macro-process.mts';
import { fixture } from './helpers.mts';

test('native permission failure cannot exit the server or disable manual commands', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    fileURLToPath(new URL('./fixtures/permission-survival.mts', import.meta.url)),
  ], { timeout: 5000 });
  assert.match(stdout, /Native startup exit contained; manual commands still work/);
});

test('isolated listener forwards only configured macro actions and shuts down cleanly', async t => {
  const { device, controller, output, log } = fixture();
  let complete!: () => void;
  const activations = new Promise<void>(resolve => { complete = resolve; });
  const listener = new MacroProcess([
    { name: 'mic-toggle', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 },
    { name: 'mic-unmute', keys: 'Ctrl+Alt+U', action: 'unmute', channel: 1 },
  ], request => controller.handle(request), (level, message) => {
    log(level, message);
    if (message === 'Fixture activations complete.') complete();
  }, new URL('./fixtures/fake-keyboard-worker.mts', import.meta.url));
  t.after(async () => { await listener.close(); device.close(); });
  await listener.start();
  await activations;
  assert.equal(listener.status().state, 'active');
  assert.deepEqual(output.messages, [[0xb0, 27, 1], [0xb0, 27, 0]]);
  await listener.close();
  await listener.close();
  assert.equal(listener.status().state, 'disabled');
});

test('shutdown during worker startup does not leave a listener running', async () => {
  const listener = new MacroProcess([
    { name: 'mic-toggle', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 },
  ], () => { throw new Error('Must not activate'); }, () => {},
  new URL('./fixtures/fake-keyboard-worker.mts', import.meta.url));
  const starting = listener.start();
  await listener.close();
  await starting;
  assert.equal(listener.status().state, 'disabled');
});

test('a listener crash after startup is reported while manual commands remain usable', async t => {
  const { device, controller, output, log } = fixture();
  let failed!: () => void;
  const failure = new Promise<void>(resolve => { failed = resolve; });
  const listener = new MacroProcess([
    { name: 'crash-after-ready', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 },
  ], request => controller.handle(request), (level, message) => {
    log(level, message);
    if (message.startsWith('Global shortcuts unavailable')) failed();
  }, new URL('./fixtures/fake-keyboard-worker.mts', import.meta.url));
  t.after(async () => { await listener.close(); device.close(); });
  await listener.start();
  await failure;
  assert.equal(listener.status().state, 'unavailable');
  controller.handle({ action: 'unmute' });
  assert.deepEqual(output.messages, [[0xb0, 27, 0]]);
});
