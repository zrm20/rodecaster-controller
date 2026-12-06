# RØDECaster Duo MIDI reference

Published-catalog research date: November 29, 2026. Initial channel 1 hardware observations were added December 6, 2026; untested commands remain documentation-only.

## Initial hardware observations

On the owner's Duo running owner-reported firmware **1.7.6**, channel 1 CC 27 value 1 muted an unmuted channel and left an already-muted channel muted when repeated. Value 0 unmuted the muted channel. The owner observed those states directly and confirmed channel 1 mute silences the actual dictation input. Repeated mute-off, reconnect behavior, other channels, other actions, and compatibility with other firmware versions remain unverified.

Physical mute and unmute presses each emitted the identical value `1 → 0` sequence. Computer-originated mute commands produced no incoming messages during the captured windows. Do not interpret these physical-button messages as explicit mute-state reports or transport success as a runtime state confirmation. See the [raw captures and hardware observations](probes/duo-midi/observations.md).

## Published receive commands

The table below summarizes all seven control types in [RØDE's MIDI control reference](https://help.rode.com/hc/en-us/articles/8565481010063-MIDI-Triggers-for-R%C3%98DECaster-Pro-II-Duo), updated August 11, 2026. Channels use the human-facing 1-based numbering. Arrows describe direction relative to the Duo: inbound (←), or both ways (↔).

| Published control | CC number | MIDI channel on Duo | Documented value | Direction |
| --- | --- | --- | --- | --- |
| Choose pad bank | 0 | 1 | 0–7 | ← |
| Activate recording button | 17 | 1 | 1 | ↔ |
| Activate channel button | 20 | 1–4 | 1 | ↔ |
| Change channel listening | 24 | 1–4 | 1 = on; 0 = off | ↔ |
| Change channel muting | 27 | 1–4 | 1 = on; 0 = off | ↔ |
| Trigger a SMART pad in the current bank | 35 | 1–6 | 1 | ← |
| Change pad color | 37 | 1 | 1–127 | ← |

The reference provides no color mapping, target-pad selection, startup state query, or explicit toggle command. The catalog is a list of published controls, not proof of an exhaustive firmware protocol.

## Additional official guidance

[RØDE's Stream Deck setup guide](https://help.rode.com/hc/en-us/articles/14125408246159-Controlling-the-R%C3%98DECaster-Pro-II-Duo-with-the-Elgato-Stream-Deck), updated October 9, 2026, also documents activating the rotary multifunction button using CC 47 on MIDI channel 1. It specifies a Hold button configuration without spelling out the raw values in its command table.

That guide also:

- Enables MIDI through the Duo touchscreen: Settings → System → MIDI, with its indicator illuminated white. Alternatively, enable MIDI Control in the RØDECaster App under Device Configuration → Settings.
- Explains that remote recording follows the device's configured recording-button behavior.
- Lists channel controls through channel 6 and pads through pad 8 without the other reference's Duo-specific limits.
- Describes bank selection through a Program Change plugin action with coarse bank values 0–3. This differs from the simpler CC 0 range above; capture the messages and test before choosing an encoding.

## Firmware context

[RØDE's firmware release notes](https://update.rode.com/notes/rcp2/) say version 1.7.3 added two virtual faders to the Duo, allowing nine mixer channels. That does not establish MIDI access to those extra faders. Do not extend the documented MIDI channel ranges based on mixer channel counts alone.

## First hardware validation

The initial goal remains toggling mute for the microphone assigned to channel 1.

1. Record the owner's firmware version, microphone assignment, and dictation input routing.
2. Enable MIDI and identify the Duo's actual MIDI input and output endpoints on macOS.
3. Capture MIDI while pressing and releasing the physical channel 1 mute button, starting from both muted and unmuted states.
4. Test CC 27 on MIDI channel 1 with values 1 and 0. Determine whether they set mute state or emulate button press/release events, and whether repeated identical messages toggle anything.
5. Verify that this silences the audio input actually used for dictation.
6. Test what feedback arrives after commands, physical button presses, listener startup, and device reconnection. Establish whether current state can be requested or remains unknown until an event occurs.

Use these results to define a reliable named toggle action. Track commanded state to choose subsequent requests, but do not present it as confirmed hardware state.

## Required shortcut and toggle behavior

Macros activate once per shortcut press. Key repeat does not cause additional activations, and releasing the shortcut does not reverse an action. Hold-to-activate behavior is outside the first-release scope. Any MIDI button press/release messages required by a device command are separate from this keyboard behavior. One logical action may require multiple MIDI messages; users do not configure arbitrary action sequences.

Mute must support a named toggle action for the selected channel. One macro can therefore enable or disable mute on successive presses. Toggle is a product requirement; it is not yet a verified MIDI operation. Listen controls are outside the first-release scope.

The terminal tool exposes explicit Mute and Unmute actions for a selected channel. These always request on and off respectively, independently of the previous state. The running server owns mute tracking for each target channel, shared across manual command scripts and macros: an explicit Mute or Unmute request updates the state used by a subsequent Toggle mute action on that channel. Separate channels have independent tracking. Manual commands require the server to be running and do not open their own MIDI connections. Tracking resets to unknown when the server restarts.

### Initial mute state policy

No initial state read is required for mute toggling. When current state is unknown at startup:

1. The first activation requests mute on, establishing an initial commanded state.
2. The second activation requests mute off.
3. Further activations alternate between on and off.

If the channel is already muted, the first activation should leave it muted; the second should unmute it. This is the user's chosen fallback rather than blocking the action until state is known. It requires explicit state-setting semantics, which must be verified; the published on/off values alone do not prove the hardware behavior.

### External mute changes

When usable MIDI feedback reports a physical mute-button change, update toggle tracking so the next shortcut activation reverses the reported device state. Also use feedback from changes made by other applications when available. Verify whether the messages report actual state or only button events before treating them as state feedback.

The Duo's observed press/release messages support relative tracking. A successful command establishes the starting state. Each physical press then flips the tracked state for that channel and release rearms the button. A press with an unknown starting state is logged and leaves the channel unknown. Terminal status distinguishes the last commanded state and the inferred tracked state from device-reported state.

### Disconnected device

Skip actions while disconnected, without queueing them for later replay. A skipped mute action does not advance the commanded state. This applies to mute controls, pad triggers, and bank-selection actions. The exact terminal diagnostics and command failure behavior remain to be specified.

On reconnection, discard mute tracking from the previous connection. Fresh, usable device feedback can establish the current state; otherwise, the next toggle requests mute, and later presses alternate as at startup.

## First-release action coverage

Named actions are the agreed configuration model. The first release includes channel mute controls, SMART pad triggering, and pad bank selection. Pad color, listen, channel-button activation, recording-button activation, and rotary-button activation are outside this scope. Their commands remain in the reference table for context.

Each pad-trigger macro targets a specific configured bank and pad, independently of the current bank selection. The documented trigger command acts on the current bank, so the logical action must first select its configured bank and then trigger its configured pad. Validate message ordering and any device processing interval needed between those operations. Leave the target bank selected afterward; do not restore the previous bank.

Each exposed action needs a clear meaning and verified behavior; a published command number alone does not resolve every parameter or state transition. Basic channel 1 mute-on/off is owner-validated as described above. Shared server tracking across command invocations, pad/bank commands, and the remaining cases still need implementation or validation.
