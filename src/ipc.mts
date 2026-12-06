import { createHash } from 'node:crypto';
import { chmod, mkdir, unlink } from 'node:fs/promises';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { errorMessage, projectDirectory, type Log } from './config.mts';
import type { CommandResult } from './controller.mts';

const MAX_BYTES = 4096;
// Status includes all configured bindings and may contain native error details.
const MAX_RESPONSE_BYTES = 1024 * 1024;
const TIMEOUT_MS = 3000;

export function socketPath() {
  const id = createHash('sha256').update(projectDirectory).digest('hex').slice(0, 16);
  if (process.platform === 'win32') return `\\\\.\\pipe\\rodecaster-controller-${id}`;
  return join(tmpdir(), `rodecaster-${process.getuid?.() ?? 'user'}-${id}`, 'server.sock');
}

function code(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code;
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => { server.off('listening', onListening); reject(error); };
    const onListening = () => { server.off('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(path);
  });
}

async function isLive(path: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('Existing server did not respond.')));
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => {
      if (code(error) === 'ECONNREFUSED' || code(error) === 'ENOENT') resolve(false);
      else reject(error);
    });
  });
}

// Each connection carries one newline-delimited JSON request and response.
export async function serve(
  path: string,
  handle: (request: unknown) => CommandResult,
  log: Log,
) {
  const clients = new Set<Socket>();
  const server = createServer(socket => {
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', error => log('WARN', `Command connection failed: ${error.message}`));
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy());
    let buffer = '';
    let bytes = 0;
    let handled = false;
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      if (handled) return;
      buffer += chunk;
      bytes += Buffer.byteLength(chunk);
      if (bytes > MAX_BYTES) {
        handled = true;
        log('WARN', 'Rejected oversized command.');
        socket.end(`${JSON.stringify({ ok: false, error: 'Command is too large.' })}\n`);
        return;
      }
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      handled = true;
      try {
        const result = handle(JSON.parse(buffer.slice(0, end)));
        socket.end(`${JSON.stringify({ ok: true, result })}\n`);
      } catch (error) {
        const message = errorMessage(error);
        log('ERROR', `Command failed: ${message}`);
        socket.end(`${JSON.stringify({ ok: false, error: message })}\n`);
      }
    });
  });

  if (process.platform !== 'win32') {
    const directory = dirname(path);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
  }
  try {
    await listen(server, path);
  } catch (error) {
    if (code(error) !== 'EADDRINUSE') throw error;
    if (await isLive(path)) throw new Error('Server is already running for this project.');
    if (process.platform === 'win32') throw error;
    // A terminated process can leave a Unix socket behind.
    await unlink(path).catch(error => { if (code(error) !== 'ENOENT') throw error; });
    await listen(server, path);
  }
  if (process.platform !== 'win32') await chmod(path, 0o600);
  server.on('error', error => log('ERROR', `Local command server failed: ${error.message}`));

  return {
    close: () => new Promise<void>((resolve, reject) => {
      for (const client of clients) client.destroy();
      server.close(error => error ? reject(error) : resolve());
    }),
  };
}

export type Response = { ok: true; result: CommandResult } | { ok: false; error: string };

export async function sendRequest(path: string, request: unknown): Promise<Response> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('Server request timed out.')));
    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on('data', chunk => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > MAX_RESPONSE_BYTES) {
        socket.destroy(new Error('Server response is too large.'));
        return;
      }
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try {
        const response = JSON.parse(buffer.slice(0, end));
        if (typeof response?.ok !== 'boolean') throw new Error('Invalid server response.');
        resolve(response);
        socket.destroy();
      } catch (error) {
        socket.destroy(new Error(`Invalid server response: ${errorMessage(error)}`));
      }
    });
    socket.on('error', error => {
      if (code(error) === 'ENOENT' || code(error) === 'ECONNREFUSED') {
        reject(new Error('Server is not running. Start it with npm start.'));
      } else reject(error);
    });
    socket.on('close', () => reject(new Error('Server closed before returning a response.')));
  });
}
