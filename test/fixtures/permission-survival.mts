import assert from 'node:assert/strict';
import { MacroProcess } from '../../src/macro-process.mts';
import { fixture } from '../helpers.mts';

const { device, controller, output, log } = fixture();
const listener = new MacroProcess([
  { name: 'mic-toggle', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 },
], request => controller.handle(request), log, new URL('./fatal-hook.mts', import.meta.url));
await listener.start();
assert.equal(listener.status().state, 'unavailable');
controller.handle({ action: 'mute' });
assert.deepEqual(output.messages, [[0xb0, 27, 1]]);
await listener.close();
device.close();
console.log('Native startup exit contained; manual commands still work.');
