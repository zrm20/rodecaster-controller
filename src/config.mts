import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseShortcut } from './shortcut.mts';

export const projectDirectory = fileURLToPath(new URL('../', import.meta.url));

export type Channel = 1 | 2 | 3 | 4;
export type MuteAction = 'mute' | 'unmute' | 'toggle';
export type Macro = { name: string; keys: string; action: MuteAction; channel: number };
export type Config = { defaultChannel: number; midiOutput: string; midiInput?: string; macros?: Macro[] };
export type Log = (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function validChannel(value: unknown): value is Channel {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 4;
}

export function parseConfig(value: unknown): Config {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a configuration object.');
  const config = value as Record<string, unknown>;
  if (!validChannel(config.defaultChannel)) throw new Error('defaultChannel must be an integer from 1 to 4.');
  if (typeof config.midiOutput !== 'string' || !config.midiOutput.trim()) {
    throw new Error('midiOutput must be an exact MIDI output name.');
  }
  if (config.midiInput !== undefined && (typeof config.midiInput !== 'string' || !config.midiInput.trim())) {
    throw new Error('midiInput must be an exact MIDI input name.');
  }
  const configuredMacros = config.macros === undefined ? [] : config.macros;
  if (!Array.isArray(configuredMacros)) throw new Error('macros must be an array.');
  const names = new Set<string>();
  const shortcuts = new Set<string>();
  const macros = configuredMacros.map((value: unknown, index: number): Macro => {
    const prefix = `macros[${index}]`;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${prefix} must be an object.`);
    const macro = value as Record<string, unknown>;
    if (typeof macro.name !== 'string' || !macro.name.trim()) throw new Error(`${prefix}.name must be nonempty.`);
    const name = macro.name.trim();
    if (names.has(name)) throw new Error(`Duplicate macro name "${name}".`);
    if (typeof macro.keys !== 'string' || !macro.keys.trim()) throw new Error(`${prefix}.keys must be a shortcut.`);
    let shortcut: string;
    try { shortcut = parseShortcut(macro.keys).canonical; }
    catch (error) { throw new Error(`${prefix}.keys: ${errorMessage(error)}`); }
    if (shortcuts.has(shortcut)) throw new Error(`Duplicate shortcut "${shortcut}".`);
    if (macro.action !== 'mute' && macro.action !== 'unmute' && macro.action !== 'toggle') {
      throw new Error(`${prefix}.action must be mute, unmute, or toggle.`);
    }
    const channel = macro.channel === undefined ? config.defaultChannel : macro.channel;
    if (!validChannel(channel)) throw new Error(`${prefix}.channel must be an integer from 1 to 4.`);
    names.add(name);
    shortcuts.add(shortcut);
    return { name, keys: macro.keys.trim(), action: macro.action, channel };
  });
  return { defaultChannel: config.defaultChannel, midiOutput: config.midiOutput, midiInput: config.midiInput, macros };
}

export async function loadConfig(): Promise<Config> {
  const path = new URL('../rodecaster.config.json', import.meta.url);
  try {
    return parseConfig(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    throw new Error(`Cannot load rodecaster.config.json: ${errorMessage(error)}`);
  }
}
