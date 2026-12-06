// Reproduce a native startup failure that exits rather than throwing to JS.
process.stderr.write('Accessibility API is disabled!\n');
process.exit(1);
