# RØDECaster Control

Language for a personal terminal tool that controls a RØDECaster Duo through MIDI, using shell commands and global keyboard shortcuts that it manages itself.

## Language

**Macro**:
A binding between one global keyboard shortcut and exactly one logical RØDECaster action, activated once per shortcut press. Users do not configure a sequence of actions within a macro.

**Global keyboard shortcut**:
A keyboard combination that triggers its assigned macro regardless of which application is focused.
_Avoid_: App-specific shortcut

**RØDECaster action**:
One named operation requested on the RØDECaster Duo, such as muting channel 1 or triggering a particular pad in a particular bank.
_Avoid_: Action sequence

**Pad trigger action**:
A single logical RØDECaster action that activates a specific SMART pad in a specific bank. The bank and pad are saved as part of the macro's target.

**Toggle action**:
A RØDECaster action that switches a target control between enabled and disabled on successive activations. Channel mute is the toggle control in the first-release scope.

**Commanded state**:
The most recent mute state requested by this utility for a particular channel. It does not establish the control's actual state on the RØDECaster.
_Avoid_: Confirmed device state

**Reported mute state**:
A channel's mute state communicated by the RØDECaster through usable device feedback. It may differ from the utility's last commanded state after a physical button press or another application's command.
