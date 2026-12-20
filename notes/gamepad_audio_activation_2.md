# Game Audio Activation

- Start game sessions and tests with music, sound effects, and speech disabled.
- Enable audio only after an explicit user action.
- Use an unplayed output stream to keep audio tests silent.
- Gamepad input can enable sound without browser activation, so the audio context can stay suspended.
- Show an activation prompt until playback starts.
- Specify an arrow key because confirm and mute keys can disable sound again.
- Place the prompt clear of interactive controls.
- Keep higher-priority notices visible.
