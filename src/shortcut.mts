export type Modifiers = { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean };
export type Shortcut = { key: string; modifiers: Modifiers; canonical: string };

const MODIFIERS: Record<string, keyof Modifiers> = {
  ctrl: 'ctrlKey', control: 'ctrlKey',
  alt: 'altKey', option: 'altKey',
  shift: 'shiftKey',
  meta: 'metaKey', cmd: 'metaKey', command: 'metaKey', win: 'metaKey', super: 'metaKey',
};
const NAMED_KEYS = [
  'Space', 'Tab', 'Enter', 'Escape', 'Backspace', 'Delete', 'Insert',
  'Home', 'End', 'PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'Semicolon', 'Equal', 'Comma', 'Minus', 'Period', 'Slash', 'Backquote',
  'BracketLeft', 'Backslash', 'BracketRight', 'Quote',
];

export function parseShortcut(value: string): Shortcut {
  const parts = value.split('+').map(part => part.trim());
  if (parts.some(part => !part)) throw new Error('Shortcut contains an empty key.');
  const trigger = parts.pop()!;
  const modifiers: Modifiers = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
  for (const part of parts) {
    const name = part.toLowerCase();
    const modifier = Object.hasOwn(MODIFIERS, name) ? MODIFIERS[name] : undefined;
    if (!modifier) throw new Error(`Unknown modifier "${part}". Put the trigger key last.`);
    if (modifiers[modifier]) throw new Error(`Repeated modifier "${part}".`);
    modifiers[modifier] = true;
  }
  const key = /^[a-z0-9]$/i.test(trigger) || /^F([1-9]|1[0-9]|2[0-4])$/i.test(trigger)
    ? trigger.toUpperCase()
    : NAMED_KEYS.find(key => key.toLowerCase() === trigger.toLowerCase());
  if (!key) throw new Error(`Unsupported trigger key "${trigger}".`);
  if (!Object.values(modifiers).some(Boolean) && !/^F\d+$/.test(key)) {
    throw new Error('Shortcut requires a modifier (Ctrl, Alt, Shift, or Meta), or a function key F1–F24.');
  }
  const names = [
    modifiers.ctrlKey ? 'Ctrl' : '', modifiers.altKey ? 'Alt' : '',
    modifiers.shiftKey ? 'Shift' : '', modifiers.metaKey ? 'Meta' : '', key,
  ];
  return { key, modifiers, canonical: names.filter(Boolean).join('+') };
}
