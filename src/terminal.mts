import { clearScreenDown, createInterface, cursorTo, moveCursor, type Interface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { errorMessage, type Log } from './config.mts';
import { formatResult, parseCommand } from './commands.mts';
import type { CommandResult } from './controller.mts';

const HELP = `Commands:
  mute [--channel 1..4]    Request mute (default: configured channel)
  unmute [--channel 1..4]  Request unmute
  toggle [--channel 1..4]  Alternate mute/unmute (unknown starts with mute)
  status                 Show connection and tracked mute state
  help                   Show these commands
  exit / quit            Stop the server (also Ctrl+C or Ctrl+D)`;

export function createTerminal(
  input: Readable & { isTTY?: boolean } = process.stdin,
  output: Writable & { isTTY?: boolean } = process.stdout,
) {
  const interactive = Boolean(input.isTTY && output.isTTY);
  let editor: Interface | undefined;
  let executing = false;
  let closing = false;

  function write(message: string) {
    const redraw = editor && interactive && !executing;
    if (redraw) {
      // Clear the full edited command, including wrapped lines, before a log event.
      const { rows } = editor!.getCursorPos();
      cursorTo(output, 0);
      if (rows) moveCursor(output, 0, -rows);
      clearScreenDown(output);
    }
    output.write(`${message}\n`);
    if (redraw) editor!.prompt(true);
  }

  const log: Log = (level, message) => {
    write(`${new Date().toISOString()} ${level.padEnd(5)} ${message}`);
  };

  function close() {
    closing = true;
    const current = editor;
    editor = undefined;
    if (current && interactive && !executing) {
      cursorTo(output, 0);
      clearScreenDown(output);
    }
    current?.close();
  }

  function start(handle: (request: unknown) => CommandResult, stop: () => void) {
    editor = createInterface({ input, output, terminal: interactive, prompt: 'rodecaster> ' });
    editor.on('line', line => {
      if (closing) return;
      executing = true;
      try {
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
        if (interactive) editor?.prompt();
      }
    });
    editor.on('SIGINT', stop);
    editor.on('close', () => {
      editor = undefined;
      // An unattended server can keep running after non-terminal stdin ends.
      if (interactive && !closing) stop();
    });
    write('Type mute, unmute, toggle, status, or help. Type exit to stop.');
  }

  return { start, log, close };
}
