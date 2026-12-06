import { errorMessage, validChannel, type Config, type Log } from './config.mts';
import type { ShortcutStatus } from './macros.mts';

export type MidiOutput = {
  getPortCount(): number;
  getPortName(index: number): string;
  openPort(index: number): void;
  closePort(): void;
  isPortOpen(): boolean;
  sendMessage(message: number[]): void;
  destroy?(): void;
};

export type ControllerStatus = {
  action: 'status';
  connected: boolean;
  midiOutput: string;
  defaultChannel: number;
  commandedMute: Record<number, boolean | null>;
  reportedMute: 'unknown';
  shortcuts?: ShortcutStatus;
};

export type CommandResult = ControllerStatus | {
  action: 'mute' | 'unmute' | 'toggle';
  message: string;
  channel: number;
  commandedMute: boolean;
  hardwareStateConfirmed: false;
};

export class Controller {
  private output: MidiOutput;
  private connected = false;
  private lastProblem: string | undefined;
  private commanded: Record<number, boolean | null> = this.unknownState();
  private config: Config;
  private log: Log;

  constructor(output: MidiOutput, config: Config, log: Log) {
    this.output = output;
    this.config = config;
    this.log = log;
  }

  private unknownState(): Record<number, boolean | null> {
    return { 1: null, 2: null, 3: null, 4: null };
  }

  private disconnect(reason: string) {
    const wasConnected = this.connected;
    this.connected = false;
    this.commanded = this.unknownState();
    try {
      this.output.closePort();
    } catch (error) {
      this.log('WARN', `Closing MIDI output failed: ${errorMessage(error)}`);
    }
    if (wasConnected || this.lastProblem !== reason) this.log('WARN', reason);
    this.lastProblem = reason;
  }

  refresh() {
    try {
      const matches: number[] = [];
      for (let index = 0; index < this.output.getPortCount(); index++) {
        if (this.output.getPortName(index) === this.config.midiOutput) matches.push(index);
      }
      if (matches.length !== 1) {
        const reason = matches.length === 0
          ? `Waiting for MIDI output "${this.config.midiOutput}". RØDECaster is disconnected.`
          : `Found ${matches.length} MIDI outputs named "${this.config.midiOutput}"; cannot select one safely.`;
        // Avoid repeatedly closing the port while waiting for a device.
        if (this.connected || this.lastProblem !== reason) this.disconnect(reason);
        return;
      }
      if (this.connected && this.output.isPortOpen()) return;
      if (this.connected) this.disconnect('MIDI output closed; reconnecting.');
      this.output.openPort(matches[0]);
      if (!this.output.isPortOpen()) throw new Error('MIDI output did not open.');
      this.connected = true;
      this.commanded = this.unknownState();
      this.lastProblem = undefined;
      this.log('INFO', `Connected to MIDI output "${this.config.midiOutput}". Mute state is unknown.`);
    } catch (error) {
      const reason = `MIDI connection failed: ${errorMessage(error)}. Waiting to retry.`;
      if (this.connected || this.lastProblem !== reason) this.disconnect(reason);
    }
  }

  status(): ControllerStatus {
    return {
      action: 'status',
      connected: this.connected,
      midiOutput: this.config.midiOutput,
      defaultChannel: this.config.defaultChannel,
      commandedMute: { ...this.commanded },
      reportedMute: 'unknown',
    };
  }

  handle(request: unknown): CommandResult {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new Error('Expected a command object.');
    }
    const { action, channel: requestedChannel } = request as Record<string, unknown>;
    if (action !== 'mute' && action !== 'unmute' && action !== 'toggle' && action !== 'status') {
      throw new Error('Unknown action. Use mute, unmute, toggle, or status.');
    }
    if (action === 'status') {
      this.refresh();
      this.log('INFO', 'Status requested.');
      return this.status();
    }
    const channel = requestedChannel === undefined ? this.config.defaultChannel : requestedChannel;
    if (!validChannel(channel)) throw new Error('Channel must be an integer from 1 to 4.');
    this.log('INFO', `Received ${action} command for channel ${channel}.`);
    this.refresh();
    if (!this.connected) throw new Error('RØDECaster is disconnected. Command discarded; it will not be replayed.');
    const muted = action === 'toggle' ? this.commanded[channel] !== true : action === 'mute';
    try {
      this.output.sendMessage([0xb0 + channel - 1, 27, muted ? 1 : 0]);
    } catch (error) {
      this.disconnect(`MIDI send failed: ${errorMessage(error)}`);
      throw new Error('MIDI send failed. Device state is unknown; command will not be replayed.');
    }
    this.commanded[channel] = muted;
    const message = `Channel ${channel}: ${muted ? 'mute' : 'unmute'} requested${action === 'toggle' ? ' by toggle' : ''} (hardware state unconfirmed).`;
    this.log('INFO', message);
    return { action, message, channel, commandedMute: muted, hardwareStateConfirmed: false };
  }

  close() {
    this.connected = false;
    this.commanded = this.unknownState();
    try {
      this.output.closePort();
    } finally {
      this.output.destroy?.();
    }
  }
}
