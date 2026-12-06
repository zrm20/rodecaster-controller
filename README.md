# RØDECaster Controller

A personal TypeScript/Node.js terminal tool for controlling a RØDE RØDECaster Duo through MIDI on macOS and Windows.

## Status

The server provides an interactive command prompt, mute/unmute/toggle actions, configurable global keyboard macros, status, and a timestamped terminal event log. Bounded MIDI probes document hardware validation.

The stack is TypeScript on Node.js with `@julusian/midi` and `uiohook-napi` for global keyboard monitoring. Node **24.12.0 or later** is required; TypeScript runs directly without a build step. A self-contained executable is not required initially. Compatibility beyond the current arm64 Mac and actual-machine shortcut behavior still need validation.

## Intended experience

- Run named RØDECaster actions through local npm scripts from the project directory.
- Bind global keyboard shortcuts through the tool's own resident listener.
- Keep shortcuts active regardless of which application is focused, subject to operating-system permissions and input restrictions.
- Activate a macro once per physical shortcut press, without repeating while keys are held.
- Allow shortcut combinations to reach the focused application; the owner chooses dedicated combinations that avoid conflicts.
- Use incoming MIDI for feedback without treating requested state as confirmed device state.

The server must be running for manual actions and global shortcuts to work. No external shortcut utility or globally installed command is required.

## Running the server

Install dependencies and start the foreground server from the project directory:

```sh
npm install
npm start
```

On macOS, `npm install` builds the keyboard listener with a fix for headless Node processes. This requires Xcode Command Line Tools (`xcode-select --install`) and the C headers included with standard Node macOS installations. If Node is installed without headers, set `NODE_INCLUDE_DIR` to its `include/node` directory. Windows continues to use the packaged keyboard binary.

The server loads `rodecaster.config.json`, connects to the Duo's MIDI output, and starts the configured global shortcuts. If the device is absent, it waits and checks every second. Startup and reconnection send no MIDI commands. Only one server can run for this project at a time.

Type commands directly at the `rodecaster>` prompt in that same terminal, pressing Enter after each command:

```text
mute
unmute
toggle
status
mute --channel 2
help
```

Commands use the configured default channel unless you provide `--channel`. The prompt supports line editing and session history with the arrow keys. Event logs appear above the prompt without discarding the command you are typing. Invalid commands display an error and leave the server running. Type `exit` or `quit`, or press Ctrl+C or Ctrl+D, to stop the server and close its MIDI connection and global keyboard listener.

The server terminal displays timestamped events for startup, connections, disconnections, received commands, successful sends, failures, status requests, and shutdown. For example:

```text
2026-12-06T19:23:21.007Z INFO  Server started. Default channel: 1. Press Ctrl+C to stop.
2026-12-06T19:23:21.014Z INFO  Connected to MIDI output "RODECaster Duo". Mute state is unknown.
```

The npm scripts also remain available for requesting actions or inspecting status from another terminal or automation:

```sh
npm run mute
npm run unmute
npm run toggle
npm run status

# Override the configured default channel
npm run mute -- --channel 2
```

Action scripts send requests to the running server. The server owns the MIDI connection and per-channel mute tracking shared by macros, prompt commands, and npm scripts. Scripts do not start the server automatically. If the server is stopped, they report that it must be started with `npm start`. If the server is running but the Duo is disconnected, actions fail without queueing or advancing mute tracking. Status distinguishes commanded mute state from device-reported state and shows the global listener state and configured bindings.

Commands return exit code 0 on success and 1 on failure. A successful action means the MIDI send returned successfully; it is not confirmation of the hardware's mute state. `mute` sends CC 27 value 1 and `unmute` sends value 0. The optional `--channel` accepts 1–4; only channel 1 has been hardware-validated. Incoming physical-button events are not monitored in this stage.

Commands communicate through a local Unix socket on macOS or a named pipe on Windows; no TCP port is opened. On macOS, the socket is in a private temporary directory and accessible only to your user. Requests are processed in arrival order. Windows behavior remains unverified.

Edit `rodecaster.config.json` to select the default channel and exact MIDI output name. Configuration is loaded at startup; changes require a restart:

