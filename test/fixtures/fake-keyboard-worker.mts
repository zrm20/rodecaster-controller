// Process-level fixture: simulate matched macros without loading a native hook.
process.on('message', (message: { type: string; bindings?: { name: string }[] }) => {
  if (message.type === 'stop') process.exit(0);
  if (message.type !== 'start') return;
  if (message.bindings?.[0]?.name === 'crash-after-ready') {
    process.send?.({ type: 'status', status: { state: 'active' } }, () => process.exit(1));
    return;
  }
  process.send?.({ type: 'status', status: { state: 'active' } });
  process.send?.({ type: 'activate', name: 'not-configured' });
  for (const binding of message.bindings ?? []) {
    process.send?.({ type: 'activate', name: binding.name, action: 'invalid', channel: 99 });
  }
  process.send?.({ type: 'log', level: 'INFO', message: 'Fixture activations complete.' });
});
process.on('disconnect', () => process.exit(0));
