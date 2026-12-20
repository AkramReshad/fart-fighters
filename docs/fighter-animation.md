# From model sheet to playable fighter

Start with the [Modern Arcade art direction](game-design.md#character-art-direction) and open **Rex Training** in the [game](../index.html#bean-street). Rex is the reference for rendering quality, timing and integration. Each new fighter gets a different stance, rhythm, attack shapes and recovery.

**First milestone** — one guard loop and one signature move running against Rex on Bean Street. Start from the approved references below. Keep the draft local until the first pass reads at phone size in both directions. The [draft preview](#audition-a-draft-on-bean-street) lets you do this before drawing the rest of the moves.

## What to reuse

| Material | How to use it |
| --- | --- |
| [Original five](design/original-five.png) and each fighter’s four sheets below | Lock the relative scale, face, costume, attitude and special silhouettes. |
| [Rex master drawings](../art/rex) | Look at `idle.webp`, `jab.webp`, `turn.webp`, `cannon.webp` and `orb.webp` together. These show the progression from a stable model through one attack and one separate effect. |
| [Layout](../art/rex/layout.json) and [packer](../tools/pack-fighter.js) | Reuse the format, transparency checks, trimming, registration and atlas export. Supply the new fighter’s measurements. |
| [Simulation](../src/sim.js) | Read the fighter's `CH` entry, move definitions in `M`, `hurt`, `hitBox` and state updates before drawing. This is the authority for scale, movement, active frames and interrupts. |
| [Shared drawing code](../src/cels.js) and [Rex animation](../src/rex.js) | Reuse the exposure-sheet convention, transitions and event ordering. An exposure is the number of ticks a drawing stays on screen. |
| [Effects](../src/fx.js) and [match loop](../src/main.js) | Sample the pose during the simulation step, place the effects, then draw the stage, trails, fighters and foreground. |

## Start with the right four references

| Fighter | Approved sheets | First difficult shot to prove on Bean Street |
| --- | --- | --- |
| Sir Gaston `gas` | [Turnaround](design/gaston-turnaround.png) · [Face](design/gaston-expressions.png) · [Poses](design/gaston-poses.png) · [Specials](design/gaston-specials.png) | Keep both hands empty. In Crescent Cut the lime gas itself forms the blade at his rear. Show a clear side silhouette and let the coat tails trail. Test the blade on ticks 6–24 and the wave spawned on tick 16. |
| Viper `vip` | [Turnaround](design/viper-turnaround.png) · [Face](design/viper-expressions.png) · [Poses](design/viper-poses.png) · [Specials](design/viper-specials.png) | Keep a low, still guard. Take Jet Kick from ground to flight and back with the ponytail following late. Check hits on ticks 6–24. Silent But Deadly needs distinct miss and successful ambush sequences. |
| Major Kira `kir` | [Turnaround](design/kira-turnaround.png) · [Face](design/kira-expressions.png) · [Poses](design/kira-poses.png) · [Specials](design/kira-specials.png) | Preserve the lean muscular build, square shoulders and khaki combat shorts. In Stink Grenade the capsule launches from the back of the shorts on tick 14. Check the muzzle point in both directions. |
| Titan `tit` | [Turnaround](design/titan-turnaround.png) · [Face](design/titan-expressions.png) · [Poses](design/titan-poses.png) · [Specials](design/titan-specials.png) | Preserve the broad palms, low center of gravity and cape. Prove Bunker Buster’s backward drive from tick 12, then Seismic Toot’s airborne arc, floor impact and recovery. |

## Draw the performance

1. **Prove one guard loop and one hard move first.** Pin a clean, right-facing high guard and the compressed pose. Judge both beside Rex at the normal camera on Bean Street. Use those two full-body cutouts as identity references for subsequent sheets. Use the turnaround to resolve hidden costume surfaces. Use the special sheet for the move's silhouette and point of origin.
2. **Work backward from contact.** Draw the first active frame at actual reach. Then draw anticipation, the passing pose just before contact, follow-through, braking and the path back to a playable stance. Keep the head size, glove or hand volume and shoe length consistent. Measure visible height independently for a crouch, a jump tuck and an upright pose.
3. **Keep a whole body in every drawing.** Separate rotating torso, waistband and glove pieces produced floating belts, broken waists and swapped thumbs on Rex. Check the underside of the chin, near and far thumbs, continuous waist and planted soles at enlargement. Redraw a broken key before adding in-betweens.
4. **Request one short action per sheet.** A 4 × 2 grid works for tight variations. Use 3 × 2 for broader actions and wider cells for a kick or fall. Keep all silhouettes separate with transparent gutters. Inspect the alpha channel, including between scarf tips, fingers and shoes. A checkerboard or painted background baked into the pixels fails this check.
5. **Draw effects separately.** Register the narrow end of a jet at the emission point. Register the striking mass of a projectile at its collision center. Keep the smoke, text, dust and contact spark clear of both faces. For a turn, draw the back view between facing directions.

A prompt pattern for a single move follows. Replace every bracketed phrase and give the generator the actual references.

> Use the two full-body guards as the exact identity and line model. Use the special sheet for [pose and direction]. Draw [fighter and unique visible features] in the same hand-inked, cel-shaded arcade style. Produce six separate full-body drawings in three equal columns and two rows. Read across each row. The fighter faces screen right. Hold [support foot] in one place. Keep the camera, head size, light, proportions and costume consistent. Draw [load], [coil], [passing pose], [exact contact point and angle], [follow-through], [recovery]. Let [hair or clothing] trail the action. Include both hands and both feet in each drawing. Transparent background, clear padding, no floor shadow, labels, other actors or effects.

## Register and pack

Use Node and the `cwebp` and `dwebp` commands from libwebp to author art. Playing the game and rebuilding the HTML from a committed atlas only require the existing game and build files.

Store accepted lossless masters in `art/<id>/<clip>.webp`. Keep rejected takes out of the build. The clip name must match the key in `art/<id>/layout.json`. This example imports a new Gaston guard from a transparent PNG and measures Rex for comparison.

```sh
mkdir -p art/gas
cwebp -lossless -z 5 idle.png -o art/gas/idle.webp
node tools/pack-fighter.js --measure art/gas/idle.webp 4 2
node tools/pack-fighter.js --measure art/rex/idle.webp 4 2
```

- Set `density` to the number of texture pixels per logical game unit. Start at 1. The stage is 1280 × 720 logical units, with the floor at y = 612.
- Each sheet has `columns` and a row-major `cels` array. The row count is inferred. A body entry is `[visibleHeight, rootFromLeft, lift]` in game units. Lift defaults to zero. The packer trims transparent padding and scales uniformly. A planted pose puts the lowest ink on the floor. For airborne frames, lift is the distance from the lowest ink to the simulated foot line.
- Measure from the visible left edge. The `base` column lists ink spans in the bottom 4% of the drawing. Identify the supporting shoe by eye. Rex’s first guard measures 300 × 477 with ink at 1–62 and 201–299. At height 291, the rear sole’s center lands at `31.5 × 291 / 477 ≈ 19`. A root of 90 puts it 71 units behind him. The front sole is 63 units ahead. Recheck the belt. Centering each rectangle makes feet slide when a fist extends.
- With `effect: true`, use `[displayWidth, sourceAnchorX, sourceAnchorY]`. The last two values are source pixels from the visible top left. Use a separate entry for each drawing, since the smoke contour changes.
- A `null` skips a body drawing without renumbering the rest of the sheet. Runtime numbers start at 1. A negative number mirrors one drawing locally. If disjoint silhouettes share a column, inspect the pixels and record a stepped seam. Rex’s `air` sheet uses `row: 1` for the second row and `column: 2` for the boundary after the second drawing. The cut follows x = 990 above y = 852 and x = 1024 below it. Both the packer and `--measure` read these seams from the adjacent layout. Redraw touching silhouettes.
- Build the atlas and regenerate both offline editions. Substitute the fighter ID for `rex`. The packer writes `src/<id>.webp` and `src/<id>-frames.js`. Edit the layout to change registration. Keep the generated rectangles and bitmap together.

```sh
node tools/pack-fighter.js rex
node build.js
```

The atlas must fit within 4096 × 4096. Check decoded memory as well as file size. Each pixel needs four bytes in RGBA. Rex’s 3,768 × 3,714 atlas takes about 53 MiB decoded. It contains 232 body drawings and 18 effect drawings. Trim unused keys before sacrificing silhouette detail. Measure phone memory as the cast grows.

The packer reserves the names `density` and `src`. It stages the bitmap and frame file together. The [build check](../tools/fighter-atlas.js) and draft preview verify that the two match. Different fighters can export in parallel. A busy output means another writer has claimed `src/.<id>-packing`. If a crash left that directory behind, confirm the writer has stopped, move the directory aside, repack the fighter from the masters and rebuild both editions.

## Audition a draft on Bean Street

Run a local server at the repository root. Use the copy of the animation page served from that same origin so it can read the game inside its frame.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the Rex draft example](http://127.0.0.1:8000/test/animation.html?fighter=rex&draft&play=ss&gap=280). Change the fighter, move and spacing in the URL. These links play the existing roster through the game’s input path and reset between takes.

| First shot | Replay | What to change for the second take |
| --- | --- | --- |
| Gaston | [Crescent Cut](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sn&gap=250) | Add `&left` and check which edge of the coat the blade emerges from. |
| Viper | [Jet Kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=280&left) | Increase `gap` to 700 and check the miss and landing. |
| Kira | [Stink Grenade](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sn&gap=420) | Set `meter=0` to check the empty-tank attempt. |
| Titan | [Bunker Buster](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&gap=270&left) | Use `play=sd` to compare the grounded drive with Seismic Toot. |

1. Pack the new guard and signature move with `node tools/pack-fighter.js <id>`. Write the controller in `src/<id>.js` using the interface below. Cover idle, the chosen move and its recovery before using a replay. Pick a fully supported action when testing a partial controller.
2. Add `&draft` to the preview URL. The preview loads the local rectangles, atlas and controller for that fighter into an isolated copy of the game. The game builds stay unchanged. Repack after editing a drawing or its pivot. Reload after changing timing.
3. Check the release in the [frame viewer](#inspect-a-move) with `&draft`. Review a hit, a miss and a reversed take in motion. Save the selected inputs, the difficult ticks and the result with the fighter’s sources.
4. Expand in groups. Finish walking, stopping, turning, jumping and landing. Then normals and cancels, guard and reactions, knockdown and recovery, specials and effects, entrance and victory. Confirm every group at game speed before adding the fighter to the build.

Use `play=idle`, `walk`, `retreat`, `jump`, `crouch`, `jab`, `kick`, `cp`, `sweep` or a special slot. For Rex, `rex_throw` and `rex_overhead` also work. The spacing parameter `gap` takes the distance between fighter roots, from 90 to 1000. Each take starts with enough gas unless you specify `meter`. The viewer uses the game’s normal slot mapping, so moving toward the opponent still works after a side swap.

## Time the drawings

In `src/<id>.js`, register the controller with `FF.cels.register(id, frames, actions)`. The generated `FF.<id>Frames` holds the atlas rectangles. Once the full set is ready, add the fighter ID to `drawn` in [build.js](../build.js) and run `node build.js`. The build embeds the image in both HTML editions. Retire the old fighter-specific drawing code while keeping any motion templates or materials still used by the rest of the cast.

- `pose(f, S, motion)` returns a drawing using `FF.cels.cel` or a sampled `FF.cels.sheet`. It must also work without history for previews. Support idle and victory in the menus.
- `advance(actor, f, S)` selects the drawing once per combat step and sets `actor.pose` plus the world-space head, hip and gas coordinates. Keep visual history on the actor. Leave the network snapshot untouched.
- `releaseOrigin(event)` handles emissions with a recorded pre-recoil position. Use the release drawing and the event’s position. Reading the last displayed pose can put a cloud on the wrong side after a pivot.
- `palette(pixels)` remaps a distinctive material for the second corner. `jet(ctx, actor, f)` draws attached propulsion behind the fighter. Both are optional. Projectiles follow simulation objects in [fx.js](../src/fx.js).

Use the 60 Hz simulation tick. A key such as `[4, 4]` starts drawing 4 on tick 4 and holds until the next key. Keep movement, damage and collision in the simulation. A render pass can repeat, get skipped or draw a trail several times. None of those should advance the move.

Rex’s standard guard lasts 48 ticks. In order, the exposures are `8, 5, 3, 2, 3, 4, 7, 4, 2, 3, 4, 3` for `idle 1, idle 2, settle, shift, idle 3, idle 4, idle 5, idle 6, shift, settle, idle 7, idle 8`. Hold weight at the extremes. Pass quickly through the change of direction. Give the next fighter their own rhythm.

For a walk, use distance travelled in the stage. In Rex’s forward shuffle, the rear foot starts at −71. The lead foot plants at +114. The rear foot lands at +15, exactly one 86-unit stride ahead of its starting point. Each drawing records the supporting shoe’s offset. Subtract that offset and the distance already travelled from the intended plant position. Change support only when both soles touch. Shorten the step if the feet cross or the back knee hitches. Check the stop between every pair of keys and while pushing against a wall.

| Rex example | Simulation contract | Drawing check |
| --- | --- | --- |
| Jab → cross → kick | Active at 4–7, 6–10 and 8–13 on their own move clocks | The jab can cancel directly into the cross. Keep the extended glove through hit stop. Let the kick land at belt height. |
| Low punch, sweep, overhead | Active at 4–7, 8–12 and 20–23 | Stay low on recovery if Down is held. The sweeping shoe reaches the ankle. The overhead arcs above the head before contact. |
| Jump punch and kick | Active at 5–22 and 6–24 | Aim downward, keep the body on the simulated arc and allow landing to interrupt the air pose. |
| Throw | Grab check on 8, with a seven-tick escape window | Hold the clinch while the move clock is frozen. Separate miss, shove and escape paths. |
| Toot Cannon | Spawn at 20, first rendered release on 21 | Sample the origin before recoil. Firing into a corner and interruption before release both need checks. |
| Ripper Rush and Rising Stink | Active at 8–26 and 6–24 | Read the new seat location before emitting the jet. Rising Stink jumps to tick 187 on landing. |
| Megaton Blast | 36-tick super freeze, spawn at 30, visible on 31 | Animate the flex during the freeze, brace for the beam, hold through multiple hits and turn back. |

The difference between a spawn tick and the displayed tick comes from the simulation updating motion and incrementing `f.t` before the renderer runs. Melee tests already use the incremented value. Never shift every event by one. Check the actual release tick and contact window separately.

## Inspect a move

With the local server running, open the [exposure sheet](http://127.0.0.1:8000/test/animation.html). The page reads the built game unless you add `&draft`. These examples show [Rex’s strike windows](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,jab2,kick,sweep&ticks=0,3,4,6,8,10,13&boxes) and [Gaston facing left](http://127.0.0.1:8000/test/animation.html?fighter=gas&moves=idle,sn,ss,sd,sx&ticks=0,6,8,14,16,24&left&boxes).

Use the fighter ID, comma-separated move IDs or special slots (`sn,ss,sd,sx`) and ascending ticks. Add `meter=100` to check the full-pressure stance. The blue rectangle is the hurtbox, the orange rectangle is the active strike and the lime dot marks the emission point. Each panel follows the fighter's root. Check travel, grabs, cancels and reactions against a live opponent.

In this [reference sheet](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,kick,sweep,ss,sd&ticks=0,4,6,8,14,22&boxes), follow the end of the red glove at tick 4, then the sneaker on the kick and sweep at tick 8. The last two rows show how far the seat moves when changing the propulsion angle.

![Rex jab, kick, sweep, rush and uppercut with collision windows at six samples](design/rex-contact-check.png)

Run `node --test test/rex-animation.test.js` for the animation state checks. Open [Rex rendering check](http://127.0.0.1:8000/test/rex-render.html) to verify both soles through guard, a planted foot through 50 ticks of walking in each direction, and the outer edge of the striking limb in both packaged editions.

### Reproduce the reference exchange

Start Rex Training with the CPU off. The roots start at 430 and 850 with 30 gas. Tick 0 is the first input sample after Reset. The following inputs produced the 1,005-tick reference take. Each pair gives the first tick and the number of ticks held. Release every other key. Use the same take to check animation changes. Adjust distances and timing for a different fighter’s reach.

| Beat | Keys with start and duration | Check |
| --- | --- | --- |
| Guard and approach | D (48, 2), D (53, 57) | One full breath, then a forward dash and a planted stop. |
| Chain | F (111, 2), F (117, 2), G (129, 2) | The cross and kick begin on 120 and 132 after hit stop. |
| Retreat and shoot | A (178, 2), A (183, 2), H (212, 2) | Rex makes space and fires from the pivot. |
| Close distance | D (270, 2), D (275, 37), D + H (318, 3) | Ripper Rush connects near the wall. |
| Cross and throw | D + W (430, 3), F + G (505, 2) | Red lands on the right, faces left and shoves Blue away. |
| Rise and finish | A (555, 26), S + H (594, 3), D (682, 4), D (688, 4), Q (735, 3), T (765, 3) | The training refill lets Rising Stink fire. The manual refill sets up a left-facing Megaton Blast. |

## Acceptance pass

- Play at normal speed, then inspect anticipation, contact and recovery one tick at a time. Check both facings, both walls, a side swap, a stopped step and a reversal. The support foot stays in stage space while the other foot moves.
- Check standing and crouching guard, high and body hits, airborne hit, knockdown, wake-up, knockout, entrance, victory, empty gas and each pressure level. Interrupt startup, whiff, block, cancel, land during a move and retry immediately.
- Compare the normal camera on Bean Street, both other arenas, selection, versus and results. Check a same-character match, a different opponent, keyboard and phone controls. Keep the second player's palette readable even when the fighters cross.
- Verify the same inputs still produce the same combat outcomes. Play the standalone and artifact builds. Save a normal-speed exchange and the worst contact frames with the source changes. A still pose alone cannot prove the loop.
