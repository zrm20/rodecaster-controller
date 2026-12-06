import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadNativeKeyboard } from '../src/native-keyboard.mts';
import { GlobalMacros, type KeyEvent } from '../src/macros.mts';
import { fixture } from './helpers.mts';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

test('native macOS handler delivers repeated shortcuts and clears stale modifiers without a Cocoa main run loop', {
  skip: process.platform !== 'darwin',
}, async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'rode-native-test-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const library = join(dirname(require.resolve('uiohook-napi/package.json')), 'libuiohook');
  const darwin = join(library, 'src/darwin');
  const executable = join(temporary, 'headless-keyboard');
  await exec('clang', [
    '-std=c99', '-D__MACOSX_CORE__', '-DUSE_IOKIT', '-DUSE_APPLICATION_SERVICES', '-DRODECASTER_KEYBOARD_ONLY',
    '-I', join(library, 'include'), '-I', join(library, 'src'), '-I', darwin,
    fileURLToPath(new URL('./native/headless-keyboard.c', import.meta.url)),
    join(library, 'src/logger.c'), join(darwin, 'input_helper.c'),
    join(darwin, 'post_event.c'), join(darwin, 'system_properties.c'),
    '-framework', 'IOKit', '-framework', 'Carbon', '-framework', 'ApplicationServices',
    '-framework', 'CoreFoundation', '-framework', 'AppKit', '-lpthread', '-o', executable,
  ], { timeout: 20000 });
  try {
    const { stdout } = await exec(executable, [], { timeout: 2000 });
    assert.match(stdout, /PASS: three Control\+Option\+M presses and releases delivered/);
    assert.match(stdout, /PASS: plain M has no modifiers after missed modifier releases/);
    assert.match(stdout, /PASS: all modifier combinations follow current event flags/);

    // Replay the real native handler's events through shortcut matching and MIDI
    // encoding. Only the three original presses and two exact matrix matches fire.
    const hook = Object.assign(new EventEmitter(), { start() {}, stop() {} });
    const { device, controller, output, log } = fixture();
    const macros = new GlobalMacros([
      { name: 'mic-toggle', keys: 'Ctrl+Alt+M', action: 'toggle', channel: 1 },
    ], request => controller.handle(request), log, async () => ({ uIOhook: hook, UiohookKey: { M: 50 } }));
    t.after(() => { macros.close(); device.close(); });
    await macros.start();
    for (const line of stdout.split('\n').filter(line => line.startsWith('{'))) {
      const event = JSON.parse(line) as KeyEvent & { type: 'keydown' | 'keyup' };
      hook.emit(event.type, event);
    }
    assert.deepEqual(output.messages, [
      [0xb0, 27, 1], [0xb0, 27, 0], [0xb0, 27, 1], [0xb0, 27, 0], [0xb0, 27, 1],
    ]);
  } catch (error) {
    if ((error as { killed?: boolean }).killed) {
      assert.fail('Native keyboard handler deadlocked after a keydown; subsequent shortcuts cannot be delivered.');
    }
    throw error;
  }
});

test('macOS loads the rebuilt keyboard binary instead of the deadlocking prebuild', {
  skip: process.platform !== 'darwin',
}, async () => {
  const library = await loadNativeKeyboard();
  assert.equal(typeof library.uIOhook.start, 'function');
});
