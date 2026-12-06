import { createHash } from 'node:crypto';
import { access, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);

function replaceOnce(source, before, after) {
  if (source.includes(after)) return source;
  if (source.split(before).length !== 2) throw new Error('Keyboard source changed; the macOS fix needs review.');
  return source.replace(before, after);
}

async function main() {
  if (process.platform !== 'darwin') return;
  const directory = dirname(require.resolve('uiohook-napi/package.json'));
  const metadata = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  if (metadata.version !== '1.5.5') throw new Error('Review the macOS keyboard fix before changing uiohook-napi versions.');
  const hookPath = join(directory, 'libuiohook/src/darwin/input_hook.c');
  const bindingPath = join(directory, 'binding.gyp');
  let hook = await readFile(hookPath, 'utf8');
  let binding = await readFile(bindingPath, 'utf8');

  // Upstream issue: https://github.com/SnosMe/uiohook-napi/issues/23
  // This app consumes keydown/keyup only. Skipping key-typed Unicode lookup
  // avoids dispatch_sync to a Cocoa main queue that headless Node never pumps.
  // Modifier-change notifications can be missed (or leave stale left/right
  // state). Each key event carries the current aggregate flags; use those for
  // shortcut matching instead of trusting the cached keyboard modifier mask.
  hook = replaceOnce(hook,
    'static inline void process_key_pressed(uint64_t timestamp, CGEventRef event_ref) {',
    `static inline uint16_t keyboard_modifiers(CGEventRef event_ref) {
    CGEventFlags flags = CGEventGetFlags(event_ref);
    uint16_t mask = get_modifiers() & ~(MASK_CTRL | MASK_ALT | MASK_SHIFT | MASK_META);
    if (flags & kCGEventFlagMaskControl) mask |= MASK_CTRL_L;
    if (flags & kCGEventFlagMaskAlternate) mask |= MASK_ALT_L;
    if (flags & kCGEventFlagMaskShift) mask |= MASK_SHIFT_L;
    if (flags & kCGEventFlagMaskCommand) mask |= MASK_META_L;
    return mask;
}

static inline void process_key_pressed(uint64_t timestamp, CGEventRef event_ref) {`);
  for (const type of ['PRESSED', 'RELEASED']) {
    hook = replaceOnce(hook,
      `event.type = EVENT_KEY_${type};\n    event.mask = get_modifiers();`,
      `event.type = EVENT_KEY_${type};\n    event.mask = keyboard_modifiers(event_ref);`);
  }
  const begin = hook.indexOf('static inline void process_key_pressed(');
  const end = hook.indexOf('static inline void process_key_released(', begin);
  if (begin < 0 || end < 0) throw new Error('Cannot locate the macOS key handler.');
  const pressed = replaceOnce(hook.slice(begin, end),
    '    // Fire key pressed event.\n    dispatch_event(&event);',
    `    // Fire key pressed event.
    dispatch_event(&event);

#ifdef RODECASTER_KEYBOARD_ONLY
    // RODECaster uses physical key events; character lookup can deadlock Node.
    return;
#endif`);
  hook = hook.slice(0, begin) + pressed + hook.slice(end);
  hook = replaceOnce(hook,
    'if (type == (CGEventType) kCGEventTapDisabledByTimeout) {',
    'if (type == (CGEventType) kCGEventTapDisabledByTimeout || type == (CGEventType) kCGEventTapDisabledByUserInput) {');

  // System/media-key ObjC lookup also dispatches to Cocoa's main queue.
  // libuiohook already has a non-ObjC fallback for these events.
  binding = replaceOnce(binding,
    '"__MACOSX_CORE__","USE_IOKIT","USE_APPLICATION_SERVICES","USE_OBJC"',
    '"__MACOSX_CORE__","USE_IOKIT","USE_APPLICATION_SERVICES","RODECASTER_KEYBOARD_ONLY"');
  await writeFile(hookPath, hook);
  await writeFile(bindingPath, binding);

  // Official Node macOS installs include the C Node-API headers. Compiling this
  // C-only addon directly avoids downloading headers or requiring Python/gyp.
  const nodePrefix = dirname(dirname(await realpath(process.execPath)));
  const headers = process.env.NODE_INCLUDE_DIR ?? join(nodePrefix, 'include/node');
  try { await access(join(headers, 'node_api.h')); }
  catch { throw new Error(`Node headers not found at ${headers}. Set NODE_INCLUDE_DIR to Node's include/node directory.`); }
  const architecture = { arm64: 'arm64', x64: 'x86_64' }[process.arch];
  if (!architecture) throw new Error(`Unsupported macOS Node architecture: ${process.arch}`);
  const release = join(directory, 'build/Release');
  await mkdir(release, { recursive: true });
  const binary = join(release, 'uiohook_napi.node');
  const temporaryBinary = join(release, 'uiohook_napi.node.tmp');
  const library = join(directory, 'libuiohook');
  const darwin = join(library, 'src/darwin');
  console.log('Building the macOS keyboard listener with the headless event-handling fix…');
  const build = spawnSync('clang', [
    '-bundle', '-undefined', 'dynamic_lookup', '-arch', architecture, '-std=c99',
    '-DNAPI_VERSION=8', '-DNODE_GYP_MODULE_NAME=uiohook_napi', '-DBUILDING_NODE_EXTENSION',
    '-D__MACOSX_CORE__', '-DUSE_IOKIT', '-DUSE_APPLICATION_SERVICES', '-DRODECASTER_KEYBOARD_ONLY',
    '-Wno-deprecated-declarations',
    '-I', headers, '-I', join(directory, 'src/lib'),
    '-I', join(library, 'include'), '-I', join(library, 'src'), '-I', darwin,
    ...['addon.c', 'napi_helpers.c', 'uiohook_worker.c'].map(file => join(directory, 'src/lib', file)),
    join(library, 'src/logger.c'), ...['input_hook.c', 'input_helper.c', 'post_event.c', 'system_properties.c'].map(file => join(darwin, file)),
    '-framework', 'IOKit', '-framework', 'Carbon', '-framework', 'ApplicationServices',
    '-framework', 'CoreFoundation', '-framework', 'AppKit', '-lpthread', '-o', temporaryBinary,
  ], { stdio: 'inherit' });
  if (build.error) throw build.error;
  if (build.status !== 0) throw new Error('Keyboard build failed. macOS requires Xcode Command Line Tools and Node C headers.');
  await rename(temporaryBinary, binary);
  await writeFile(join(directory, 'build/rodecaster-keyboard-fix.json'), JSON.stringify({
    version: 2, arch: process.arch,
    sha256: createHash('sha256').update(await readFile(binary)).digest('hex'),
  }));
  console.log('macOS keyboard listener ready.');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
