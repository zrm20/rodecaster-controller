import { errorMessage } from './config.mts';
import { formatResult, parseCommand } from './commands.mts';
import { sendRequest, socketPath } from './ipc.mts';

async function main() {
  const request = parseCommand(process.argv.slice(2));
  if (request.action === 'help') {
    console.log('npm run mute|unmute|toggle [-- --channel 1..4]\nnpm run status\nRequires the server to be running (npm start).');
    return;
  }
  const response = await sendRequest(socketPath(), request);
  if (!response.ok) throw new Error(response.error);
  console.log(formatResult(response.result));
}

main().catch(error => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
