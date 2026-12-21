# Fart Fighters | Original five movesets

**Playable now.** The [game](../index.html) gives each fighter a signature on **Away + Fart**. **Toward + Fart** still performs the original side special. The five signatures, their follow-ups and their counters are live. The other move changes in the tables below are design proposals. The [starter experiment](#starter-experiment) measures the proposed basic combos in isolation.

## One input, five decisions

Every fighter starts a new match with 30 gas. Spend it on one of these moves or build toward a 100-gas Super. Each signature works with one press. Keep every gas release visibly attached to the fighter’s rear as the body turns, lifts or recoils.

![Signature poses from left to right. Rex hooks, Gaston raises a glove, Viper vaults, Kira works her wrist trigger and Titan reaches for a clinch.](design/original-five-signatures.png)

| Fighter | Away + Fart · 30 gas | When to press it | How to beat it |
| --- | --- | --- | --- |
| [Rex Stone](#rex-stone) | **Kickback** | They keep jabbing. Slip out and spring back with a hook. | Wait for his heel stamp, guard the hook and hit him back. |
| [Sir Gaston](#sir-gaston) | **Parry and Riposte** | They start a punch or a high kick. Open the glove and let the gas blade answer. | Sweep under the glove or delay the strike. |
| [Viper](#viper) | **Switch Heel** | They guard the front. Vault over them and kick from the far side. | Watch the landing hand. Stand and guard away from her new side. |
| [Major Kira](#major-kira) | **Fire Mission** | They hold their ground. Aim once at launch or burst early if they rush in. | Guard or run under the shot after launch. |
| [Titan](#titan) | **Ring Toss** | They block within a step. Grab them and put their back to the wall. | Jump when both hands open or strike before they close. |

**Controls.** Keep Punch, Kick, Fart and Super on every device. Read direction relative to the opponent when Fart is pressed. Down wins on a downward diagonal. Holding Away alone guards. Signatures start on the ground once the fighter is free to act. A press queued near the end of recovery keeps its selected move through a side change. It cannot cut a basic attack short.

**Cost and defense.** Spend gas at startup, even on a miss or interruption. Insufficient gas gives the usual dud. Holding a button never repeats it. A mid can be blocked standing or crouching. Guard low against sweeps and high against overheads and jumping attacks. A tick is 1/60 of a second. Move timing starts at zero and pauses during impact freezes.

Use the [Bean Street replays](fighter-animation.md#check-the-signatures) to compare the hit, miss and paid finishes. Run `node --test test/signatures.test.js` for timing, guard, interruptions, wall behavior and saved fight states.

### Check signatures against Normal CPU

Run `node test/signature-benchmark.js --check`. Each of the 15 fighters walks in from the opening bell against all 15 opponents, using 100 seeds per opponent. At the first opportunity within 150 stage units of a grounded, unprotected opponent, press Away + Fart once. Repeat the same approach with one standing kick. Let every shot resolve without further input. If the opponent blocks the first bee and gets hit by the second, score one clean hit. Score a block only if no shot lands cleanly.

The [benchmark](../test/signature-benchmark.js) counts clean hits, blocks, misses and attempts that never found an opening. It flags a clean-hit rate below 35% for Gaston, Viper, Titan, Brioche and Magmo. The other ten have a 45% floor. These thresholds apply only to this close approach. To compare a revision, run the same script with `--source-dir` pointing to that revision’s `src` directory. Inspect the individual moves and counters before changing a threshold.

## Punch, Punch, Kick

The proposed changes keep the easy three-hit knockdown and vary the rhythm, shape and finishing distance. A clean sequence builds 25 gas. From the opening 30, that gives every fighter 55 to spend. A guard prevents knockdown. A missed punch breaks the chain.

![Third strikes in the same order. Rex turns his back, Gaston points his toe, Viper hooks inward, Kira drives the sole forward and Titan keeps the shin folded under his knee.](design/original-five-finishers.png)

| Fighter | First Punch | Second Punch | Kick and the next decision |
| --- | --- | --- | --- |
| Rex | **Jab.** Snap the lead glove out and back to his nose. | **Body Hook.** Roll under the shoulder, step in and scoop across the ribs. | **Back Heel.** Look over the shoulder and drive the heel back at belt height. Unwind the scarf. Stay close enough to threaten another jab after wake-up. |
| Gaston | **Cuff Flick.** Inspect the glove, then brush the rival aside with its back. | **Palm Lunge.** Bend the front knee deeply and scoop the opposite palm up under the ribs. | **Toe Skim.** Bow, extend a pointed boot along a shallow rising arc and draw it home. Set up the next exchange at the very tip of the boot. |
| Viper | **Snap Jab.** Shut the open hand just before contact and release it immediately. | **Rising Elbow.** Slip inside and carve a short line upward with the elbow. | **Coil Kick.** Pivot and hook the heel inward. The feet cross on recovery. Finish just outside punch range, ready to attack from either side. |
| Kira | **Rangefinder.** Sight over the palm and strike the sternum with its heel. | **Brace Check.** Stamp the lead boot and drive the bent, bracer-side forearm across the chest. | **Push Boot.** Lean back over the planted leg and drive the full sole forward. Retract along the same line. Set the distance for a delayed airburst. |
| Titan | **Collar Check.** Sink low and stop the rival with a bent arm and open palm. | **Knife-Edge Chop.** Draw a taped hand across his chest and swing it wide. The cape follows. | **Body Knee.** Pull both fists to his ribs and drive a folded knee into the body. Carry the opponent farthest toward the wall. A blocked knee gives them room to act. |

## Rex Stone

**Make them chase the scarf.** Rex can score a hit while giving up very little ground. Anyone who follows every retreat risks running into a glove.

**Kickback.** Turn the hips toward the rival and vent a short, harmless jet. The scarf snaps forward as both sneakers skid back. Stamp the rear heel on tick 13. Spring back the full skid plus a quarter, then hook on 19–22. A full 68-unit skid puts Rex 17 units past his starting spot. Rex stays vulnerable throughout. The wall cuts the skid and return distance together. A close jab can stuff the move there. A patient opponent can block the hook or let it swing short.

One press buys the whole move. Before the stamp, tap Fart alone for an early, low-recoil Toot Cannon, or Toward + Fart for a longer jet step into Ripper Rush. Either costs another 25 and **replaces** the hook. With less than 25 left the hook still comes out. Getting hit clears the choice. Only the selected finish can hit.

| Input | Attack and response |
| --- | --- |
| Down + Punch / Kick | **Body Jab** snaps up from behind tucked elbows. **Sweep** pivots around one planted heel. Block the jab either way, guard low for the sneaker and answer as Rex stands. |
| Air Punch / Kick | **Jump Straight** meets a jumper at face height. **Knee Drop** puts both gloves at his temples and drives a tucked knee steeply down. Step out and catch the staggered landing. |
| Toward + Kick | Keep the overhead hammerfist. The raised glove gives time to stand guard or jab. |
| Punch + Kick | Keep the two-glove clinch and forward shove. Any fighter can escape with Punch + Kick. Rex can double-tap Away for his free backdash and early throw evasion. |
| Fart · 25 | **Toot Cannon.** Plant, turn and fire one belt-high shot from the rear. The recoil opens space. Jump over the shot to punish the turn back. |
| Toward + Fart · 25 | **Ripper Rush.** Drop the shoulder, drive one glove forward on a long rear jet, brake in two steps. Block close and strike during the brake. |
| Down + Fart · 30 | **Rising Stink.** A downward jet sends the glove vertically through an incoming jump. Bait the protected rise and punish the landing. |
| Super · 100 | **Megaton Blast.** Flex both pecs, turn and brace the gloves against the ribs. His knees buckle with each pulse of the sustained beam. Guard the full sequence or clear the lane during the turn. |

**Try it.** Start just inside jab range. Make the jab miss during the skid and land the return hook. Repeat with the opponent waiting. They should get the punish. Compare 54 and 55 gas with a paid finish queued. Expect the hook at 54 and exactly one replacement at 55.

## Sir Gaston

**Make them reach an inch too far.** Gaston fences with empty hands. The lime blade is the fart itself, visibly rooted at his rear. Keep the spare glove behind his back through the pivot.

**Parry and Riposte.** Plant both boots. The white glove catches from the press through tick 20, then closes on 21. Catch one direct frontal mid or overhead, including a jumping strike. Stop the remaining attack and pivot into one automatic blade thrust. The point must physically reach the rival. Aim for the reach of Rex’s standing kick. Longer attacks can be parried with their owner still beyond the point.

Lows, throws, projectiles, clouds, Supers and strikes with active armor beat the glove. On a miss he spends ticks 21–35 exposed while he inspects the cuff. On a damaging riposte, press Toward + Fart to spend another 30 on the existing airborne Butt Blade or take the spacing and save the gas.

| Input | Attack and response |
| --- | --- |
| Down + Punch / Kick | **Court Bow** drops to one knee to tap the belt line. **Heel Hook** draws the boot inward under the coat. Jump the low hook and punish the unwind. |
| Air Punch / Kick | **Glove Fan** swats horizontally with the torso upright. **Heel Arc** folds both boots behind the coat and cuts down in front. Walk underneath before the heel opens. |
| Fart · 20 | **Crescent Cut.** Slice near the pavement and shed one traveling crescent. Let it skim under Rex’s shot and require low guard. A clean outer-toe hit with a solo Toe Skim can flow early into this cut. Allow time to block it. A blocked kick or inner-boot hit gets the full recovery. |
| Toward + Fart · 30 | **Butt Blade.** Replace the airborne triple hit with one long, grounded fencing thrust. Plant the front boot, pivot the hips and retract on the same line. Step beyond the point or block close and punish. |
| Down + Fart · 25 | **Whirlwind.** Two waist-high blade sweeps clear grenade clouds, even on the tick a fuse would burst. Wait for the second sweep before stepping in. |
| Super · 100 | **Excali-Butt.** Salute, dive into the forward somersault, pass head below hips and open into a single blade slam. Guard or evade the arc and answer the landing. |

**Try it.** Time Rex’s kick to touch the open glove. Compare contact on tick 20 with the same kick one tick later. Only the first should earn a riposte. Repeat with a sweep, a Toot Cannon and Titan’s armored Bunker Buster. Each should beat the attempt.

## Viper

**Make them turn around.** The ponytail shows where she came from. The planted palm tells the defender which way to face next.

**Switch Heel.** Plant one hand and fire a narrow jet down and back. Take off on tick 6, aiming one body width past the rival’s position. The arc is visible, vulnerable and fixed once airborne. Plant the other palm and one boot on the far side on tick 30. Look back and whip the free heel high on 44–46. Give the defender at least 12 ticks in which they can act and see that side before the strike. The heel hits once. A clean hit gives Viper a close jab. A close block lets the defender jab her as she unfolds.

A jab can interrupt the first plant and a rising strike can catch the vault. If a wall denies the landing, fold the legs and land empty on the entry side. If positions overlap or reverse after the second plant, the heel misses. Viper also folds if a defender still recovering from an attack has fewer than 12 ticks to respond. Never turn the heel around mid-strike. This leaves instant disappearance and the corner attack to Smudge.

| Input | Attack and response |
| --- | --- |
| Down + Punch / Kick | **Rib Check** darts out of the low guard. **Palm Sweep** braces on one hand and uncoils a straight boot along the floor. Watch for hips rising into the vault or staying low for the sweep. |
| Air Punch / Kick | **Rising Knuckle** intercepts above the shoulder. **Air Scissor** splits the legs horizontally. Only the forward heel strikes. Walk beneath it to make it miss. |
| Fart · 20 | **Poot Shot.** Turn and fire twice from the rear, ten ticks apart. Angle the first dart up through the jump path, then dip the hips for a level second shot. Walk under the first and guard the second, or interrupt between releases. The first keeps flying. |
| Toward + Fart · 25 | **Jet Kick.** A raised knee freezes, then a narrow jet drives the front boot straight ahead. Stay on the entry side. Block and hit the tucked landing. |
| Down + Fart · 30 | **Cyclone.** A tight rising spiral catches close approaches in four beats. The last boot launches. Stay outside the column and hit her on the empty descent. |
| Super · 100 | **Silent But Deadly.** Go still, flicker into one catch, then deliver seven more strikes only if the opening hit holds a surviving opponent. Alternate sides where space allows and finish with a point-blank blast. Guard, evasion, armor that absorbs the opener or a knockout ends pursuit. |

**Try it.** Start beyond jab reach with floor behind the defender. Repeat the vault against someone holding their original guard direction, then someone who switches on the second palm. The first takes a heel, the second gets a punish. Repeat at the wall and expect zero hits.

## Major Kira

**Choose where the blast happens.** The two gas grenades have different jobs. Stink Grenade controls the floor. Fire Mission catches a rival trying to clear it.

**Fire Mission.** Check the cyan bracer, turn, and eject one ring-marked capsule from the back of the shorts on a shallow arc. Drop to one knee and raise the wrist. At ejection, Kira sets the range once, from 180 to about 300 stage units straight ahead. If the opponent crosses behind her, the shot still travels forward at minimum range. Moving after launch can dodge it. Tap Fart again during the wrist flash to pop it closer. Holding the button gives the default. The second tap is free and controls only this capsule.

Count from ejection. The wrist and capsule light just before each valid tap on ticks 4–15. A fresh tap starts a six-tick warning ring. A tap during an impact freeze takes effect as soon as the capsule moves again. Otherwise the ring starts on 22 and bursts on 28. The capsule keeps flying through the warning. Only the burst can hit a fighter, so a rival can run under it. The floor triggers it early. A clash can remove it. Reflection transfers ownership and ends wrist control. At a wall it stops and the fuse continues. One guardable blast, zero lingering clouds.

An interruption before ejection stops the launch. After ejection it ends wrist control and leaves the current fuse running. The same rule keeps a timed burst independent of Kira’s recovery. Her other grenades always follow their own paths.

| Input | Attack and response |
| --- | --- |
| Down + Punch / Kick | **Cover Check** punches up from behind the diagonal bracer. **Ankle Sweep** folds over one heavy boot and skims the other under the guard. The bracer gives no armor. Block low and hit the gather. |
| Air Punch / Kick | **Overhead Cover** drives the braced forearm up over the brow. **Landing Boot** extends the heel forward and down late. Meet the tucked knee early or guard standing. |
| Fart · 25 | **Stink Grenade.** Keep the high arc, impact and lingering cloud. Hands stay free. Interrupt the turn or move around the landing site. Gaston can clear the cloud and El Rey del Gas can ignite it. |
| Toward + Fart · 20 | **Afterburner.** Fire a rear jet from behind the lead knee and slide low under an approach. Jump or guard low, then punish the boot brake. |
| Down + Fart · 20 | **Rocket Jump.** The downward blast hits near takeoff. At move tick 18 choose an air strike or empty landing. Step past the takeoff burst and meet her descent. |
| Super · 100 | **Carpet Bomber.** Level out and eject six capsules from her butt, eight ticks apart. Keep the existing flight and impacts. Escape the line or intercept after launch protection ends. Released capsules finish falling. |

**Try it.** After Push Boot, wait for the rival to get up. Replay the same inward jump twice. Time the early click to catch the approach inside the default burst. Leave the wrist alone and the rival should clear the farther blast. In both cases spend 30 once. Floor contact on the last tick must produce one explosion.

## Titan

**Steal the corner.** The 600-pound wrestler wants the rival between him and the wall. An open pair of hands means a throw. Fists drawn to his ribs mean a knee.

**Ring Toss.** Dig the rear heel in and open both taped palms low. Step up to 88 stage units on ticks 8–16, stopping at body contact. The hands close on 16 and reach another 24 units. The approach has no armor. Catch a grounded opponent through standing or crouching guard. Bear-hug, pivot on the planted boot and fire a downward burst to dump the rival behind Titan in a knockdown. At the wall, step inward through the pivot so both bodies fit in their new order.

Jump, jab or use Rex’s early backdash immunity before the hands close. A Super activated on the exact grab tick wins the tie. Once caught, the toss is committed. It cannot catch an airborne, stunned, downed or wake-up-protected fighter. On a miss, leave Titan closing his hands on air for at least 25 ticks. On simultaneous grabs, separate both fighters. No follow-up grab until the defender has had a chance to act.

| Input | Attack and response |
| --- | --- |
| Down + Punch / Kick | **Short Body Hook** swings from a squat. **Inside Trip** rakes the ankle inward with one palm braced on the knee. Guard low and strike as the foot gathers. |
| Air Punch / Kick | **Crossbody** turns the chest flat and leads with a shoulder. **Two-Boot Dropkick** throws both soles ahead at once. Stand guard and hit the heavy landing. |
| Fart · 25 | **Fog Bank.** Turn and roll a slow, single-hit bank from the trunks. Walk behind it. The bank shrinks after absorbing one ordinary shot. A second shot clears it. Jump over the bank or rush the turn before release. |
| Toward + Fart · 30 | **Bunker Buster.** Load a boot, turn and drive backward, hips first. Limit armor to the committed launch. Jump or guard the charge. Even at the wall he has to skid and turn. |
| Down + Fart · 30 | **Seismic Toot.** Tuck both knees and throw the boots forward. Start damage only when his butt hits the floor. The landing and both outward waves share one hit per defender. Jump the waves or block low. Hit the palm-braced rise. |
| Super · 100 | **The Big One.** Flex, bring the fists together and show the outer edge of a short blast. Fill the marked space up to jump height once. Retreat past the edge or brace with either guard. A block pushes Titan back. A hit launches into knockdown. |

**Try it.** Back Titan against a wall. Catch a standing defender to reverse the corner. Repeat against a jump and punish the miss with a late air kick. When Titan has the rival pinned, Body Knee keeps the corner and Ring Toss gives it away. A blocked knee must separate the fighters beyond immediate grab reach, even if Titan has to step back.

## Starter experiment

Run `node test/starter-study.js` from the repository root. The [study](../test/starter-study.js) loads an isolated copy of the [combat simulation](../src/sim.js) for each attacking fighter. It changes when each strike connects, its reach, height and pushback, the pause on impact and the time the defender reels. It keeps active window lengths, recovery durations and damage values. The playable game stays unchanged.

Start 121 units apart near center stage against an idle Rex. Press Punch on ticks 0 and 6, then Kick on 18. Hold each for four ticks. Count impact freezes in this replay clock. Measure the distance between fighters’ floor positions after 150 ticks. The current five all connect on **4, 15 and 29** and finish **358 units apart**.

| Proposed attacker | Contact ticks | Final gap | After both recover |
| --- | --- | ---: | --- |
| Rex | 4, 14, 30 | 151 | A standing jab still reaches. |
| Gaston | 4, 18, 29 | 228 | A pointed boot reaches. A jab falls short. |
| Viper | 3, 12, 24 | 186 | The heel reaches. The next jab needs a step. |
| Kira | 5, 17, 33 | 300 | Jab and kick fall short. Aim the airburst here. |
| Titan | 6, 16, 35 | 365 | The opponent travels farthest. Use the space to advance. |

The study runs each attacker against 15 defenders in both player slots and both directions, at center and with either back to the wall. Each setup includes an idle defender, standing guard and low guard. Expect three clean hits and knockdown or three guarded contacts and no damage.

Repeat against the idle defender with three evenly spaced taps, from 7 through 16 ticks apart. All five must accept that full range even though the hits land on different beats. Together these checks cover 11,700 exchanges. A lost contact can mean a short reach, a strike above a crouching head or a queued press expiring. A broken combo means the defender recovered between hits. Check the actual limb before changing a collision box.

The proposed strikes use proportional pushback on block. The live standing kick has a fixed block value. Another 120 cases put Titan at touching distance against a cornered defender. On the first tick he recovers from a blocked Body Knee, the gap must exceed the reach of his hands alone (body contact plus 24). Measure it before a defender holding Away can walk farther. Ring Toss can still cover the distance with its interruptible step.

The study covers the standing sequence only. Test the new specials and their counters separately through ordinary controls. Mirror the exchanges, interrupt them before and after release, and check both corners. Use the [animation checks](fighter-animation.md#check-motion-automatically) alongside normal-speed play on a muted phone. Hide effects and check that a player can identify the striking limb, the side to guard and the moment to answer.

When changing the original five, check the [other ten fighters](game-design.md#character-sheets-for-the-rest-of-the-cast) for regressions in the shared basics and gas rules. Keep the new input visible in move lists, teach the CPU its counter and verify that replaying the same inputs after a network restore gives the same result.
