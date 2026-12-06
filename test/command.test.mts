import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';

const exec = promisify(execFile);
const script = new URL('../src/command.mts', import.meta.url);

test('command scripts reject invalid channels and unsupported options before contacting the server', async () => {
  for (const args of [
    ['mute', '--channel', '0'],
    ['mute', '--channel', '5'],
    ['mute', '--channel', '1.5'],
    ['mute', '--channel', ''],
    ['mute', '--channel', '0x1'],
    ['status', '--channel', '1'],
    ['mute', '--unknown'],
  ]) {
    await assert.rejects(exec(process.execPath, [script.pathname, ...args]), error => {
      const failure = error as Error & { code: number; stderr: string };
      assert.equal(failure.code, 1);
      assert.doesNotMatch(failure.stderr, /Server is not running/);
      assert.ok(failure.stderr.trim());
      return true;
    });
  }
});

test('help is available without a running server', async () => {
  const { stdout } = await exec(process.execPath, [script.pathname, 'mute', '--help']);
  assert.match(stdout, /npm run mute\|unmute/);
});
