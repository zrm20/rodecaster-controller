import midi from '@julusian/midi';
import { errorMessage, loadConfig } from './config.mts';
import { Controller } from './controller.mts';
import { serve, socketPath } from './ipc.mts';
import { createTerminal } from './terminal.mts';
import { MacroProcess } from './macro-process.mts';
import { RodeCaster, type RodeCasterControl } from './rodecaster.mts';

const terminal = createTerminal();
const log = terminal.log;

async function main() {
  const config = await loadConfig();
  let controller: Controller | undefined;
  let macros: MacroProcess | undefined;
  const execute = (request: unknown) => {
    if (!controller) throw new Error('Server is starting. Try again shortly.');
    const result = controller.handle(request);
    if (result.action === 'status') result.shortcuts = macros?.status();
    return result;
  };
  const server = await serve(socketPath(), execute, log);

  let device: RodeCasterControl;
  try {
    device = new RodeCaster(
      new midi.Output(), new midi.Input(), config.midiOutput, config.midiInput ?? config.midiOutput, log,
    );
    controller = new Controller(device, config.defaultChannel, log);
  } catch (error) {
    await server.close();
    throw error;
  }
  const timer = setInterval(() => device.refresh(), 1000);
  macros = new MacroProcess(config.macros ?? [], execute, log);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    terminal.close();
    log('INFO', 'Stopping server.');
    clearInterval(timer);
    try {
      await macros?.close();
      try {
        await server.close();
      } finally {
        device.close();
      }
      log('INFO', 'Server stopped.');
    } catch (error) {
      log('ERROR', `Shutdown failed: ${errorMessage(error)}`);
      process.exitCode = 1;
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  terminal.start(execute, () => { void stop(); }, () => controller!.status());
  log('INFO', `Server started. Default channel: ${config.defaultChannel}. Press Ctrl+C to stop.`);
  device.refresh();
  await macros.start();
}

main().catch(error => {
  log('ERROR', errorMessage(error));
  process.exitCode = 1;
});
