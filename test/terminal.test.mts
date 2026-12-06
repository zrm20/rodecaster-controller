import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { Controller } from '../src/controller.mts';
import { createTerminal } from '../src/terminal.mts';
import { FakeOutput } from './helpers.mts';

function session(t: { after(fn: () => void): void }) {
  const input = Object.assign(new PassThrough(), { isTTY: true });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 40 });
  let transcript = '';
  output.on('data', chunk => { transcript += chunk.toString(); });
  const terminal = createTerminal(input, output);
  const midi = new FakeOutput();
  const controller = new Controller(midi, { defaultChannel: 1, midiOutput: 'RODECaster Duo' }, terminal.log);
  let stops = 0;
  terminal.start(request => controller.handle(request), () => { stops++; terminal.close(); });
  t.after(() => { terminal.close(); controller.close(); input.destroy(); output.destroy(); });
  return { input, terminal, midi, text: () => stripVTControlCharacters(transcript), stops: () => stops };
}

test('server terminal accepts mute, unmute, status, channel overrides, and help', t => {
  const { input, midi, text } = session(t);
  input.write('mute\nunmute\nmute --channel 3\nstatus\nhelp\n');
  assert.deepEqual(midi.messages, [[0xb0, 27, 1], [0xb0, 27, 0], [0xb2, 27, 1]]);
  assert.match(text(), /Channel 1 commanded mute: off/);
  assert.match(text(), /Channel 3 commanded mute: on/);
  assert.match(text(), /Device-reported mute state: unknown/);
  assert.match(text(), /exit \/ quit/);
  assert.match(text(), /rodecaster> /);
  assert.equal(text().match(/Channel 1: mute requested/g)?.length, 1, 'action outcome is logged once');
});

test('blank lines and invalid commands do not stop the server or send MIDI', t => {
  const { input, midi, text, stops } = session(t);
  input.write('\n  \nmute --channel 9\nunknown\nstatus --channel 1\n');
  assert.deepEqual(midi.messages, []);
  assert.equal(stops(), 0);
  assert.match(text(), /ERROR Command failed: --channel/);
  input.write('unmute\n');
  assert.deepEqual(midi.messages, [[0xb0, 27, 0]]);
});

test('an asynchronous event preserves a partly typed command and its editing cursor', t => {
  const { input, terminal, midi, text } = session(t);
  // This command wraps at the output's 40-column width, exercising multiline redraw.
  input.write('mute                      --channel 4');
  input.write('\x1b[D');
  terminal.log('INFO', 'External connection event.');
  // The cursor should still be before 4; replace the preceding space and submit.
  input.write('\x7f \n');
  assert.deepEqual(midi.messages, [[0xb3, 27, 1]]);
  assert.match(text(), /External connection event/);
});

test('exit and quit stop the server without running subsequent buffered commands', t => {
  for (const command of ['exit', 'quit']) {
    const { input, midi, stops } = session(t);
    input.write(`${command}\nmute\n`);
    assert.equal(stops(), 1);
    assert.deepEqual(midi.messages, []);
  }
});

test('Ctrl+C and Ctrl+D request shutdown from the prompt', t => {
  for (const key of ['\x03', '\x04']) {
    const { input, midi, stops } = session(t);
    input.write(key);
    assert.equal(stops(), 1);
    assert.deepEqual(midi.messages, []);
  }
});

test('the terminal can toggle using the same state as explicit mute commands', t => {
  const { input, midi, text } = session(t);
  input.write('toggle\ntoggle\nmute\ntoggle\n');
  assert.deepEqual(midi.messages.map(message => message[2]), [1, 0, 1, 0]);
  assert.match(text(), /unmute requested by toggle/);
});
