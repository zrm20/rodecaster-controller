import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

export async function loadNativeKeyboard() {
  if (process.platform === 'darwin') {
    try {
      const directory = dirname(require.resolve('uiohook-napi/package.json'));
      const expected = join(directory, 'build/Release/uiohook_napi.node');
      const actual = require('node-gyp-build').path(directory);
      const stamp = JSON.parse(await readFile(join(directory, 'build/rodecaster-keyboard-fix.json'), 'utf8'));
      const sha256 = createHash('sha256').update(await readFile(actual)).digest('hex');
      if (actual !== expected || stamp.version !== 1 || stamp.arch !== process.arch || stamp.sha256 !== sha256) {
        throw new Error('Missing or outdated build.');
      }
    } catch {
      throw new Error('The macOS keyboard fix is not built. Run npm install, then restart the server.');
    }
  }
  return import('uiohook-napi');
}
