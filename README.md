# Fart Fighters

A dead-serious late-80s-arcade-style fighting game where every special move is a fart.
Fifteen fighters, three stages, a CPU opponent with three difficulty levels, and online play between two devices with a room code. Plays with a keyboard, gamepad or touch.

## Play

Open `index.html` in Chrome, Edge or Firefox. That one file is the whole game.

Each launch starts silent. Press **M** or select **Sound Off** on the title screen to enable music, effects and the announcer. On a gamepad, press Up from **VS CPU** and confirm. If your browser asks for a tap or a keypress, tap the sound button or press a direction key. On a phone, you can also toggle sound from the pause menu.

Choose **Training**, then pick your fighter and a partner. You start on the left on Bean Street. Try Titan against Sir Gaston, or pick Titan twice to see his blue cape. The [instant practice link](index.html#bean-street) starts Rex against Rex with you in red gloves.

Press **C** to spar with the CPU, **Q** to fill the gas meter, **R** to reset the same pair, and **P** for moves. On phones, tap the controls under the health bars.

Try Punch, Punch, Kick as each hit connects. Hold down and kick for a sweep. Double-tap away to backdash. Rex can also use forward + Kick for an overhead and press Punch + Kick together to grab. Anyone can press Punch + Kick to escape Rex’s grab. Jump or jab before Titan catches you.

| | Keys | Or |
|---|---|---|
| Move / jump / crouch | W A S D | Arrow keys |
| Punch | F | J |
| Kick | G | K |
| Fart | H | L |
| Super fart (full meter) | T | I or Space |
| Pause | P or Enter | P or Enter |

Both key sets control your fighter. Tap forward twice to dash. Use Fart alone, Forward + Fart or Down + Fart for your three regular specials. The same moves work on a gamepad or the touch controls.

## Signature moves

All 15 fighters start with enough gas for a signature. Hold **away from your opponent** and tap **Fart** to spend 30 gas. On the left, press **A + H**. After switching sides, use **D + H**. Keep the direction horizontal because Down takes priority. The number above the meter turns green at 30. Super still costs 100 gas.

| Fighter | Away + Fart | How to use it |
|---|---|---|
| Rex Stone | Kickback | Slip a jab and spring past your starting spot with a hook. Before the heel stamp, tap Fart for Toot Cannon or Forward + Fart for Ripper Rush. Each replacement costs 25 more. |
| Sir Gaston | Parry and Riposte | Raise the glove when they start a punch or a high kick. Gaston counters automatically. If the blade hits, Forward + Fart chains into Butt Blade for 30 more. |
| Viper | Switch Heel | Leave space behind the opponent. Vault over them, kick high, then jab on a clean hit. |
| Major Kira | Fire Mission | Kira aims once at launch. If they run in, tap Fart again during the cyan wrist flash for a free early burst. |
| Titan | Ring Toss | Start at kicking distance. Titan steps in, grabs through guard and throws the opponent behind him. |
| Gasdini | Royal Flush | Open a purple portal in front of Gasdini. Incoming shots reflect back, punching it before it fires knocks the attacker back, and an unchallenged portal fires a delayed blast. |
| Hiccup | Bubble Lift | Burp a bubble that dips and rises, launching the opponent. |
| Queen B | Honey Hunt | Launch two bees. Each commits to a straight run as it gets close. |
| PU 3000 | Return Code | Reflect incoming shots or repel a close attacker. |
| El Rey del Gas | Rope Break | Leap away from close pressure and fire three gas puffs as you retreat. |
| Pinto | Bean Ball | Recoil as a bouncing bean skips down the stage. |
| Brioche | Croissant | Catch an opponent on the return trip for a second hit. |
| Smudge | Smoke Swap | Disappear and kick from behind. A corner forces a frontal attack. |
| Honkers | Whoopie Trap | Slide away and leave a cushion. It arms after 17 frames. |
| Magmo | Fault Line | Mark a spot beneath the opponent for a delayed eruption. |

## Picking a fighter

These are the ten fighters after Titan in the selection grid. The numbers are gas costs. **Super** spends 100 gas. Open the pause menu for a tip about the selected fighter’s signature.

| Fighter | Fart | Forward + Fart | Down + Fart | Super |
|---|---|---|---|---|
| Gasdini | Magic Toot · 20 | Forked Wind · 30 | Hex Cloud · 25 | Smell Storm |
| Hiccup | Both Ends · 25 | River Rush · 30 | Mud Splash · 30 | Double Trouble |
| Queen B | Sting Trio · 25 | Buzz By · 25 | Hive Lift · 30 | Hive Mind |
| PU 3000 | Floor Buffer · 20 | Skid Mark · 25 | Coolant Leak · 25 | Trash Compactor |
| El Rey del Gas | Gas Globo · 20 | Ring Slide · 30 | Sky Press · 30 | King of the Ring |
| Pinto | Quick Draw · 20 | Stampede · 25 | Buckaroo · 25 | Bean Storm |
| Brioche | Dough Roll · 25 | Oven Mitt · 30 | Yeast Rise · 30 | Baker’s Dozen |
| Smudge | Musk Puff · 20 | Tail Slide · 25 | Scent Spin · 25 | Blackout |
| Honkers | Juggle Puff · 20 | Big Shoe · 25 | Seat Spring · 30 | Clown Car |
| Magmo | Lava Lob · 25 | Basalt Bash · 30 | Rift Stomp · 30 | Caldera |

Try **Brioche** for a simple two-hit setup. Throw Croissant from midrange and move in behind it. **Honkers** punishes a chase. Drop Whoopie Trap and let the other fighter step on the cushion. **El Rey del Gas** fires Sky Press down from the air. Jump that jet or block it standing.

See [the original five movesets](docs/original-five-movesets.md) for counters, [Bean Street replays](docs/fighter-animation.md#check-the-signatures) for timing and the [Normal CPU check](docs/original-five-movesets.md#check-signatures-against-normal-cpu) for hit rates.

## Phones and tablets

On phones and tablets, the game opens in landscape. Hold the device upright and the game and controls turn sideways together. Tap menus directly. During fights, the D-pad and action buttons float over the lower corners, and PAUSE opens the pause menu. Enter room codes on the on-screen keypad.

## Online

One player picks **Online → Create a room** and shares the 4-letter code; the other picks **Join a room** and types it.
PeerJS handles room codes. WebRTC carries game inputs directly when possible, or via TURN if available. A failed join releases the slot so the host can keep the room open. Use the same build on both devices. GitHub Pages uses public STUN and attempts the shared PeerJS TURN servers. Those servers may be unavailable, and STUN alone cannot relay traffic.
In the claude.ai artifact build, where WebRTC is blocked, the two players meet in the artifact's live room instead (`src/net-room.js`): both need the artifact open on claude.ai and signed in, so share it with your opponent first.

## Dedicated relay and connection logs on Vercel

1. Create a [Cloudflare Realtime TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/). Check the provider's usage limits and pricing before enabling it.
2. [Import this repository into Vercel](https://vercel.com/new/import?s=https%3A%2F%2Fgithub.com%2FAkramReshad%2Ffart-fighters) at the repository root. Keep the build and output settings from `vercel.json`. Set **TURN_KEY_ID** and **TURN_KEY_API_TOKEN** as sensitive production environment variables. Never put them in HTML or Git.
3. Deploy, then have both players open the Vercel URL. A static copy on GitHub Pages cannot run the function. The Vercel build requests temporary credentials from `/api/turn` at room creation and join, including a TLS/TCP route on port 443. If the function is unavailable or unconfigured, the game falls back to its public configuration.
4. In Vercel Runtime Logs, filter for `multiplayer`. Look for `turn_issued` (credentials returned), `relayed` (TURN actually used), `direct`, or `connected` (no route stats). `shared_turn` means no dedicated keys, `turn_unavailable` means the credential request failed, and `no_candidates` means the browser found no local routes. Client events are diagnostic hints, not authoritative usage data. The game sends only role and status, never the code, SDP, credentials or game inputs. Hosting services may record standard HTTP metadata.
5. The credential endpoint is public for anonymous players. It checks request origin and throttles per warm function instance. Configure provider usage alerts and Vercel Firewall rate limiting on POST /api/turn before sharing widely. Origin checks cannot authenticate clients.

For a relay-only check, open both deployed pages and set `FF.net.config = { relayOnly: true }` in each browser console **before** opening a room. Verify `relayed` for both clients. Reload to restore automatic routing. Run `node test/net/turn.test.js` locally for endpoint, fallback and failed-join tests without provider credentials.

## Build

```bash
node build.js
```

This writes the standalone game to `index.html` and `dist/fart-fighters.html`, plus `dist/artifact.html` for live rooms. `node build.js --vercel` also writes a hosted version in `public/`. It loads menu art first and requests the selected combat artwork when a fight starts.

See [From model sheet to playable fighter](docs/fighter-animation.md) for editable art, timing and atlas builds. Run the [motion checks](docs/fighter-animation.md#check-motion-automatically) on a single draft move or both game builds.

- `src/sim.js`: deterministic fight simulation (moves, hit boxes, projectiles, rounds)
- `src/anim.js` advances the selected fighter and restores footwork after an online correction
- `src/cels.js` draws whole-body animation and separate effects from an atlas
- `src/<id>.js` defines each fighter’s performance. The ten fighters after Titan share the body mechanics in `src/stance.js` and the gas effects in `src/emissions.js`
- `src/font.js`: built-in bitmap fonts
- `src/fx.js`: particles, projectiles, HUD, announcer
- `src/stages.js`: the three stages
- `src/audio.js`: synthesized sound effects, farts and music
- `src/net.js`: room codes and lockstep netcode
- `src/net-room.js`: the same for the claude.ai artifact, over its live room
- `src/touch.js`: on-screen controls for phones and tablets
- `src/main.js`: screens, input, CPU opponent, main loop
