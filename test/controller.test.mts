import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './helpers.mts';

test('mute and unmute set CC 27 explicitly, including repeated requests and channel overrides', () => {
  const { device, output, controller, logs } = fixture();
  controller.handle({ action: 'mute' });
  controller.handle({ action: 'mute' });
  controller.handle({ action: 'unmute' });
  controller.handle({ action: 'unmute' });
  controller.handle({ action: 'mute', channel: 4 });
  assert.deepEqual(output.messages, [
    [0xb0, 27, 1], [0xb0, 27, 1], [0xb0, 27, 0], [0xb0, 27, 0], [0xb3, 27, 1],
  ]);
  const status = controller.handle({ action: 'status' });
  assert.ok(status.action === 'status');
  assert.deepEqual(status.commandedMute, { 1: false, 2: null, 3: null, 4: true });
  assert.equal(status.reportedMute, 'unknown');
  assert.ok(logs.some(line => line.includes('hardware state unconfirmed')));
  device.close();
});

test('server waits for a device, drops offline actions, and forgets state after reconnect', () => {
  const { device, output, controller, logs } = fixture();
  output.ports = [];
  device.refresh();
  device.refresh();
  assert.equal(logs.length, 1, 'waiting is logged once rather than every poll');
  assert.throws(() => controller.handle({ action: 'mute' }), /disconnected.*not be replayed/);
  output.ports = ['RODECaster Duo'];
  device.refresh();
  assert.deepEqual(output.messages, [], 'disconnected requests are never replayed');
  controller.handle({ action: 'mute' });
  output.ports = [];
  device.refresh();
  output.ports = ['RODECaster Duo'];
  device.refresh();
  const status = controller.handle({ action: 'status' });
  assert.ok(status.action === 'status');
  assert.deepEqual(status.commandedMute, { 1: null, 2: null, 3: null, 4: null });
  assert.equal(output.messages.length, 1);
  device.close();
});

test('ambiguous MIDI outputs and invalid commands cannot send messages', () => {
  const { device, output, controller } = fixture();
  output.ports.push('RODECaster Duo');
  assert.throws(() => controller.handle({ action: 'mute' }), /disconnected/);
  for (const channel of [0, 5, 1.5, '1', null]) {
    assert.throws(() => controller.handle({ action: 'mute', channel }), /Channel/);
  }
  assert.throws(() => controller.handle({ action: 'listen' }), /Unknown action/);
  assert.throws(() => controller.handle(null), /command object/);
  assert.deepEqual(output.messages, []);
  device.close();
});

test('toggle starts with mute and shares tracking with explicit commands per channel', () => {
  const { device, output, controller } = fixture();
  controller.handle({ action: 'toggle' });
  controller.handle({ action: 'toggle' });
  controller.handle({ action: 'mute' });
  controller.handle({ action: 'toggle' });
  controller.handle({ action: 'unmute' });
  controller.handle({ action: 'toggle' });
  controller.handle({ action: 'toggle', channel: 2 });
  assert.deepEqual(output.messages, [
    [0xb0, 27, 1], [0xb0, 27, 0], [0xb0, 27, 1], [0xb0, 27, 0],
    [0xb0, 27, 0], [0xb0, 27, 1], [0xb1, 27, 1],
  ]);
  device.close();
});

test('offline toggles do not queue or advance state and reconnect starts with mute', () => {
  const { device, output, controller } = fixture();
  output.ports = [];
  assert.throws(() => controller.handle({ action: 'toggle' }), /disconnected/);
  output.ports = ['RODECaster Duo'];
  controller.handle({ action: 'toggle' });
  output.ports = [];
  device.refresh();
  output.ports = ['RODECaster Duo'];
  controller.handle({ action: 'toggle' });
  assert.deepEqual(output.messages, [[0xb0, 27, 1], [0xb0, 27, 1]]);
  device.close();
});

