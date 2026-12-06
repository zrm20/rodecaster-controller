import { parseArgs } from 'node:util';
import { validChannel } from './config.mts';
import type { CommandResult } from './controller.mts';

export type Command = { action: 'mute' | 'unmute' | 'toggle'; channel?: number }
  | { action: 'status' | 'help' };

export function parseCommand(args: string[]): Command {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      channel: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return { action: 'help' };
  const [action] = positionals;
  if (positionals.length !== 1 || !['mute', 'unmute', 'toggle', 'status'].includes(action)) {
    throw new Error('Choose one action: mute, unmute, toggle, or status.');
  }
  if (action === 'status') {
    if (values.channel !== undefined) throw new Error('Status does not accept --channel.');
    return { action };
  }
  const channel = values.channel === undefined ? undefined : Number(values.channel);
  if (values.channel !== undefined && (!/^[1-4]$/.test(values.channel) || !validChannel(channel))) {
    throw new Error('--channel must be an integer from 1 to 4.');
  }
  return { action: action as 'mute' | 'unmute' | 'toggle', channel };
}

export function formatResult(result: CommandResult): string {
  if (result.action !== 'status') return result.message;
  const lines = [
    'Server: running',
    `Device: ${result.connected ? 'connected' : 'disconnected'}`,
    `MIDI output: ${result.midiOutput}`,
    `MIDI input: ${result.midiInput} (${result.midiInputConnected ? 'listening' : 'unavailable'})`,
    `Default channel: ${result.defaultChannel}`,
  ];
  for (const [channel, muted] of Object.entries(result.commandedMute)) {
    lines.push(`Channel ${channel} commanded mute: ${muted === null ? 'unknown' : muted ? 'on' : 'off'}`);
  }
  for (const [channel, muted] of Object.entries(result.trackedMute)) {
    lines.push(`Channel ${channel} tracked mute: ${muted === null ? 'unknown' : muted ? 'on' : 'off'}`);
  }
  lines.push('Device-reported mute state: unknown');
  if (result.shortcuts) {
    lines.push(`Global shortcuts: ${result.shortcuts.state}`);
    if (result.shortcuts.error) lines.push(`Shortcut error: ${result.shortcuts.error}`);
    for (const macro of result.shortcuts.bindings) {
      lines.push(`  ${macro.name}: ${macro.keys} → ${macro.action}, channel ${macro.channel}`);
    }
  }
  return lines.join('\n');
}
