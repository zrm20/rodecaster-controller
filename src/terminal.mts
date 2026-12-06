import { clearScreenDown, createInterface, cursorTo, moveCursor, type Interface, type Key } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { errorMessage, type Log } from './config.mts';
import { formatResult, parseCommand } from './commands.mts';
import type { CommandResult, ControllerStatus } from './controller.mts';

const HELP = `Commands:
  mute [--channel 1..4]    Request mute (default: configured channel)
  unmute [--channel 1..4]  Request unmute
  toggle [--channel 1..4]  Alternate mute/unmute (unknown starts with mute)
  status                 Show connection and tracked mute state
  help                   Show these commands
  exit / quit            Stop the server (also Ctrl+C or Ctrl+D)`;

const dot = (color: number) => `\x1b[${color}m●\x1b[0m`;
const prompt = 'rodecaster> ';
const crlfDelay = 100;
const firstOutputRow = 6;
const clearHeader = Array.from({ length: firstOutputRow - 1 }, (_, index) =>
  `\x1b[${index + 1};1H\x1b[2K`).join('');
const scrollBelowHeader = `\x1b[${firstOutputRow};r`;
const screenBottom = '\x1b[999;1H';

function divider(title: string, width: number) {
  const label = `── ${title} `;
  return label + '─'.repeat(width - label.length);
}

function statusHeader({ connected, trackedMute }: ControllerStatus, width: number) {
  const connection = `${dot(connected ? 32 : 31)} ${connected ? 'Connected' : 'Disconnected'}`;
  const title = width >= 36 ? 'RØDECaster Duo ' : '';
  const top = `╭─ ${title}`;
  const gap = width - top.length - stripVTControlCharacters(connection).length - 4;
  const channels = Object.entries(trackedMute);
  const stripSpace = width - 4 - (channels.length - 1);
  const stripWidth = Math.floor(stripSpace / channels.length);
  const inset = stripWidth >= 8 ? ' ' : '';
  const strips = channels.map(([channel, muted]) => {
    const colors = muted === null ? '97;100' : muted ? '97;41' : '30;42';
    const name = stripWidth >= 4 ? `CH ${channel}` : channel;
    const state = stripWidth >= 7
      ? (muted === null ? 'Unknown' : muted ? 'Muted' : 'Unmuted')
      : muted === null ? '?' : muted ? 'M' : 'U';
    const fill = (label: string) => `\x1b[${colors}m${(inset + label).padEnd(stripWidth)}\x1b[0m`;
    return { name: fill(name), state: fill(state) };
  });
  const framedRow = (cells: string[]) =>
    `│ ${cells.join(' ')}${' '.repeat(stripSpace % channels.length)} │`;
  const lines = [
    `${top}${'─'.repeat(gap)} ${connection} ─╮`,
    framedRow(strips.map(strip => strip.name)),
    framedRow(strips.map(strip => strip.state)),
    `╰─ Tracked mute ${'─'.repeat(width - 17)}╯`,
    divider('Events', width),
  ];
  return lines.map((line, index) => `\x1b[${index + 1};1H\x1b[2K${line}`).join('');
}

