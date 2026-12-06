import { EventEmitter } from 'node:events';
import type { Log } from '../src/config.mts';
import { Controller } from '../src/controller.mts';
import { RodeCaster, type MidiInput, type MidiOutput } from '../src/rodecaster.mts';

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

export class FakeInput extends EventEmitter<{ message: [number, number[]] }> implements MidiInput {
  ports = ['RODECaster Duo'];
  open = false;
  failOpen = false;
  getPortCount() { return this.ports.length; }
  getPortName(index: number) { return this.ports[index]; }
  isPortOpen() { return this.open; }
  openPort(_index: number) {
    if (this.failOpen) throw new Error('Unable to open input');
    this.open = true;
  }
  closePort() { this.open = false; }
  receive(message: number[]) { this.emit('message', 0, message); }
}

export function fixture() {
  const output = new FakeOutput();
  const input = new FakeInput();
  const logs: string[] = [];
  const log: Log = (level, message) => logs.push(`${level} ${message}`);
  const device = new RodeCaster(output, input, 'RODECaster Duo', 'RODECaster Duo', log);
  const controller = new Controller(device, 1, log);
  return { output, input, device, controller, logs, log };
}
