import { validChannel, type Log } from './config.mts';
import type { ShortcutStatus } from './macros.mts';
import type { RodeCasterControl, RodeCasterStatus } from './rodecaster.mts';

export type ControllerStatus = RodeCasterStatus & {
  action: 'status';
  defaultChannel: number;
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
  private readonly device: RodeCasterControl;
  private readonly defaultChannel: number;
  private readonly log: Log;

  constructor(device: RodeCasterControl, defaultChannel: number, log: Log) {
    this.device = device;
    this.defaultChannel = defaultChannel;
    this.log = log;
  }

  status(): ControllerStatus {
    const { connected, midiOutput, commandedMute, reportedMute } = this.device.status();
    return {
      action: 'status',
      connected,
      midiOutput,
      defaultChannel: this.defaultChannel,
      commandedMute,
      reportedMute,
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
      this.device.refresh();
      this.log('INFO', 'Status requested.');
      return this.status();
    }
    const channel = requestedChannel === undefined ? this.defaultChannel : requestedChannel;
    if (!validChannel(channel)) throw new Error('Channel must be an integer from 1 to 4.');
    this.log('INFO', `Received ${action} command for channel ${channel}.`);
    const muted = action === 'toggle' ? this.device.toggleMute(channel) : this.device[action](channel);
    const message = `Channel ${channel}: ${muted ? 'mute' : 'unmute'} requested${action === 'toggle' ? ' by toggle' : ''} (hardware state unconfirmed).`;
    this.log('INFO', message);
    return { action, message, channel, commandedMute: muted, hardwareStateConfirmed: false };
  }
}
