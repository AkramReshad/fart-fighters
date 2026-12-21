# Fart Fighters | Game design and upgrade plan

**Take the fighting completely seriously. Let the absurdity come from what the fighters are doing.**

The goal is an arcade fighter that people learn in a minute, keep playing for the competition, and show their friends because of what happened in a match. The first milestone is two people voluntarily playing ten consecutive rematches with the same two characters on the same stage.

The baseline review covers revision `8921311` and applies the playable tests in PJ Accetturo’s *GAME.md*, edition 1. The visual direction and original five designs are locked. Rex Stone, Sir Gaston, Viper, Major Kira and Titan use whole-body cel animation in matches. All five share the same [motion checks](fighter-animation.md#check-motion-automatically). The roadmap below describes the broader design goals.

[Baseline](#what-works-today) · [Combat](#combat) · [Gas](#gas-as-a-tactical-resource) · [Character art](#character-art-direction) · [Roster](#roster-briefs) · [Presentation](#impact-camera-and-sound) · [Modes](#reasons-to-play-again) · [Delivery](#delivery-order) · [Verification](#verification)

## What works today

The standalone browser game has 15 original fighters, three animated stages, three CPU difficulties, room-code multiplayer, keyboard, gamepad and touch input. Its deterministic simulation, procedural skeletal animation, Canvas renderer and synthesized audio make it possible to change one part of an exchange and replay the same inputs.

![Rex and Major Kira on Bean Street in the baseline build](design/bean-street.png)

### Design assessment

These are subjective review scores on a ten-point scale. The tests below are the evidence to use when deciding whether a change helped.

| Area | Baseline | Target | Priority |
| --- | ---: | ---: | --- |
| Originality and premise | 9 | 10 | Preserve |
| Character variety | 8 | 10 | High |
| Visual identity | 7 | 10 | High |
| Combat depth | 5 | 9 | Critical |
| Combat feedback | 6 | 10 | Critical |
| CPU intelligence | 3 | 9 | Critical |
| Animation | 6 | 9 | High |
| Single player | 3 | 9 | Critical |
| Replayability | 4 | 9 | Critical |
| Multiplayer | 6 | 9 | High |
| Audio design | 7 | 10 | High |

### Five questions for every change

1. **Fantasy.** What would it feel like to win a championship by reflecting someone's fart back at them?
2. **Decision.** Do I spend gas now, bait a response, change position or save for a super?
3. **Signal.** Can I see the threat, the instant of contact and the reason for the outcome with sound muted?
4. **Recovery.** Can I retry the same exchange immediately in training and rematch quickly in versus?
5. **Proof.** From the same starting state, can a single change in timing reverse the outcome?

## Combat

### Give the CPU an answer to repetition

The baseline player stood still and pressed kick for four simulation frames every 30 frames. Each cell covers 20 seeded full matches against each of the 15 opponents using the [CPU decision function](../src/main.js#L151) and [fight simulation](../src/sim.js). These are scripted results. They measure susceptibility to a particular strategy, not human win rates.

| Player | Difficulty | Player wins | Win rate |
| --- | --- | ---: | ---: |
| Rex Stone | Normal | 295 / 300 | 98.3% |
| Titan | Normal | 300 / 300 | 100% |
| Rex Stone | Hard | 109 / 300 | 36.3% |
| Titan | Hard | 269 / 300 | 89.7% |

At five kicks per second Titan won all 300 Hard matches. The CPU executes queued movement before reconsidering threats and uses shared distance thresholds across fighters with different reach. An in-memory diagnostic let a neutral CPU interrupt its queue to guard a nearby standing kick on attack frames 4–13. Normal wins fell to 18 for Rex and 188 for Titan. That exaggerated reaction isolated one contributor. Check reach, pushback, recovery and matchup behavior before changing Titan's stats.

Build a repeatable benchmark using the production CPU with an injectable random source. For the original runs, opponent indices were 0–14, trials 0–19, seed = trial × 1000 + opponent index + 1. Update the unsigned 32-bit seed with 1664525 × seed + 1013904223 and divide by 2³². Count from tick zero of the match, including introductions and freezes. Run each policy against the same seeds, record timeouts separately and retain losing replays.

| Difficulty | Decision style |
| --- | --- |
| Easy | Telegraph attacks, leave recovery time, occasionally miss an opening, demonstrate the fighter's signature. |
| Normal | Respect actual reach, punish obvious misses, use basic combos, respond to repeated attacks. |
| Hard | Remember patterns, bait commitments, confirm hits into combos, manage gas and exploit matchup weaknesses. |

Use delayed observations and imperfect decisions. Let the CPU reconsider an approach when a threat becomes visible while respecting committed attack recovery. A good test is to repeat kicks until the CPU starts waiting outside their reach, then deliberately delay a kick. The change in timing should give the player a new opening. Include jab, sweep, passive guard, projectile spam and mixed play in the regression suite.

### Make the start trustworthy

![The FIGHT announcement during the baseline round transition](design/announcement.png)

The [round introduction](../src/sim.js#L701) announces FIGHT on tick 72 and clears buffered attacks through tick 96. The 24-tick gap is 400 ms at 60 Hz. Holding Fart from tick 72, 95 or 96 produced no attack. Starting on tick 97 fired Rex's Toot Cannon.

Align the cue with the first actionable tick. Define how early presses buffer, ensure a held button fires at most once, and test short taps between samples. Preserve the intended direction of buffered specials across a side change. Check wake-up inputs, interruption, focus loss, pause, touch cancellation and controller reconnection. Let players skip introductions and restart quickly. Synchronize online transitions between peers.

### Create more ways to win an exchange

Keep hitstop, armor, invincibility, juggling, blocking, chip damage, cancels and damage scaling. Punch, punch, kick produced three hits in all 225 ordered pairings at the close distances tested. Retain that accessible starter.

| Order | Mechanic | Player decision and counterplay |
| --- | --- | --- |
| 1 | Throw and escape | Challenge a blocking opponent up close. Read the grab to escape or move out of reach. |
| 1 | Standing overhead | Open a crouching guard with a visible wind-up. Stand to defend or interrupt early. |
| 1 | Backdash | Make a throw or short strike miss. A pursuing attack can catch recovery. |
| 2 | Counter hits | Interrupt predictable startup for a distinct reaction and follow-up. |
| 2 | Punish feedback | Mark a hit during vulnerable recovery so players learn which openings are real. |
| 2 | Individual combo routes | Choose damage, position, gas gain or a setup after the shared starter. |
| 3 | Perfect block | Reward precise defense. Check whether repeated tapping trivializes pressure. |
| 3 | Wake-up choices | Vary the timing or position of recovery while preserving a readable tell. |

Keep the four attack buttons. Prototype combinations on a controller, keyboard and phone before assigning permanent commands. Teach one counter to every new offensive option.

## Gas as a tactical resource

Gas should affect movement, positioning and what an opponent expects next. Start with the existing meter and keep its state visible to both sides.

### Pressure

At 50% introduce subtle tension in the idle pose. At 75% add a visible effort to stay composed and a short stomach rumble. At 100% give each fighter a recognizable full-pressure pose and a clear super cue. Keep these cues out of active attack silhouettes. The initial experiment is informational only. Spending now versus giving away the threat of a super is already a decision.

### Propulsion

Make the direction of a release explain the motion that follows. A downward blast launches, a forward shot produces recoil, an aerial burst changes a jump arc, and a heavy release can carry the user into a wall. Start with the existing rushes, launchers and recoil moves. Set limits on consecutive air actions and test both corners.

### Interactions

| Fighter | Proposed interaction | Opponent's response |
| --- | --- | --- |
| El Fuego | Ignite a cloud after a visible fuse | Leave the blast radius or interrupt the ignition |
| Sir Gaston | Disperse a cloud with a blade swing | Bait the swing and punish recovery |
| PU 3000 | Absorb a cloud to recover limited gas | Contest the position before absorption |
| Titan | Push a cloud with a pressure wave | Change sides or clear the displaced cloud |
| Smudge | Briefly conceal part of the silhouette inside gas | Track the stripe, feet and exit cue |

Prototype ignition and dispersal first. Define ownership, eligible clouds, consumption, simultaneous events and damage limits in the simulation. One cloud should resolve once. Verify that a player can predict both results after seeing each once.

## Character art direction

**Locked direction — Modern Arcade — Hand-Drawn Cel-Shaded 2D**

![Sir Gaston, Viper, Rex Stone, Major Kira and Titan in the locked Modern Arcade style](design/original-five.png)

Use the lineup for proportions, costumes and relative scale. Draw crisp, tapered contours, angular shadow shapes in deep indigo and narrow warm highlights. Reserve the brightest accents for faces, striking limbs and the instant of impact. Give each attack a clear wind-up, a decisive contact pose and a recovery the opponent can read. Let scarves, hair and capes finish the movement.

Every fighter believes this is the most important tournament in the world. Keep fart emblems off costumes and belts. Let the release interrupt a perfectly serious performance. Gaston can parry, unleash a deafening blast and check his cuff for lint without breaking eye contact.

**The roster should look like fifteen champions from fifteen different worlds, drawn by the same arcade studio.** A player should recognize a fighter from a shadow, guess how they fight from their stance and remember the expression they made when their plan went wrong.

![Baseline roster and Rex Stone selection preview](design/roster.png)

Ten fighters still share three [body templates](../src/anim.js#L18). Custom heads, Smudge’s tail, Queen B’s wings and Gasdini’s staff already carry personality. As each fighter gets new drawings, give them a distinctive guard and rhythm while keeping the same [footwork standard](fighter-animation.md#build-a-fighting-step).

### The visual standard

- **Shape first.** Draw the torso, limbs and stance in solid black before adding a face. Separate elbows from ribs and hands from the jaw. Make the negative space between the feet describe how the fighter moves. Reserve a unique outer contour for each fighter.
- **Build distinctive anatomy.** Author shoulder slope, chest depth, waist, neck length, hand size, boot shape and center of gravity per fighter. Keep shared joint math. Give animals, machines and rock creatures their own torso and limb construction. A hippo's barrel chest should still read with the head hidden.
- **Direct the eye.** Give the face and attacking limb the strongest local contrast. Use a clear dark, middle and light value for each major material. Group shadows into large shapes and spend the brightest pixels on the eyes, knuckles, blade edge or pressure cue. Test in grayscale.
- **Make materials move differently.** Satin folds into broad highlights, brass catches a sharp edge, fur breaks the contour in a few large tufts, stone plates shear apart. Use a consistent light from above. Keep outlines clean on the game’s pixel grid.
- **Give everyone a private problem.** Rex wants to look effortless. Titan wants the floor to survive. Smudge wants to remain unseen while dragging a spectacular tail. Let the audience discover the joke in an idle, blocked attack or victory pose.
- **Design for motion.** Give each fighter a recognizable rhythm in idle, approach, retreat and recovery. Plant the supporting foot, shift the hips before the strike and let loose details settle after the body stops. Keep the release point attached through turns and recoil.
- **Support mirror matches.** Author a second palette with different light and dark groupings. Preserve the fighter's key landmark, and give each side a distinct marker when silhouettes overlap. Test with color removed.
- **Use the same model everywhere.** Match the selection portrait, versus art, gameplay sprite and ending illustration on face shape, proportions, outfit and asymmetric details. A large portrait can show details that would disappear at fighting distance.

### Original five

Start with Rex on Bean Street at the normal gameplay camera. Keep collision data fixed during art comparisons. Flag any pose that suggests more reach than the move has.

#### Rex Stone | The champion on the cabinet

Rex is a pressure fighter who thinks every camera is pointed at him. His swept blond spikes and orange scarf form a wedge behind the lead glove. Keep his torso bare, both wrists wrapped in white and both gloves rounded and red. Draw a plain rectangular gold buckle, dark indigo joggers with ivory side stripes and red high-tops. Use the turnaround for construction and the lineup for relative scale.

![Rex from the front, side, rear and in fighting stance, with palette](design/rex-turnaround.png)

**Facial acting.** Read left to right. The top row goes from his public grin to concentration, smug appraisal and a battle cry. The bottom row shows the smile under strain, puffed cheeks, impact and a triumphant laugh. As pressure builds, hold the grin a beat too long and let one eye twitch. Save the puffed cheeks for the instant before release.

![Eight expressions for Rex](design/rex-expressions.png)

**Movement.** Bounce lightly on the rear foot. Test distance with the lead glove and tuck the chin behind the shoulder on contact. Plant the supporting foot before a kick. Compress the guard on block and let the head trail the chest on recoil. For the taunt, plant both gloves on the hips, flex each pec in turn, then both together. Maintain eye contact throughout.

![Rex in guard, punch, kick, low guard, recoil and flex poses](design/rex-poses.png)

**Specials.** Read the poses clockwise from the upper left. Use the [move definitions](../src/sim.js#L74) for timing and collision. The pressure plume should start at the hips and its direction should explain the motion.

![Rex firing Toot Cannon, accelerating into Ripper Rush, launching with Rising Stink and bracing for Megaton Blast](design/rex-specials.png)

| Move | Anticipation | Release and recovery |
| --- | --- | --- |
| Toot Cannon | Plant both sneakers, turn the hips and glance back over one shoulder. | A compact shot clears the belt line. The scarf snaps forward as the spine recoils. |
| Ripper Rush | Drop the lead shoulder and load the back leg. | The jet trails behind the hips. Bring the feet back underneath him as he brakes. |
| Megaton Blast | Spread the feet, fold forward and lock both gloves against the ribs. | Hold the stance through the beam. Straighten slowly and check whether anyone saw it. |
| Rising Stink | Sink low, coil the torso and lower one glove. | A downward burst launches the uppercut. Let the scarf trail below the fist, then fold the knees for landing. |

Play the [Rex training match on Bean Street](../index.html#bean-street) or select **Training** to choose both fighters. The [fighter animation guide](fighter-animation.md) covers the source sheets, contact timing, atlas export and checks for the rest of the cast.

#### Sir Gaston | The duelist

Gaston treats a duel as a lesson in etiquette. Hold his chin high and his rear glove behind his back. His hands stay empty. The [lime blade](design/gaston-specials.png) forms from gas at his rear. His silver curls and purple coat tails catch up after a lunge. The second Gaston wears a peacock-blue coat. He greets the opponent with a glove adjustment and bows after a win.

Let him measure the distance in short fencing steps. For Excali-Butt, start with a formal salute, dive into a forward somersault and open out as the blade sweeps toward the opponent. Show his head below his hips at the apex. His hair and coat tails follow the rotation.

#### Viper | The assassin

Viper wants the fight over before anyone sees her move. Hold a low diagonal line with an open lead hand. She goes perfectly still before slipping past an opponent. The magenta tip of her ponytail whips through last and marks the side she left. At full pressure only the tip flicks. After a win she checks the room for witnesses.

Her [jab and kick](design/viper-contact-check.png) start from the same open guard. The jab closes into a fist just before contact. In Jet Kick she drives a boot through the target with her ponytail and the gas jet streaming behind her. Silent But Deadly starts with a single catch. Only a clean hit earns seven more strikes, alternating sides wherever there’s room and ending with a point-blank blast. The second Viper wears cyan so the two stay distinct when they cross.

#### Major Kira | The tactician

Kira treats each bout as a field exercise. Her heavy boots hold the line as she checks the cyan readout on her wrist. At full pressure she checks twice. She gives the clock the same double take when time runs out on a tie. After victory she logs the result on her tablet with a perfectly straight face.

In the [playable version](fighter-animation.md#major-kira-on-bean-street), she turns to fire Stink Grenade from the back of her shorts. She slides under attacks with Afterburner, launches into a controllable Rocket Jump and levels out for six drops during Carpet Bomber. Keep the hands free and the capsule visible as it leaves her shorts.

#### Titan | The immovable heavyweight

**Read:** a broad, low arch. Build the shoulders as one enormous sloping mass, sink the head between the traps, widen the hands and anchor the feet like bridge supports. Leave a clear opening between the arms for a grab. Keep the dark trunks, gold belt and oxblood cape. A cracked stone buckle and two taped palms make the scale personal.

**Motion.** Titan moves like a 600-pound professional wrestler. A slow inhale lifts his shoulders. He shifts the belt over a bent knee before the free boot moves. Let the cape crest just after his shoulders drop. His stance should show where the weight will go even with the effects hidden.

In Bunker Buster he turns away and launches backward, hips first. In Seismic Toot he takes his knees up, throws both boots out front and lands on his butt. The waves start at floor contact. Fold the chest, let the cape fly up, then brace on a palm and rock him back onto his feet. Check [both moves in the game](fighter-animation.md#moving-effects-and-reactions).

**Portrait and payoff.** Frame a calm, almost bored face above two massive knuckles. For The Big One he hits a double biceps pose, drives his fists together and sinks low. His chest opens as the shockwave spreads.

### Later roster study

#### Smudge | The ambush artist

**Read:** a low comma with a huge question-mark tail. Give Smudge a small pointed muzzle, uneven ears, bent hind legs and a continuous ivory stripe running from brow to tail tip. Keep a single hot-pink neckerchief and narrow yellow eyes against blue-black fur. Let the stripe carry the silhouette on dark stages.

**Motion:** lead with the nose, let the shoulders slip forward and bring the tail around a beat late. On Smoke Swap the stripe compresses into a curl, disappears with the body and opens on the new side. Make the corner variation visibly frontal. At full pressure the tail bristles upward despite Smudge trying to hold it down.

**Portrait and payoff:** frame the eyes inside the curl of the tail. On victory Smudge vanishes, then a paw reaches back to retrieve the forgotten tail tip.

### Roster briefs

All 15 fighters have a [playable signature](../README.md#signature-moves) on Away + Fart for 30 gas. Toward + Fart keeps the side move. The [original five movesets](original-five-movesets.md) cover counterplay and follow-ups for Kickback, Parry and Riposte, Switch Heel, Fire Mission and Ring Toss. Their proposed Punch, Punch, Kick rhythms and finishing distances remain an isolated experiment.

The next ten are proposed identities for the existing fighters. Test each signature in play.

| Fighter and role | Personality and acting cue | Silhouette, face and costume | Motion and signature play | Sound identity |
| --- | --- | --- | --- | --- |
| Rex Stone · all-rounder | Obnoxious showoff who flexes his pecs for the crowd | Shirtless boxer, swept blond spikes, red gloves, orange scarf | Boxer’s bounce, pressure and gas-powered propulsion | Tight percussive pop with a clean tail |
| Sir Gaston · duelist | Insufferable aristocrat who corrects his rival’s manners | Tall fencing line, raised chin, swept silver curls, navy split coat, ivory glove | Rear hand behind back, tiny wrist parry, blade counters and cloud clearing | Refined rising whistle and steel ring |
| Viper · assassin | Cold perfectionist who resents leaving a trace | Long diagonal, severe fringe, magenta-tipped ponytail, violet suit and lime trim | Coiled stillness into sudden cross-ups, brief disappearance, precise landing | Compressed hiss and a nearly silent release |
| Major Kira · tactical zoner | Dead-serious officer who files a report after every bout | Square shoulders, red angled bob, heavy field boots, cyan bracer, olive tank | Check the wrist display twice. For a future trap, measure distance with two fingers and trigger it with a thumb click | Valve click and pressurized burst |
| Titan · grappler | Stoic heavyweight who calmly straightens his belt | Low arch, sunken head, monumental palms, gold buckle and dark red cape | Slow weight shift, command grabs and seismic releases | Deep rumble followed by a long decay |
| Gasdini · trickster | Stage magician who checks for applause before closing a portal | Crooked crescent hat, arched brows, tapered plum coat, staff with a hollow ring | Sleeve flourish hides a portal, staff redirects shots, hat settles late | Reversed echo and a glassy chime |
| Hiccup · bruiser | Polite giant who covers his mouth one beat too late | Barrel-shaped hippo, massive lilac muzzle, tiny ears, turquoise trunks and coral gloves | Belly and cheeks inflate in sequence, alternating burps and rear blasts | Hollow gulp, popping bubbles and resonant burp |
| Queen B · summoner | Imperious conductor who makes a stray bee repeat its entrance | High crown, angular cheekbones, pinched waist, honeycomb skirt and paired glass wings | Conducts swarm formations with fingertips, wings hold still before a dive | Pitched buzzing that separates into individual bees |
| PU 3000 · counter specialist | Literal-minded janitor who polishes the spot where the opponent landed | Box torso, inset cyan display, orange clamp hands, exposed bellows and thick boots | Locks joints, opens intake shutters, absorbs gas or reflects a shot | Relay clicks, industrial suction and digital distortion |
| El Fuego · explosive brawler | Hot-sauce celebrity who dares the crowd to try a stronger batch | Flame-shaped mask, high shoulders, red flared sash, green pepper trim, gold boots | Wrestler’s strut, sparks at the heel, ignites gas for chain reactions | Sputtering fuse and crackling combustion |
| Pinto · gunslinger | Unflappable cowboy who counts each bounce under his breath | Wide tilted brim, curled moustache, short rust vest, long narrow legs and brass spurs | Thumb waits above the belt, quick recoil, ricochets with deliberate angles | Dry snap and a bouncing metallic ping |
| Brioche · setup specialist | Exacting pastry chef who inspects the layers on a returning croissant | Towering soft toque, curled moustache, round white jacket and cherry-red mitts | Kneads air while waiting, folds into a roll, catches returning pastries | Soft doughy thump and a rising whistle |
| Smudge · ambush artist | Self-conscious spy betrayed by an enormous tail | Low curl, ivory stripe, pointed muzzle and pink scarf | Stalk, vanish and switch sides, with a visible corner fallback | Soft brush of fur and a disappearing puff |
| Honkers · trap specialist | Meticulous clown who takes a pratfall to measure the landing spot | Off-center cone hat, pink curls, accordion sleeves and enormous mismatched shoes | Knees fold like springs, false stumble plants a cushion, chained traps | Rubber squeaks, horn bends and improbable pitch jumps |
| Magmo · area controller | Short-tempered volcano who tries to cool down with breathing exercises | Uneven basalt shoulders, crater crown, narrow molten eyes, asymmetrical slab fists | Plates separate before eruptions, cracks travel down the striking arm into the floor | Grinding rock, bubbling magma and a delayed crack |

### Art production and acceptance

1. Capture the existing roster at equal camera scale, on both sides, against all three stages. Save idle, approach, crouch, guard, contact, recoil, full pressure and victory.
2. Check the original five silhouettes at phone size. Explore three shapes for each later redesign. Compare Rex against El Fuego, Titan against Hiccup and Magmo, and Smudge against Viper.
3. Produce one approved model sheet per fighter with front, profile, back, combat three-quarter view, height line, joint landmarks, palette, materials, expressions and attachment points. Include one pose that stretches the design to its limit.
4. Author the in-game body and poses. For the original five, follow the [whole-body animation process](fighter-animation.md) proven with Rex. Check both directions, crouch, turn, jump, corner overlap, throw contact and super freeze. Resolve clipping and false visual reach before polishing portraits.
5. Derive the selection tile, large portrait, versus pose, battle damage, entrance, victory and ending art from that sheet. Damage should preserve identity and attack readability.
6. Run a blind comparison. Show unlabeled silhouettes after players have seen the roster, ask which fighter they see and what action is coming, then repeat with color and motion. Record confusions by pair. Aim for at least 9 correct identifications in 10 randomized trials per pilot at desktop and phone size.
7. Replay identical inputs with old and new art. Require identical combat outcomes for cosmetic swaps. Check that the attacking limb, hit spark, target reaction and impact sound agree on the contact frame. Evaluate the full-speed clip before approving a still.

### Engineering boundaries

Keep combat dimensions and move timing in [sim.js](../src/sim.js). The [animation dispatcher](../src/anim.js) selects a registered [cel renderer](../src/cels.js) or the existing skeleton. Each drawn fighter owns the poses and attachment points in a module such as [rex.js](../src/rex.js). Sample them after each combat step, before [effects](../src/fx.js) consume the events. Use that sample for afterimages, jets and gas origins. A projectile with recoil needs the position at release.

Use the existing rendering path for the first pass. Preserve the offline standalone build. External generation spend for the initial experiments is **$0**. Possible later uses include approved model sheets, portraits, endings, stage concepts, announcer lines and specialized effects. Before any paid request or external upload, identify the defect, approved source, rights, service, exact price ceiling and rejection test. Keep a private ledger, reconcile pending jobs before retries and verify accepted assets at gameplay scale.

## Impact, camera and sound

Study each important move in three frames. Before contact, plant a foot, transfer weight through hips and shoulders and expose the direction of the strike. At contact, align limb, collision, sound, hitstop and reaction. After contact, show follow-through, loss of balance and the window for retaliation. Give head, stomach, leg, armored and blocked hits different reactions. Match stride to ground speed. Add controlled squash and stretch, then delayed cloth, hair, wings and tail movement.

| Event | Presentation |
| --- | --- |
| Jab | Sharp sound, brief contact, minimal camera motion |
| Heavy kick | Directional sparks, weighty recoil and stronger hitstop |
| Counter hit | Distinct accent, readable reaction and a short label |
| Block | Defensive recoil, cool spark and a different sound |
| Gas special | Directional plume, pressure wave and readable travel path |
| Super | Anticipation, selective camera emphasis and a music transition |
| Finishing blow | Brief slow motion and a character-specific reaction |

**Titan’s super** is the first cinematic test. Drop the music. Tighten the framing while keeping both players and escape space visible. Titan plants his feet. The ground trembles and loose clothing lifts. A shockwave crosses the stage, the scenery reacts and Titan straightens his belt. Branch on hit, guard and escape. Never play a successful impact on a miss. Keep camera effects local to presentation and offer reduced shake and flash.

Build on the [audio engine](../src/audio.js) with the roster’s sound identities, a consistent announcer, stage ambience, crowd reactions to reversals and more intense final-round music. Duck music for supers. Reserve a beat of silence for comic timing. Test each cue with music muted, then in the complete mix. Verify that a replay or resimulation cannot double-trigger sound.

### Stages and interface

Use each [existing arena](../src/stages.js) to sell the force of the action. On Bean Street, rattle windows, scatter pedestrians and flicker neon. At the Temple of the Four Winds, whip banners, extinguish candles and make monks recoil. In the Misty Marsh, ripple water, scatter frogs and part the mist. Give reactions a clear origin, delay and decay. Keep stage effects cosmetic in competitive play and keep faces, feet and projectiles readable.

Future arenas include the Bean Factory with conveyors and bursting pipes, the Royal Banquet Hall with appalled aristocrats, a Space Station with emergency ventilation and floating debris, the Chili Championship with cheering spectators and erupting sauce vats, and the lavish Grand Bathroom.

The current [HUD](../src/fx.js) shows the gas count above the bar. The count turns green at the signature cost and gives way to a Super prompt at 100. Regular specials cost 20, 25 or 30 gas. Add reacting portraits, brief counter and punish feedback, and an unobstructed view of hazards. Check cost, command and purpose in selection and pause. Keep critical cues legible without color or sound, especially under landscape touch controls.

## Reasons to play again

### Local versus and training

Support two independent players on one machine. The [current input path](../src/main.js#L64) merges both keyboard layouts and uses the first pad for solo play. Preserve that convenience in solo mode. In local versus let each side claim a keyboard layout or gamepad. Check simultaneous diagonals, disconnects, remapping, pause ownership and rematches.

Training on Bean Street supports any pairing, instant position reset, gas refill, move lists and CPU sparring. Knockouts restart the same matchup. Extend it with configurable guard and recovery, infinite health and gas, input history, hitbox and hurtbox overlays, frame advantage, combo damage, dummy recording and playback, and fighter-specific challenges. A player should be able to fail a reflection, reset, land it twice and then try the same situation from the other side.

### Arcade mode | The World Gas Championship

| Encounter | Purpose |
| --- | --- |
| 1 | Learn the fighter against a forgiving opponent |
| 2 | Survive an aggressive approach |
| 3 | Close distance against a projectile specialist |
| 4 | Open up a defensive specialist |
| Bonus | Complete a comic skill challenge, such as reflecting shots into targets |
| 5 | Face a character-specific rival with a unique entrance exchange |
| 6 | Beat an elite opponent who tests the player's habits |
| 7 | Defeat the Chairman and unlock the fighter's illustrated ending |

**The Chairman** is an impeccably dressed executive who controls the global fresh-air industry. He has spent his life suppressing flatulence and sees the tournament as an existential threat. His industrial filtration plant uses suction, redirected gas and pressure chambers. Give every device a visible warning and an escape route. When the machinery fails, the accumulated pressure produces one catastrophic final release.

Track arcade endings, personal scores, streaks, statistics and mastery challenges. Reward progress with alternate palettes, costumes, poses, titles and stage unlocks. Keep competitive stats independent of progression.

### Online play

Build on [delay-based lockstep](../src/net.js#L367), checksums and state synchronization. Show connection quality before play, surface latency and stability during matches, shorten rematches and retain set scores. Add best-of-five and first-to-ten sets. Save replays with the game version, initial state and both input streams.

Measure stalls and input delay under controlled latency, jitter and loss. Use the results to decide when to prototype rollback. Test prediction, snapshot restoration, correction and resimulation against the authoritative input replay. Ensure a correction cannot duplicate effects, audio, results or rewards. Exercise both supported transports.

## Delivery order

| Release | Scope | Evidence to advance |
| --- | --- | --- |
| 1 · Combat | Opening input, CPU, balance, throws, overheads, backdash, local versus | Repeatable input and CPU benchmarks, two independent players, readable counterplay |
| 2 · Game feel | Pilot redesigns, training reset, poses, contact, recoil, movement, camera and sound | Three recognizable fighters, aligned impacts and fast retries on Bean Street |
| 3 · Gas | Pressure cues, propulsion, two cloud interactions and distinct fighter strategies | Players can intentionally produce, avoid and explain each outcome |
| 4 · Arcade | Tournament, rivals, boss, full training and character challenges | Complete a run, lose and retry, unlock an ending once, reopen it |
| 5 · Presentation | Extend approved designs across the roster, portraits, stage reactions, supers and audio | All fighters pass silhouette, motion, mirror and phone checks |
| 6 · Longevity | Progression, statistics, replays, multiplayer improvements and additional challenges | Saved progress survives reload, replay results match and sets stay synchronized |

**First playable milestone.** Bring Rex, Sir Gaston, Viper, Major Kira and Titan to the new standard on Bean Street with one intelligent CPU, local versus, instant training retries, reactive scenery and a complete super for each fighter. Test the normal camera and both corners. Watch two people play without coaching. Record when they choose a rematch, change tactics or stop. Use that evidence to choose the next change before multiplying work across the roster.

## Verification

### The reflection test

From default starting positions with both fighters at 30 gas, use Rex on the left and PU 3000 on the right. Index the first actionable simulation tick as zero. Tap Fart as Rex on tick zero. Vary only the robot's Away + Fart timing. Let the projectile resolve with no other inputs.

| Robot input | Rex HP | PU 3000 HP | Outcome |
| --- | ---: | ---: | --- |
| None | 100 | 90.4 | Cannon connects |
| Tick 45 | 90 | 100 | Shot reflected |
| Tick 51 | 100 | 90.4 | Reflection too late |

These are scripted baseline outcomes. Repeat through normal controls in training. Save the first divergent frame, gas, projectile ownership, contact event and reset state. Repeat from the opposite side. Verify that the same timing works again after a miss and reset.

### Release checks

- **Combat.** Test hit, guard, escape, interrupted startup, trade, corner behavior and recovery. Run the 225 ordered pairings with fixed policies and seeds. Track matchup wins, damage, successful combos, gas spending, super use, match length, timeouts and dominant strategies.
- **Art.** Save normal distance, contact, opposite facing, worst corner overlap and an uninterrupted full-speed exchange including a mistake. Match stage, camera, resolution and inputs. Change one cause per comparison.
- **Input.** Try tap, hold, release, reverse, interruption, double activation, blur, pause and cancellation. Repeat on keyboard, gamepad and touch.
- **Performance.** Record device, resolution, renderer and scene. Separate cold and warm runs. Repeat a demanding fight twice. Report median, 95th percentile and largest hitch against 16.7 ms at 60 Hz or 33.3 ms at 30 Hz. Check gameplay timing at both render rates.
- **Sound and recording.** Listen to exported playback, check contact timing, silence, clipping and the end of the track. Label live play, scripted captures, concept art and motion references accurately.
- **Recovery.** Win, lose, retry and win again. Reload and verify rewards once. Preserve a last playable build, revision, launch instructions, input traces, paired captures, known issues and the next experiment.

### Baseline handoff

Open [index.html](../index.html) in a desktop browser. For the standalone bundle use [dist/fart-fighters.html](../dist/fart-fighters.html). Rebuild with `node build.js`. Run `node test/roster.test.js` for the roster checks. See the [README](../README.md) for touch and multiplayer details.

| Action | Keyboard |
| --- | --- |
| Move, jump, crouch | WASD or arrows |
| Punch / kick / fart | F / G / H or J / K / L |
| Signature | Away + Fart, 30 gas |
| Super | T, I or Space |
| Guard / low guard | Away / down + away |
| Dash | Tap forward twice |
| Pause | P or Enter |

The baseline review opened the desktop build in Chromium, inspected the source, passed the roster tests, checked the opening input window and combo, and ran seeded CPU and projectile simulations. The defensive experiment was in memory only. Live network play, physical mobile controls, listening tests and extended human sessions remain unverified. No external generation was used.
