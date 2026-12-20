# From model sheet to playable fighter

Start with the [Modern Arcade art direction](game-design.md#character-art-direction). Open **Training** in the [game](../index.html) to choose both fighters, or open [Rex against Rex](../index.html#bean-street) directly. The game starts silent. Compare the three finished performances on Bean Street. Rex bobs on his toes, Sir Gaston fences with one glove tucked away and Titan carries his weight low under the cape.

**For a new fighter**, start with a looping guard, a jab and a standing kick against Rex on Bean Street. Those three shots test identity, reach and balance on one leg. Keep the fighter in the [draft preview](#audition-a-draft-on-bean-street) while a move is missing. Tackle the character’s signature shot once the basics read at phone size in both directions.

**To improve an existing move**, save the current replay and the frames on either side of the problem. Use the same camera, facing, gap and input for each revision. Change a hold in the [controller](#time-the-drawings) when a beat feels early or late. Adjust the [layout](#register-and-pack) when the whole body is misplaced. Redraw the key when the pose itself is wrong. Recheck the transition into the next move.

## Run the first comparison

From the repository root run `python3 -m http.server 8000 --bind 127.0.0.1`. Use the served pages so the preview can load the built game and verify local art. The regular match uses the roster in `build.js`. The preview adds a single fighter when you include `&draft`.

1. **Before drawing**, open the [strike measurements](http://127.0.0.1:8000/test/animation.html?fighter=tit&check). Replace `tit` with the fighter’s ID. This runs the simulation against a standing Rex. Record the strike’s height, reach and last starting distance that connects. Check the [Rex reference](http://127.0.0.1:8000/test/animation.html?fighter=rex&check) for comparison.
2. **After packing the drawings and [registering the controller](#time-the-drawings)**, open [the draft check](http://127.0.0.1:8000/test/animation.html?fighter=tit&draft&check). It checks both facings at the closest miss and the farthest hits. The striking limb should reach the end of the orange rectangle. The contact drawing should hold while the game pauses on impact. A simulation-only result means the page found no cel controller.
3. **Watch the exchange** at normal speed. Compare [Rex](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=basics&gap=155) and [Titan](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=basics&gap=155). With `play=basics`, the fighter breathes for a second, jabs, returns to guard, kicks and settles. Watch [Titan miss from the other side](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=basics&gap=350&left) to see the whole silhouette without hit sparks.
4. **Keep one take for comparison.** Open [the recorder](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=basics&gap=155&record) or append `&record` to a `play` link. Click **Record take** to restart the sequence. Keep the tab visible, then click **Download take** for a silent clip of the game canvas. Pausing or leaving the fight discards a partial recording. Click **Retry** to start again. If the game loses focus, the replay starts over on resume. Save the URL with the video.

### Titan on Bean Street

The examples use the same Titan as a regular match. Add `&draft` to compare a local repack before rebuilding the game. The fighter’s **root** is the simulated position between the feet. Measure reach forward from the current root and height up from the foot line. The preview parameter `gap` sets the starting distance between the two roots. All distances use logical game units.

| Shot | Target for Titan | Replays against Rex |
| --- | --- | --- |
| Guard | Open taped hands, broad base, shoulders rising slowly. Watch the cape settle after the chest. | [Inspect at rest](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=idle) |
| Jab | On ticks 4–7, put the knuckles at +146.2 and 190.4–244.8 above the floor. The root stays still. | [Hit at 185](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=jab&gap=185) · [Miss at 186](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=jab&gap=186&left) |
| Standing kick | On ticks 8–13, put the boot at +193.8 and 149.6–234.6 above the floor. Track the other sole against the street. | [Hit on 8 at 242](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=kick&gap=242) · [Late hit at 246](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=kick&gap=246&left) · [Miss at 247](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=kick&gap=247) |

The fourth column of the [packaged strike check](http://127.0.0.1:8000/test/animation.html?fighter=tit&check) shows the first active drawing for both strikes. Read across the bottom row from the toe lift through the knee raise, extension, contact, recoil and landing.

![Titan’s jab and kick on separate timelines, with the knuckles and boot reaching the outer orange edge](design/titan-contact-check.png)

Titan’s jab reaches `(14 + 72) × 1.7 = 146.2`. Half of Rex’s standing hurtbox adds 38.88 to the distance between roots. The kick also moves Titan forward by 10.08 units at tick 8 and 13.39 at tick 13. A boot fixed to the root will slide. To keep a sole planted, subtract the travel from its original position relative to the root. Let the feet settle into their new stance during recovery.

**Read the silhouette.** The check reports the front edge of the drawing at strike height. Titan’s original open hand reached about +140 in guard, almost as far as the punch. Drawing the palm closer to the ribs brought the guard back to +97 and left a clear path out to +149. Both versions passed the [pixel check](../test/strike-check.js). It looks for at least 45 pixels with alpha 160 or higher in the outer 18 units of the strike box on each active tick. Check that the fist or boot occupies that space. An elbow or cape can fool the test.

**Check proportions before moving the pivot.** With a support sole at −114, the distance from that sole’s center to the toe must be about `114 + 10.08 + 193.8 ≈ 318` units at contact. That’s nearly the full height of a 320-unit drawing. The first kick spanned only 244. Moving the entire drawing forward 74 units would also move the planted boot. Redraw the extension and keep the head and boot sizes consistent with guard.

**Follow the weight through recovery.** On a miss, watch the rear sole stay put until the front toe touches down on tick 20. At 21 the front foot bears the weight and the rear heel lifts. Track the ball of a raised foot against a mark on the street. The center of its shrinking contact patch will move even when the toe stays put. Follow the head, belt and cape into guard. A sudden jump in all three points to a missing weight transfer.

Inspect [jab startup through return](http://127.0.0.1:8000/test/animation.html?fighter=tit&moves=jab&ticks=0,1,3,4,7,8,11,14,15&boxes), [the reversed kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&moves=kick&ticks=0,1,3,5,7,8,13,14&left&boxes) and [the landing](http://127.0.0.1:8000/test/animation.html?fighter=tit&moves=kick&ticks=16,18,20,21,23,25,26,28&left&boxes). The page follows the root. Check the support boot in the moving replay too. Test close contact at `gap=110`. Near the boundary, a visible glove can cross clothing outside Rex’s hurtbox. The orange strike box must agree with the striking limb. The hit spark and Rex’s reaction must agree with the simulation.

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
| Titan `tit` | [Turnaround](design/titan-turnaround.png) · [Face](design/titan-expressions.png) · [Poses](design/titan-poses.png) · [Specials](design/titan-specials.png) | Preserve the broad palms, low center of gravity and cape. Lead Bunker Buster with the shoulder from tick 12 and trail the exhaust behind him. Turn away for Fog Bank. Check Seismic Toot’s airborne arc, floor impact and recovery. |

## Draw the performance

1. **Lock two guard drawings.** Pin a clean, right-facing high guard and the compressed pose. Judge both beside Rex at the normal camera on Bean Street. Use those two full-body cutouts as identity references for subsequent sheets. Use the turnaround to resolve hidden costume surfaces. Use the pose sheet for a normal strike and the special sheet for a gas move.
2. **Work backward from contact.** Draw the first active frame at actual reach. Then draw anticipation, the passing pose just before contact, follow-through, braking and the path back to a playable stance. Keep the head size, glove or hand volume and shoe length consistent. Measure visible height independently for a crouch, a jump tuck and an upright pose.
3. **Keep a whole body in every drawing.** Separate rotating torso, waistband and glove pieces produced floating belts, broken waists and swapped thumbs on Rex. Check the underside of the chin, near and far thumbs, continuous waist and planted soles at enlargement. Redraw a broken key before adding in-betweens.
4. **Request one short action per sheet.** A 4 × 2 grid works for tight variations. Use 3 × 2 for broader actions and wider cells for a kick or fall. Keep all silhouettes separate with transparent gutters. Inspect the alpha channel, including between scarf tips, fingers and shoes. A checkerboard or painted background baked into the pixels fails this check.
5. **Draw effects separately.** Register the narrow end of a jet at the emission point. Register the striking mass of a projectile at its collision center. Keep the smoke, text, dust and contact spark clear of both faces. For a turn, draw the back view between facing directions.

A prompt pattern for a single move follows. Replace every bracketed phrase and give the generator the actual references.

> Use the two full-body guards as the exact identity and line model. Use [pose reference] for [pose and direction]. Draw [fighter and unique visible features] in the same hand-inked, cel-shaded arcade style. Produce six separate full-body drawings in three equal columns and two rows. Read across each row. The fighter faces screen right. Hold [support foot] in one place. Keep the camera, head size, light, proportions and costume consistent. Draw [load], [coil], [passing pose], [exact contact point and angle], [follow-through], [recovery]. Let [hair or clothing] trail the action. Include both hands and both feet in each drawing. Transparent background, clear padding, no floor shadow, labels, other actors or effects.

## Register and pack

Use Node and the `cwebp` and `dwebp` commands from libwebp to author art. Playing the game and rebuilding the HTML from a committed atlas only require the existing game and build files.

Store accepted lossless masters in `art/<id>/<clip>.webp`. Keep rejected takes out of the build. The clip name must match the key in `art/<id>/layout.json`. For a new fighter, import the first transparent guard and measure Rex for comparison. This example assumes an eight-drawing Viper sheet with four drawings per row.

```sh
mkdir -p art/vip
cwebp -lossless -z 5 idle.png -o art/vip/idle.webp
node tools/pack-fighter.js --measure art/vip/idle.webp 4 2
node tools/pack-fighter.js --measure art/rex/idle.webp 4 2
```

Expect one measured rectangle per drawing. Check the silhouettes over a dark backing. A PNG can have an alpha channel and still contain a gray wash over the whole sheet. The packer treats alpha values of 64 or above as visible. A “no clear background” error gives the minimum alpha found. Request a transparent cutout with the same pose and remeasure it. A stepped seam only helps where clear space already exists.

- Set `density` to the number of texture pixels per logical game unit. Start at 1. The stage is 1280 × 720 logical units, with the floor at y = 612.
- Each sheet has `columns` and a row-major `cels` array. The row count is inferred. A body entry is `[visibleHeight, rootFromLeft, lift]` in game units. Lift defaults to zero. The packer trims transparent padding and scales uniformly. A planted pose puts the lowest ink on the floor. For airborne frames, lift is the distance from the lowest ink to the simulated foot line.
- Measure from the visible left edge. The `base` column lists ink spans in the bottom 4% of the drawing. Identify the supporting shoe by eye. Rex’s first guard measures 300 × 477 with ink at 1–62 and 201–299. At height 291, the rear sole’s center lands at `31.5 × 291 / 477 ≈ 19`. A root of 90 puts it 71 units behind him. The front sole is 63 units ahead. Recheck the belt. Centering each rectangle makes feet slide when a fist extends.
- With `effect: true`, use `[displayWidth, sourceAnchorX, sourceAnchorY]`. The last two values are source pixels from the visible top left. Use a separate entry for each drawing, since the smoke contour changes.
- A `null` skips a body drawing without renumbering the rest of the sheet. Runtime numbers start at 1. A negative number mirrors one drawing locally. If disjoint silhouettes share a column, inspect the pixels and record a stepped seam. Rex’s `air` sheet uses `row: 1` for the second row and `column: 2` for the boundary after the second drawing. The cut follows x = 990 above y = 852 and x = 1024 below it. Both the packer and `--measure` read these seams from the adjacent layout. Redraw touching silhouettes.
- Pack the draft. Substitute the fighter ID for `tit`. The packer writes `src/<id>.webp` and `src/<id>-frames.js`. Edit the layout to change registration. Keep the generated rectangles and bitmap together.

```sh
node tools/pack-fighter.js tit
```

The atlas must fit within 4096 × 4096. Check decoded memory as well as file size. Each pixel needs four bytes in RGBA. Titan’s 4,080 × 4,060 atlas has 157 body and 18 effect drawings and uses about 63 MiB when decoded. Count unused keys before reducing silhouette detail. At this size each new fighter adds significant memory even when the compressed file is small. Check startup and the first mirror match on a phone.

The packer reserves the names `density` and `src`. It stages the bitmap and frame file together. The [build check](../tools/fighter-atlas.js) and draft preview verify that the two match. Different fighters can export in parallel. A busy output means another writer has claimed `src/.<id>-packing`. If a crash left that directory behind, confirm the writer has stopped, move the directory aside, repack the fighter from the masters and rebuild both editions.

## Audition a draft on Bean Street

Use the [local server](#run-the-first-comparison). Open [the Rex draft example](http://127.0.0.1:8000/test/animation.html?fighter=rex&draft&play=ss&gap=280). Change the fighter, move and spacing in the URL. These links play the existing roster through the game’s input path and reset between takes.

| Fighter | Special to try after the basics | What to change for the second take |
| --- | --- | --- |
| Gaston | [Crescent Cut](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sn&gap=250) | Add `&left` and check which edge of the coat the blade emerges from. |
| Viper | [Jet Kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=280&left) | Increase `gap` to 700 and check the miss and landing. |
| Kira | [Stink Grenade](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sn&gap=420) | Set `meter=0` to check the empty-tank attempt. |
| Titan | [Bunker Buster](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&gap=270&left) | Use `play=sd` to compare the grounded drive with Seismic Toot. |

1. Pack the guard and normals. Write the controller in `src/<id>.js` using the interface below. A registration takes over the entire fighter. Cover idle, the chosen moves and their recovery. A draft may hold guard on an unexpected state. Restrict draft replays to the authored moves. The links above use the latest build.
2. Add `&draft` to the preview URL. The preview loads the local rectangles, atlas and controller for that fighter into an isolated copy of the game. The game builds stay unchanged. Repack after editing a drawing or its pivot. Reload after changing timing.
3. Check the release in the [frame viewer](#inspect-a-move) with `&draft`. Review a hit, a miss and a reversed take in motion. Keep rejected sheets and exploratory videos outside the checkout. Save the accepted guard and strike sheets, layout, controller and packed pair. Record the replay URL, difficult ticks and what to inspect in a worked example here, as for Titan.
4. Expand in groups. Finish walking, stopping, turning, jumping and landing. Then normals and cancels, guard and reactions, knockdown and recovery, specials and effects, entrance and victory. Confirm every group at game speed before adding the fighter to the build.

The preview plays one action or string in a loop. Set `gap` from 90 to 1000 and use `&left` to reverse the take. Choose `opponent=<id>` for a different matchup or a mirror. Add `guard=high` to hold away or `guard=low` to crouch and hold away. Standing guard walks backward before contact, so start close. Each take starts with enough gas unless you specify `meter`.

| Playback | What to inspect |
| --- | --- |
| `idle`, `walk`, `retreat`, `dash`, `jump`, `crouch` | The push into motion, support foot and return to guard. |
| `jab`, `jab2`, `kick`, `cp`, `sweep`, `jp`, `jk` | The second punch requires the first one to land. Jump punch and jump kick start with a real jump. |
| `basics`, `chain`, `combo`, `low` | Separate jab and kick, jab into kick, [jab → cross → kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&opponent=gas&play=combo&gap=139) and [crouch punch → sweep](http://127.0.0.1:8000/test/animation.html?fighter=gas&opponent=tit&play=low&gap=120&left). |
| `sn`, `ss`, `sd`, `sx` | Neutral, side, down and super. Use `sb` where the roster defines an away move. |
| `backdash`, `rex_throw`, `rex_overhead` | Rex’s moves. Every opponent can escape his grab. |

## Time the drawings

Start with [Titan’s controller](../src/tit.js) and [layout](../art/tit/layout.json). In `src/<id>.js`, register the fighter once. The minimum for a strike study is `FF.cels.register('tit', FF.titFrames, { pose, advance, releaseOrigin })`, substituting the new ID in both places. Look up the move by `f.mv` while `f.st === 'atk'`. Sample it at `f.t`, which stops on impact. For the first three actions, default to guard and skip effects.

- `pose(f, S, motion)` returns a drawing. Use `FF.cels.cel` for one drawing, `sheet` for a sequence from one master, and `sequence` for several masters. Titan’s kick uses `[7, 'kickPass', 1]` followed by `[8, 'kickContact', 1]`. The pose must also work without history for previews. Support idle and victory in the menus.
- `advance(actor, f, S)` selects the drawing once per combat step and sets `actor.pose` plus the world-space head, hip and gas coordinates. Keep visual history on the actor. Leave the network snapshot untouched.
- `releaseOrigin(event)` handles emissions with a recorded pre-recoil position. Use the release drawing and the event’s position. Reading the last displayed pose can put a cloud on the wrong side after a pivot.
- `palette(pixels)` remaps a distinctive material for the second corner. Compare both colors during selection, the fight and victory. Preserve skin, white wraps, metal and gold. Check the edges of cloth in motion.
- `jet(ctx, actor, f)` draws attached effects behind the body. `foreground(ctx, actor, f)` draws the near edge after the body. [Gaston’s Whirlwind](../src/gas.js) clips one painted ellipse into two passes at the same height. Check his coat between them during a turn.
- `projectiles` maps a projectile kind to a function taking `(ctx, projectile, art)`. In [fx.js](../src/fx.js) a redirected shot keeps the original fighter’s drawing and follows the new velocity. Test it against PU 3000’s Return Code. Titan’s expanding super draws behind him. The traveling quake, Fog Bank and Crescent Cut draw in front.

Measure each attachment from the drawing’s pivot with positive x forward and positive height upward. For pose `p`, a point `[x, height]` lands at `f.x + f.f * (p.dx + Math.sign(p.number) * x)` and `f.y - p.lift - height`. Check the head, hip, seat and emission direction after a flip. For a planted kick, remember the starting x on the actor and set `p.dx` to `(startX - f.x) * f.f` until support changes. Reset the saved position when the move restarts.

Use the 60 Hz simulation tick. A key such as `[4, 4]` starts drawing 4 on tick 4 and holds until the next key. Keep movement, damage and collision in the simulation. A render pass can repeat, get skipped or draw a trail several times. None of those should advance the move.

Start an attack from the top and bottom of the guard loop. Replaying guard drawing 1 for a single tick can make the head pop down and back up. If the first beat is a hold, carry the actual incoming drawing through tick 0.

Check a [jab into kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=chain&gap=175) separately. With `play=chain` the kick input arrives during the jab’s hit stop. Follow the extended fist into the kick’s wind-up. For a late cancel on jab ticks 12–14, Titan has already opened his hands. Start from that guard so the fist stays open.

Rex’s standard guard lasts 48 ticks. In order, the exposures are `8, 5, 3, 2, 3, 4, 7, 4, 2, 3, 4, 3` for `idle 1, idle 2, settle, shift, idle 3, idle 4, idle 5, idle 6, shift, settle, idle 7, idle 8`. Hold weight at the extremes. Pass quickly through the change of direction. Give the next fighter their own rhythm.

Titan takes 52 ticks per breath. In [the guard loop](http://127.0.0.1:8000/test/animation.html?fighter=tit&moves=idle&ticks=0,9,15,22,32,37,43,52), compare ticks 22, 32 and 37. The clasps stay on his shoulders. As his chest starts to drop on 32, the crest of the cape hangs high for five more ticks and the hem swings outward. Check the attachment, crest and hem separately when drawing loose cloth.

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

### Moving effects and reactions

The approved silhouette determines how the body turns. A legacy `turn` or `spin` range describes a skeletal pose. For [Bunker Buster](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&opponent=rex&gap=270), Titan drives his shoulder toward the opponent and the plume trails from the rear. For [Fog Bank](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sn&gap=347&left) he turns away and looks back. Measure his cape and the emission point separately.

In [Crescent Cut](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sn&opponent=tit&gap=370), follow the blade down from the seat, overlap the traveling wave for a beat, then let it separate. The spark should appear on the shin. For [Excali-Butt](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&opponent=tit&gap=405&left), check the ascent, the point where the blade crosses the coat, and the tip meeting the ground ahead of the landing boot. Repeat at `gap=900` for a miss.

Compare [Gaston’s three blade paths](http://127.0.0.1:8000/test/animation.html?fighter=gas&moves=sn,ss,sd&ticks=6,9,12,14,16,20&boxes). Read down the rows for Crescent Cut, Butt Blade and Whirlwind. The bottom row shows why a spinning effect needs to pass both behind and in front of the fighter.

![Sir Gaston’s three blade paths with emission landmarks and strike windows](design/gaston-contact-check.png)

Check the recoil of the other fighter. A guarded hit opens a blue arc. A clean hit throws gold shards in the direction of impact. Both use [one transparent sheet](../art/impact/contact.webp) registered at the central flash. To change the artwork or anchors, edit [the layout](../art/impact/layout.json), run `node tools/pack-fighter.js impact`, then rebuild. Check [a standing block](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=kick&gap=120&opponent=tit&guard=high&left) and [a low block](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sweep&gap=124&opponent=tit&guard=low).

## Inspect a move

With the local server running, open the [exposure sheet](http://127.0.0.1:8000/test/animation.html). The page reads the built game unless you add `&draft`. These examples show [Rex’s strike windows](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,jab2,kick,sweep&ticks=0,3,4,6,8,10,13&boxes) and [Gaston facing left](http://127.0.0.1:8000/test/animation.html?fighter=gas&moves=idle,sn,ss,sd,sx&ticks=0,6,8,14,16,24&left&boxes).

Use the fighter ID, comma-separated move IDs or special slots (`sn,ss,sd,sx`) and ascending ticks. Add `meter=100` to check the full-pressure stance. The blue rectangle is the hurtbox, the orange rectangle is the active strike and the lime dot marks the emission point. Each panel follows the fighter's root. Check travel, grabs, cancels and reactions against a live opponent.

In this [reference sheet](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,kick,sweep,ss,sd&ticks=0,4,6,8,14,22&boxes), follow the end of the red glove at tick 4, then the sneaker on the kick and sweep at tick 8. The last two rows show how far the seat moves when changing the propulsion angle.

![Rex jab, kick, sweep, rush and uppercut with collision windows at six samples](design/rex-contact-check.png)

One video frame can cover multiple simulation ticks. For a one-tick transition, run `node --test test/*-animation.test.js`. The [Titan checks](../test/titan-animation.test.js) step the game once per input sample. With punch on tick 0 and kick on tick 6 at a gap of 175, the kick begins on input tick 9. Its first drawing carries the fist back from the jab. An isolated kick in the frame viewer starts from guard.

Run `node build.js`, then open the [fighter rendering check](http://127.0.0.1:8000/test/fighter-render.html). Wait for the pass or failure line. It loads both editions in turn and checks the training picker, mirror colors, guard and walking soles, the outer strike window for every normal, reflected shots and input buffering. For a new fighter, add its ID and measured sole centers to the check. Use the single-fighter strike check while the kit is still in progress.

### Replay a full round

Use `play=round` to exercise the transitions between attacks, reactions and footwork. Each link starts two CPU opponents with separate random seeds, Hard on the left and Normal on the right. The simulation starts from the usual round positions and meter. The same CPU code and seeds repeat the decisions. Cosmetic particles can vary. Add `&record` to save a silent take.

| Match | What to watch |
| --- | --- |
| [Rex against Gaston](http://127.0.0.1:8000/test/animation.html?fighter=rex&opponent=gas&play=round&seeds=19439,45230) | Gaston’s airborne hits, the Ripper Rush recovery, then the final connections of Megaton Blast. |
| [Gaston against Titan](http://127.0.0.1:8000/test/animation.html?fighter=gas&opponent=tit&play=round&seeds=22259,51810) | A shoulder charge, low blades, the two Seismic Toot waves and Excali-Butt across a side change. |
| [Titan against Rex](http://127.0.0.1:8000/test/animation.html?fighter=tit&opponent=rex&play=round&seeds=9674,22445) | Fog Bank, a falling kick, Rising Stink and the expanding ring of The Big One. |

When testing a network restore, take a simulation snapshot during stun, clear the actor’s motion history and advance it against the restored state. The snapshot carries the contact height or throw escape in `f.reaction`. A drawing that depends on a transient event can change after a peer resync.

### Reproduce the reference exchange

Open [Rex against Rex](../index.html#bean-street) with the CPU off. The roots start at 430 and 850 with 30 gas. Tick 0 is the first input sample after Reset. The following inputs produced the 1,005-tick reference take. Each pair gives the first tick and the number of ticks held. Release every other key. Use the same take to check animation changes. Adjust distances and timing for a different fighter’s reach.

| Beat | Keys with start and duration | Check |
| --- | --- | --- |
| Guard and approach | D (48, 2), D (53, 57) | One full breath, then a forward dash and a planted stop. |
| Chain | F (111, 2), F (117, 2), G (129, 2) | The cross and kick begin on 120 and 132 after hit stop. |
| Retreat and shoot | A (178, 2), A (183, 2), H (212, 2) | Rex makes space and fires from the pivot. |
| Close distance | D (270, 2), D (275, 37), D + H (318, 3) | Ripper Rush connects near the wall. |
| Cross and throw | D + W (430, 3), F + G (505, 2) | Red lands on the right, faces left and shoves Blue away. |
| Rise and finish | A (555, 26), S + H (594, 3), D (682, 4), D (688, 4), Q (735, 3), T (765, 3) | The training refill lets Rising Stink fire. The manual refill sets up a left-facing Megaton Blast. |

## Acceptance pass

Once the full set is ready, add the fighter ID to `drawn` in [build.js](../build.js) and run `node build.js`. The build embeds the image in both HTML editions. Retire the old fighter-specific drawing code while keeping any motion templates or materials still used by the rest of the cast.

- Play at normal speed, then inspect anticipation, contact and recovery one tick at a time. Check both facings, both walls, a side swap, a stopped step and a reversal. The support foot stays in stage space while the other foot moves.
- Check standing and crouching guard, high and body hits, airborne hit, knockdown, wake-up, knockout, entrance, victory, empty gas and each pressure level. Interrupt startup, whiff, block, cancel, land during a move and retry immediately.
- Compare the normal camera on Bean Street, both other arenas, selection, versus and results. Check a same-character match, a different opponent, keyboard and phone controls. Keep the second player's palette readable even when the fighters cross.
- Verify the same inputs still produce the same combat outcomes. Play the standalone and artifact builds. Save a normal-speed exchange and the worst contact frames with the source changes. A still pose alone cannot prove the loop.