test('a toggle that reconnects the MIDI port starts with mute', () => {
  const { device, output, controller } = fixture();
  controller.handle({ action: 'mute' });
  output.open = false;

  const result = controller.handle({ action: 'toggle' });

  assert.ok(result.action === 'toggle');
  assert.equal(result.commandedMute, true);
  assert.deepEqual(output.messages, [[0xb0, 27, 1], [0xb0, 27, 1]]);
  device.close();
});

test('failed sends invalidate tracked state and are not retried automatically', () => {
  const { device, output, controller } = fixture();
  controller.handle({ action: 'mute' });
  output.failSend = true;
  assert.throws(() => controller.handle({ action: 'unmute' }), /MIDI send failed/);
  output.failSend = false;
  device.refresh();
  const status = controller.handle({ action: 'status' });
  assert.ok(status.action === 'status');
  assert.equal(status.commandedMute[1], null);
  assert.deepEqual(output.messages, [[0xb0, 27, 1]]);
  device.close();
});

test('a device that cannot be opened is retried without sending or flooding the log', () => {
  const { device, output, controller, logs } = fixture();
  output.failOpen = true;
  device.refresh();
  device.refresh();
  assert.equal(logs.length, 1);
  output.failOpen = false;
  device.refresh();
  controller.handle({ action: 'unmute', channel: 2 });
  assert.deepEqual(output.messages, [[0xb1, 27, 0]]);
  device.close();
});

test('physical mute presses flip only tracked state once per press and send no MIDI', () => {
  const { device, input, output, controller, logs } = fixture();
  device.refresh();
  input.receive([0xb1, 27, 1]);
  input.receive([0xb1, 27, 0]);
  assert.equal(controller.status().trackedMute[2], null, 'a press cannot establish a starting state');
  assert.deepEqual(output.messages, []);

  controller.handle({ action: 'mute', channel: 2 });
  for (const message of [[0xb1, 27, 0], [0xb1, 24, 1], [0xb1, 27, 2], [0x91, 27, 1], [0xb4, 27, 1]]) {
    input.receive(message);
  }
  assert.equal(controller.status().trackedMute[2], true);
  input.receive([0xb1, 27, 1]);
  input.receive([0xb1, 27, 1]);
  input.receive([0xb1, 27, 0]);
  const status = controller.status();
  assert.deepEqual(status.trackedMute, { 1: null, 2: false, 3: null, 4: null });
  assert.equal(status.commandedMute[2], true);
  assert.equal(status.reportedMute, 'unknown');
  assert.equal(logs.filter(line => line.includes('physical mute button pressed')).length, 2);
  assert.deepEqual(output.messages, [[0xb1, 27, 1]]);

  input.receive([0xb1, 27, 1]);
  input.receive([0xb1, 27, 0]);
  assert.equal(controller.status().trackedMute[2], true);
  controller.handle({ action: 'toggle', channel: 2 });
  assert.deepEqual(output.messages, [[0xb1, 27, 1], [0xb1, 27, 0]]);
  device.close();
  assert.equal(input.listenerCount('message'), 0);
});

test('loss of MIDI input clears tracking while output commands remain available', () => {
  const { device, input, output, controller, logs } = fixture();
  controller.handle({ action: 'mute' });
  input.receive([0xb0, 27, 1]);
  input.ports = [];
  device.refresh();
  device.refresh();
  input.receive([0xb0, 27, 1]);
  assert.equal(controller.status().midiInputConnected, false);
  assert.equal(controller.status().trackedMute[1], null);
  assert.equal(logs.filter(line => line.includes('Waiting for MIDI input')).length, 1);

  input.ports = ['RODECaster Duo'];
  input.failOpen = true;
  controller.handle({ action: 'toggle' });
  controller.handle({ action: 'toggle' });
  assert.deepEqual(output.messages.map(message => message[2]), [1, 1, 0]);
  input.failOpen = false;
  device.refresh();
  assert.equal(controller.status().midiInputConnected, true);
  assert.equal(controller.status().trackedMute[1], null);
  controller.handle({ action: 'mute' });
  input.receive([0xb0, 27, 1]);
  assert.equal(controller.status().trackedMute[1], false, 'reconnection rearms the physical button');
  device.close();
});
