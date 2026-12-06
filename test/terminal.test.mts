import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { Controller } from '../src/controller.mts';
import { RodeCaster } from '../src/rodecaster.mts';
import { createTerminal } from '../src/terminal.mts';
import { FakeOutput } from './helpers.mts';

function session(t: { after(fn: () => void): void }, isTTY = true) {
  const input = Object.assign(new PassThrough(), { isTTY });
  const output = Object.assign(new PassThrough(), { isTTY, columns: 40, rows: 12 });
  let transcript = '';
  output.on('data', chunk => { transcript += chunk.toString(); });
  const terminal = createTerminal(input, output);
  const midi = new FakeOutput();
  const device = new RodeCaster(midi, 'RODECaster Duo', terminal.log);
  const controller = new Controller(device, 1, terminal.log);
  let stops = 0;
  terminal.start(request => controller.handle(request), () => {
    stops++;
    terminal.close();
  }, () => controller.status());
  t.after(() => { terminal.close(); device.close(); input.destroy(); output.destroy(); });
  return { input, output, terminal, controller, device, midi, raw: () => transcript,
    text: () => stripVTControlCharacters(transcript), stops: () => stops };
}

test('the pinned header tracks shared MIDI state, clears stale mutes on disconnect, and restores margins on exit', t => {
  const originalTerm = process.env.TERM;
  process.env.TERM = 'xterm';
  t.after(() => {
    if (originalTerm === undefined) delete process.env.TERM;
    else process.env.TERM = originalTerm;
  });
  const { controller, device, input, midi, output, raw, text } = session(t);
  assert.ok(raw().includes('\x1b[6;r'));
  assert.ok(raw().includes('\x1b[31m●\x1b[0m Disconnected'));
  assert.match(text(), /╭─ RØDECaster Duo ─+ ● Disconnected ─╮/);
  assert.match(text(), /│ CH 1 +CH 2 +CH 3 +CH 4 +│/);
  assert.match(text(), /╰─ Commanded mute ─+╯── Events ─+/);
  assert.match(text(), /── Command ─+\r\nrodecaster> /);
  device.refresh();
  assert.ok(raw().includes('\x1b[32m●\x1b[0m Connected'));

  const beforeCommand = raw().length;
  input.write('unmute --channel 2\r\n');
  assert.equal(raw().slice(beforeCommand).split('\x1b[M').length, 2, 'remove the old divider once per submission');
  controller.handle({ action: 'mute', channel: 4 });
  assert.match(raw(), /\x1b\[90m●\x1b\[0m \? +\x1b\[32m●\x1b\[0m Off +\x1b\[90m●\x1b\[0m \? +\x1b\[31m●\x1b\[0m On/);
  assert.match(text(), /\d\d:\d\d:\d\d │ INFO +│ Received unmute command for channel 2/);

  output.columns = 80;
  output.emit('resize');
  assert.match(text(), /│ ● Unknown +● Unmuted +● Unknown +● Muted +│/);
  const beforeClear = raw().length;
  input.write('\x0c');
  assert.match(stripVTControlCharacters(raw().slice(beforeClear)), /● Connected.*── Events .*── Command /s);
  midi.ports = [];
  device.refresh();
  assert.match(raw(), /(?:\x1b\[90m●\x1b\[0m Unknown +){4}│/);
  const beforeQuit = raw().length;
  input.write('quit\n');
  assert.ok(raw().slice(beforeQuit).includes('\x1b[r'));
});

test('redirected terminal output stays plain text', t => {
  const { device, input, raw } = session(t, false);
  device.refresh();
  input.write('status\n');
  assert.match(raw(), /Device: connected/);
  assert.doesNotMatch(raw(), /\x1b|●/);
});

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
  assert.match(text(), /ERROR (?:│ )?Command failed: --channel/);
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
