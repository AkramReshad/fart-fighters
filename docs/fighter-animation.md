# From model sheet to playable fighter

Start with the [Modern Arcade art direction](game-design.md#character-art-direction). Open **Training** in the [game](../index.html) to choose both fighters, or open [Rex against Rex](../index.html#bean-street) directly. The game starts silent. Compare the original five on Bean Street. Rex bobs on his toes, Sir Gaston fences with one glove tucked away, Viper waits low with her lead hand open, Major Kira checks her wrist display and Titan carries his weight low under the cape.

**For a new fighter**, prove one complete jab against Rex on Bean Street. A single held guard drawing is enough to start. Check the reach, impact and return in both directions at phone size before ordering more drawings. Then finish the guard loop, the standing kick and the [walk and stop](#build-a-fighting-step). Keep the fighter in the [draft preview](#audition-a-draft-on-bean-street) until the whole kit plays cleanly.

**Before replacing a move**, record the playable version. Write down what leads, which way it turns, what hits and how the fighter recovers. Check those beats against the model sheet and the simulation. Matching the damage and duration alone would let a squat replace a seated drop or a sideways turn replace a front flip.

**To improve an existing move**, save the current replay and the frames on either side of the problem. Use the same camera, facing, gap and input for each revision. Change a hold in the [controller](#time-the-drawings) when a beat feels early or late. Adjust the [layout](#register-and-pack) when the whole body is misplaced. Redraw the key when the pose itself is wrong. Recheck the transition into the next move.

## Run the first comparison

From the repository root run `python3 -m http.server 8000 --bind 127.0.0.1`. Use the served pages so the preview can load the built game and verify local art. The regular match uses the roster in `build.js`. The preview adds a single fighter when you include `&draft`.

1. **Measure the jab.** Open [Viper’s jab](http://127.0.0.1:8000/test/animation.html?fighter=vip&check=jab) and replace `vip` with the fighter’s ID. Record the active ticks, reach, height and last gap that connects against a standing Rex. A simulation-only result means the game has no drawings registered for this fighter.
2. **Pack one move.** [Register the controller](#time-the-drawings) with the held guard, jab and recovery. Open [the isolated draft check](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&check=jab). It checks the farthest hit, the closest miss and the pause on contact in both directions. Inspect the fourth column. The knuckles should reach the outer orange edge. Add `&left` to reverse the sheet.
3. **Watch the hand travel.** For Viper, compare [a hit at 155](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=155) with [a miss at 156](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=156&left). Check the hand closing, each sole holding its place on the street, the hair following the strike and the return to open guard. Reject a pose that changes scale or slides to reach the target. Use the measured gaps for each new fighter.
4. **Keep one take for comparison.** Open [the jab recorder](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=155&record) or append `&record` to a `play` link. Click **Record take** to restart the sequence. Keep the tab visible, then click **Download take** for a silent clip of the game canvas. Pausing or leaving the fight discards a partial recording. Click **Retry** to start again. If the game loses focus, the replay starts over on resume. Save the URL with the video.

Run the [jab motion check](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&motion=jab) before committing to a full set of drawings. It follows the hand into contact and back out. A punch can reach the target yet feel weak when it extends early or snaps straight back to guard.

The solo jab and kick give both fighters half a second to settle before either receives input. The clock on the sheet starts at the attack. Examine the numbers on the miss alongside the same ticks on the sheet.

- **Edge** measures the farthest opaque pixel at strike height. Check which part of the body made that mark.
- **Head** gives the controller’s anchor in units forward and up from the current root. Check that it follows the face in the drawings.
- **Soles from start** lists the centers of opaque patches in the lowest ten units, measured from the starting root. Follow each foot separately. A far heel can sit a little higher than a near heel. A loose cape or a split sole can add a mark.

Viper’s first jab passed the reach check at +117. But the hand had already reached +109 one tick early. The head moved back eight units and down 18 at contact, then jumped up 24 on release. In the revised jab, the bent elbow leaves the hand at +87 on tick 3. She leans into +117 on tick 4. On tick 8 she starts folding the elbow under the fist while her head stays forward. Her hand opens on tick 11. Compare [the miss](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=156) with [a standing block](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=121&guard=high&left). Sparks can hide a broken wrist or a change of scale.

Once the jab reads cleanly, use `&check=kick` for the standing kick. In [Viper’s two rows](http://127.0.0.1:8000/test/animation.html?fighter=vip&check), compare the third and fourth columns. Her hand and boot are still rising before the strike. Watch her kick connect [on tick 8 at gap 204](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=204), [on tick 13 at 207](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=207&left) and [miss at 208](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=208). On the miss the knee folds, the toe drops and the front boot takes her weight before the hands return to guard.

![Viper’s jab and standing kick. The fourth column shows the first contact on each move’s own clock.](design/viper-contact-check.png)

Watch the complete exchange with `play=basics`. Compare [Rex](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=basics&gap=155) and [Titan](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=basics&gap=155). Each fighter breathes for a second, jabs, returns to guard, kicks and settles. Watch [Titan miss from the other side](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=basics&gap=350&left) to see the whole silhouette without hit sparks.

## Check motion automatically

One **tick** is 1/60 of a second of game time. The [motion check](../test/motion-check.js) drives the real fight with inputs and samples each drawing on every tick, in both directions. Start with one group on a packed draft. Use the full check before integrating the fighter.

With Node and the `browser-use` CLI on your path, run any of these from the repository root. Each command opens its own muted browser session, serves the required files on a temporary loopback port and exits with a nonzero status on failure. Use the Node version that built the CLI’s native modules. For a Node 24 installation with nvm, prefix the command with `nvm exec 24`.

```sh
node scripts/browser-use/motion.js kir jab
node scripts/browser-use/motion.js kir
node build.js && node scripts/browser-use/motion.js
```

In a browser, use the [local server](#run-the-first-comparison) and open [one move](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&motion=jab), [the entire draft](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&motion) or [both built games](http://127.0.0.1:8000/test/fighter-render.html). Omit `&draft` to inspect the bundled art. The last page also feeds the game loop rounded display timestamps at 30, 60, 90, 120 and 144 Hz and checks that the same game tick shows the same kick drawing.

| Group | What a failure points to |
| --- | --- |
| `jab`, `kick`, `basics` | Early extension, missed reach, sliding support foot, missing recoil or a long hold. |
| `guard`, `movement` | Breath and pressure poses, foot plants, changes of direction, stops, a second crouch after rising, dash, jump and crossover landing. |
| `normals`, `transitions` | Live contact in combos and air attacks, held Down, low block, a throw escape, an interrupted special and an empty tank. |
| `reactions`, `finish` | Hit stop, block, sweep, throw, wake-up, knockout during a kick, ground contact and victory. |
| `sn`, `ss`, `sd`, `sb`, `sx`, `specials` | Neutral, forward, down, away and super moves at close and long range. Check flight, propulsion, active reach, changes of scale, holds and recovery. |

**Read the first failed transition.** The frame number counts from the start of the input sequence. The `t` number is the fighter’s current move or state tick. The preview marks the failed frame in orange with neighboring drawings on the same grid. The blue marks show the controller’s head position and the center of the visible silhouette. For a walk or stop failure, use [the footwork sheet](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&feet) to see the support points.

Measure the body relative to the moving fighter, and a grounded boot relative to the street. A lifted foot can change silhouette area. A jump can carry the same drawing through space. Check the reported transition before changing a limit. Rerun the affected group and the full cast. Reserve playback for the first move, flagged transitions and the finished fight at player size. The numbers cannot tell whether a thumb is on the right side, whether a fist reads clearly behind a spark or whether the performance feels like the character.

### Check the signatures

Rebuild with `node build.js` after a simulation change. The draft loader replaces only one fighter’s drawings and controller. Run `node scripts/browser-use/motion.js vip sb` for Switch Heel or replace `vip` with another fighter ID. Run `node --test test/signatures.test.js test/cpu.test.js test/net/lockstep.test.js` to check the input rules, CPU decisions and two-player timing. The [full motion check](#check-motion-automatically) adds keyboard, touch and gamepad input through both builds.

With the [local server](#run-the-first-comparison) running, compare the replays below. Use `&left` to mirror any take and `&record` for a silent capture. The first half second shows guard. Count move ticks from the press.

| Move | What to watch |
| --- | --- |
| [Kickback](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sb) | Stamp on 13. Keep the rear shoe planted through 16 and drive past the start into the hook on 19–22. Compare [54 gas](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sb&meter=54&follow=sn) with [Cannon at 55](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sb&meter=55&follow=sn&gap=320) and [Rush at 55](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sb&meter=55&follow=ss&gap=320). Only one finish can hit. |
| [Parry and Riposte](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sb) | The glove can catch from 0 through 20. Rex kicks into it on tick 8. Hold the boot through the freeze, then aim the blade from the rear. Compare the [empty glove](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sb&miss) and [Butt Blade follow-up](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sb&meter=60&follow=ss). |
| [Switch Heel](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sb) | Keep the jet visible across the ponytail. Take off on 6, turn on 18, plant the second palm on 30 and hit on 44–46. Compare [standing guard from the new side](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sb&guard=high) with the [fold at the wall](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sb&wall). |
| [Fire Mission](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb) | Ejection on 14 fixes the aim at capsule age zero. Compare a [short arc](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&gap=140) with a [long arc](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&gap=300). [Tap again at age 10](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&follow=10&gap=195). Check the seam, cyan wrist and six warning ticks. Keep the capsule visible through the last warning frame. The bomb and explosion share its sheet. |
| [Ring Toss](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sb&wall=self) | Watch the step on 8–16 and the hands closing on 16. Compare the [short clinch](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sb&gap=105). Follow the opponent above the clasped palms, through the turn and into the pavement. Repeat against [Viper](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sb&opponent=vip&left) and compare a [miss](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sb&gap=240). |
| [Royal Flush](http://127.0.0.1:8000/test/animation.html?fighter=wiz&play=sb) | Follow the brass ring to the portal in front of Gasdini. The portal reflects shots, counters melee strikes with knockback before firing, and shoots a delayed blast if unchallenged. |
| [Bubble Lift](http://127.0.0.1:8000/test/animation.html?fighter=hip&play=sb) | Trace two outlets at once. A bubble leaves the mouth while a short rear puff kicks back. |
| [Honey Hunt](http://127.0.0.1:8000/test/animation.html?fighter=bee&play=sb) | Follow each bee past the wings. The second one starts low. Leave the line of attack after they commit. |
| [Return Code](http://127.0.0.1:8000/test/animation.html?fighter=bot&play=sb) | Rex fires four ticks early. The shield sends his shot back with its original artwork. Compare [an empty shield](http://127.0.0.1:8000/test/animation.html?fighter=bot&play=sb&miss). |
| [Rope Break](http://127.0.0.1:8000/test/animation.html?fighter=pep&play=sb) | Leave room behind the wrestler. Check the three puffs and the backward arc. Compare at the [rear wall](http://127.0.0.1:8000/test/animation.html?fighter=pep&play=sb&wall=self). |
| [Bean Ball](http://127.0.0.1:8000/test/animation.html?fighter=pin&play=sb) | Check the gunfighter’s kickback against the first frame of the bean. It bounces once before reaching the defender. |
| [Croissant](http://127.0.0.1:8000/test/animation.html?fighter=bri&play=sb) | The return can hit a second time. Try [a longer throw](http://127.0.0.1:8000/test/animation.html?fighter=bri&play=sb&gap=475). |
| [Smoke Swap](http://127.0.0.1:8000/test/animation.html?fighter=sku&play=sb) | A purple cloud marks the exit. The heel hits from behind. Check [the front attack against a cornered rival](http://127.0.0.1:8000/test/animation.html?fighter=sku&play=sb&wall=rival). |
| [Whoopie Trap](http://127.0.0.1:8000/test/animation.html?fighter=hon&play=sb) | The partner runs into the armed cushion. Compare [a stationary partner](http://127.0.0.1:8000/test/animation.html?fighter=hon&play=sb&miss). The red pad sits under Honkers before he slides away. |
| [Fault Line](http://127.0.0.1:8000/test/animation.html?fighter=mag&play=sb) | Watch the crack travel to the warning ring. The column grows after the impact freeze and fades after one hit. |

For a counter or grab, inspect the second animation clock with `moves=gas_riposte` or `moves=tit_toss` on that fighter’s sheet. A sheet cannot show a collision, the victim’s travel or which side owns the landing. Use the live replays for those checks.

**Check the push-off.** The motion test measures the rear shoe against the street in both directions. Allow at most five units of drift on Rex’s return (ticks 13–16) and Titan’s step (7–11). Check close contact and a full miss. Register the drawing against the distance the fighter actually traveled, including a skid shortened by the wall or a step stopped by the rival.

**Test what the player sees.** A cue on the current drawing tells the player what the next input will do. Kira’s wrist and capsule light at ages 3–14 for presses on ticks 4–15. Compare the [last accepted tap](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&follow=15) with [one tick late](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&follow=16). During a freeze, keep an accepted tap until play resumes. Run `node --test test/kira-animation.test.js test/signatures.test.js` to check the visible cue, the warning countdown and the same input during a freeze.

### Major Kira on Bean Street

[Kira’s jab](http://127.0.0.1:8000/test/animation.html?fighter=kir&check=jab) is active on ticks 4–7. Against a standing Rex, [158 connects](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=jab&gap=158) and [159 misses](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=jab&gap=159&left). The hand reaches +81 on tick 3, +120 on contact and +81 on tick 8. Both boots stay at −36 and +76. Use [the live combo](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=combo&gap=121) to check the cross. Holding the boot in place originally pulled the fist almost 19 units short. A longer contact drawing kept the punch in range.

![Major Kira’s jab and kick with their active windows highlighted](design/kira-contact-check.png)

In [Carpet Bomber](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sx&gap=310), watch the diagonal drawings carry her from takeoff into level flight. The original change on tick 29 shifted the body center 105 units in one tick. Check [the turn into flight](http://127.0.0.1:8000/test/animation.html?fighter=kir&moves=sx&ticks=17,22,26,29,32,36) and [the descent](http://127.0.0.1:8000/test/animation.html?fighter=kir&moves=sx&ticks=72,77,81,85,88,92&left). The simulation drops six bombs eight ticks apart from 32 through 72.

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
| [Viper’s drawings](../art/vip), [controller](../src/vip.js) and [tests](../test/viper-animation.test.js) | Follow a held guard into a jab, a moving kick or a jump. Use the ambush to study a move that changes sides after contact. |
| [Kira’s drawings](../art/kir), [controller](../src/kir.js) and [tests](../test/kira-animation.test.js) | Follow a planted cross, a slide, a launch into a controllable jump and a six-drop flight. |
| [Effects](../src/fx.js) and [match loop](../src/main.js) | Sample the pose during the simulation step, place the effects, then draw the stage, trails, fighters and foreground. |

## Start with the right four references

| Fighter | Approved sheets | First difficult shot to prove on Bean Street |
| --- | --- | --- |
| Sir Gaston `gas` | [Turnaround](design/gaston-turnaround.png) · [Face](design/gaston-expressions.png) · [Poses](design/gaston-poses.png) · [Specials](design/gaston-specials.png) | Keep both hands empty. In Crescent Cut the lime gas itself forms the blade at his rear. Show a clear side silhouette and let the coat tails trail. Test the blade on ticks 6–24 and the wave spawned on tick 16. |
| Viper `vip` | [Turnaround](design/viper-turnaround.png) · [Face](design/viper-expressions.png) · [Poses](design/viper-poses.png) · [Specials](design/viper-specials.png) | Keep a low, still guard. Take Jet Kick from ground to flight and back with the ponytail following late. Check hits on ticks 6–24. Silent But Deadly needs distinct miss and successful ambush sequences. |
| Major Kira `kir` | [Turnaround](design/kira-turnaround.png) · [Face](design/kira-expressions.png) · [Poses](design/kira-poses.png) · [Specials](design/kira-specials.png) | Preserve the lean muscular build, square shoulders and khaki combat shorts. In Stink Grenade the capsule launches from the back of the shorts on tick 14. Check the muzzle point in both directions. |
| Titan `tit` | [Turnaround](design/titan-turnaround.png) · [Face](design/titan-expressions.png) · [Poses](design/titan-poses.png) · [Specials](design/titan-specials.png) | Preserve the broad palms, low center of gravity and cape. Lead Bunker Buster with a backward hip check. Turn away for Fog Bank. Land Seismic Toot on his seat with both boots clear of the street. |

## Draw the performance

1. **Lock the guard.** Judge one clean, right-facing guard beside Rex at the normal camera on Bean Street. For the first jab, use the guard and its contact pose as the two full-body references. After the jab passes, draw the low point of the breath and use both guards for the rest of the set. Use the turnaround to resolve hidden costume surfaces, the pose sheet for a normal strike and the special sheet for a gas move.
2. **Work backward from contact.** Draw the first active frame at actual reach. Then draw anticipation, the passing pose just before contact, follow-through, braking and the path back to a playable stance. Keep the head size, glove or hand volume and shoe length consistent. Measure visible height independently for a crouch, a jump tuck and an upright pose.
3. **Keep a whole body in every drawing.** Separate rotating torso, waistband and glove pieces produced floating belts, broken waists and swapped thumbs on Rex. Check the underside of the chin, near and far thumbs, continuous waist and planted soles at enlargement. Redraw a broken key before adding in-betweens.
4. **Request one short action per sheet.** A 4 × 2 grid works for tight variations. Use 3 × 2 for broader actions and wider cells for a kick or fall. Keep all silhouettes separate with transparent gutters. Inspect the alpha channel, including between scarf tips, fingers and shoes. A checkerboard or painted background baked into the pixels fails this check.
5. **Draw effects separately.** Register the narrow end of a jet at the emission point. Register the striking mass of a projectile at its collision center. Keep the smoke, text, dust and contact spark clear of both faces. For a turn, draw the back view between facing directions.

A prompt pattern for a single move follows. Replace every bracketed phrase and give the generator the actual references.

> Use the two full-body guards as the exact identity and line model. Use [pose reference] for [pose and direction]. Draw [fighter and unique visible features] in the same hand-inked, cel-shaded arcade style. Produce six separate full-body drawings in three equal columns and two rows. Read across each row. The fighter faces screen right. Hold [support foot] in one place. Keep the camera, head size, light, proportions and costume consistent. Draw [load], [coil], [passing pose], [exact contact point and angle], [follow-through], [recovery]. Let [hair or clothing] trail the action. Include both hands and both feet in each drawing. Transparent background, clear padding, no floor shadow, labels, other actors or effects.

## Register and pack

Use Node and the `cwebp` and `dwebp` commands from libwebp to author art. Playing the game and rebuilding the HTML from a committed atlas only require the existing game and build files.

Store accepted lossless masters in `art/<id>/<clip>.webp`. Keep the original PNGs, prompts and reference order with the production archive. The clip name must match the key in `art/<id>/layout.json`. Convert the new guard in a scratch directory before installing it. Compare it with Kira’s guard in the first cell of her jab and Viper’s separate guard.

```sh
study=$(mktemp -d)
cwebp -lossless -z 5 idle.png -o "$study/guard.webp"
node tools/pack-fighter.js --measure "$study/guard.webp" 1 1
node tools/pack-fighter.js --measure art/kir/jab.webp 3 2
node tools/pack-fighter.js --measure art/vip/idle.webp 1 1
node tools/pack-fighter.js --measure art/vip/jab.webp 3 2
```

Expect one measured rectangle per drawing. Check the silhouettes over a dark backing. A PNG can have an alpha channel and still contain a gray wash over the whole sheet. The packer treats alpha values of 64 or above as visible. A “no clear background” error gives the minimum alpha found. Request a transparent cutout with the same pose and remeasure it. A stepped seam only helps where clear space already exists.

- Set `density` to the number of texture pixels per logical game unit. Start at 1. The stage is 1280 × 720 logical units, with the floor at y = 612.
- Each sheet has `columns` and a row-major `cels` array. The row count is inferred. A body entry is `[visibleHeight, rootFromLeft, lift]` in game units. Lift defaults to zero. The packer trims transparent padding and scales uniformly. A planted pose puts the lowest ink on the floor. For airborne frames, lift is the distance from the lowest ink to the simulated foot line.
- Measure from the visible left edge. The `base` column lists ink spans in the bottom 4% of the drawing. Identify the supporting shoe by eye. Rex’s first guard measures 300 × 477 with ink at 1–62 and 201–299. At height 291, the rear sole’s center lands at `31.5 × 291 / 477 ≈ 19`. A root of 90 puts it 71 units behind him. The front sole is 63 units ahead. Recheck the belt. Centering each rectangle makes feet slide when a fist extends.
- For a planted jab, compare the distance between soles across drawings. Viper’s rear boot initially held steady while the front boot jumped ten units forward on the wind-up. Moving the pivot would have shifted both boots. Match the span to guard by adjusting the height, then line up the rear sole and check the head and hands. If they change size, redraw the pose.
- With `effect: true`, use `[displayWidth, sourceAnchorX, sourceAnchorY]`. The last two values are source pixels from the visible top left. Use a separate entry for each drawing, since the smoke contour changes.
- A `null` skips a body drawing without renumbering the rest of the sheet. Runtime numbers start at 1. A negative number mirrors one drawing locally. If disjoint silhouettes share a column, inspect the pixels and record a stepped seam. Rex’s `air` sheet uses `row: 1` for the second row and `column: 2` for the boundary after the second drawing. The cut follows x = 990 above y = 852 and x = 1024 below it. Both the packer and `--measure` read these seams from the adjacent layout. Redraw touching silhouettes.
- Pack the draft. Substitute the fighter ID for `tit`. The packer writes `src/<id>.webp` and `src/<id>-frames.js`. Edit the layout to change registration. Keep the generated rectangles and bitmap together.

```sh
node tools/pack-fighter.js tit
```

The atlas must fit within 4096 × 4096. Check decoded memory as well as file size. Each pixel needs four bytes in RGBA. Titan’s 4,048 × 4,094 atlas has 179 body and 18 effect drawings and uses about 63 MiB when decoded. Count unused keys before reducing density. A density change can move the measured sole by a pixel even at the same display height. Repeat the walk, stop and contact checks on the new bitmap and register any shifted support points. Check startup and the first mirror match on a phone.

The packer reserves the names `density` and `src`. It stages the bitmap and frame file together. The [build check](../tools/fighter-atlas.js) and draft preview verify that the two match. Different fighters can export in parallel. A busy output means another writer has claimed `src/.<id>-packing`. If a crash left that directory behind, confirm the writer has stopped, move the directory aside, repack the fighter from the masters and rebuild both editions.

## Audition a draft on Bean Street

Use the [local server](#run-the-first-comparison). Open [the Rex draft example](http://127.0.0.1:8000/test/animation.html?fighter=rex&draft&play=ss&gap=280). Change the fighter, move and spacing in the URL. These links play the existing roster through the game’s input path and reset between takes.

| Fighter | Special to try after the basics | What to change for the second take |
| --- | --- | --- |
| Gaston | [Crescent Cut](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sn&gap=250) | Add `&left` and check which edge of the coat the blade emerges from. |
| Viper | [Jet Kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=280&left) | Increase `gap` to 700 and check the miss and landing. |
| Kira | [Stink Grenade](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sn&gap=420) | Set `meter=0` to check the empty-tank attempt. |
| Titan | [Bunker Buster](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&gap=270&left) | Use `play=sd` to compare the flying hip check with the seated drop. |

1. Pack the guard and the move under review. Write the controller in `src/<id>.js` using the interface below. A registration takes over the entire fighter. Cover idle, the chosen moves and their recovery. A draft may hold guard on an unexpected state. Restrict draft replays to the authored moves. The links above use the latest build.
2. Add `&draft` to the preview URL. The preview loads the local rectangles, atlas and controller for that fighter into an isolated copy of the game. The game builds stay unchanged. Repack after editing a drawing or its pivot. Reload after changing timing.
3. Check the release in the [frame viewer](#inspect-a-move) with `&draft`. Review a hit, a miss and a reversed take in motion. Keep rejected sheets and exploratory videos outside the checkout. Save the accepted guard and strike sheets, layout, controller and packed pair. Record the replay URL, difficult ticks and what to inspect in a worked example here, as for Titan.
4. Expand in groups. Finish walking, stopping, turning, jumping and landing. Then normals and cancels, guard and reactions, knockdown and recovery, specials and effects, entrance and victory. Confirm every group at game speed before adding the fighter to the build.

The preview plays one action or string in a loop. Set `gap` from 90 to 1000 and use `&left` to reverse the take. Choose `opponent=<id>` for a different matchup or a mirror. Add `guard=high` to hold away or `guard=low` to crouch and hold away. Standing guard walks backward before contact, so start close. Each take starts with enough gas unless you specify `meter`.

Add `&wall` to put the opponent at the far edge while keeping the same gap. Add `&left` for the other corner. Set the opponent’s starting health with `hp=1` through `hp=100`. A knockout plays through the victory pose. Compare [Viper’s kick against the wall](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=204&wall) with [a finish in the other corner](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=204&wall&left&hp=1).

For a lighting check, keep the camera, gap and inputs fixed. Compare the ponytail, boot and gas trail on [Bean Street](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=298&left), [the temple](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=298&left&stage=temple) and [the marsh](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=298&left&stage=swamp). All `play` links default to `stage=street`.

| Playback | What to inspect |
| --- | --- |
| `idle`, `walk`, `retreat`, `dash`, `jump`, `crouch` | The push into motion, support foot and return to guard. |
| `footwork` | Approach, stop, retreat, reverse twice, settle, then step into a jab. |
| `crossover` | Jump past the opponent, hold direction through landing, stop, crouch and rise into another step. |
| `wake`, `wakeTurn` | Take a sweep from Rex. In the second take he follows with Ripper Rush while the fighter is down. |
| `jab`, `jab2`, `kick`, `cp`, `sweep`, `jp`, `jk` | The second punch requires the first one to land. Jump punch and jump kick start with a real jump. |
| `basics`, `chain`, `combo`, `low` | Separate jab and kick, jab into kick, [jab → cross → kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&opponent=gas&play=combo&gap=139) and [crouch punch → sweep](http://127.0.0.1:8000/test/animation.html?fighter=gas&opponent=tit&play=low&gap=120&left). |
| `sn`, `ss`, `sd`, `sb`, `sx` | Neutral, forward, down, [away](#check-the-signatures) and super. |
| `backdash`, `rex_throw`, `rex_overhead` | Rex’s moves. Every opponent can escape his grab. |

## Time the drawings

Start with [Titan’s controller](../src/tit.js) and [layout](../art/tit/layout.json). In `src/<id>.js`, register the fighter once. The minimum for a strike study is `FF.cels.register('tit', FF.titFrames, { pose, advance, releaseOrigin })`, substituting the new ID in both places. Look up the move by `f.mv` while `f.st === 'atk'`. Sample it at `f.t`, which stops on impact. For the first three actions, default to guard and skip effects.

- `pose(f, S, motion)` returns a drawing. Use `FF.cels.cel` for one drawing, `sheet` for a sequence from one master, and `sequence` for several masters. Titan’s kick uses `[7, 'kickPass', 1]` followed by `[8, 'kickContact', 1]`. The pose must also work without history for previews. Support idle and victory in the menus.
- `advance(actor, f, S, hint)` selects the drawing once per combat step and sets `actor.pose` plus the world-space head, hip and gas coordinates. Keep visual history on the actor. A peer correction can include a footwork hint. Always support the three-argument call.
- `releaseOrigin(event)` handles emissions with a recorded pre-recoil position. Use the release drawing and the event’s position. Reading the last displayed pose can put a cloud on the wrong side after a pivot.
- `palette(pixels)` remaps a distinctive material for the second corner. Compare both colors during selection, the fight and victory. Preserve skin, white wraps, metal and gold. Check the edges of cloth in motion.
- `jet(ctx, actor, f)` draws attached effects behind the body. `foreground(ctx, actor, f)` draws the near edge after the body. [Gaston’s Whirlwind](../src/gas.js) clips one painted ellipse into two passes at the same height. Check his coat between them during a turn.
- `projectiles` maps a projectile kind to a function taking `(ctx, projectile, art)`. In [fx.js](../src/fx.js) a redirected shot keeps the original fighter’s drawing and follows the new velocity. Test it against PU 3000’s Return Code. Titan’s expanding super draws behind him. The traveling quake, Fog Bank and Crescent Cut draw in front.

Measure each attachment from the drawing’s pivot with positive x forward and positive height upward. For pose `p`, a point `[x, height]` lands at `f.x + f.f * (p.dx + Math.sign(p.number) * x)` and `f.y - p.lift - height`. Check the head, hip, seat and emission direction after a flip.

For a planted strike, subtract the distance the attack actually drove the fighter forward. An opponent can also push the fighter or rise from the floor under them. In one corner Viper moved 86 units when the fighters separated. Pinning her boot to the original spot left her drawn over the opponent with the kick pointing offstage. [Viper’s controller](../src/vip.js) limits each correction to the forward movement the attack could produce that tick. Stop accumulating during hit stop. Ease off the correction as the other foot takes the weight.

Use the 60 Hz simulation tick. A key such as `[4, 4]` starts drawing 4 on tick 4 and holds until the next key. Keep movement, damage and collision in the simulation. A render pass can repeat, get skipped or draw a trail several times. None of those should advance the move.

Start an attack from the top and bottom of the guard loop. Replaying guard drawing 1 for a single tick can make the head pop down and back up. If the first beat is a hold, carry the actual incoming drawing through tick 0.

Check a [jab into kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=chain&gap=175) separately. With `play=chain` the kick input arrives during the jab’s hit stop. Follow the extended fist into the kick’s wind-up. For a late cancel on jab ticks 12–14, Titan has already opened his hands. Start from that guard so the fist stays open.

Rex’s standard guard lasts 48 ticks. In order, the exposures are `8, 5, 3, 2, 3, 4, 7, 4, 2, 3, 4, 3` for `idle 1, idle 2, settle, shift, idle 3, idle 4, idle 5, idle 6, shift, settle, idle 7, idle 8`. Hold weight at the extremes. Pass quickly through the change of direction. Give the next fighter their own rhythm.

Titan takes 52 ticks per breath. In [the guard loop](http://127.0.0.1:8000/test/animation.html?fighter=tit&moves=idle&ticks=0,9,15,22,32,37,43,52), compare ticks 22, 32 and 37. The clasps stay on his shoulders. As his chest starts to drop on 32, the crest of the cape hangs high for five more ticks and the hem swings outward. Check the attachment, crest and hem separately when drawing loose cloth.

Watch Viper’s lower hand at [49 gas](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=idle&meter=49) and [50](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=idle&meter=50). It closes as she restrains her breathing. At [75](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=idle&meter=75) she draws her shoulders in. At [100](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=idle&meter=100) watch the ponytail tip against her still body. [Interrupt with a jab](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jab&meter=100&gap=155) to check the hand opens again on recovery.

### Contacts and cancels

After drawing all seven normal attacks, run [the draft contact check](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&check=normals). It checks both facings on every active tick using the same test as the packaged game. The first four rows show jab, cross, standing kick and low punch. The last three show sweep, jumping punch and jumping kick. The second column is the last wind-up drawing. The third is first contact. The sixth is the first drawing after the active window.

Compare [Viper’s jumping kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jk&gap=155&left) with [her sweep on a miss](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sweep&gap=208). The active check catches a short boot in flight. A leg that extends too early and pulls back on contact can still pass. Follow the toe through the entire arc, including the frames before and after the orange box appears.

For `play=jp` and `play=jk`, `airTick` sets the button press after takeoff. The default is 24. The last press with a visible airborne drawing is 51 for Viper, 50 for Kira and 45 for Titan. Against Rex at gap 166, try Viper’s [early kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jk&gap=166&airTick=2), [late kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jk&gap=166&airTick=46&left) and [interrupted kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jk&gap=166&airTick=50). Keep the eyes clear of the health bar at the apex. The late kick gets one active tick before landing. The last attempt lands during startup.

Check the push-off in the moving replay. The first displayed jump tick is 1, with both feet still at floor height. A drawing used only at jump tick 0 appears on a manually posed sheet but never plays in a match.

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

## Build a fighting step

Run the [footwork replay](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=footwork) at normal speed. Follow the belt against the storefront, then watch the shoes against the pavement. Change the fighter ID to try the same inputs on anyone. Add `&left` to reverse the camera-side starting position and `&draft` for a local repack.

| Fighter | Full stride | What carries the weight | Compare |
| --- | --- | --- | --- |
| Titan | 74 units | Load a bent knee before the free boot leaves. Move the buckle and shoulders over the support. Let the cape finish each transfer last. | [Heavy step](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=footwork&left) |
| Gaston | 85 units | Keep the chin lifted and the rear glove composed. Lead with the toe of the fencing boot. Let the coat tails trail the pelvis. | [Fencing step](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=footwork&left) |
| Rex | 87 units | Keep his chin behind the glove. Let the front sneaker skim forward and the rear catch up under the hips. | [Boxing shuffle](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=footwork) |
| Viper | 64 units | Keep her shoulders low. Lift the heel clear before reaching forward. Let the ponytail follow the step without dropping her head. | [Viper’s approach](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=footwork&gap=480) |

1. **Mark the contacts.** Trace both soles, belt center and head from guard. Draw the lead foot lifting, reaching and taking weight, then the rear heel lifting and the boot gathering. Keep the lead foot ahead throughout. The rear foot opens a retreat. Include a drawing with both soles down for each transfer.
2. **Choose a stride in stage units.** One stride ends when the same foot returns to the same phase. At 60 ticks per second, multiply the fighter’s forward speed by the intended tick count for a first estimate. Retreat speed is 78% of forward speed. Use actual signed travel, `(f.x - previousX) * f.f`, when sampling. A fighter pressing into a wall can still have velocity.
3. **Register a support and a body path.** Measure the planted shoe’s center relative to the drawing pivot. Use `dx = (plantX - f.x) * f.f - shoeX` with the shoe in fighter-local coordinates. Negate `shoeX` only when the cel number itself is negative. Plot the resulting belt and head positions in stage space. If the body stays put and then leaps on the transfer, add a passing pose with the hips farther across the planted leg. Offsetting the whole drawing also moves the boot.
4. **Break the loop deliberately.** Release and reverse on the opening step, between contacts and just after the feet exchange weight. Let the free foot land, keep the support and carry that stance into a jab. Check a [blocked approach](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=footwork&gap=100), a wall, a jump landing and a side swap. Stop the stride during hit stop. A render pass must never advance it.

Use [`FF.cels.walkCycle`](../src/cels.js) for whole-body steps. Give it the stride length and keys in the form `[first distance, clip, drawing, registered distance]`. In [Gaston’s fencing step](../src/gas.js), `[4, 'fence', 1, 10]` starts at four units of travel. The artist positioned that drawing for ten units. At six units, `walk(6)` supplies a four-unit correction. `phase(distance)` wraps either direction into the same cycle so a reversal retraces the plant. Keep the initial support, stop poses and transition timing in the fighter’s controller.

Watch [the crossover](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=crossover) from both sides. The first visible step should start under the landing stance. If the fighter jumps straight into the middle of a stride, check whether the controller counted travel while the landing, pivot or crouch recovery was still on screen. Start measuring from the stance the player actually sees.

Slow down [Viper landing past Rex](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=crossover&gap=146&left) around tick 53. Her facing changes while the landing still has time left. Follow the ponytail across her head. If it switches sides twice, check whether the new facing flipped the outgoing landing drawing before the turn began.

Use `FF.cels.walkDistance(f, previousX)` for the distance since the last step. A rejoining player has no previous foot position. The simulation records the position, clock and direction at the start of the current walk in `f.walkStart`. A reversal keeps that origin. A change of facing starts a new plant. If an older snapshot lacks the origin, the helper estimates travel from velocity and time. Test both sides, including a low guard under a jumping opponent and a reversal that crosses the original position.

The effective stride can start later than the physical walk, for example while Titan is still rising. On a correction, [the host](../src/net.js) sends the optional result of `footworkHint(motion)` alongside the simulation snapshot. Keep it small. Send the signed travel, hold counters and flags needed to reconstruct the step using local drawings. Check each counter’s range before applying it. Test a fresh actor in the middle of the transition, at the wall and after a one-tick pause using the [rejoin checks](../test/cels.test.js).

Run the [pixel check](http://127.0.0.1:8000/test/animation.html?fighter=tit&feet) in both the draft and the build. It walks 50 ticks, reverses for 17 and releases for 11, in both directions from both sides. Read the two rows against the fixed grid. Green marks the centers of the opaque patches in the bottom ten units. Blue follows the horizontal center of the whole silhouette. Look for one green mark staying still as blue moves smoothly across it. Add `&left` to inspect the other side.

For a drawn fighter the check also holds movement for 1 through 32 ticks, then watches each stop for 11 ticks. Read `release +6` as the sixth tick after letting go. Viper’s first long stride went straight from a wide stance to guard when the player released after 29 ticks. One foot stayed planted, but her body jumped 26 units. Narrow the stance in stages and transfer the weight before the trailing foot settles. Check the same transition [while retreating](http://127.0.0.1:8000/test/animation.html?fighter=vip&feet&left).

![Titan, Gaston and Rex advancing in roughly 20-unit increments, with green sole markers and a blue line under the body](design/footwork-check.png)

Read across Titan’s row. The back boot stays on the same grid line in the first three panels. The front heel touches in the third and takes the load in the fourth. By the fifth, the back boot has landed one stride forward. Compare the distance he covers per tick with Rex in the bottom row.

The [check](../test/footwork-check.js) flags lost ground contact, no single-foot support, a gap above four units between successive support points, a one-tick body shift above 16 units or more than four consecutive nearly stationary ticks while walking. Body shift includes vertical motion. Viper once moved 15 units across and 14 up on a single tick. That 21-unit diagonal jump made her head dip and spring back with every step. Watch the reported transition at phone size. A dragging cape can masquerade as a foot.

[The shared animator](../src/anim.js) samples the controller once per simulation step. All 15 fighters supply whole-body drawings. Rejoin tests check the walking phase, a reversal, a stopped step and a crouch. Keep footwork hints out of combat decisions.

## Shared sheets for the ten fighters after Titan

Start with the [design sheets](game-design.md#character-sheets-for-the-rest-of-the-cast). Use [Pinto’s controller](../src/pin.js), [layout](../art/pin/layout.json) and [art](../art/pin) as a worked example. Each numbered pose is one complete drawing. The common sheet order lets [stance.js](../src/stance.js) time a jab or a fall once. Keep the acting, steps, striking exceptions, release points and five gas moves in the fighter’s controller.

| Sheet | Drawings and decisions |
| --- | --- |
| `guard` | Draw six breaths, two transitional poses and a win pose. Set the guard order and its exposure times in `guard` and `tempo`. The last time is the length of one loop. |
| `basics`, `kick`, `low`, `air` | Separate the rising knee, full extension and folded return. Measure contact at the height of the hitbox. A long arm can still miss above the target. |
| `contact` | The first row gives more options for punch, cross, low punch and sweep. The middle row keeps air attacks moving during their active window. The final row shows the fighter caught in a throw. |
| `stride`, `transfer`, `balance` | Choose a lead lift, heel contact, double support and a rear step. The last four stride drawings are the forward dash. Use only the sheets the performance needs. Set unused slots to `null` in the layout. The full drawings stay in the source sheet. |
| `hurt`, `fall` | Separate high and low guard, face and body hits, the airborne tumble, landing, lying flat and getting to the feet. |
| `fire`, `drive` | Start from the individual special poses. Include the turn, charge, release, follow-through and return. The sheet names carry no timing. |
| `intake`, `ambush`, `blackout` | PU 3000 braces around the exhaust and compresses a load of scrap. Smudge uses a dedicated back kick and a separate turn for his super. Give a new pose its own sheet when a shared sequence blurs the action. |
| `effects` | Pack four vent frames followed by eight prop or effect frames. The layout sets the origin of each at a nominal width of 200. [emissions.js](../src/emissions.js) positions each frame on the appropriate side of the body. |

**Register a step.** Each `steps` entry gives the distance along the stride, sheet, drawing number and horizontal registration. End on the first pose one stride farther along. The renderer selects the closest drawing and subtracts actual travel, so a held drawing stays still against the pavement. For each weight transfer, measure the outgoing and incoming shoe against the same street coordinate. Check the mass of the torso too. The tail, cloak and staff can all skew the silhouette.

**Stop at every phase.** A `brakes` key gives the first distance covered, sheet, drawing, street registration and final offset in guard. Use a drawing that shares a support with both the walking pose and the next guard. Check [Pinto’s forward and backward stops](http://127.0.0.1:8000/test/animation.html?fighter=pin&feet) and reverse direction while a boot is raised.

**Check where the gas starts.** Set `vents` from the root of each drawing in world units, with positive Y up. Check the first displayed tick after each emission, including repeated shots. Projectile offsets in [sim.js](../src/sim.js) are multiplied by the fighter’s scale. For [Gasdini](http://127.0.0.1:8000/test/animation.html?fighter=wiz&play=sb&gap=380), watch the ring tip and the cheeks in the portal separately. For [Hiccup](http://127.0.0.1:8000/test/animation.html?fighter=hip&play=sx&gap=410), check the mouth and the rear at the same time. For [El Rey del Gas](http://127.0.0.1:8000/test/animation.html?fighter=pep&play=sd&gap=240), the gas hits the floor before the boots land. His roster key is `pep`.

**Check an impact.** Use `node --test test/cast.test.js test/cels.test.js` to catch side-dependent damage, missing projectiles, launch drift and broken recoveries. A ground effect can outlive its hit. Check the cushion, eruption and seated splash during the freeze and after it. A reflected rock leaves Magmo’s flame under PU 3000’s control.

**Rebuild the picker.** After changing a menu pose, its layout or the idle sequence, run `node tools/pack-lineup.js` after packing the fighter. This reads the lossless masters for the visible idle drawings. The hosted game requests the lineup and impact textures at the title, then decodes the two fighters chosen for a match. The direct training link loads Rex and impact first. Check a mirror match and a different pair after returning to the menu.

## Moving effects and reactions

**Viper.** In [Poot Shot](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sn&gap=405), watch the two launches on displayed ticks 13 and 23. The caption should pulse once per launch without overlapping itself. For Jet Kick, compare [the last hit at 471](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=471) on tick 24 with [a miss at 472](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=472&left). In [Cyclone at 106](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sd&gap=106), check the four contacts on ticks 6, 12, 18 and 24. At [199](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sd&gap=199&left) only the final hit connects, on 31. At 200 she lands harmlessly.

**Silent But Deadly.** Compare [the last catch at 548](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=548), [a miss at 549](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=549) and [a block](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=119&guard=low&left). On a catch, count seven follow-ups from tick 29 through 65, six ticks apart. Check the flash against each visible strike. A miss or block skips the sequence. Try [a knockout on the catch](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&wall&gap=218&hp=4) and [a knockout halfway through](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=238&left&hp=14). Hold the killing pose through the freeze, then return to the victory stance without another strike.

To show a fighter attacking from a different spot, set `actor.presentation` to `{ x, y, face, hidden }` during `advance`. Put `impact: { x, y, dir }` on the contact tick for each super follow-up. Use that position and facing for the head, hip and gas anchors too. Clear the override as soon as the move ends or is interrupted. Check the shadow, the trail and both corners. A hidden fighter should never leave a second shadow at the collision position.

Confirm each follow-up separately. At gap 200, if Rex jumps as the super advances from tick 10 to 11, he can fall out of the catch. The floor protects him from all seven later hits. Titan’s armor can do the opposite and take damage without starting a hit reaction. Compare the [ambush tests](../test/viper-animation.test.js) with the [finishing blast test](../test/cels.test.js). Also check the exact tick the round timer runs out.

**Rising after a sweep.** Compare [an ordinary recovery](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=wake) with [a change of side](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=wakeTurn&left). The default gap is 104. Rex sweeps on input tick 0 and rushes through on 38 in the second take. Watch Viper’s hand brace on the floor and her ponytail follow the kneeling turn. She should face Rex once she stands. The simulation updates facing on the first controllable tick. Check that she holds her stance through that update without a second pivot.

**Titan.** In [Bunker Buster](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&opponent=rex&gap=398), turn his back, throw both feet up and drive his rear into Rex. The last hit against a standing Rex is on tick 30 at gap 398. Repeat at [399](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&opponent=rex&gap=399&left) to see him brake on a miss. For [Fog Bank](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sn&gap=347&left), measure the cape and emission point separately.

**Seismic Toot.** Compare the [close hit](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sd&gap=150&left) with the [traveling wave](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sd&gap=405). Follow the knees up, both soles forward and the seat down to the street. The clock jumps to 177 at landing. Start the waves on that frame. The hips should still be visible as the chest folds and the cape flies up. Brace on a palm, rock onto the boots and drive back to guard.

**Gaston.** In [Crescent Cut](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sn&opponent=tit&gap=370), follow the blade down from the seat, overlap the traveling wave for a beat, then let it separate. In [Excali-Butt](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&opponent=tit&gap=405&left), track the nose over the toes, below the belt and upright again through a forward somersault. Keep the blade rooted at the back of the trousers throughout. Against a standing Rex, compare an early hit on tick 34, the [last hit at 706](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&gap=706) on tick 55 and the [first miss at 707](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&gap=707). The landing advances the clock to 173.

Compare [Gaston’s three blade paths](http://127.0.0.1:8000/test/animation.html?fighter=gas&moves=sn,ss,sd&ticks=6,9,12,14,16,20&boxes). Read down the rows for Crescent Cut, Butt Blade and Whirlwind. The bottom row shows why a spinning effect needs to pass both behind and in front of the fighter.

![Sir Gaston’s three blade paths with emission landmarks and strike windows](design/gaston-contact-check.png)

Check the recoil of the other fighter. A guarded hit opens a blue arc. A clean hit throws gold shards in the direction of impact. Both use [one transparent sheet](../art/impact/contact.webp) registered at the central flash. To change the artwork or anchors, edit [the layout](../art/impact/layout.json), run `node tools/pack-fighter.js impact`, then rebuild. Check [a standing block](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=kick&gap=120&opponent=tit&guard=high&left) and [a low block](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sweep&gap=124&opponent=tit&guard=low).

## Inspect a move

With the local server running, open the [exposure sheet](http://127.0.0.1:8000/test/animation.html). The page reads the built game unless you add `&draft`. These examples show [Rex’s strike windows](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,jab2,kick,sweep&ticks=0,3,4,6,8,10,13&boxes) and [Gaston facing left](http://127.0.0.1:8000/test/animation.html?fighter=gas&moves=idle,sn,ss,sd,sx&ticks=0,6,8,14,16,24&left&boxes).

Use the fighter ID, comma-separated move IDs or special slots (`sn,ss,sd,sb,sx`) and ascending ticks. Add `meter=100` to check the full-pressure stance. The blue rectangle is the hurtbox, the orange rectangle is the active strike and the lime dot marks the emission point. Each panel follows the fighter's root. Check travel, grabs, cancels and reactions against a live opponent.

In this [reference sheet](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,kick,sweep,ss,sd&ticks=0,4,6,8,14,22&boxes), follow the end of the red glove at tick 4, then the sneaker on the kick and sweep at tick 8. The last two rows show how far the seat moves when changing the propulsion angle.

![Rex jab, kick, sweep, rush and uppercut with collision windows at six samples](design/rex-contact-check.png)

One video frame can cover multiple simulation ticks. For a one-tick transition, run `node --test test/*-animation.test.js`. The [Titan checks](../test/titan-animation.test.js) step the game once per input sample. With punch on tick 0 and kick on tick 6 at a gap of 175, the kick begins on input tick 9. Its first drawing carries the fist back from the jab. An isolated kick in the frame viewer starts from guard.

Run `node --test test/cast.test.js test/cels.test.js test/*-animation.test.js` and `node build.js`, then open the [fighter rendering check](http://127.0.0.1:8000/test/fighter-render.html). Wait for the pass or failure line. It checks footwork across the roster, then covers both editions of the drawn fighters for the training picker, mirror colors, guard, strike reach, reflected shots and input buffering.

The [rejoin tests](../test/cels.test.js) read the roster from the simulation. Add measured guard contacts to `guardSoles` in the [rendering check](../test/fighter-render.html). Each contact gives the center of the shoe and an optional height above the floor. Also try a contact drawing with only the move, fighter and tick. The lineup has no previous step or position to recover.

### Replay a full round

Use `play=round` to exercise the transitions between attacks, reactions and footwork. Each link starts two CPU opponents with separate random seeds, Hard on the left and Normal on the right. The simulation starts from the usual round positions and meter. The same CPU code and seeds repeat the decisions. Cosmetic particles can vary. Add `&record` to save a silent take.

| Match | What to watch |
| --- | --- |
| [Rex against Gaston](http://127.0.0.1:8000/test/animation.html?fighter=rex&opponent=gas&play=round&seeds=19439,45230) | Gaston’s airborne hits, the Ripper Rush recovery, then the final connections of Megaton Blast. |
| [Gaston against Titan](http://127.0.0.1:8000/test/animation.html?fighter=gas&opponent=tit&play=round&seeds=22259,51810) | A backward hip check, low blades, the seated drop and its two waves, then a forward flip across a side change. |
| [Titan against Rex](http://127.0.0.1:8000/test/animation.html?fighter=tit&opponent=rex&play=round&seeds=9674,22445) | Fog Bank, a falling kick, Rising Stink and the expanding ring of The Big One. |
| [Viper against Titan](http://127.0.0.1:8000/test/animation.html?fighter=vip&opponent=tit&play=round&seeds=1030215,287377) | All seven normal attacks and two changes of side. Watch Silent But Deadly at 11 seconds, Poot Shot at 19, Cyclone at 27 and Jet Kick at 30. |
| [Kira against Rex](http://127.0.0.1:8000/test/animation.html?fighter=kir&opponent=rex&play=round&seeds=30244,61711) | All seven normals and four specials. Watch Stink Grenade, Afterburner, Rocket Jump and Carpet Bomber in that order. |

Test network recovery throughout a move. On each tick, take a simulation snapshot, create a fresh actor and advance it against the restored state. Compare the contact drawing, attachment point and tip of a weapon with the uninterrupted performance. The snapshot carries the contact height or throw escape in `f.reaction`. A drawing that depends on a transient event can change after a peer resync.

For knockouts, use `sim.rebounding(f)` to distinguish a launch from a bounce. Both a spent air attack and a rebound set `f.aa`. The simulation can reconstruct the current arc from position, speed and elapsed ticks, even after a correction from an older game. For a walk stop, reuse local history only if the frame, fighter, round and motion still match. A valid hint from the host takes priority.

If a correction needs extra history outside a step, implement `actionHint(motion)` alongside `footworkHint`. Viper carries the incoming stance into the first tick of a cancel, the signed distance of a planted kick, the direction of a fall and the last confirmed ambush contact. Rebuild the drawing locally from validated measurements. Keep an ordinary pose available when a hint is absent or malformed. The [correction tests](../test/cels.test.js) cover a standing kick into a crouching opponent, a throw and both sides of a corner wake-up.

Test an older host too. Walk into a wall from crouch, then restore without the new hint. Viper can cover the entire distance while rising. Her optional `restoreStep` keeps that local history when the fighter, round, match frame, walk origin, walk tick, position, velocity and facing still match. A valid host hint takes priority. If the clocks disagree, start from the measurements in the snapshot.

For example, run [Excali-Butt against a low guard](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&gap=115&guard=low). Repeat with a standing opponent and an armored Titan. The [Gaston tests](../test/gaston-animation.test.js) also compare a block with a clean hit against a crouching Rex at a gap of 460. On the clean hit, Rex starts his airborne reaction before the first impact drawing. Keep the tip on the saved contact height through the freeze, even if the player releases down. A hit as Rex gets up can arrive as late as the landing preparation. Start folding the blade toward the floor once recoil begins.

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

[build.js](../build.js) reads the fighter IDs from the simulation. Pack the fighter and lineup, then run `node build.js --vercel` to rebuild both self-contained editions and the hosted files. Keep the generated rectangles and bitmap together for every atlas.

The hosted build publishes the page after all its textures are in place. Rebuilding in the same directory keeps the last two distinct sets of textures, including across code-only releases. A clean deployment may retire those URLs. In an older tab, check that a failed load offers one retry with the same picks, then a tap to reload the game. If a friend leaves during the retry, the lobby should respond immediately.

- Play at normal speed, then inspect anticipation, contact and recovery one tick at a time. Check both facings, both walls, a side swap, a stopped step and a reversal. The support foot stays in stage space while the other foot moves.
- Check standing and crouching guard, high and body hits, airborne hit, knockdown, wake-up, knockout, entrance, victory, empty gas and each pressure level. Interrupt startup, whiff, block, cancel, land during a move and retry immediately.
- Hold Down through a low punch, a sweep and a low block. The simulation passes through idle between some low states. The fighter should stay down until release, then rise once. Repeat with Down released during recovery.
- Compare the normal camera on Bean Street, both other arenas, selection, versus and results. Check a same-character match, a different opponent, keyboard and phone controls. Keep the second player's palette readable even when the fighters cross.
- In Training on a phone, choose the same fighter twice. Press forward and Fart together, slide to a low attack, refill gas and try the super. Watch whether the touch buttons cover the striking limb or hide which player recovered first.
- Verify the same inputs still produce the same combat outcomes. Play the standalone and artifact builds. Save a normal-speed exchange and the worst contact frames with the source changes. A still pose alone cannot prove the loop.
