# From model sheet to playable fighter

Start with the [Modern Arcade art direction](game-design.md#character-art-direction), the [original five](design/original-five.png) and the [approved character sheets](game-design.md#character-sheets-for-the-rest-of-the-cast). Review on Bean Street at the 1280 × 720 game camera and at phone size. The floor is at y = 612. The fighter's **root** is the simulated position between the feet. Measure reach forward from the root and height up from the foot line. Keep gameplay, captures and automated checks silent, including the announcer.

## Create a fighter from a brief

The coordinating agent owns concept production, final art, combat, integration, independent reviews and repairs. Bring creative decisions, such as silhouette, costume, personality and signature actions, to the requester. Carry the selected artwork through to verified play. Include observable targets for identity, size, footwork, attack readability, contact and recovery in the brief.

Every exposure in the new fighter must come from authored whole-body artwork. Preserve the approved design and its drawing quality through the entire performance. Prohibit skeletal or joint rigs, puppets, part warps, tweens and programmatic drawing of the fighter. Pose guides communicate gesture, support and timing to the artist and can inform registration. At runtime select whole-body cels on simulation ticks, register them to the root, face them with the actor and layer separate effects. Changing the drawing method requires explicit direction from the requester.

### Review three animated designs

Run from the repository root with the Node version in [`.nvmrc`](../.nvmrc). The animated comparison requires FFmpeg with libx264. Packing requires libwebp's `cwebp` and `dwebp`. Playable motion review also requires the repository's browser-use CLI, Playwright with Chromium and `uv` with Python 3.12.

```sh
brief=fighters/my-fighter/brief.json
node tools/create-fighter.js "$brief" --init --prompt 'Describe the fighter and how they play' \
  --name 'Fighter Name' --json
node tools/create-fighter.js "$brief" --through previews --json
```

1. Use `concept-plan.json` and the approved roster to draw three distinct designs. Put each model sheet at `fighters/<id>/previews/<A|B|C>/model.png` as specified in the plan. Give each design a legible silhouette, costume landmarks and personality that carry through its movement.
2. Open the returned `preview-plan.json`. For each candidate, copy its `fighterSeed` to `installSeedAt` (`art/fighter.json` under that candidate). With its model sheet in place, rerun the preview stage to get the candidate's generation manifest. Draw `guard_01`, supply the raw still at the job's `rawOutputPath` and run its `registerCommand`. Inspect the anchor against its model at game size. Rerun to get the remaining jobs for that design. Keep raw stills at the manifest paths and registered PNGs and `move.json` under the candidate's `art/frames/{guard,walk,jab}/`.
3. Author each design's six guard, eight walk and eight jab cels. Keep the prescribed template poses and exposure timing, ground the support soles and keep scale consistent with the candidate's guard. Show a clean guard loop, traveling footwork with weight transfer, and the full jab from anticipation through contact and recovery. Use the design's own model and registered guard for the subsequent drawings.
4. Rerun the preview stage. Open `review-request.json` and inspect the candidate model sheets, registered cels and silent `comparison.mp4` at normal speed. The video compares the three designs at the same game scale on Bean Street in both facings. Walking advances at the brief’s game speed and plays the compiled `atDistance` exposures. Use `comparison.png` for jab contact and `comparison.json` for chapter boundaries. Inspect at game and phone sizes and check the loop seams and return to guard. Resolve visible defects before sending the exact packet to an independent reviewer who did not produce the art or footage.

The preview verdict uses `schemaVersion: 1`, `fighter` and `evidenceDigest` from the request, the independent reviewer's name in `reviewer`, and `verdict` of `PASS` or `FAIL`. For each option in `candidates`, include a model `sourceObservation`. Under that option's `moves`, give `guard`, `walk` and `jab` each a `sourceObservation` with `sourcePose`, and a `motionObservation` with `motionPose` or a zero-based move-local `motionTick`. Inspect every source cel. Cite a source pose ID from `cels` and a motion pose or tick actually shown in `exposures`, within `playbackTicks`. Make each observation distinct and at least 20 characters, and describe the specific design landmark or motion you can see. Use an empty `findings` list for a PASS. A FAIL requires findings with `candidate`, `move`, `issue` and a source `pose` or zero-based move-local `tick`. For a model-sheet finding use `move: "model"` and omit the pose and tick.

```sh
node tools/create-fighter.js "$brief" --preview-verdict "$preview_review" --through previews --json
```

The factory records the verdict atomically with the stage state. Repair the affected drawing, registration or template timing and rerun the preview stage for a fresh packet. Edits to the brief, source or review media can stale a verdict or selection. Use `--status --json` to check current evidence and `--through previews --retry --json` if the stage is blocked on stale media or a failed attempt. Recheck all three designs on the new packet and obtain a fresh verdict.

After the independent PASS, show the requester the exact three reviewed models and their motion comparison. Record their choice with the reviewed packet's `evidenceDigest`.

```sh
node tools/create-fighter.js "$brief" --approve concept --digest "$preview_digest" \
  --select "$approved_option" --through production --json
```

### Draw the performance

Use the selected model sheet and its actual reviewed guard, walk and jab cels from `production-plan.json` as the production source. The art stage reuses each reviewed move whose directory is absent from production `art/frames/`. Supply an explicit complete move directory for an intentional revision. If you revise the guard, also supply the walk and jab directories so their grounding and transitions stay aligned. Draw the turnaround, action reference, expressions, specials and remaining sequences to the winner's design. Use neighboring whole-body drawings as references for in-betweens. Maintain anatomy and costume through overlaps, draw the weight transfer in both walking directions, braking and landing, and check poses around holds, cancels and interrupts.

Supply the art and gameplay package beside the brief under `fighters/<id>/`. Run `node tools/create-fighter.js "$brief" --through art --json` to get the drawing handoff and validate the package. Read `drawing-plan.json` for the reused moves, missing inputs, production manifest seed and supplemental sheet slots. Follow its core manifest to supply raw stills and run each registration command. Use the inherited guard as the scale reference when registering the remaining core moves. Inspect clean alpha and registered scale as you assemble the sequences.

| Path | Contents |
| --- | --- |
| `references/{turnaround,action-reference,expressions,specials}.png` | Model and performance references drawn to the selected model and motion. |
| `art/fighter.json` | Fighter manifest, including scale, density, stride and source move coverage. Keep scale and gameplay values in sync with the brief. |
| `art/frames/{guard,walk,walk-stop,jump,jab,kick}/` | Whole-body RGBA PNG cels and one `move.json` per move, with pivots, attachment anchors and 60 Hz exposure timing. The art stage can supply reviewed guard, walk and jab from the selected preview. |
| `art/layout.json` and its declared WebP sheets | Remaining whole-body art and separately drawn effects. Leave clean gutters between silhouettes and fill the required stance slots. The art stage reports missing inputs and empty slots. |
| `controller.json` | Stance and clip choices. Use the slot keys in `specials` and sequence rows of `[tick, clip, cel, dx?, lift?]`. |
| `combat.json` | Five declarative moves under `moves`, keyed by `sn`, `ss`, `sd`, `sb`, `sx`, with optional presentation settings. Use simulator move fields for cost, duration, hits, movement and effects. |

Use the [animation schema](../art/schema/animation.schema.json), [controller validator](../tools/factory/controller.js) and [combat validator](../tools/factory/integration-combat.js) for field requirements. Check that the striking limb reaches the opponent within the live hit window and that the head, body, sole and vent anchors land on the intended points in the drawing. Keep travel and hit timing in the simulation, and exposure timing and drawing choice in the controller and source metadata. Check release alignment and recovery through ordinary input for all five slots in both facings.

### Review the drawings and build

Use a reviewer who did not author the drawings or controller to inspect the exact source packet with the approved concept, model references and every drawing in sequence. Check the full character on each cel, including proportions through foreshortening, visible hands, accessories, grounded support, continuity, palette and alpha edges. Locate defects by move and drawing. Correct the artwork and obtain another review of the current packet.

```sh
node tools/create-fighter.js "$brief" --through drawings --json
node tools/create-fighter.js "$brief" --drawing-verdict "$drawing_review" --through build --json
```

Use `drawing-review-request.json` for the evidence digest and group IDs. Enter the independent reviewer's name in `reviewer` and copy `fighter` and `reviewEvidence`. A PASS requires a distinct visual observation for every group and an empty `findings` list. For example, a `move:jab` observation can identify how the lead knuckles reach their contact pose while the rear heel stays planted. A FAIL includes at least one `{ group, issue }` finding that names the affected drawing and visible defect.

The build validates the package, packs its fighter atlas and lineup, registers the fighter and builds the candidate in isolation. Use the returned `game` path.

### Preview on Bean Street

Serve the built candidate at the path reported by the factory. For existing-roster diagnostics, serve the repository root.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$game"
```

Open `http://127.0.0.1:8000/index.html` or `http://127.0.0.1:8000/dist/fart-fighters.html`, pick the fighter in Training and select Bean Street. Use WASD to move, F/G for punch and kick, H with directions for specials and T for super. Q fills the tank, R resets and C toggles the CPU. Use ordinary controls to test a full exchange, side swap, wall cases, interrupts and retry in both facings. Test desktop and phone sizes.

### Review motion and accept

```sh
node tools/create-fighter.js "$brief" --through motion --json
node tools/create-fighter.js "$brief" --motion-verdict "$motion_review" --json
```

The motion stage checks the built simulation, captures the 13 comparison takes in each facing and runs strict pose telemetry. Use `review-request.json` and its evidence from the exact build. Give an independent animation reviewer the current approved concept and art references, normal-speed comparisons in both facings, the full gameplay sequence and supporting strips, sidecars and telemetry. Watch the takes at 1x before consulting frame evidence. Review action and recovery as a whole, including hit, whiff, high and low block, landing, stop, reversal, side change and interruption. Judge silhouette, anatomy, joints, balance, contacts, foot plants, line and volume consistency, timing, follow-through and whether actions read at game size. Reject a visible seam, drift, shape pop or mechanical movement even on a passing measurement. Geometry, scores and automated results cannot grant visual approval.

The response includes the critic verdict and the independent review under `motionReview`. Set `motionReview.reviewer` to the name of someone who did not produce the art, controller or footage. Echo `motionReview.evidence` from the request. Follow the right and left capture manifests. Address each warned montage tick in `specialReview` for the right facing and `leftSpecialReview` for the left.

A PASS requires all five checks to pass, an empty `findings` list and a distinct `{ videoTick, observation }` entry for every take in each facing and every film chapter. For example, `motionReview.takes.left.jab` can identify the frame where the striking hand reaches the opponent and the support sole holds on the grid. Use the tick from the corresponding take or chapter range. A FAIL includes at least one `{ take, videoTick, issue }` finding. Set `take` to a facing and move such as `left/jab`, or to `film`.

Resolve defects in the source drawing, registration, playback timing, gameplay or effects that own them. Recapture the changed build and obtain a fresh verdict. Acceptance requires current passing source and motion reviews, factory status `accepted` and direct player verification of the isolated build. Keep the exact build, motion captures, reports and reviews together. Report any remaining blocker with the best playable evidence.

### Resume work

Use `--progress --json` for recorded stages and `--status --json` to verify current evidence. Inspect returned paths, logs and stage statuses even when the command exits zero. Run again after correcting source inputs to create a new packet. Use `--retry` to restart a failed stage or recapture a blocked review without submitting a verdict. A verdict covers the evidence it identifies. Workspaces live under `artifacts/fighters/<id>/`, with attempt directories under `.runs/` and logs in `logs/`.

### Verify the factory workflow

```sh
node --test test/fighter-factory.test.js test/factory-fighter.test.js \
  test/factory-model-sheet.test.js test/factory-motion-review.test.js
```

These tests exercise the three-design preview gate, stale preview evidence, selection, source readiness, isolated integration, both-facing simulation and release review rejection. Use the failing test and factory stage output to locate whether the failure is in an input package, a stage, a game contract or an evidence identity. Use real authored art and built gameplay for visual and player verification.

Run the full preview, packing and build test with FFmpeg (libx264 and `ffprobe`) and libwebp available.

```sh
FF_TEST_FACTORY_BUILD=1 node --test test/factory-fighter.test.js
```

The test uses shipped authored cels to render the three-design comparison and verify the silent 60 fps video in both facings. It imports synthetic preview and drawing verdicts, selects a reviewed design and packs the candidate in an isolated checkout. Expect factory status `built`, the candidate added to the roster and lineup, and the packed atlas embedded in all three HTML bundles. Visual approval requires independent reviews of the actual candidate.

## Maintain source drawings

### Source art and pose guides

The six core moves for each fighter are `guard`, `walk`, `walk-stop`, `jump`, `jab` and `kick`. Their source is uncompressed RGBA8 PNGs and JSON described by the [animation schema](../art/schema/animation.schema.json).

| Path | Contents |
| --- | --- |
| `art/<id>/fighter.json` | Roster ID, archetype, simulation scale, atlas density, stride, covered moves and legacy sheet options. Density is texture pixels per logical game unit. `clipMap` overrides the runtime clip name for a covered move. |
| `art/<id>/frames/<move>/*.png` | One full drawing per file with a clean alpha edge. A smear file typically ends in `_smear.png`. |
| `art/<id>/frames/<move>/move.json` | `poses` records file, dimensions, pivot, drawing number, foot support, lift, body and vent anchors, and smear status. `timeline` records contiguous 60 Hz exposures and their phases, distance, plant, brake and dust cues. Durations sum to `cycleTicks`. `boxes` records hit and hurt geometry. |
| `art/<id>/layout.json` and `*.webp` | Lossless grid sheets for specials, remaining attacks, reactions, and separately drawn effects. `preserveLegacySlots` keeps selected legacy drawing numbers in a clip that also has PNG drawings. |
| `art/templates/<archetype>/<move>/` | Pose references with ground contacts, joint locations, phase and exposure data in `template.json`. |

For roster guides, the [template generator](../tools/gen-templates.js) renders 44 pose guides per archetype across `agile`, `standard`, `heavy` and `quirky`. Use the archetype from the fighter manifest. The guide sets support and motion at the game camera. The fighter's calibrated stride and body proportions determine the finished drawing.

```sh
node tools/gen-templates.js
node tools/gen-templates.js --validate
```

### Generate and register whole-body stills

For fighters already set up with pose guides, the [still-frame generator](../tools/gen-fighter.js) uses the locked turnaround and pose references, an available guard drawing to lock volume, and a template for each pose. Smears and follow-throughs can use the preceding drawing as another reference. Prove `guard_01` first and use it for the rest of the set. Use an explicit `--anchor` to supply a different approved guard. The generator has built-in references for the ten fighters after Titan. For Magmo use the magma-cracked brawler on the right of [the concept sheet](design/magmo-concept.png). El Rey del Gas uses a cyan key (`#00BFFF`) to protect the green costume. The other generation prompts use green (`#00FF00`).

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

## Pack existing roster art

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

These source paths apply to fighters already in the roster. Follow the [hand-drawn package contract](#draw-the-performance) for candidates.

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

With the [local server](#preview-on-bean-street) running, open [the Rex draft replay](http://127.0.0.1:8000/test/animation.html?fighter=rex&draft&play=ss&gap=280). `&draft` loads the chosen fighter's local atlas, rectangles and controller over the built game. Repack after changing a drawing or pivot and reload after changing timing.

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

With the [local server](#preview-on-bean-street) running, open [Brioche's built-stage sequence](http://127.0.0.1:8000/test/stage-motion.html?fighter=bri). Watch at normal speed for planted boots through reversal and brake, a readable crouch and recovery, air attacks staying airborne through landing, and a clear kick interruption. Check tick and paint counts, large timestamp gaps, missed-exposure warnings and boundary warnings. Repeated misses under stable conditions point to cadence or rendering defects. Confirm visible anatomy, hands, equipment and silhouette across those transitions. The automated PASS verifies maneuver coverage against the built game and leaves those visual judgments to player review.

The focused tests exercise stage coverage for every fighter in both facings and Pinto's hat scale through jump and air attacks:

```sh
node --test --test-concurrency=1 test/stage-motion.test.js test/pinto-animation.test.js
```

## Diagnose and repair roster animation QC

Use these commands for the shipped roster or focused diagnostics. The [fighter factory review](#review-motion-and-accept) assembles the new-fighter release packet.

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

## Roster acceptance pass

Run these checks when changing shared motion or releasing roster updates. Automation and player review are separate acceptance requirements. Before acceptance, play the full captured sequences at normal speed with sound muted, including all 13 moves, transitions, both facings, loop seams, guard and legacy crossings, follow-ups and interruptions. Inspect any flagged tick against its sidecar and source drawing. Do not accept from static samples or an old review packet.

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
