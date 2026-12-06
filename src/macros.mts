import { errorMessage, type Log, type Macro } from './config.mts';
import { parseShortcut, type Modifiers } from './shortcut.mts';
import { loadNativeKeyboard } from './native-keyboard.mts';

export type KeyEvent = Modifiers & { keycode: number };
export type KeyboardHook = {
  on(event: 'keydown' | 'keyup', listener: (event: KeyEvent) => void): unknown;
  off(event: 'keydown' | 'keyup', listener: (event: KeyEvent) => void): unknown;
  start(): void;
  stop(): void;
};
export type HookModule = { uIOhook: KeyboardHook; UiohookKey: Record<string, number> };
export type ShortcutStatus = {
  state: 'starting' | 'active' | 'disabled' | 'unavailable';
  error?: string;
  bindings: Macro[];
};

export class GlobalMacros {
  private bindings: Macro[];
  private execute: (request: unknown, macro: Macro) => unknown;
  private log: Log;
  private load: () => Promise<HookModule>;
  private hook: KeyboardHook | undefined;
  private compiled: { macro: Macro; keycode: number; modifiers: Modifiers }[] = [];
  private down = new Set<number>();
  private state: ShortcutStatus['state'] = 'disabled';
  private failure: string | undefined;
  private closed = false;

  constructor(
    bindings: Macro[],
    execute: (request: unknown, macro: Macro) => unknown,
    log: Log,
    load: () => Promise<HookModule> = loadNativeKeyboard,
  ) {
    this.bindings = bindings;
    this.execute = execute;
    this.log = log;
    this.load = load;
  }

  private keydown = (event: KeyEvent) => {
    if (this.state !== 'active' || this.closed || this.down.has(event.keycode)) return;
    // Track every down, including nonmatching combinations. Only keyup rearms it.
    this.down.add(event.keycode);
    const binding = this.compiled.find(binding => binding.keycode === event.keycode
      && binding.modifiers.ctrlKey === event.ctrlKey && binding.modifiers.altKey === event.altKey
      && binding.modifiers.shiftKey === event.shiftKey && binding.modifiers.metaKey === event.metaKey);
    if (!binding) return;
    const { macro } = binding;
    this.log('INFO', `Macro "${macro.name}" activated (${macro.keys}) → ${macro.action}, channel ${macro.channel}.`);
    try {
      this.execute({ action: macro.action, channel: macro.channel }, macro);
    } catch (error) {
      this.log('ERROR', `Macro "${macro.name}" failed: ${errorMessage(error)}`);
    }
  };

  private keyup = (event: KeyEvent) => {
    this.down.delete(event.keycode);
  };

  async start() {
    if (this.closed || this.state !== 'disabled') return;
    if (!this.bindings.length) {
      this.log('INFO', 'Global shortcuts disabled: no macros configured.');
      return;
    }
    this.state = 'starting';
    try {
      const { uIOhook, UiohookKey } = await this.load();
      if (this.closed) return;
      this.compiled = this.bindings.map(macro => {
        const shortcut = parseShortcut(macro.keys);
        const keycode = UiohookKey[shortcut.key];
        if (typeof keycode !== 'number') throw new Error(`Unsupported trigger key "${shortcut.key}".`);
        return { macro, keycode, modifiers: shortcut.modifiers };
      });
      this.hook = uIOhook;
      this.hook.on('keydown', this.keydown);
      this.hook.on('keyup', this.keyup);
      this.hook.start();
      this.state = 'active';
      this.log('INFO', `Global shortcuts active (${this.bindings.length}). Start with shortcut keys released.`);
      for (const macro of this.bindings) {
        this.log('INFO', `Macro "${macro.name}": ${macro.keys} → ${macro.action}, channel ${macro.channel}.`);
      }
    } catch (error) {
      this.failure = errorMessage(error);
      this.state = 'unavailable';
      this.detach();
      this.log('ERROR', `Global shortcuts unavailable: ${this.failure}. Manual commands are still available.`);
      if (process.platform === 'darwin') {
        this.log('WARN', 'Check System Settings → Privacy & Security → Accessibility for the terminal app or Node used to start this server, then restart. Secure Keyboard Entry can also block shortcuts.');
      }
    }
  }

  status(): ShortcutStatus {
    return { state: this.state, ...(this.failure ? { error: this.failure } : {}), bindings: this.bindings.map(macro => ({ ...macro })) };
  }

  private detach() {
    this.hook?.off('keydown', this.keydown);
    this.hook?.off('keyup', this.keyup);
    try { this.hook?.stop(); }
    catch (error) { this.log('WARN', `Stopping global shortcuts failed: ${errorMessage(error)}`); }
    this.hook = undefined;
    this.down.clear();
  }

  close() {
    this.closed = true;
    this.state = 'disabled';
    this.detach();
  }
}
