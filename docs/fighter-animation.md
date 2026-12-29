# From model sheet to playable fighter

Start with the [Modern Arcade art direction](game-design.md#character-art-direction), the [original five](design/original-five.png), and the [approved character sheets](game-design.md#character-sheets-for-the-rest-of-the-cast). Use the 1280 × 720 game camera on Bean Street. The floor is at y = 612. The fighter's **root** is the simulated position between the feet. Measure reach forward from the root and height up from the foot line.

Animate from whole-body still drawings and render review clips from gameplay. Keep game sessions, captures and automated checks silent, including the announcer. The game starts muted and the browser checks launch with muted audio.

## Create a fighter from a brief

The agent coordinating the request owns the brief, concept generation, production art, combat, integration, verification and repairs. Ask for creative decisions such as silhouette, costume, personality and signature actions. Resume from the selected concept and handle technical steps directly. Use [Long's brief](../fighters/long/brief.json) as the water-dragon example. The factory supports reusable planning, rendering, packing and review stages. A new body or combat design can require agent-authored rig, pose, renderer or combat modules before those stages can run.

### Prepare and approve a concept

Use the Node version in [`.nvmrc`](../.nvmrc), npm and libwebp (`cwebp` and `dwebp`). Run from the repository root.

```sh
npm ci --prefix tools/factory
node --test test/fighter-factory.test.js test/factory-fighter.test.js \
  test/factory-rendered-anatomy.test.js test/factory-model-sheet.test.js
brief=fighters/long/brief.json
node tools/create-fighter.js "$brief" --through concept --json
```

The tests cover concept approval against the current board, isolated roster integration, both-facing special inputs and rig checks. Use the [acceptance pass](#acceptance-pass) for the broader game regressions.

1. Run `node tools/create-fighter.js fighters/<id>/brief.json --init --prompt '…'` to write the initial brief and concept plan. The directory supplies the unique `id`, and `--name` sets the display name. Record distinctive visual landmarks in `art.landmarks` and gameplay intent under `gameplay`. The [brief validator](../tools/factory/spec.js) defines optional fields and defaults. Define observable targets for size, footwork, attack readability and each special's launch, contact and recovery before authoring code.
2. Use `concept-plan.json` from the `spec` stage directory with ImageGen to produce genuinely distinct full-body concepts in the roster's Modern Arcade style. Assemble equal-width panels left to right as A, B and C in `concepts.png` beside the brief. Rerun `--through concept`, check the returned `concept.path` at game size and show that exact board to the requester. Use `--concept-board` when intentionally sourcing a different local board.
3. Get an explicit selection for the returned `concept.digest`. A, B and C correspond to `concept-1`, `concept-2` and `concept-3`. The factory records the selected panel and board SHA-256 in `production-plan.json`. Use the selected panel as the reference for the rig and any production sheets. If the concept evidence changes, obtain a new selection. Use `--draft --select <A|B|C>` for experiments before creative approval.

```sh
node tools/create-fighter.js "$brief" --approve concept --digest "$concept_digest" \
  --select "$approved_option" --through production --json
```

### Produce and verify the playable candidate

Use the selected concept to match proportions, palette, silhouette and model landmarks. Set `art.renderProfile` to a compatible entry in the [profile allowlist](../tools/factory/profiles.js). The current entry is `water-dragon`. A different profile needs a registered art renderer and poses, combat, controller artifacts, presentation and review requirements. Author timed, fighter-specific poses for the core moves, other combat actions and all five specials. Author the combat module so the real neutral, forward, down, back and super inputs execute the intended actions. Align gameplay boxes, direction, timing and the visual emission origin. For Long, check the rear outlet and tail clearance through anticipation, recoil, both facings and return to guard.

Run `node tools/create-fighter.js "$brief" --json` again as inputs become available. Use `--through` to stop after `spec`, `concept`, `production`, `frames`, `controller`, `build` or `review`. Use `--progress --json` to read the last recorded stages without hashing evidence or opening a browser. Use `--status --json` to verify current inputs and evidence. Both accept `--draft --select A` to inspect that draft. Use the reported paths and command log to diagnose a blocked or failed stage. The factory retries transient launch errors once when the child process failed to start. Use `--retry` after correcting a reported failure. Check the reported status even when the command exits zero. A stage can be blocked on missing evidence, creative approval or a critic response.

The factory stores each stage attempt in `artifacts/factory/<id>/.runs/` and command logs in `artifacts/factory/<id>/logs/`. `frames` writes editable source art and registration data under its `source/` directory. `build` copies the tracked game files to an isolated candidate, then validates source, packs the fighter and lineup and builds the game. Open `index.html` and `dist/fart-fighters.html` inside the JSON result's `game` directory. The `game` link under the factory workspace points to that build, with drafts under `drafts/<option>/game`. For an unapproved Long A preview, build the draft and serve its isolated game directory.

```sh
node tools/create-fighter.js "$brief" --draft --select A --through build --json
game="$PWD/artifacts/factory/long/drafts/A/game"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$game"
```

Open `http://127.0.0.1:8000/index.html#training-long` for Long against Rex on Bean Street. Use WASD to move, F/G for punch and kick, H for specials with directions and T for super. Q fills the tank, R resets and C toggles the CPU.

Capture a silent normal-speed showcase from the built game with browser-use, Chromium and FFmpeg. Run from the repository root with `game` set to the built game directory.

```sh
node scripts/browser-use/fighter-showcase.js --root "$game" --fighter long \
  --out "$PWD/artifacts/factory/long/showcase.mp4"
```

The showcase uses `dist/fart-fighters.html`, verifies contacts and records all five specials in both facings. Other fighters can use it when the build contains both selected fighters and Bean Street and the moves satisfy the scripted input, contact and recovery checks. Adjust the shot plan when a new profile's timing or mechanics cannot satisfy those scenarios.

For review, set up the repository's browser-use CLI, Playwright with Chromium, FFmpeg and `uv` with Python 3.12. If the telemetry packages and pose weights are missing, preload them from the repository root for offline review.

```sh
uv run --no-project --python 3.12 --with rtmlib --with onnxruntime --with numpy \
  python -c 'from tools.qc.pose_telemetry import create_pose_model; create_pose_model("lightweight")'
```

Use one coordinator for capture and inference on the shared host. Check CPU and memory headroom across browser, FFmpeg and Python child processes. Schedule full capture and pose inference separately. Check focused guard, footwork, contact and specials before rerunning a full packet. Inspect the 1x motion with gameplay effects active at desktop and phone size, including hit, whiff, high and low block, landing, interruption, direction changes and recovery. Use sidecars and adjacent frames to corroborate a telemetry finding.

The automated review stage checks simulation behavior, captures the built candidate against the reference and runs strict pose telemetry across all 13 takes. It writes `review-request.json` and `capture/critic-manifest.json` in the review attempt. Give an independent visual reviewer such as Luna or Terra that request, the selected concept, normal-speed clips, supporting frame strips, scenario and telemetry. Ask for exact move, facing, tick, visible defect and verdict. Inspect the evidence yourself and resolve genuine defects in the part that owns them, including the rig and pose curves, source pixels, registration, combat timing, anchors or effects. Reproduce the original failure with the same inputs, then recapture and reopen independent review for changed evidence. Keep an unapproved candidate playable in isolation while working through defects.

For Long, [rendered anatomy verification](../tools/factory/rendered-anatomy.js) matches packed skull and hip patches to every captured tick. The packed landmarks must agree with the source anchors within 0.15 game units. A pixel match needs confidence of at least 0.57, score at most 38 and coverage in all four patch quadrants. [Rig telemetry](../tools/qc/rig_telemetry.py) checks the video, sidecar and atlas identity before using those measurements. The current motion limits are 0.18 for head-scale coefficient of variation, 1.80 for the maximum-to-minimum head-scale ratio, and 0.090 and 0.130 body heights for hip step and acceleration.

For missing landmarks or disagreeing anchors, compare the reported cel with its `rig-poses.json`, `anchors.json` and packed rectangle, then regenerate from corrected source. For failed pixel correspondence, inspect the reported tick and adjacent 1x frames against the sidecar and packed cel. Correct the drawing, registration or capture at the source, rebuild if needed and recapture before rerunning review. Treat a missing measurement as a failed verification.

When independent review passes, import a critic response and retain the review reports alongside it. The response identifies `fighter`, `reference` and the exact `reviewEvidence` from the manifest. Include `verdict`, `scores`, `flaggedTicks` and `specialReview` for any warned montage frames. See [independent verdict requirements](#get-an-independent-verdict) for the scoring and frame rules. `--allow-remote` enables the configured API critic when a Gemini key is available.

```sh
node tools/create-fighter.js "$brief" --verdict /absolute/path/to/review.json --json
```

Completion requires factory status `accepted` and direct player verification. Exercise selection, a full exchange and the signature inputs through ordinary game controls with sound muted in both facings. Report the exact build, captures, reports and verdict together. If a requirement remains blocked or unverified, report it with the playable evidence and the specific blocker.

## Run the first comparison

From the repository root, run `python3 -m http.server 8000 --bind 127.0.0.1`. Open **Training** in the [game](../index.html) or open [Rex against Rex](../index.html#bean-street) directly.

1. Prove a held guard and one complete jab against Rex at phone size. Read the scale, movement and active ticks from [the simulation](../src/sim.js). In [Viper's jab check](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&check=jab), replace the fighter ID and record the last gap that hits and the first that misses. The edge measurement should come from the fist. Follow the head anchor and each sole through startup, hitstop and recovery.
2. Compare a [hit at 155](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=155) with a [miss at 156](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=156&left) and a [standing block](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=121&guard=high). Use the equivalent measured gaps for each fighter. Check the hand closing, the soles holding and the return to the open guard. Hit sparks can hide anatomy or scale errors.
3. Before revising a move, save the replay URL, the problem tick and the frames on either side. Append `&record` or open [the jab recorder](http://127.0.0.1:8000/test/animation.html?fighter=vip&draft&play=jab&gap=155&record). Click **Record take**, keep the tab visible and select **Download take**. Pausing or leaving the fight discards a partial take. Compare revisions with the same gap, facing, camera and inputs.
4. After the jab reads cleanly, complete the guard loop, kick, walk, stop and jump. Compare [Viper's strike sheet](http://127.0.0.1:8000/test/animation.html?fighter=vip&check), her [late kick hit at 207](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=207&left), and [a miss at 208](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=208) for the knee fold, toe drop and return to guard.

![Viper's jab and standing kick at the active windows](design/viper-contact-check.png)

## Draw the performance

Use the turnaround for costume and proportions, the expression sheet for the face, the pose sheet for the body and the special sheet for each distinctive action.

| Fighter | Approved sheets | A shot to prove |
| --- | --- | --- |
| Rex `rex` | [Turnaround](design/rex-turnaround.png) · [Face](design/rex-expressions.png) · [Poses](design/rex-poses.png) · [Specials](design/rex-specials.png) | Use [the master drawings](../art/rex) to compare guard, jab, turn and the separate Toot Cannon effect. |
| Sir Gaston `gas` | [Turnaround](design/gaston-turnaround.png) · [Face](design/gaston-expressions.png) · [Poses](design/gaston-poses.png) · [Specials](design/gaston-specials.png) | Keep his hands empty in Crescent Cut. The blade forms at his rear and the coat tails trail the turn. |
| Viper `vip` | [Turnaround](design/viper-turnaround.png) · [Face](design/viper-expressions.png) · [Poses](design/viper-poses.png) · [Specials](design/viper-specials.png) | Carry Jet Kick from a low guard through flight and back. Let the ponytail follow late. |
| Major Kira `kir` | [Turnaround](design/kira-turnaround.png) · [Face](design/kira-expressions.png) · [Poses](design/kira-poses.png) · [Specials](design/kira-specials.png) | Launch the Stink Grenade capsule from the back of the shorts on tick 14. Check the release in both directions. |
| Titan `tit` | [Turnaround](design/titan-turnaround.png) · [Face](design/titan-expressions.png) · [Poses](design/titan-poses.png) · [Specials](design/titan-specials.png) | Lead Bunker Buster with the hips. Land Seismic Toot seated with both boots clear of the street. |

Draw the first active pose at actual reach, then work back to anticipation and forward through impact, follow-through and recovery. Hold the strong poses and use 1–2 tick snaps between them. On a fast strike, stretch only the swinging limb on the one-tick smear. Keep the head, torso and support leg crisp. Check glove size, shoe length, thumbs, the waistband and the continuity of hair and loose cloth through the whole action.

## Source art and pose templates

The six core moves for each fighter are `guard`, `walk`, `walk-stop`, `jump`, `jab` and `kick`. Their source is uncompressed RGBA8 PNGs and JSON described by the [animation schema](../art/schema/animation.schema.json).

| Path | Contents |
| --- | --- |
| `art/<id>/fighter.json` | Roster ID, archetype, simulation scale, atlas density, stride, covered moves and legacy sheet options. Density is texture pixels per logical game unit. `clipMap` overrides the runtime clip name for a covered move. |
| `art/<id>/frames/<move>/*.png` | One full drawing per file with a clean alpha edge. A smear file typically ends in `_smear.png`. |
| `art/<id>/frames/<move>/move.json` | `poses` records file, dimensions, pivot, drawing number, foot support, lift, body and vent anchors, and smear status. `timeline` records contiguous 60 Hz exposures and their phases, distance, plant, brake and dust cues. Durations sum to `cycleTicks`. `boxes` records hit and hurt geometry. |
| `art/<id>/layout.json` and `*.webp` | Lossless grid sheets for specials, remaining attacks, reactions, and separately drawn effects. `preserveLegacySlots` keeps selected legacy drawing numbers in a clip that also has PNG drawings. |
| `art/templates/<archetype>/<move>/` | Active pose guides with ground contacts, joint locations, phase and exposure data in `template.json`. |

The [template generator](../tools/gen-templates.js) renders 44 pose guides per archetype across `agile`, `standard`, `heavy` and `quirky`. Use the archetype from the fighter manifest. The guide sets support and motion at the game camera. The fighter's calibrated stride and body proportions determine the finished drawing.

```sh
node tools/gen-templates.js
node tools/gen-templates.js --validate
```

## Generate and register frames

The [still-frame generator](../tools/gen-fighter.js) uses the locked turnaround and pose references, an available guard drawing to lock volume, and a template for each pose. Smears and follow-throughs can use the preceding drawing as another reference. Prove `guard_01` first and use it for the rest of the set. Use an explicit `--anchor` to supply a different approved guard. The generator has built-in references for the ten fighters after Titan. For Magmo use the magma-cracked brawler on the right of [the concept sheet](design/magmo-concept.png). El Rey del Gas uses a cyan key (`#00BFFF`) to protect the green costume. The other generation prompts use green (`#00FF00`).

```sh
node tools/gen-fighter.js --fighter pep --moves guard --poses guard_01 --mode manifest
node tools/gen-fighter.js --fighter pep --moves jab --mode api --load-env
```

Manifest mode is the default. It writes `artifacts/gen/<id>/gen-manifest.json` and `prompts/` without making network requests. Supply each still at the job's `rawOutputPath`, then run its `registerCommand`. In API mode, the runner uses `uv` and Python 3.12 to produce those raw images. Add `--apply` to register the batch. Existing raw outputs are reused by default. Use `--overwrite` to regenerate them, including invalid PNGs. Use `--moves` and `--poses` to scope a batch.

API mode defaults to `gemini-nano-banana-3` and requires `GEMINI_API_KEY` or `GOOGLE_API_KEY`. On Gemini credit exhaustion it can use `gpt-image-2.6-sunburst` when `OPENAI_API_KEY` is available. Set `--api-backend openai` for a direct OpenAI run or `--no-openai-fallback` to disable fallback. Credentials can come from the environment, the repository's ignored `.env` with `--load-env`, or an explicit `--env-file`.

The Node commands accept `--art-dir`, `--templates-dir` and `--out-dir` for custom workspace locations. API output defaults to a square image. Choose `--aspect-ratio` from the selected provider/model's supported set. If `auto` can fall back to OpenAI, a Gemini-only ratio requires `--no-openai-fallback`. `--api-backend` can pin a supported provider. Manifest mode remains the offline planning path.

Generation and repair validate each plan before claiming its artifact and raw-image output locations through provider work and apply. Concurrent commands targeting the same output locations, including through a separate runner, receive a busy message. Wait for the active command to finish and retry.

Register a raw PNG, WebP or JPEG with [register-frame.js](../tools/register-frame.js). Preview a registration with `--dry-run` and add `--strict` to fail on registration warnings. Use `--check-reach` to include the strike reach diagnostic.

```sh
node tools/register-frame.js --fighter pep --move jab --pose jab_01 --input raw.png --dry-run
node tools/register-frame.js --fighter pep --move jab --pose jab_01 --input raw.png
```

- Registration removes the backdrop and writes the cutout, pivot, support and attachment measurements. A first registration uses the approved guard and template for scale and support. Replacing an existing pose preserves its effective stage height and scale, authored support mode and sole target, and airborne offset and lift. It measures the replacement's sole positions and head. Hip, butt and vent remain template estimates unless `--preserve-anchors` keeps the existing measurements. Use `--check-reach` to measure poses exposed on active hitbox ticks, so a pre-contact smear may stop short of full contact.
- If a standing-volume warning is surprising, check the effective reference before changing the drawing. Registration uses the PNG declared for `guard_01` in the guard move, falling back to its first pose. If no guard pose is declared, `frames/guard/001.png` still supplies the volume reference. When the selected PNG is available, the packer uses the first available scale value starting with pose `scale`, then pose `visibleHeight`, move `pixelsPerUnit`, fighter `pixelsPerUnit`, and finally 1 pixel per unit. Explicit `--target-height` takes precedence for registration sizing. If the selected PNG is missing, declared `visibleHeight` still takes precedence over layout and archetype sizing.
- Inspect alpha over a dark background, including gaps between legs, arms and loose costume pieces. If auto-matting misses a flat key, try `--bg-mode green` or `--bg-mode chroma`. Check for fringe, eaten ink and color spill. A pose with the wrong sole span, head scale or reach needs a revised drawing.
- Use `--allow-incomplete-move` while establishing a sequence. Keep the same calibrated `strideLength` in `fighter.json`, `walk/move.json` and `walk-stop/move.json`. Registration retains an existing stride by default. Use [surgical repair](#repair-a-flagged-drawing) to revise one approved sequence without changing its timing.
- Registration and repair writes are exclusive per fighter. If another writer owns the fighter, wait for it to finish and retry. If source art changes while a generation or repair is being prepared, the stale apply is rejected. Regenerate the manifest and review it against the current source before applying. Use `register-frame.js --dry-run` to check matte, scale and alignment without changing source files. A terminated write leaves a recoverable registration record. Source validation and packing stop until a writing command restores the prior files. Use `register-frame.js` with an approved raw drawing to trigger recovery before that registration is applied. If recovery reports a missing backup or invalid record, keep the source untouched and resolve the reported recovery failure first.
- To extract existing legacy cels and initial registration metadata, use `node tools/export-webp-to-png.js <id> --moves guard,walk,walk-stop,jump,jab,kick`. The exporter uses the impact drawing as the initial art for each strike smear. Redraw the swinging limb between the preceding setup and the following solid impact, keeping the smear's separate cel number. Review the result before replacing approved files with `--force`.

## Register and pack

Use Node from [`.nvmrc`](../.nvmrc) and `cwebp` and `dwebp` from libwebp to pack the art. Atlas encoding writes a temporary raw atlas image under the operating system's temp directory, so full builds need free space there. For grid sheets, `node tools/pack-fighter.js --measure art/kir/jab.webp 3 2` prints one rectangle per drawing and its base ink spans. Keep clear gutters. A body slot is `[visibleHeight, rootFromLeft, lift]` in game units. An effect slot uses `[displayWidth, sourceAnchorX, sourceAnchorY]` with the last two values in source pixels from the visible top left. Use `null` to skip a slot without renumbering and use a negative drawing number in the controller to mirror a cel locally. Use a stepped seam when disjoint silhouettes share a column. Redraw silhouettes that touch.

```sh
node tools/validate-source.js pep --check-sim
node tools/pack-fighter.js pep
node tools/pack-lineup.js
node tools/pack-lineup.js --verify-lineup
node build.js
```

`node tools/pack-lineup.js` regenerates the selection atlas from the roster's idle cycles. `--verify-lineup` checks that required idle slots exist, without regenerating pixels. For a release rebuild, `node tools/pack-fighter.js --all --no-cache --with-lineup --verify-lineup --json` repacks every fighter, regenerates the lineup and verifies its slot coverage. Run `node build.js` after packing so both game bundles contain those atlases.

For the original five, keep each existing controller's timing, motion and custom actions intact. In every source pose, `controllerCel: { clip, number }` names the logical controller drawing that pose replaces. Set `flip: true` when the source drawing is mirrored. The packer gives a source-backed move a separate compiled clip named `source_<clip>` while retaining the logical binding, so custom controller actions continue to use their original clips and slots. Keep these bindings in the move's `move.json`; do not encode controller slots by changing the controller's action sequence.

The [packer](../tools/pack-fighter.js) compiles core moves and legacy sheets into `src/<id>.webp` and `src/<id>-frames.js`. The latter holds frame rectangles and compiled `FF.<id>Meta`, including walk and brake registrations derived from foot and guard anchors. Keep these two outputs together. The [build check](../tools/fighter-atlas.js) verifies their generation hash. If a packing lock remains after its writer stops, move the stale `src/.<id>-packing` directory aside and repack.

For a confirmed low-opacity wash across a legacy sheet, the sheet entry may set `matteFloor` to discard the wash before splitting. Keep the threshold conservative. The packer expands surviving runs around the silhouette to retain its antialiased fringe, and the setting participates in the tile cache key. Do not add it for isolated bad pixels or without a verified wash. [Rex's hook sheet](../art/rex/layout.json) shows the setting in use.

Keep each atlas within 4096 × 4096, about 64 MiB decoded at the limit. Source-backed atlases deduplicate identical drawings, so measure the packed result after source edits and leave room for cases where drawings no longer deduplicate. Trim unused drawings before reducing density. Recheck the soles and contact after a density change since rounding can move the ink edge. Regenerate the lineup after changing menu or guard poses, verify it, then rebuild. `node build.js` embeds the packed art into `index.html`, `dist/fart-fighters.html` and `dist/artifact.html`. Use `node build.js --vercel` to also build the hosted page and hashed textures under `public/`.

The default [`fighter-render.html`](../test/fighter-render.html) check compares actual selection and combat pixels for all fighters in both packaged builds, in both facings and palette variants. Run the focused check at `/test/fighter-render.html?lineup=sku` for one fighter or `/test/fighter-render.html?lineup` for the roster. `--verify-lineup` checks slot presence only, so retain the render check after regenerating and rebuilding the lineup.

For a native atlas input, run `node tools/pack-fighter.js pep --atlas-manifest --atlas-png --block-align 4`. It also writes `artifacts/atlas/pep/pep.atlas.png` and `pep.atlas.json` with straight alpha, top-left UVs, cell and inset rectangles, pivots and compatible block sizes. Crop and anchor data remain in the PNG and JSON source for future ASTC or KTX2 output.

### Shared sheets for the ten fighters after Titan

Use [Pinto's controller](../src/pin.js), [layout](../art/pin/layout.json) and [art](../art/pin) as a reference. Core moves use `frames/`. The legacy `basics`, `low`, `air` and `contact` sheets supply remaining attacks and throw-victim poses. The `stride`, `transfer` and `balance` sheets supply dash or fallback footwork. `hurt` and `fall` supply guard reactions, hits, knockdown and recovery. Author the individual specials in `fire`, `drive` or dedicated sheets such as `intake`, `ambush` and `blackout`.

Draw props and jets separately in `effects`. Register a jet at the narrow end and a projectile at its collision center. [emissions.js](../src/emissions.js) draws the effect on the correct side of the body. Check the first displayed tick and repeated shots. Try [Hiccup's two outlets](http://127.0.0.1:8000/test/animation.html?fighter=hip&play=sx&gap=410) and [El Rey del Gas's landing](http://127.0.0.1:8000/test/animation.html?fighter=pep&play=sd&gap=240).

## Time the drawings

The ten later fighters register with `FF.stance.register(id, design)` in [stance.js](../src/stance.js). Covered poses read compiled metadata. The original five use custom controllers such as [Rex's](../src/rex.js) and [Titan's](../src/tit.js) through `FF.cels.register(id, frames, actions)` in [cels.js](../src/cels.js). Their controllers keep the individual performances. The shared wrapper adds effects such as scheduled smears and dust from the metadata. For source-bound poses, the binding selects the source drawing while the controller still owns when that logical slot plays. Use `actor.art.drawing(pose)` to resolve the displayed clip, cel and QC source identity. The controller pose's clip and number alone do not identify the artwork that was rendered.

- `pose(f, S, motion)` selects the drawing on the 60 Hz simulation clock. Previews and menus call it without motion history. `FF.cels.cel` selects one drawing, `sheet` selects a sequence from one clip and `sequence` combines clips.
- `advance(actor, f, S, hint)` updates the pose and world-space anchors once per step. Rendering can repeat or skip frames freely. Keep travel, damage, active windows and interrupts in [sim.js](../src/sim.js).
- `releaseOrigin(event)` samples the release drawing with the recorded position and facing before recoil. Body and vent anchors use positive x forward and positive height upward from the pivot. Check the emission point after a flip.
- `palette(pixels)` supplies the second corner's colors. `jet` and `foreground` draw attached emissions behind and in front of the fighter. Redirected projectiles keep their original art and follow their reflected velocity. Test against PU 3000's Return Code.

Give anticipation, contact, apex and follow-through their own holds. Set the pose's `smear` flag and schedule a one-tick `smear` phase before the active window. Standing jab and kick smears play on ticks 3 and 7, with the active windows opening on 4 and 8. During hitstop the runtime displays a solid pose. [main.js](../src/main.js) emits deterministic dust from plant and brake cues, applies two ticks of floor-anchored stretch or squash on takeoff and landing (7%, then 5%) and alternates the defender's horizontal shudder between −3 and +3 units during the hit freeze.

Start a move from both extremes of the guard loop. Carry the incoming drawing when a hold or cancel begins from it. Use [Titan's jab into kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=chain&gap=175) to see the extended fist fold directly into the kick. Use [Viper's late air kick](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jk&gap=166&airTick=46&left) and [a landing interrupt](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=jk&gap=166&airTick=50) to check the end of an airborne move.

For a shared jump, author takeoff, airborne keys and grounded recovery in `jump/move.json`. Pose `lift` is baked into the drawing's atlas registration. Timeline `runtimeLift` adds height in the game at playback. Keep those roles distinct to avoid applying the same lift twice. The runtime fits airborne holds to the simulated flight and preserves short snaps when there is room. Grounded recovery starts at touchdown and can be interrupted by grounded input. Check headroom through the full arc for hats, hair and other tall costume shapes.

## Build a fighting step

Compare [Titan's heavy step](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=footwork), [Gaston's fencing step](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=footwork&left), [Rex's shuffle](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=footwork) and [Viper's approach](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=footwork&gap=480). Track the hips against the stage and the support sole against the floor.

1. Draw the lead foot lifting, reaching and accepting weight, then the rear foot gathering underneath. Include a double-support drawing at each weight transfer. The rear foot opens the retreat. Follow the mass of the torso independently of the cape, tail or staff.
2. Estimate a stride from forward speed times the intended tick count. The controller samples signed travel, `(f.x - previousX) * f.f`, so walking into a wall stops the cadence even while the fighter has velocity. Retreat is 78% as fast as forward travel.
3. Match the sole against one street coordinate across the plant. Shared steps subtract actual travel from the compiled registration distance. The stop sampler selects a stance by its measured foot span and eases toward guard. Custom controllers can use `FF.cels.walkCycle` with `[firstDistance, clip, drawing, registeredDistance]` keys.
4. Release and reverse at several distances through the stride. Check a [crossover](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=crossover&gap=146&left) and a [blocked approach](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=footwork&gap=100). The next step should start under the landing or guard drawing the player sees.

![Support soles and body paths for Titan, Gaston and Rex](design/footwork-check.png)

The [footwork sheet](http://127.0.0.1:8000/test/animation.html?fighter=tit&feet) marks contact patches in green and the silhouette center in blue. It walks 50 ticks, reverses for 17 and releases for 11, then checks stops at different phases. Read `release +6` as the sixth tick after letting go. Check lost support, foot drift and one-tick body shifts against the grid. A cape can look like a foot to the edge detector. Inspect the pose at player size before changing its registration.

## Audition a draft on Bean Street

With the [local server](#run-the-first-comparison) running, open [the Rex draft replay](http://127.0.0.1:8000/test/animation.html?fighter=rex&draft&play=ss&gap=280). `&draft` loads the chosen fighter's local atlas, rectangles and controller over the built game. Repack after changing a drawing or pivot and reload after changing timing.

| Playback | What to check |
| --- | --- |
| `play=walk`, `retreat`, `footwork`, `dash`, `backdash`, `crossover` | Push-off, support, the first movement after a side change, stop and reversal. |
| `play=jab`, `kick`, `basics`, `chain`, `combo`, `low` | Separate attacks, [jab → cross → kick](http://127.0.0.1:8000/test/animation.html?fighter=tit&opponent=gas&play=combo&gap=139) and [crouch punch → sweep](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=low&gap=120&left). |
| `play=jp`, `jk`, `wake`, `wakeTurn` | Press after takeoff using `airTick`. Then take a sweep and check the turn as Rex crosses. |
| `play=sn`, `ss`, `sd`, `sb`, `sx` | Neutral, forward, down, away and super. Check the release, interrupt and return. |

Set `gap` to 90–1000 or add `opponent=<id>`. Use `&left` to reverse the take. Set `guard=high` or `guard=low`, `meter=0` for an empty tank, `&wall` for the rival's corner, or `wall=self` for your own. Use `hp=1` to follow a knockout into victory. Compare a [match against the wall](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=204&wall) with [the finish in the other corner](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=kick&gap=204&wall&left&hp=1). Inspect lighting on Bean Street, [the temple](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=298&left&stage=temple) and [the marsh](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=ss&gap=298&left&stage=swamp).

## Inspect a move

Use the [exposure sheet](http://127.0.0.1:8000/test/animation.html?fighter=rex&moves=jab,kick,sweep,ss,sd&ticks=0,4,6,8,14,22&boxes) for exact draw ticks. Change `moves`, `ticks` and `meter` to inspect other poses. The blue rectangle marks the hurtbox, the orange rectangle the active strike, and the lime dot the vent. The frame follows the fighter's root. Use the live replay for actual travel, grabs and reactions.

![Rex's strike and special contact windows on the exposure sheet](design/rex-contact-check.png)

### Major Kira on Bean Street

The jab is active on ticks 4–7. Against standing Rex, compare [a hit at 158](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=jab&gap=158) with [a miss at 159](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=jab&gap=159&left). Track the soles at −36 and +76 and the fist moving from +81 to +120 on contact. Use the [combo](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=combo&gap=121) to check the cross cancel. In Carpet Bomber, inspect [the turn into flight](http://127.0.0.1:8000/test/animation.html?fighter=kir&moves=sx&ticks=17,22,26,29,32,36) and [the descent](http://127.0.0.1:8000/test/animation.html?fighter=kir&moves=sx&ticks=72,77,81,85,88,92&left). The six bombs fall eight ticks apart from 32 through 72.

![Kira's jab and kick with their active windows](design/kira-contact-check.png)

### Titan on Bean Street

Keep the open hand close to the ribs in guard so the jab's full extension is visible. The jab reaches +146.2 on ticks 4–7. The kick reaches +193.8 on ticks 8–13 while the root advances. Subtract actual forward travel to keep the support boot planted. Compare [a first-tick hit at 242](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=kick&gap=242), [a late hit at 246](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=kick&gap=246&left) and [a miss at 247](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=kick&gap=247). Follow [the landing](http://127.0.0.1:8000/test/animation.html?fighter=tit&moves=kick&ticks=16,18,20,21,23,25,26,28&left&boxes). The front toe touches on 20 and takes weight on 21.

![Titan's jab and kick at the outer edge of the strike box](design/titan-contact-check.png)

## Check the signatures

Rebuild with `node build.js` after a simulation change. Run `node scripts/browser-use/motion.js vip sb` for Switch Heel or substitute another fighter ID. Run `node --test test/signatures.test.js test/cast.test.js test/cpu.test.js test/net/lockstep.test.js` to check input, CPU decisions and network timing. The links below hold guard for 30 ticks before the press. Use `&left` to mirror the take and `&record` to save it.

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

For a counter or grab, inspect the second animation clock with `moves=gas_riposte` or `moves=tit_toss`. Check a live challenge to see the victim travel and which side owns the landing. For Royal Flush, [the simulation tests](../test/cast.test.js) cover projectile reflection, melee before and after firing, and the unchallenged blast. For Fire Mission, check that the wrist and capsule signal [the last accepted tap](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&follow=15) and that [one tick later](http://127.0.0.1:8000/test/animation.html?fighter=kir&play=sb&follow=16) the window is closed.

## Moving effects and reactions

Use the real release tick for a projectile. The simulation increments the move clock before drawing, so Rex's Toot Cannon spawns at 20 and first draws on 21. A guarded impact uses a blue arc and a clean hit uses gold shards. Both use [the impact sheet](../art/impact/contact.webp), registered at the central flash via [its layout](../art/impact/layout.json). Repack with `node tools/pack-fighter.js impact`. Compare [standing block](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=kick&gap=120&opponent=tit&guard=high&left) and [low block](http://127.0.0.1:8000/test/animation.html?fighter=rex&play=sweep&gap=124&opponent=tit&guard=low).

- **Viper.** Compare [Silent But Deadly at 548](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=548), [a miss at 549](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=549) and [a low block](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&gap=119&guard=low&left). Use `actor.presentation` for the alternate position, facing and visibility, and the hit's `impact` for each follow-up flash. Check the anchors, shadow and trail at both corners. Clear the override on interruption and verify the [corner knockout](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=sx&wall&gap=218&hp=4). Compare [ordinary wake-up](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=wake) with [wake-up after crossing](http://127.0.0.1:8000/test/animation.html?fighter=vip&play=wakeTurn&left). The kneeling turn should carry into the first controllable tick without a second pivot.
- **Titan.** Compare [Bunker Buster's last hit at 398](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&opponent=rex&gap=398) with [the brake on a miss at 399](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=ss&opponent=rex&gap=399&left). In Seismic Toot, check [the close hit](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sd&gap=150&left) and [the traveling wave](http://127.0.0.1:8000/test/animation.html?fighter=tit&play=sd&gap=405). The clock jumps to 177 on landing. Start the waves on that frame, fold the chest, then brace on a palm on the way back up.
- **Gaston.** Compare [Crescent Cut](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sn&opponent=tit&gap=370), [Excali-Butt facing left](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&opponent=tit&gap=405&left) and [Excali-Butt against low guard](http://127.0.0.1:8000/test/animation.html?fighter=gas&play=sx&gap=115&guard=low). Keep the blade attached at the rear through rotation and preserve the contact height through hitstop. [Gaston’s three blade paths](http://127.0.0.1:8000/test/animation.html?fighter=gas&moves=sn,ss,sd&ticks=6,9,12,14,16,20&boxes) show the need for rear and front effect passes in Whirlwind.

![Gaston’s three blade paths and their emission landmarks](design/gaston-contact-check.png)

## Replay a full round

Use `play=round` to exercise transitions and interruptions in a fight. The two unsigned seeds drive independent CPU streams, Hard on the left and Normal on the right. The same game code and seeds repeat the decisions. Cosmetic particles can vary. Preserve the seed pair and add `&record` to save a silent take.

| Match | What to watch |
| --- | --- |
| [Rex against Gaston](http://127.0.0.1:8000/test/animation.html?fighter=rex&opponent=gas&play=round&seeds=19439,45230) | The rush recovery, then Gaston's catch and counter as Rex turns into Rising Stink. |
| [Gaston against Titan](http://127.0.0.1:8000/test/animation.html?fighter=gas&opponent=tit&play=round&seeds=22259,51810) | The hip check, low blades and the seated drop into its two waves. |
| [Titan against Rex](http://127.0.0.1:8000/test/animation.html?fighter=tit&opponent=rex&play=round&seeds=9674,22445) | Toot Cannon into Fog Bank and the two heavy rushes. |
| [Viper against Titan](http://127.0.0.1:8000/test/animation.html?fighter=vip&opponent=tit&play=round&seeds=1030215,287377) | Switch Heel and Ring Toss, then Cyclone, Poot Shot and Jet Kick. |
| [Kira against Rex](http://127.0.0.1:8000/test/animation.html?fighter=kir&opponent=rex&play=round&seeds=30244,61711) | Fire Mission near the opening rush and the later Stink Grenade. |

For network recovery, restore a snapshot into a fresh actor mid-walk, during a stop and during a contact freeze. Compare the visible pose and anchors with uninterrupted playback. The simulation carries contact height or throw escape in `f.reaction` and the stride origin in `f.walkStart`. The optional `footworkHint` and `actionHint` carry animation history such as signed travel or an incoming cancel pose. Validate hints and give the host's valid hint priority. Test restoration without a hint and after a reversal, a wall stop and a corner wake-up. See the [correction tests](../test/cels.test.js) and the [Gaston contact tests](../test/gaston-animation.test.js).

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

## Check motion automatically

Use the `browser-use` CLI on your path with the Node version used to build its native modules. Run from the repository root. Each command serves an isolated loopback preview in a muted browser session and returns a failure status if a gate fails.

```sh
node scripts/browser-use/motion.js kir jab
node scripts/browser-use/motion.js kir --all-gates
node build.js && node scripts/browser-use/motion.js
```

The fighter form checks the draft. `--all-gates` runs motion, footwork, standing strikes and all normals. Use the roster command after building to check both packaged editions. The [fighter rendering check](http://127.0.0.1:8000/test/fighter-render.html) feeds the shipped loop timestamps at 30, 50, 59.94, 60, 75, 90, 120 and 144 Hz. It checks simulation ticks and the actual presented fighter pose at each refresh, compares native 60 Hz timestamps near tick boundaries, and checks a missed refresh and the catch-up cap. Fixed-tick or simulation-state tests cover requested states without exercising native timestamp cadence. This cadence gate checks loop behavior and does not replace player review of perceived motion.

| Motion group | What to look for |
| --- | --- |
| `jab`, `kick`, `basics` | Early reach, a short active pose, sliding support, missing recoil or a hold that reads as a pause. |
| `guard`, `movement` | Breath and pressure poses, direction changes, stops, dash, jump and crossover landing. The continuity gate checks exposed cels, guard phase edges and legacy crossings. |
| `normals`, `transitions` | Live combo and air contacts, held Down, low block, throw escape, interruption and an empty tank. |
| `reactions`, `finish` | Hitstop, block, sweep, wake-up, knockout during an attack and victory. |
| `sn`, `ss`, `sd`, `sb`, `sx`, `specials` | Contact, flight, propulsion, scale changes and recovery at different ranges. |

Read the first failed transition in [the motion preview](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&motion=jab). The frame counts from the start of the input sequence. The `t` number is the current move or state tick. The preview draws the failed pose in orange with its neighbors on the same grid, and the blue marks show the head anchor and the silhouette center. For a failed support or reach check, use [the footwork view](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&feet) or [all normals](http://127.0.0.1:8000/test/animation.html?fighter=kir&draft&check=normals). Verify both facings.

Tier 5 checks original-five edited-source routing, newer-roster jab and kick contact, and packed WebP pixels against their authored source drawings. Run these regressions after changing source bindings, controller routing, strike contact or lineup source selection with `node test/e2e/run.js --tier=5 --phase=all`. The phase option accepts `baseline`, `A`, `B`, `C`, `D` or cumulative `all`.

Focused behavior tests cover hip drives in both directions, Pinto's ordinary jump load, Buckaroo's launch and first tuck, Queen B's reversal brakes and takeoff/touchdown, Brioche's toque through air attacks, and Gasdini's planted crouch/low-attack transitions:

```sh
node --test --test-concurrency=1 test/hip-animation.test.js test/pinto-animation.test.js \
  test/bee-animation.test.js test/brioche-animation.test.js test/wiz-crouch.test.js
```

`node scripts/browser-use/motion.js <id> --all-gates` also runs model continuity checks on exact packed drawings at game scale, both facings and alternate color. It checks guard and walk exposures and wrap edges, brakes, crouch and dash, jump/landing, strike phases, reactions, throws and specials. Area and band measurements compare paired poses, cycles and reference sequences while allowing intentional folding and limb motion. Guard checks retain per-exposure ink comparisons through authored phase entry and recovery to catch local hand/material changes. The focused checks run with `node --test test/model-continuity.test.js test/guard-continuity.test.js`. Player review additionally checks anatomy, hands and equipment through actual crossings and transitions.

### Built-stage diagnostic

For a clean checkout, build first, then run the button-free, silent stage sequence:

```sh
node build.js
node scripts/browser-use/motion.js bri --stage
```

This requires the `browser-use` CLI and its configured Chromium. The page plays the built `dist/fart-fighters.html` on Bean Street against Rex, mutes game audio and suppresses speech. It covers held guard, forward movement, reversal and brake, crouch/low punch/sweep, jump with each air attack and landing, plus a jab interrupting kick startup. It runs both facings and prints the exact tick for each covered maneuver, simulated ticks, painted ticks, maximum gap, missed whole exposures and unpainted scene boundaries. It fails if selected and painted drawings differ. A warning can reflect a slow display or a reproducible missed exposure, so repeat and inspect it. These counts observe game selection and JavaScript canvas paint calls. They cannot prove that the browser compositor or physical screen presented every frame. Warnings can appear on an overall PASS and require further review. The stage flag selects this gate alone. It is separate from `--all-gates` and does not judge drawing quality, other stages or wall situations.

With the local server from [Run the first comparison](#run-the-first-comparison), open [Brioche's built-stage sequence](http://127.0.0.1:8000/test/stage-motion.html?fighter=bri). Watch at normal speed for planted boots through reversal and brake, a readable crouch and recovery, air attacks staying airborne through landing, and a clear kick interruption. Check tick and paint counts, large timestamp gaps, missed-exposure warnings and boundary warnings. Repeated misses under stable conditions point to cadence or rendering defects. Confirm visible anatomy, hands, equipment and silhouette across those transitions. The automated PASS verifies maneuver coverage against the built game and leaves those visual judgments to player review.

The focused tests exercise stage coverage for every fighter in both facings and Pinto's hat scale through jump and air attacks:

```sh
node --test --test-concurrency=1 test/stage-motion.test.js test/pinto-animation.test.js
```

## Capture and review animation QC

### Resume and triage

Start with the read-only release check. It does not launch a browser, capture clips or run pose inference.

```sh
node tools/qc/status.js
node tools/qc/status.js pep
node tools/qc/status.js --qc-dir /path/to/qc-root pep
```

With no fighter arguments, status checks all 15. Exit 0 means requested release evidence passes. Exit 1 means at least one fighter is incomplete, failed or stale. It reports the failing stage and up to three exact locations. Missing or unreadable capture/telemetry needs that stage restored or rerun. Stale media means a local clip, strip or sidecar differs from its recorded hash. `pose telemetry incomplete or stale` means analysis or its provenance is missing or mismatched. Treat pose flags, including per-take hip alerts, as review cues. Corroborate them against rendered motion in the 1x clip and sidecar before identifying an art defect. The summary prints up to three flags. See `pose_telemetry.json` for the full list. A missing critic needs an independent review. A failed critic needs correction and a new review. An incomplete or stale approval needs review against current evidence. `QC evidence current | local media unavailable` means archived hashes and release evidence pass while local media is absent.

For a printed `videoTick`, seek to that zero-based frame in the 1x clip and inspect adjacent frames with the matching sidecar. A source or simulation tick is a different clock. Review normal-speed 1x clips for timing and motion. Use the slow clip, strip and onion skins as supporting views. Inspect alternate facings from their separate output directories.

Use one coordinator on the shared Mac. Check available CPU and memory before starting a batch and count Chromium and FFmpeg child processes when measuring its load. Start with three capture jobs when there is room and lower `--jobs` if other work needs the headroom. Schedule pose inference separately so its subprocesses do not compete with the captures.

Before fan-out or a full retake, verify controls for Rex and the chosen reference. For a Viper comparison, run:

```sh
node scripts/browser-use/motion.js rex --all-gates
node scripts/browser-use/motion.js vip --all-gates
node tools/qc/status.js
```

Then stage a focused built comparison outside release evidence:

```sh
node scripts/browser-use/qc.js pep --capture --moves guard,walk_fwd,walk_back,jab,jab2,jk \
  --ref rex --out-dir artifacts/qc-diagnostic/pep-rex-focus
```

Use focused captures to verify a fix in a separate directory. Capture's FFmpeg filters and encoder are single-threaded. Pose telemetry sets ONNX Runtime intra-op and inter-op threads to 1 per inference session and disables session spinning. It also disables OpenCV parallel operations and sets the FFmpeg decoder to one thread. These per-process limits do not isolate host CPU. In `repair-loop`, pose telemetry allows 180 seconds for one regular take, 360 seconds for the five-segment specials montage and 900 seconds for all 13 takes.

### Capture the comparison

Build and capture the roster into a dedicated output root. Keep that directory and reuse it after each rebuild.

```sh
qc_root=artifacts/qc-roster
node build.js &&
  node scripts/browser-use/qc.js --roster --capture --jobs 3 --out-dir "$qc_root"
```

The roster command captures 15 packets under `$qc_root/<id>/`, each with the 13 default takes and default facing and wall settings. Supply `--jobs` from 1 through 4, bounded by Node's available parallelism. Omitting `--out-dir` writes to `artifacts/qc`. Use single-fighter mode for alternate pairings, facings, walls, draft art or selected moves.

Before capture, the roster command reads each pairing from `artifacts/qc/<id>/pose_telemetry.json`. If a `critic_verdict.json` exists in that tracked fighter directory, its fighter and reference must match the telemetry even when `--out-dir` points elsewhere. If the pairing has drifted, restore the matching evidence for the reviewed pairing. To change the pairing, capture all 13 takes in single-fighter mode with `--ref` and a separate output directory, then generate telemetry and obtain a fresh critic verdict before replacing the tracked evidence.

Preflight checks that `dist/fart-fighters.html` matches the current source and packed atlases before reusing evidence. Rebuild if the bundle is missing, stale or modified. The roster command locks the output root and serves a fixed copy of the checked build and capture harness. Preflight and the final recheck use the same headless renderer as capture to draw text on a blank canvas and fingerprint the rendered label pixels. This probe also runs when every take is reused. Exact hits skip fighter and game rendering. The command runs the browser smoke check for fighters needing rendering and rechecks inputs, pairings and published evidence before reporting success.

Incremental capture applies to the roster command. It verifies both videos, the strip, all onion skins, the tick sidecar and the take's aggregate metadata against its saved receipt before reuse. Matching motion inputs and capture environment with intact evidence skip rendering. When fighter or shared motion inputs change within the same capture environment, capture replays the affected takes and refreshes the metadata, strip and onions. It keeps both verified video files only when the ordered lossless rendered frames match exactly. Changed frames, changes to the capture environment, and missing or damaged evidence trigger fresh encoding. Add `--force` to the roster command to rerender and encode every take.

The roster JSON reports total and per-fighter counts. `captured` counts freshly encoded takes, `revalidated` counts replayed takes that retained both videos, and `reused` counts takes that skipped rendering. The per-fighter `capturedMoves` and `revalidatedMoves` identify which takes changed. `elapsedMs` gives each fighter's capture time and the full run time, which includes preflight and cleanup.

Fighter motion inputs include both fighters' packed atlases, controllers and optional metadata. A Viper controller or atlas change triggers replay for every pairing with Viper on either side. Changing a shared motion script such as `sim.js` triggers replay across the roster. The capture environment includes the animation harness, capture code, browser configuration and the Node, Chromium and FFmpeg toolchain. After input changes, run the roster command in the existing directory. Rebuild first when game inputs changed.

A job failure or interruption stops scheduling and waits for active workers to clean up. After addressing the error, rerun the same command in the same output root to recover interrupted publication and reuse verified takes. Preserve the directory for investigation if recovery reports an invalid journal, missing backup or intervening file change.

After a successful capture, generate telemetry and critic verdicts for packets with new or refreshed evidence. With a custom root, point pose telemetry at `--input "$qc_root/<id>"`, the critic at `--qc-dir "$qc_root/<id>"` with that packet's reference, and the roster status check at `--qc-dir "$qc_root"`.

For a single fighter, build first and select the capture scope.

```sh
node scripts/browser-use/qc.js pep --capture --ref rex
node scripts/browser-use/qc.js pep --capture --left --ref rex --out-dir artifacts/qc/pep-left
node scripts/browser-use/qc.js pep --capture --draft --ref rex --out-dir artifacts/qc-diagnostic/pep-draft
node scripts/browser-use/qc.js pep --capture --all-covered --draft --ref rex --out-dir artifacts/qc-diagnostic/pep-covered-draft
```

The [QC entry point](../scripts/browser-use/qc.js) needs `browser-use`, Playwright with Chromium and `ffmpeg`. The 13 default takes are guard, walk forward, walk back, walk to stop, jump, jab, jab2, kick, close punch (`cp`), sweep, air jab (`jp`), air kick (`jk`) and the special-move montage, in that order. In single-fighter mode Rex defaults to Viper as his reference. Every other fighter defaults to Rex. Use a separate `--out-dir` for each candidate, reference and scenario. `--left` and `--wall` select other facing and wall scenarios. Capture the alternate facing for player review and omit `--draft` for release evidence so it uses the current built atlas.

`--all-covered` follows the fighter's declared PNG-backed `coveredMoves`, expanding walk into forward and back. It is a scoped diagnostic capture. For `pep` it currently selects seven takes: walk forward, walk back, walk to stop, jab, kick, guard and jump. That scope leaves out specials and supplemental controller normals. Use unscoped `--capture` for release evidence. Explicit `--moves` also supports focused diagnosis. Scoped recaptures preserve an already marked full-packet requirement, and the release critic continues to require all 13 takes.

For single-fighter release evidence, rerun the full capture after rebuilding. With unchanged capture identity, `--moves <csv>` can refresh selected takes, and telemetry can merge those results while checking retained hashes. The repair loop refreshes retained takes and all 13 defaults for a full packet after repacking.

Each take's media and metadata publish together with recovery on interruption. Roster publication includes the receipt. The tick sidecar binds the clip and strip hashes, capture scenario, both fighters' loaded controller, atlas and optional metadata, and shared simulation and rendering inputs. A release packet requires all 13 takes under a consistent current capture identity, including facing and wall settings. The sidecar's `reviewMedia` digests must match the videos and strip. Telemetry's `captureEvidence.sidecarSha256` must match the sidecar. When evidence changes, rerun telemetry and obtain a fresh independent verdict, including when a replay retains both videos.

The `specials` montage preflights each of `sn`, `ss`, `sd`, `sb` and `sx` for both candidate and reference. Capture fails if either side's controller does not start the selected move. Segment duration comes from the actual action and continues through 12 consecutive grounded, idle, non-frozen ticks for both fighters, preserving recovery in the take. Manual QC resets the effects clock at each segment. To check projectile cloud timing, capture the same pairing with `--moves specials` and `--moves jab,specials` into separate directories with the same scenario. The specials clips and tick sidecar should match byte for byte.

Each move has `_1x.mp4`, `_025x.mp4`, `_strip.png` and selected three-frame `_onion_tNNN.png` composites. Capture transfers rendered pixels losslessly to the encoder and writes one frame per fixed capture tick. The silent 1x and 0.25x clips show the same frames at 60 and 15 fps, respectively. Candidate and reference share a 20-unit floor grid. The onion skin overlays the previous frame in crimson, the current frame in full color and the next in cyan. Each move's `_meta.json` and the aggregate `capture_meta.json` map video ticks to the displayed cel, source move and action clock. Use these to identify the actual source pose and inspect transitions such as walk to stop or recovery to guard.

### Run pose, coverage and visual checks

```sh
uv run --no-project --python 3.12 --with rtmlib --with onnxruntime --with numpy \
  tools/qc/pose_telemetry.py --input artifacts/qc/pep --strict-visual
```

[Pose telemetry](../tools/qc/pose_telemetry.py) needs `uv`, Python 3.12, `rtmlib`, `onnxruntime`, `numpy` and the capture videos and sidecars. It estimates hip, ankle and head landmarks on the candidate half of normal-speed clips and uses each tick's panel transform to compare planted feet in stage coordinates. It checks foot support, hip smoothness, stride alternation and head scale. For a full packet, it checks rendered coverage over all 13 takes. Every normal must show actual move activation from onset through consecutive action ticks, at least two distinct rendered cels and a live strike window, then recover to guard. The `jab2` preset uses a 140-unit setup distance, and coverage requires the actual jab then jab2 action sequence. Jump and air normals must show a full simulated ascent, descent, landing and recovery into guard, with rendered root and vertical scale measurements. Specials must show ordered segments `sn`, `ss`, `sd`, `sb`, `sx`, each with distinct active cels and actor-matte measurements. Full packets also validate current media, sidecars, loaded motion inputs and capture provenance. Run `--strict-visual` for release checks to gate chroma-green fringe and palette flicker. `specials` biomechanical landmark checks remain advisory because jets and projectiles can affect pose detection. If an actor matte is incomplete or truncated, analysis fails. Recapture the affected take with matching scenario settings.

Review `pose_telemetry.json` for per-move assertions, per-tick measurements and `flaggedTicks`. Exit 0 means the aggregate passed. Exit 2 means an assertion failed and the report is available. A focused run with `--moves` replaces the report unless `--merge` is also supplied. On a full packet, `--moves ... --merge` reanalyzes the selected takes, retains the other move results and revalidates their media hashes. For a fresh full analysis, omit both `--moves` and `--merge`. If media changes during analysis, analysis rejects the report.

Pose telemetry caches raw detector and pose responses in `artifacts/pose-cache`, including automatic panel probes and portrait retries. Reuse depends on the video bytes, model weights and configuration, `rtmlib` implementation, runtime and exact inference inputs. Each analyzed take still decodes the clip and reruns measurements, visual checks, current assertions and capture evidence validation. The independent verdict and normal-speed player review still apply.

Use `--cache-dir` to choose a cache location and `--no-cache` to disable reads and writes even when a cache path is supplied. Missing, invalid or unreadable entries trigger live inference. Cache writes are atomic and write failures leave telemetry usable. The cache allows up to 8 MiB per entry and prunes the oldest writes beyond 1,024 entries or 256 MiB.

To compare cold and warm runs, use the same unchanged full capture and an empty cache directory. Separate `--out` paths leave the release report in place.

```sh
comparison_dir=$(mktemp -d)
run_pose() {
  uv run --no-project --python 3.12 --with rtmlib --with onnxruntime --with numpy \
    tools/qc/pose_telemetry.py --input artifacts/qc/pep --strict-visual \
    --cache-dir "$comparison_dir/cache" "$@"
}
time run_pose --out "$comparison_dir/cold.json"
time run_pose --out "$comparison_dir/warm.json"
cmp "$comparison_dir/cold.json" "$comparison_dir/warm.json"
```

Compare elapsed time and the `POSE CACHE` summary on stderr. `hits` counts reused inference responses. `misses` totals the actual `detector_calls` and `pose_calls`. With all responses reusable, the warm run reports zero detector and pose calls. Expect matching exit statuses and byte-identical reports. To include an uncached report in the comparison, run `run_pose --no-cache --out "$comparison_dir/uncached.json"`.

Stride cadence retains a one-tick extremum when the same authored cel recurs with a consistent measured ankle span. Isolated spikes do not extend the stride range. Crouch entry and recovery adjustments require a fixed simulated root, coherent hip and shoulder motion, and observed planted soles at controlled action-phase boundaries. Contact compression is accepted only when planted support and coherent motion corroborate it, with each correction bounded by the take's supported preparation.

Full captures include candidate-only `soleMaskFormat` and a `soleMask` on each grounded tick for walk forward/back, jump, air jab/kick, close punch and sweep. It is a 640 × 10 strip at the floor contact line with alpha-160 coverage, sampled from the body before foreground overlays and effects. Telemetry uses it to verify rendered sole contact at the stance tolerance. For the jump takeoff brace only, telemetry reverses the recorded horizontal squash about its measured body pivot before testing support. `headCenter` is an optional localization seed for two-sided pixel matching around head-size alerts. It never supplies a scale value. Crouch contact folds require planted soles and supported preparation. An otherwise failing opposing waist acceleration during a held crouch can be corroborated by two-way pixel matching of the anchored waist across adjacent frames. `hip_pixel_corroboration` records the matched `videoTick` and `rawHipStepPx` so the original measurement remains available.

Full-packet acceptance requires passing `capture_coverage_pass`, `model_continuity_pass`, `ankle_stance_lock_pass`, `hip_y_smooth_pass`, `stride_alternation_pass`, `head_scale_stable_pass`, `chroma_green_clean_pass` and `palette_flicker_pass` assertions for their required scopes. `specials` pose-landmark checks remain advisory because effects and acrobatic poses can confuse detection. Its capture coverage and strict visual assertions still apply. Keep the raw head-scale ratio and CV in `head_scale_ratio_raw` and `head_scale_cv_raw`. An isolated head-size outlier is corrected only when distributed pixel matches support the same scale from frames before and after. `head_pixel_corroboration` records those matches. For crouching normals, `hip_contact_fold_ticks` records contact compression/release only when planted support and torso motion are supported, and each correction stays within the observed preparation range.

For a quick single-take check followed by a complete report on the same unchanged captures, start with the selected move. This writes a diagnostic partial report. Then merge the 12 remaining takes with strict visual checks. The full-packet aggregate includes the retained `jk` result.

```sh
uv run --no-project --python 3.12 --with rtmlib --with onnxruntime --with numpy \
  tools/qc/pose_telemetry.py --input artifacts/qc/pep --moves jk
uv run --no-project --python 3.12 --with rtmlib --with onnxruntime --with numpy \
  tools/qc/pose_telemetry.py --input artifacts/qc/pep \
  --moves guard,walk_fwd,walk_back,walk_stop,jump,jab,jab2,kick,cp,sweep,jp,specials \
  --merge --strict-visual
```

Use this merge only while media and capture identity remain unchanged. If the source, loaded inputs or packed generation changes, refresh all 13 captures first. A partial telemetry report is never release approval.

On the same full packet, `--merge` without `--moves` reanalyzes all 13 takes and preserves the existing move order. A prior verdict remains valid only while all of its review evidence matches.

When a test flags a tick, compare it with its sidecar, onion skin and source PNG. Low detection coverage needs a look at the clip and landmark track. Foot locks and hops matter in stage space. Check a palette alert against the same material in adjacent drawings and inspect a chroma alert at the alpha edge.

### Get an independent verdict

```sh
node tools/qc/critic.js pep --mode manifest --ref rex
node tools/qc/critic.js pep --mode manifest --ref rex --verdict-file review.json
node tools/qc/critic.js pep --mode api --ref rex --load-env
```

[Critic manifest mode](../tools/qc/critic.js) writes `critic-manifest.json` and reports `AWAITING_REVIEW`. It records `reviewEvidence` for the current capture media, reference, score threshold and analyzed move scope. Send that packet and its media to an independent reviewer. Their verdict JSON must echo the packet's `reviewEvidence` unchanged with the scores, fighter and reference, then import it with `--verdict-file`. After replacing capture files or changing analysis scope, rerun telemetry and generate a fresh manifest. If the reference changes, recapture with that `--ref` and analyze the new media. A threshold-only change needs a fresh manifest. Standalone verdict imports without `reviewEvidence` remain readable, while strict repair acceptance requires an approval tied to the current packet. API mode sends the captured video, images and telemetry to a Gemini reviewer and writes the resulting verdict. It requires `uv` and a Gemini API key from the environment or opt-in environment file. If critic publication times out behind another writer, use the pending-review path printed in the error with `node tools/qc/critic.js <id> --verdict-file <printed-path>`. Keep the pending file unchanged. Recovery checks the saved evidence and applicable repair telemetry offline. If those checks fail or the evidence has changed, no approval is written and the pending file remains available. Include the original `--qc-dir` or `--telemetry` if customized, and `--out` if the approval should go to a custom destination. If stderr reports `could not delete remote critic files`, it lists the remaining `files/<id>` resources after bounded retries. Delete those files through the Files API under the same account. The cleanup warning does not change the verdict or primary command result.

If a verdict becomes stale after rerunning telemetry on the same captures, check the report's move order and input labels. `reviewEvidence` binds the entire serialized telemetry report, so either change can invalidate the verdict. Obtain a fresh verdict when the evidence changes.

Score foot lock against the grid, leg alternation, hip and head path, body volume, silhouette readability, and weight and cadence against the reference. Review all 13 takes at speed and inspect every distinct exposure, including first and last ticks, loops, seams and follow-up transitions. Count both unoccluded hands and visually trace the sleeve into the wrist through jab2 contact. Check guard hand and head size through sweep, post-contact re-extension on air jab (`jp`), attached equipment, planted movement and reversal. Verify attacks return to guard and airborne actions land before returning to guard. A single-tick hand-side change, missing or extra hand, abrupt size change, or broken silhouette is a failure. For a complete 13-take packet, inspect every unique `videoTick` in `telemetrySummary.specialWarnings` in the montage and its surrounding action. A passing verdict must include `specialReview: [{ videoTick, observation }]` with one nonblank visual observation for each warned montage frame. Use the zero-based absolute montage `videoTick`, not the source action tick. Put a real defect in `flaggedTicks` with the usual precise move, tick, pose and issue, then return `FAIL`. No `specialReview` entries are needed when there are no usable special warnings. The independent verdict must score at least 4 out of 5 on every dimension and contain no `flaggedTicks`. Rendered model-continuity failures also force a failed verdict. Inspect `critic_verdict.json` and its evidence identity as well as command output.

### Repair a flagged drawing

Use the faulty tick and its pose ID, keeping the approved neighboring drawings as anchors. The repair manifest includes the model sheet, template, target and available neighbor drawings. Direct application updates the chosen PNG and pose metadata while preserving the sequence's timing, box data, cel numbering, controller binding and other drawings. Validate and repack after applying a repair, then rerun the Tier 5 source-drawing regression.

```sh
node tools/repair-frame.js --fighter pep --mode manifest --verdict artifacts/qc/pep/critic_verdict.json
node tools/repair-frame.js --fighter pep --move jab --pose jab_01 --raw repaired.png
node tools/qc/repair-loop.js pep --mode manifest --repaired-dir repairs --strict-pass --strict-visual
```

In manifest mode, place returned frames under `--repaired-dir` at `<move>/<poseId>_t<sourceTick>.png`, using the job's source tick. The [repair loop](../tools/qc/repair-loop.js) writes `repair_loop_report.json` with `AWAITING_FRAMES` if requested files are missing. When they are applied, the loop repacks, recaptures affected clips including existing sibling takes, merges telemetry and reports `AWAITING_REVIEW`. Both pending states keep the prior review and cause a nonzero exit with `--strict-pass`. Import the independent verdict on the updated clips with the standalone critic.

`--strict-visual` carries the chroma and palette gates into rechecking. A strict pass requires the approved verdict to match current captured video and sidecars, the reviewed reference and move scope, and positive current telemetry including required strict-visual assertions. Missing frames or evidence, changed media, or failed telemetry leaves the loop at `AWAITING_FRAMES` or `AWAITING_REVIEW`; `--strict-pass` exits nonzero for either pending result. Use `--mode api --load-env` for a loop that requests replacement stills and a fresh video verdict through the configured APIs. Use `--max-iters N` to bound retries. Change a special's source sheet or controller when the flagged action falls outside the PNG repair workflow.

After any edit, rerun the relevant motion gates and obtain a fresh independent verdict on the updated clips. Compare the unchanged lead-in and recovery at normal speed.

## Acceptance pass

Automation and player review are separate acceptance requirements. Before acceptance, play the full captured sequences at normal speed with sound muted, including all 13 moves, transitions, both facings, loop seams, guard and legacy crossings, follow-ups and interruptions. Inspect any flagged tick against its sidecar and source drawing. Do not accept from static samples or an old review packet.

```sh
node tools/gen-templates.js --validate
node tools/validate-source.js --all --check-sim
node --test test/source-pack.test.js test/register-frame.test.js test/templates.test.js \
  test/arcade-feel.test.js test/qc-telemetry.test.js test/qc-repair.test.js \
  test/critic-cleanup.test.js test/pose-telemetry.test.js
node --test test/qc-roster.test.js test/qc-capture.test.js test/qc-incremental.test.js
node --test test/pose-cache.test.js
node --test test/cast.test.js test/cels.test.js test/*-animation.test.js \
  test/signatures.test.js test/cpu.test.js test/net/lockstep.test.js
node --test test/model-continuity.test.js test/guard-continuity.test.js
node test/e2e/run.js --tier=all --phase=all
FF_E2E_PHASE=D node --test --test-name-pattern='T1-51|T1-52' \
  test/e2e/tier1/f10-f12-roster-build.test.js
```

The focused release check reads `artifacts/qc`. It requires current passing 13-move telemetry for all 15 fighters and passing imported or API critic verdicts for the 10 newer fighters. Run it only after built captures, telemetry and independent verdicts there are current.

The full E2E suite's silence check validates the existing QC capture set when it is present. In a clean checkout without recordings, it creates the required silent comparison set in a temporary directory and removes it after the check.

For source failures, read the diagnostic path and compare the saved PNG and move metadata. Check missing frames, alpha, timeline continuity, one-tick strike smears and matching stride lengths. Recheck every revised fighter with `node scripts/browser-use/motion.js <id> --all-gates`, then pack the lineup, build and run the roster check. Keep the passing telemetry and independent verdict for those exact captures.

- Play a full exchange at normal speed through ordinary keyboard, touch or gamepad controls. Check both facings, both walls, a side swap, stopped steps and reversals. Stop on the hardest contact frames after watching the complete action. Reject broken anatomy, visible seams, foot slide, palette flicker and abrupt changes in volume or balance.
- Check whiff, high and low block, hitstop, cancel, airborne interruption, wake-up, knockout and victory. Hold Down through a low punch, a sweep and a low block, then release during recovery. The fighter stays low while held and rises once.
- Check all three stages, the lineup, versus and results. Play a mirror match and a different pairing in both builds. At phone size, check both colors and whether the controls or sparks obscure a limb or recovery cue.
- Audition the music, effects and announcer in a local session only when audible playback is requested.
