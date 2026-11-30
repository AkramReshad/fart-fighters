# Fart Fighters

A dead-serious late-80s-arcade-style fighting game where every special move is a fart.
Five fighters, three stages, a CPU opponent with three difficulty levels, and laptop-to-laptop online play.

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

Both key sets control your fighter at the same time, so use whichever is comfortable. Fart alone, side + fart and down + fart are three different moves. Gamepads work too.

## Online

One player picks **Online → Create a room** and shares the 4-letter code; the other picks **Join a room** and types it.
The two browsers connect directly (WebRTC via PeerJS); there is no game server.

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
- `src/main.js`: screens, input, CPU opponent, main loop
