import { fork, type ChildProcess } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { errorMessage, type Log, type Macro } from './config.mts';
import type { ShortcutStatus } from './macros.mts';

// A native startup failure must not terminate or block the MIDI server.
export class MacroProcess {
  private bindings: Macro[];
  private execute: (request: unknown) => unknown;
  private log: Log;
  private worker: URL;
  private child: ChildProcess | undefined;
  private state: ShortcutStatus['state'] = 'disabled';
  private failure: string | undefined;
  private closed = false;
  private closing: Promise<void> | undefined;
  private finishStart: (() => void) | undefined;

  constructor(bindings: Macro[], execute: (request: unknown) => unknown, log: Log,
    worker = new URL('./keyboard-worker.mts', import.meta.url)) {
    this.bindings = bindings;
    this.execute = execute;
    this.log = log;
    this.worker = worker;
  }

  private fail(message: string) {
    if (this.closed || this.state === 'unavailable') return;
    this.state = 'unavailable';
    this.failure = message;
    this.log('ERROR', `Global shortcuts unavailable: ${message}. Manual commands are still available.`);
    if (process.platform === 'darwin') {
      this.log('WARN', 'Check System Settings → Privacy & Security → Accessibility for the terminal app or Node used to start this server, then restart. Secure Keyboard Entry can also block shortcuts.');
    }
    this.finishStart?.();
  }

  async start() {
    if (this.closed || this.state !== 'disabled') return;
    if (!this.bindings.length) {
      this.log('INFO', 'Global shortcuts disabled: no macros configured.');
      return;
    }
    this.state = 'starting';
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        this.fail('Keyboard listener startup timed out');
        this.child?.kill('SIGKILL');
      }, 5000);
      this.finishStart = () => { clearTimeout(timer); resolve(); };
      let stderr = '';
      try {
        const child = fork(this.worker, [], { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        this.child = child;
        child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4096); });
        child.on('message', (value: unknown) => {
          if (this.closed || !value || typeof value !== 'object') return;
          const message = value as Record<string, unknown>;
          if (message.type === 'log' && typeof message.message === 'string'
            && (message.level === 'INFO' || message.level === 'WARN' || message.level === 'ERROR')) {
            this.log(message.level, message.message);
          } else if (message.type === 'status' && message.status && typeof message.status === 'object') {
            const status = message.status as Record<string, unknown>;
            if (status.state === 'active' || status.state === 'unavailable') {
              this.state = status.state;
              this.failure = typeof status.error === 'string' ? status.error : undefined;
              this.finishStart?.();
            }
          } else if (message.type === 'activate' && this.state === 'active') {
            const macro = this.bindings.find(macro => macro.name === message.name);
            if (!macro) return;
            try { this.execute({ action: macro.action, channel: macro.channel }); }
            catch (error) { this.log('ERROR', `Macro "${macro.name}" failed: ${errorMessage(error)}`); }
          }
        });
        child.once('spawn', () => {
          if (this.closed) return;
          child.send({ type: 'start', bindings: this.bindings }, error => {
            if (error) this.fail(error.message);
          });
        });
        child.once('error', error => this.fail(error.message));
        child.once('close', (code, signal) => {
          const detail = stripVTControlCharacters(stderr).trim().replace(/\s+/g, ' ');
          this.fail(`Keyboard listener exited (${signal ?? code})${detail ? `: ${detail}` : ''}`);
          this.finishStart?.();
        });
      } catch (error) {
        this.fail(errorMessage(error));
      }
    });
  }

  status(): ShortcutStatus {
    return { state: this.state, ...(this.failure ? { error: this.failure } : {}), bindings: this.bindings.map(macro => ({ ...macro })) };
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.state = 'disabled';
    this.finishStart?.();
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    this.closing = new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        this.log('WARN', 'Keyboard listener did not stop promptly; terminating it.');
        child.kill('SIGKILL');
      }, 1000);
      child.once('close', () => { clearTimeout(timer); resolve(); });
      if (child.connected) child.send({ type: 'stop' }, error => { if (error) child.kill(); });
      else child.kill();
    });
    return this.closing;
  }
}
