import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sendRequest, serve } from '../src/ipc.mts';
import { fixture } from './helpers.mts';

async function temporaryEndpoint(t: { after(fn: () => Promise<void>): void }) {
  const directory = await mkdtemp(join(tmpdir(), 'rode-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\rode-test-${randomUUID()}`
    : join(directory, 'server.sock');
}

test('separate clients share the server connection, state, and event log', async t => {
  const path = await temporaryEndpoint(t);
  const { device, output, controller, logs, log } = fixture();
  const server = await serve(path, request => controller.handle(request), log);
  t.after(async () => { await server.close(); device.close(); });
  assert.equal((await sendRequest(path, { action: 'mute' })).ok, true);
  assert.equal((await sendRequest(path, { action: 'unmute' })).ok, true);
  assert.deepEqual(output.messages, [[0xb0, 27, 1], [0xb0, 27, 0]]);
  const status = await sendRequest(path, { action: 'status' });
  assert.ok(status.ok);
  assert.ok(status.result.action === 'status');
  assert.equal(status.result.commandedMute[1], false);
  assert.ok(logs.some(line => line.includes('Connected')));
  assert.ok(logs.some(line => line.includes('Received mute')));
  assert.ok(logs.some(line => line.includes('Received unmute')));
  if (process.platform !== 'win32') {
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  }
});

test('a second server cannot replace the running server', async t => {
  const path = await temporaryEndpoint(t);
  const { device, controller, log } = fixture();
  const server = await serve(path, request => controller.handle(request), log);
  t.after(async () => { await server.close(); device.close(); });
  await assert.rejects(serve(path, request => controller.handle(request), log), /already running/);
  assert.equal((await sendRequest(path, { action: 'mute' })).ok, true);
});

test('offline and malformed requests return errors without terminating the server', async t => {
  const path = await temporaryEndpoint(t);
  const { device, output, controller, log, logs } = fixture();
  output.ports = [];
  const server = await serve(path, request => controller.handle(request), log);
  t.after(async () => { await server.close(); device.close(); });
  const response = await sendRequest(path, { action: 'mute' });
  assert.equal(response.ok, false);
  assert.ok(!response.ok && response.error.includes('disconnected'));
  const malformed = await new Promise<string>((resolve, reject) => {
    const socket = createConnection(path);
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write('not JSON\n'));
    socket.on('data', data => { socket.destroy(); resolve(String(data)); });
    socket.on('error', reject);
  });
  assert.equal(JSON.parse(malformed).ok, false);
  assert.equal((await sendRequest(path, { action: 'status' })).ok, true);
  assert.ok(logs.some(line => line.includes('Command failed')));
  assert.deepEqual(output.messages, []);
});

test('commands without a running server explain how to start it', async t => {
  const path = await temporaryEndpoint(t);
  await assert.rejects(sendRequest(path, { action: 'mute' }), /Server is not running.*npm start/);
});

test('status can include a substantial macro configuration and native diagnostics', async t => {
  const path = await temporaryEndpoint(t);
  const { device, controller, log } = fixture();
  const server = await serve(path, request => {
    const result = controller.handle(request);
    if (result.action === 'status') result.shortcuts = {
      state: 'unavailable', error: 'Native diagnostic. '.repeat(250),
      bindings: Array.from({ length: 50 }, (_, index) => ({
        name: `macro-${index}`, keys: `Ctrl+Alt+M`, action: 'mute' as const, channel: 1,
      })),
    };
    return result;
  }, log);
  t.after(async () => { await server.close(); device.close(); });
  const response = await sendRequest(path, { action: 'status' });
  assert.ok(response.ok && response.result.action === 'status');
  assert.equal(response.result.shortcuts?.bindings.length, 50);
  assert.equal(response.result.shortcuts?.state, 'unavailable');
});

test('a server can restart after a crash leaves a stale Unix socket', {
  skip: process.platform === 'win32',
}, async t => {
  const path = await temporaryEndpoint(t);
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    'import { createServer } from "node:net"; createServer().listen(process.argv[1], () => console.log("ready"));',
    path,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill('SIGKILL'); });
  await once(child.stdout, 'data');
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
  assert.ok((await stat(path)).isSocket());
  const { device, controller, log } = fixture();
  const server = await serve(path, request => controller.handle(request), log);
  t.after(async () => { await server.close(); device.close(); });
  assert.equal((await sendRequest(path, { action: 'status' })).ok, true);
});
