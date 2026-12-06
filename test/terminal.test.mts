import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, before, test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { Controller } from '../src/controller.mts';
import { RodeCaster } from '../src/rodecaster.mts';
import { createTerminal } from '../src/terminal.mts';
import { FakeInput, FakeOutput } from './helpers.mts';

const originalTerm = process.env.TERM;
before(() => { process.env.TERM = 'xterm'; });
after(() => {
  if (originalTerm === undefined) delete process.env.TERM;
  else process.env.TERM = originalTerm;
});

function session(t: { after(fn: () => void): void }, isTTY = true) {
  const input = Object.assign(new PassThrough(), { isTTY });
  const output = Object.assign(new PassThrough(), { isTTY, columns: 40, rows: 12 });
  let transcript = '';
  output.on('data', chunk => { transcript += chunk.toString(); });
  const terminal = createTerminal(input, output);
  const midi = new FakeOutput();
  const midiInput = new FakeInput();
  const device = new RodeCaster(midi, midiInput, 'RODECaster Duo', 'RODECaster Duo', terminal.log);
  const controller = new Controller(device, 1, terminal.log);
  let stops = 0;
  terminal.start(request => controller.handle(request), () => {
    stops++;
    terminal.close();
  }, () => controller.status());
  t.after(() => { terminal.close(); device.close(); input.destroy(); output.destroy(); });
  return { input, output, terminal, controller, device, midi, midiInput, raw: () => transcript,
    text: () => stripVTControlCharacters(transcript), stops: () => stops };
}

test('the pinned header tracks shared MIDI state, clears stale mutes on disconnect, and restores margins on exit', t => {
  const { controller, device, input, midi, output, raw, text } = session(t);
  assert.ok(raw().includes('\x1b[6;r'));
  assert.ok(raw().includes('\x1b[31m●\x1b[0m Disconnected'));
  assert.match(text(), /╭─ RØDECaster Duo ─+ ● Disconnected ─╮/);
  assert.match(text(), /│ +CH 1 +CH 2 +CH 3 +CH 4 +│/);
  assert.match(text(), /╰─ Tracked mute ─+╯── Events ─+/);
  assert.match(text(), /── Command ─+\r\nrodecaster> /);
  device.refresh();
  assert.ok(raw().includes('\x1b[32m●\x1b[0m Connected'));

  const beforeCommand = raw().length;
  input.write('unmute --channel 2\r\n');
  assert.equal(raw().slice(beforeCommand).split('\x1b[M').length, 2, 'remove the old divider once per submission');
  controller.handle({ action: 'mute', channel: 4 });
  assert.match(raw(), /\x1b\[97;100m CH 1 {3}\x1b\[0m \x1b\[30;42m CH 2 {3}\x1b\[0m \x1b\[97;100m CH 3 {3}\x1b\[0m \x1b\[97;41m CH 4 {3}\x1b\[0m/);
  assert.match(raw(), /\x1b\[97;100m Unknown\x1b\[0m \x1b\[30;42m Unmuted\x1b\[0m \x1b\[97;100m Unknown\x1b\[0m \x1b\[97;41m Muted {2}\x1b\[0m/);
  assert.match(text(), /\d\d:\d\d:\d\d │ INFO +│ Received unmute command for channel 2/);

  output.columns = 80;
  output.emit('resize');
  assert.match(text(), /│ +Unknown +Unmuted +Unknown +Muted +│/);
  const beforeClear = raw().length;
  input.write('\x0c');
  assert.match(stripVTControlCharacters(raw().slice(beforeClear)), /● Connected.*── Events .*── Command /s);
  midi.ports = [];
  device.refresh();
  assert.match(raw(), /(?:\x1b\[97;100m Unknown +\x1b\[0m ){4}│/);
  const beforeQuit = raw().length;
  input.write('quit\n');
  assert.ok(raw().slice(beforeQuit).includes('\x1b[r'));
});

test('channel strips fit the narrowest pinned header', t => {
  const { controller, device, output, raw } = session(t);
  device.refresh();
  controller.handle({ action: 'unmute', channel: 2 });
  controller.handle({ action: 'mute', channel: 4 });
  const beforeResize = raw().length;
  output.columns = 22;
  output.emit('resize');
  const header = raw().slice(beforeResize);
  assert.match(header, /\x1b\[97;100m1 {2}\x1b\[0m \x1b\[30;42m2 {2}\x1b\[0m \x1b\[97;100m3 {2}\x1b\[0m \x1b\[97;41m4 {2}\x1b\[0m/);
  assert.match(header, /\x1b\[97;100m\? {2}\x1b\[0m \x1b\[30;42mU {2}\x1b\[0m \x1b\[97;100m\? {2}\x1b\[0m \x1b\[97;41mM {2}\x1b\[0m/);
  const rows = header.split(/\x1b\[[23];1H\x1b\[2K/).slice(1);
  for (const row of rows) {
    assert.equal(stripVTControlCharacters(row.slice(0, row.indexOf('│', 1) + 1)).length, 21);
  }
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

test('a physical mute press redraws the header and preserves the partly typed command and cursor', t => {
  const { input, controller, midi, midiInput, raw, text } = session(t);
  controller.handle({ action: 'mute', channel: 4 });
  // This command wraps at the output's 40-column width, exercising multiline redraw.
  input.write('toggle                    --channel 4');
  input.write('\x1b[D');
  const beforePress = raw().length;
  midiInput.receive([0xb3, 27, 1]);
  midiInput.receive([0xb3, 27, 0]);
  const redraw = raw().slice(beforePress);
  assert.match(redraw, /\x1b\[2;1H[^\r\n]*\x1b\[30;42m CH 4 {3}\x1b\[0m │/);
  assert.match(redraw, /\x1b\[3;1H[^\r\n]*\x1b\[30;42m Unmuted\x1b\[0m │/);
  assert.match(text(), /physical mute button pressed \(tracked state: unmuted\)/);
  assert.deepEqual(midi.messages, [[0xb3, 27, 1]]);
  // The cursor should still be before 4; replace the preceding space and submit.
  input.write('\x7f \n');
  assert.deepEqual(midi.messages, [[0xb3, 27, 1], [0xb3, 27, 1]]);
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
