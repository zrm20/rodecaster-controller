import { GlobalMacros } from './macros.mts';
import type { Macro } from './config.mts';

let macros: GlobalMacros | undefined;
let stopping = false;
function send(message: unknown) {
  if (process.connected) process.send?.(message, () => {});
}
function stop() {
  if (stopping) return;
  stopping = true;
  macros?.close();
  process.exit(0);
}

process.on('disconnect', stop);
process.on('SIGTERM', stop);
process.on('message', async (value: { type: string; bindings?: Macro[] }) => {
  if (value.type === 'stop') return stop();
  if (value.type !== 'start' || macros || stopping) return;
  macros = new GlobalMacros(value.bindings ?? [], (_request, macro) => {
    // Send only the matched macro name; ordinary keyboard events stay in this process.
    send({ type: 'activate', name: macro.name });
  }, (level, message) => send({ type: 'log', level, message }));
  await macros.start();
  send({ type: 'status', status: macros.status() });
  if (macros.status().state !== 'active') stop();
});
