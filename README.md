# Fart Fighters

A dead-serious late-80s-arcade-style fighting game where every special move is a fart.
Five fighters, three stages, a CPU opponent with three difficulty levels, and online play between two devices with a room code. Plays with a keyboard, gamepad or touch.

## Play

Open `index.html` in Chrome, Edge or Firefox. That one file is the whole game.

| | Keys | Or |
|---|---|---|
| Move / jump / crouch | W A S D | Arrow keys |
| Punch | F | J |
| Kick | G | K |
| Fart | H | L |
| Super fart (full meter) | T | I or Space |
| Pause | P or Enter | P or Enter |

Both key sets control your fighter at the same time, so use whichever is comfortable. Fart alone, side + fart and down + fart are three different moves. Tap forward twice for a short dash. Gamepads work too.

## Phones and tablets

Open the same page on a phone or tablet and on-screen controls appear: an arrow pad, PUNCH / KICK / FART / SUPER buttons and PAUSE.
Held sideways, the game fills the whole screen (wide phones see extra scenery at the sides) and the controls float see-through over its lower corners; upright, they sit below it. Room codes are typed on an on-screen keypad.

## Online

One player picks **Online → Create a room** and shares the 4-letter code; the other picks **Join a room** and types it.
The two browsers connect directly (WebRTC via PeerJS); there is no game server.
In the claude.ai artifact build, where WebRTC is blocked, the two players meet in the artifact's live room instead (`src/net-room.js`): both need the artifact open on claude.ai and signed in, so share it with your opponent first.

## Build

```bash
node build.js
```

Bundles `src/` into `dist/fart-fighters.html` (the standalone game; `index.html` is a copy of it).

- `src/sim.js`: deterministic fight simulation (moves, hit boxes, projectiles, rounds)
- `src/anim.js`: skeletons, poses and sprite-style fighter drawing
- `src/font.js`: built-in bitmap fonts
- `src/fx.js`: particles, projectiles, HUD, announcer
- `src/stages.js`: the three stages
- `src/audio.js`: synthesized sound effects, farts and music
- `src/net.js`: room codes and lockstep netcode
- `src/net-room.js`: the same for the claude.ai artifact, over its live room
- `src/touch.js`: on-screen controls for phones and tablets
- `src/main.js`: screens, input, CPU opponent, main loop