```json
{
  "defaultChannel": 1,
  "midiOutput": "RODECaster Duo",
  "macros": [
    {
      "name": "mic-toggle",
      "keys": "Ctrl+Alt+M",
      "action": "toggle",
      "channel": 1
    }
  ]
}
```

## Global keyboard macros

The default binding is **Ctrl+Alt+M** (Control+Option+M on macOS) to toggle channel 1. Keep the server running, then use the shortcut while another application is focused. Each activation and its result appear in the server's event log. `status` shows whether the listener is active, unavailable, or disabled.

Each macro binds a unique `name` and `keys` combination to one action (`mute`, `unmute`, or `toggle`). `channel` defaults to `defaultChannel` if omitted. Add separate bindings with `mute` and `unmute` actions if you want dedicated shortcuts. Set `"macros": []` (or omit it) to disable keyboard monitoring. Restart the server after editing configuration. Invalid bindings and duplicate names or equivalent shortcuts are rejected at startup.

Shortcut syntax is modifiers separated by `+`, followed by one trigger key. Names are case-insensitive. Supported modifiers are `Ctrl`/`Control`, `Alt`/`Option`, `Shift`, and `Meta`/`Cmd`/`Command`/`Win`/`Super`. Either side of a modifier works. Modifier order does not matter, but the trigger key must be last. Extra held modifiers prevent a match.

Trigger keys include letters A–Z, digits 0–9, F1–F24, `Space`, `Tab`, `Enter`, `Escape`, `Backspace`, `Delete`, `Insert`, `Home`, `End`, `PageUp`, `PageDown`, `ArrowLeft`, `ArrowRight`, `ArrowUp`, and `ArrowDown`. Punctuation uses named keys such as `Minus`, `Equal`, `Comma`, `Period`, `Slash`, `Backquote`, `BracketLeft`, `BracketRight`, `Backslash`, `Semicolon`, or `Quote`. Function keys may be bound alone; other keys require at least one modifier. Shortcuts follow the hook library's key codes; additional keyboard layouts remain unverified.

Press the modifiers before the trigger key. A fresh trigger-key press activates the macro once; holding it or releasing/repressing modifiers while it stays down does not repeat. Releasing the trigger rearms it. Releasing keys never reverses the requested action. Shortcuts also reach the focused application; choose combinations that avoid your other applications' commands. The listener cannot detect ownership conflicts with other applications.

Start the server with shortcut keys released. The hook does not report whether the first observed keydown was already being held at startup, and missed trigger-key releases during sleep, permission changes, or restricted input cannot be reconstructed. Release the shortcut keys before pressing again; restart with keys released if needed. Presses while disconnected are discarded, including when the keys remain held through reconnection.

Toggle uses the last commanded state for that channel. Unknown state starts with a mute request; subsequent activations alternate. Explicit mute/unmute commands update the same tracking. Restart or reconnect resets tracking. Physical Duo button presses and changes from other applications are not synchronized in this implementation; use explicit `mute` or `unmute` to establish a fresh starting point.

### macOS keyboard permissions

