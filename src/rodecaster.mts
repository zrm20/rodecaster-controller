import { errorMessage, validChannel, type Channel, type Log } from './config.mts';

type MuteState = Record<Channel, boolean | null>;
const controlChange = 0xb0;
const muteCC = 27;

function unknownMute(): MuteState {
  return { 1: null, 2: null, 3: null, 4: null };
}

export type RodeCasterStatus = {
  connected: boolean;
  midiOutput: string;
  midiInput: string;
  midiInputConnected: boolean;
  commandedMute: MuteState;
  trackedMute: MuteState;
  reportedMute: 'unknown';
};

export interface RodeCasterControl {
  /** Check for the configured MIDI ports and reconnect if needed. */
  refresh(): void;
  /** Read the current connection and mute tracking without polling MIDI. */
  status(): RodeCasterStatus;
  /** Close and release the MIDI ports at shutdown. */
  close(): void;

  // Each command checks the connection and returns the mute state it sent.
  // Failed commands throw and are never queued or replayed.
  mute(channel: Channel): boolean;
  unmute(channel: Channel): boolean;
  /** Invert tracked mute state. Unknown state starts with mute. */
  toggleMute(channel: Channel): boolean;
}

type MidiPort = {
  getPortCount(): number;
  getPortName(index: number): string;
  openPort(index: number): void;
  closePort(): void;
  isPortOpen(): boolean;
  destroy?(): void;
};

export type MidiOutput = MidiPort & { sendMessage(message: number[]): void };

type MidiListener = (deltaTime: number, message: number[]) => void;
export type MidiInput = MidiPort & {
  on(event: 'message', listener: MidiListener): void;
  off(event: 'message', listener: MidiListener): void;
};

function matchingPorts(port: MidiPort, name: string): number[] {
  const matches: number[] = [];
  for (let index = 0; index < port.getPortCount(); index++) {
    if (port.getPortName(index) === name) matches.push(index);
  }
  return matches;
}

export class RodeCaster implements RodeCasterControl {
  private readonly output: MidiOutput;
  private readonly input: MidiInput;
  private readonly midiOutput: string;
  private readonly midiInput: string;
  private readonly log: Log;
  private connected = false;
  private inputConnected = false;
  private lastProblem: string | undefined;
  private lastInputProblem: string | undefined;
  private commanded = unknownMute();
  private tracked = unknownMute();
  private readonly pressed = new Set<Channel>();

  constructor(
    output: MidiOutput,
    input: MidiInput,
    midiOutput: string,
    midiInput: string,
    log: Log,
  ) {
    this.output = output;
    this.input = input;
    this.midiOutput = midiOutput;
    this.midiInput = midiInput;
    this.log = log;
    this.input.on('message', this.onMessage);
  }

  refresh(): void {
    this.refreshOutput();
    if (this.connected) this.refreshInput();
  }

  private refreshOutput(): void {
    try {
      const matches = matchingPorts(this.output, this.midiOutput);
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
      this.lastProblem = undefined;
      this.log('INFO', `Connected to MIDI output "${this.midiOutput}". Mute state is unknown.`);
    } catch (error) {
      const reason = `MIDI connection failed: ${errorMessage(error)}. Waiting to retry.`;
      if (this.connected || this.lastProblem !== reason) this.disconnect(reason);
    }
  }

  private refreshInput(): void {
    try {
      const matches = matchingPorts(this.input, this.midiInput);
      if (matches.length !== 1) {
        const reason = matches.length === 0
          ? `Waiting for MIDI input "${this.midiInput}".`
          : `Found ${matches.length} MIDI inputs named "${this.midiInput}"; cannot select one safely.`;
        this.reportInputProblem(reason);
        return;
      }
      if (this.inputConnected && this.input.isPortOpen()) return;
      if (this.inputConnected) this.closeInput();
      this.input.openPort(matches[0]);
      if (!this.input.isPortOpen()) throw new Error('MIDI input did not open.');
      // Physical presses may have been missed while the input was unavailable.
      this.tracked = unknownMute();
      this.inputConnected = true;
      this.lastInputProblem = undefined;
      this.log('INFO', `Listening for physical mute presses on MIDI input "${this.midiInput}".`);
    } catch (error) {
      this.reportInputProblem(`MIDI input failed: ${errorMessage(error)}. Waiting to retry.`);
    }
  }

  private reportInputProblem(reason: string): void {
    if (this.inputConnected || this.lastInputProblem !== reason) {
      this.closeInput();
      this.log('WARN', reason);
    }
    this.lastInputProblem = reason;
  }

  private readonly onMessage: MidiListener = (_deltaTime, message) => {
    if (!this.inputConnected || message.length !== 3) return;
    const [status, controller, value] = message;
    const channel = status - controlChange + 1;
    if (!validChannel(channel) || controller !== muteCC) return;
    // The Duo sends 1 on press and 0 on release for both mute and unmute.
    if (value === 0) this.pressed.delete(channel);
    if (value !== 1 || this.pressed.has(channel)) return;
    this.pressed.add(channel);
    const previous = this.tracked[channel];
    const muted = previous === null ? null : !previous;
    this.tracked[channel] = muted;
    const state = muted === null ? 'unknown' : muted ? 'muted' : 'unmuted';
    this.log('INFO', `Channel ${channel}: physical mute button pressed (tracked state: ${state}).`);
  };

  status(): RodeCasterStatus {
    return {
      connected: this.connected,
      midiOutput: this.midiOutput,
      midiInput: this.midiInput,
      midiInputConnected: this.inputConnected,
      commandedMute: { ...this.commanded },
      trackedMute: { ...this.tracked },
      reportedMute: 'unknown',
    };
  }

  close(): void {
    this.connected = false;
    this.commanded = unknownMute();
    this.tracked = unknownMute();
    try {
      this.input.off('message', this.onMessage);
      this.closeInput();
      this.input.destroy?.();
    } finally {
      try {
        this.output.closePort();
      } finally {
        this.output.destroy?.();
      }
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
    const muted = target === 'toggle' ? this.tracked[channel] !== true : target;
    try {
      this.output.sendMessage([controlChange + channel - 1, muteCC, muted ? 1 : 0]);
    } catch (error) {
      this.disconnect(`MIDI send failed: ${errorMessage(error)}`);
      throw new Error('MIDI send failed. Device state is unknown; command will not be replayed.');
    }
    this.commanded[channel] = muted;
    this.tracked[channel] = muted;
    return muted;
  }

  private closeInput(): void {
    if (this.inputConnected) this.tracked = unknownMute();
    this.inputConnected = false;
    this.pressed.clear();
    try {
      this.input.closePort();
    } catch (error) {
      this.log('WARN', `Closing MIDI input failed: ${errorMessage(error)}`);
    }
  }

  private disconnect(reason: string) {
    const wasConnected = this.connected;
    this.connected = false;
    this.commanded = unknownMute();
    this.tracked = unknownMute();
    if (this.inputConnected) this.closeInput();
    try {
      this.output.closePort();
    } catch (error) {
      this.log('WARN', `Closing MIDI output failed: ${errorMessage(error)}`);
    }
    if (wasConnected || this.lastProblem !== reason) this.log('WARN', reason);
    this.lastProblem = reason;
  }
}