export function createTerminal(
  input: Readable & { isTTY?: boolean } = process.stdin,
  output: Writable & { isTTY?: boolean; columns?: number; rows?: number } = process.stdout,
) {
  const interactive = Boolean(input.isTTY && output.isTTY);
  const supportsHeader = interactive && process.env.TERM !== 'dumb';
  let editor: Interface | undefined;
  let readStatus: (() => ControllerStatus) | undefined;
  let header = '';
  const recentOutput: string[] = [];
  let returnAt = 0;
  let executing = false;
  let closing = false;

  function layoutWidth() {
    const columns = output.columns ?? 0;
    return columns >= 22 && (output.rows ?? 0) >= firstOutputRow + 2 ? columns - 1 : 0;
  }

  function drawHeader() {
    if (!header || !readStatus) return;
    const next = statusHeader(readStatus(), layoutWidth());
    if (next === header) return;
    output.write(`\x1b7${next}\x1b8`);
    header = next;
  }

  function showPrompt(preserveCursor = false, rows = 0) {
    if (!editor || !interactive) return;
    if (header) output.write(`${divider('Command', layoutWidth())}\r\n`);
    // Readline backs up by the cursor's wrapped row count when it redraws the input.
    if (rows) output.write('\r\n'.repeat(rows));
    editor.prompt(preserveCursor);
  }

  function remember(message: string) {
    if (!readStatus) return;
    // Keep enough output to redraw the viewport after terminal reflow.
    recentOutput.push(message);
    if (recentOutput.length > 1000) recentOutput.shift();
  }

  function resetLayout(messages: string[]) {
    if (!readStatus) return;
    const width = layoutWidth();
    header = width ? statusHeader(readStatus(), width) : '';
    output.write(`\x1b[r\x1b[2J${header}${header ? scrollBelowHeader : ''}${screenBottom}`);
    if (messages.length) output.write(`${messages.join('\r\n')}\r\n`);
    showPrompt(true, editor?.getCursorPos().rows);
  }

  function onResize() {
    if (header || layoutWidth()) resetLayout(recentOutput.slice(-(output.rows ?? 1)));
  }

  function beforeKeypress(_character: string, key: Key) {
    if (key.ctrl || key.meta || key.name === 'escape') return;
    const now = Date.now();
    const completesCRLF = key.name === 'enter' && now - returnAt <= crlfDelay;
    returnAt = key.name === 'return' ? now : 0;
    if (!header || !editor || completesCRLF || (key.name !== 'return' && key.name !== 'enter')) return;
    // Drop the Command divider before readline echoes the submitted line in Events.
    const { rows } = editor.getCursorPos();
    output.write(`\x1b7\x1b[${rows + 1}A\x1b[1G\x1b[M\x1b8\x1b[1A`);
  }

  function afterKeypress(_character: string, key: { ctrl?: boolean; name?: string }) {
    if (key.ctrl && key.name === 'l') {
      recentOutput.length = 0;
      if (header) resetLayout([]);
    }
  }

  function write(message: string) {
    remember(message);
    drawHeader();
    const activeEditor = interactive && !executing ? editor : undefined;
    const rows = activeEditor?.getCursorPos().rows ?? 0;
    if (activeEditor) {
      // Clear the full edited command, including wrapped lines, before a log event.
      cursorTo(output, 0);
      const editableRows = rows + Number(Boolean(header));
      if (editableRows) moveCursor(output, 0, -editableRows);
      clearScreenDown(output);
    }
    output.write(`${message}\n`);
    if (activeEditor) showPrompt(true, rows);
  }

  const log: Log = (level, message) => {
    const timestamp = new Date().toISOString();
    write(header
      ? `${timestamp.slice(11, 19)} │ ${level.padEnd(5)} │ ${message}`
      : `${timestamp} ${level.padEnd(5)} ${message}`);
  };

  function close() {
    closing = true;
    const current = editor;
    editor = undefined;
    if (current && interactive && !executing) {
      cursorTo(output, 0);
      const { rows } = current.getCursorPos();
      const editableRows = rows + Number(Boolean(header));
      if (editableRows) moveCursor(output, 0, -editableRows);
      clearScreenDown(output);
    }
    output.off('resize', onResize);
    input.off('keypress', beforeKeypress);
    input.off('keypress', afterKeypress);
    if (header) {
      output.write(`\x1b[r${clearHeader}${screenBottom}\x1b[2K`);
      header = '';
    }
    readStatus = undefined;
    current?.close();
  }

  function start(
    handle: (request: unknown) => CommandResult,
    stop: () => void,
    status: () => ControllerStatus,
  ) {
    if (supportsHeader) {
      readStatus = status;
      if (layoutWidth()) {
        // Move the existing viewport into scrollback before drawing the interface.
        output.write(`${screenBottom}${'\n'.repeat(output.rows!)}`);
        resetLayout([]);
      }
    }
    editor = createInterface({ input, output, terminal: interactive, prompt, crlfDelay });
    if (readStatus) {
      input.prependListener('keypress', beforeKeypress);
      input.on('keypress', afterKeypress);
      output.on('resize', onResize);
    }
    editor.on('line', line => {
      if (closing) return;
      executing = true;
      try {
        if (line.trim()) remember(prompt + line);
        const command = line.trim();
        if (!command) return;
        if (command === 'exit' || command === 'quit') {
          stop();
          return;
        }
        if (command === 'help') {
          write(HELP);
          return;
        }
        const request = parseCommand(command.split(/\s+/));
        if (request.action === 'help') {
          write(HELP);
          return;
        }
        const result = handle(request);
        // Action outcomes are already displayed by the controller's event log.
        if (result.action === 'status') write(formatResult(result));
      } catch (error) {
        log('ERROR', `Command failed: ${errorMessage(error)}`);
      } finally {
        executing = false;
        showPrompt();
      }
    });
    editor.on('SIGINT', stop);
    editor.on('close', () => {
      // An unattended server can keep running after non-terminal stdin ends.
      if (interactive && !closing) stop();
      editor = undefined;
    });
    const hint = 'Type mute, unmute, toggle, status, or help. Type exit to stop.';
    output.write(`${hint}\n`);
    remember(hint);
    showPrompt();
  }

  return { start, log, close };
}