If the listener cannot start, the event log reports the error and manual commands remain available. The native hook runs in a child process so its failure or exit cannot terminate the MIDI server. Only matched macro names and listener diagnostics are sent back; ordinary keystrokes are not logged or sent to the server. In **System Settings → Privacy & Security → Accessibility**, enable the terminal application or Node identity used to launch the server, then restart it. The permission identity depends on the launch path; grant the identity macOS presents. Do not assume Input Monitoring alone is sufficient for this native backend. See the [keyboard research and primary references](docs/research/node-terminal-feasibility.md#macos-consent-and-visibility).

Secure Keyboard Entry, protected input, and OS session restrictions can prevent global shortcuts from being observed. The listener reports successful installation, which does not guarantee visibility in every application. Granting or revoking permissions, sleep/wake, and Windows behavior still need actual-machine checks.

### macOS native keyboard fix

Stock `uiohook-napi` 1.5.5 can deadlock after its first keydown in a headless Node process while resolving a Unicode character on Cocoa's main queue. A sample of the failed listener confirmed this exact blocked call; the symptom was `status` reporting an active listener while Control+Option+M produced no activation. See [upstream issue #23](https://github.com/SnosMe/uiohook-napi/issues/23).

`scripts/prepare-keyboard.mjs` applies a version-checked, repeatable patch during installation and builds a local Node-API addon. This application only uses physical keydown/keyup events, so the patch skips unused key-typed character lookup. It also selects libuiohook's existing non-ObjC system-key path and rearms taps disabled by timeout or user input. The loader checks the rebuilt binary's path, architecture, and checksum so a missing build cannot silently fall back to the affected prebuild. Run `npm install` and restart the server if the loader reports a missing build.

The patch also reads Control, Option, Shift, and Command from each native key event's current flags. The library's cached modifier state can remain stuck after missed modifier releases, causing plain M to arrive as Control+Option+M. Current event flags prevent those accidental activations while preserving exact modifier matching. The loader rejects builds from before this fix.

## Development checks

```sh
npm test
npm run typecheck
```

Tests use fake MIDI and keyboard inputs and temporary local command sockets; they never send MIDI to the Duo or install a global hook. They cover mute/unmute/toggle encoding, shared tracking, key repeat and modifier ordering, rapid presses, disconnected actions, reconnect resets, failed sends, permission failures, config validation, duplicate servers, and the prompt. On macOS, a C regression harness also runs the real native key handler off the main thread and checks repeated Control+Option+M presses, plain M after missed modifier releases, and every aggregate modifier combination against empty and stale caches. It creates in-memory events without posting keyboard input; its output is replayed through macro matching and fake MIDI to verify only exact shortcuts toggle mute. A separate check verifies that the rebuilt addon loads. Socket tests require an environment that permits local socket connections. Shortcut behavior across focused applications, long holds, permission changes, sleep/wake, and unplug/replug still need manual verification on each intended computer.

On the current Mac, an initial native startup reported `Accessibility API is disabled!` and exited before the JavaScript failure handler returned. Later isolated startup checks succeeded. The final server was verified to connect to the Duo, report an active native listener and its binding through `status`, and stop cleanly. A process-level regression test simulates the abrupt native startup exit and confirms manual MIDI commands remain usable afterward, without changing system permissions or sending hardware commands.

## First-release action scope

- Channel mute controls: Toggle mute, Mute, and Unmute.
- Trigger a specific SMART pad in a configured bank, leaving that bank selected.
- Select a pad bank.

The primary use case is muting the microphone used for dictation without leaving the focused application. Each macro binds one global shortcut to one logical action. Arbitrary action sequences and hold-to-activate bindings are outside scope.

Incoming MIDI supports device feedback; using Duo controls to trigger computer automation is outside this release. Listen, recording, channel-button, rotary-button, and pad-color actions are also outside scope.

Mute tracking remains distinct from device-reported state and belongs to the running server. An explicit mute or unmute updates the tracking used by the next toggle on that channel. Tracking resets to unknown on server restart or device reconnection; the first toggle then requests mute. Disconnected actions must not be queued for replay.

## Hardware validation

On the current arm64 Mac, Node 24.12.0 loaded the MIDI dependency and enumerated the Duo's input/output endpoints. With owner-reported firmware **1.7.6**, owner-assisted tests confirmed:

- Channel 1 CC 27 value 1 mutes; repeating it leaves the channel muted.
- Channel 1 CC 27 value 0 unmutes.
- Channel 1 mute silences the actual dictation input.
- Physical mute and unmute presses emit the same value `1 → 0` sequence.
- Computer-originated commands produced no incoming feedback during the capture windows.

See the [observations and raw captures](docs/probes/duo-midi/observations.md) for evidence and remaining checks. Other channels, pad/bank commands, reconnect behavior, repeated mute-off, and Windows behavior remain unverified. No probe is currently running.

## Remaining decisions

- Supported Node/OS versions and native dependency compatibility.
- Dependency setup, updates, and optional launch at login.
- Actual-machine keyboard permissions, shortcut behavior, and recovery validation.
- Acceptance checks and platform coverage.

## Reference

- [MIDI catalog and behavior requirements](docs/midi-reference.md)
- [Node MIDI and keyboard research](docs/research/node-terminal-feasibility.md)
- [Domain glossary](CONTEXT.md)
