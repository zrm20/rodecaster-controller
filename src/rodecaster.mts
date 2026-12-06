import { errorMessage, type Channel, type Log } from './config.mts';

export type RodeCasterStatus = {
  connected: boolean;
  midiOutput: string;
  commandedMute: Record<Channel, boolean | null>;
  reportedMute: 'unknown';
};

export interface RodeCasterControl {
  /** Check for the configured MIDI output and reconnect if needed. */
  refresh(): void;
  /** Read the current connection and mute tracking without polling MIDI. */
  status(): RodeCasterStatus;
  /** Close and release the MIDI output at shutdown. */
  close(): void;

  // Each command checks the connection and returns the mute state it sent.
  // Failed commands throw and are never queued or replayed.
  mute(channel: Channel): boolean;
  unmute(channel: Channel): boolean;
  /** Invert the last commanded mute state. Unknown state starts with mute. */
  toggleMute(channel: Channel): boolean;
}

export type MidiOutput = {
  getPortCount(): number;
  getPortName(index: number): string;
  openPort(index: number): void;
  closePort(): void;
  isPortOpen(): boolean;
  sendMessage(message: number[]): void;
  destroy?(): void;
};

export class RodeCaster implements RodeCasterControl {
  private readonly output: MidiOutput;
  private readonly midiOutput: string;
  private readonly log: Log;
  private connected = false;
  private lastProblem: string | undefined;
  private commanded = this.unknownState();

  constructor(output: MidiOutput, midiOutput: string, log: Log) {
    this.output = output;
    this.midiOutput = midiOutput;
    this.log = log;
  }

  refresh(): void {
    try {
      const matches: number[] = [];
      for (let index = 0; index < this.output.getPortCount(); index++) {
        if (this.output.getPortName(index) === this.midiOutput) matches.push(index);
      }
      if (matches.length !== 1) {
        const reason = matches.length === 0
          ? `Waiting for MIDI output "${this.midiOutput}". RØDECaster is disconnected.`
          : `Found ${matches.length} MIDI outputs named "${this.midiOutput}"; cannot select one safely.`;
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
      this.log('INFO', `Connected to MIDI output "${this.midiOutput}". Mute state is unknown.`);
    } catch (error) {
      const reason = `MIDI connection failed: ${errorMessage(error)}. Waiting to retry.`;
      if (this.connected || this.lastProblem !== reason) this.disconnect(reason);
    }
  }

  status(): RodeCasterStatus {
    return {
      connected: this.connected,
      midiOutput: this.midiOutput,
      commandedMute: { ...this.commanded },
      reportedMute: 'unknown',
    };
  }

  close(): void {
    this.connected = false;
    this.commanded = this.unknownState();
    try {
      this.output.closePort();
    } finally {
      this.output.destroy?.();
    }
  }

  mute(channel: Channel): boolean {
    return this.setMute(channel, true);
  }

  unmute(channel: Channel): boolean {
    return this.setMute(channel, false);
  }

  toggleMute(channel: Channel): boolean {
    return this.setMute(channel, 'toggle');
  }

  private setMute(channel: Channel, target: boolean | 'toggle'): boolean {
    this.refresh();
    if (!this.connected) throw new Error('RØDECaster is disconnected. Command discarded; it will not be replayed.');
    const muted = target === 'toggle' ? this.commanded[channel] !== true : target;
    try {
      this.output.sendMessage([0xb0 + channel - 1, 27, muted ? 1 : 0]);
    } catch (error) {
      this.disconnect(`MIDI send failed: ${errorMessage(error)}`);
      throw new Error('MIDI send failed. Device state is unknown; command will not be replayed.');
    }
    this.commanded[channel] = muted;
    return muted;
  }

  private unknownState(): RodeCasterStatus['commandedMute'] {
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
}
