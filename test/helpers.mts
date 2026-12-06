import type { Log } from '../src/config.mts';
import { Controller } from '../src/controller.mts';
import { RodeCaster, type MidiOutput } from '../src/rodecaster.mts';

export class FakeOutput implements MidiOutput {
  ports = ['RODECaster Duo'];
  open = false;
  messages: number[][] = [];
  failSend = false;
  failOpen = false;
  getPortCount() { return this.ports.length; }
  getPortName(index: number) { return this.ports[index]; }
  isPortOpen() { return this.open; }
  openPort(_index: number) {
    if (this.failOpen) throw new Error('Unable to open output');
    this.open = true;
  }
  closePort() { this.open = false; }
  sendMessage(message: number[]) {
    if (this.failSend) throw new Error('Device disappeared');
    this.messages.push(message);
  }
}

export function fixture() {
  const output = new FakeOutput();
  const logs: string[] = [];
  const log: Log = (level, message) => logs.push(`${level} ${message}`);
  const device = new RodeCaster(output, 'RODECaster Duo', log);
  const controller = new Controller(device, 1, log);
  return { output, device, controller, logs, log };
}
