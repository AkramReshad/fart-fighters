# AUDIO.md

A field guide for directing, generating, editing and delivering sound. Adapted from the production principles in PJ Accetturo’s *GAME.md*. The first exercise shares the twelve-second arcade scene from *VIDEO.md* and runs independently.

## Start with a listening decision

Give the person or agent making the sound one sentence about what the listener should notice. Include the destination, duration, any fixed words or timing, and the material you have permission to use.

> Read AUDIO.md. A token hits the brass stop in an empty arcade. I want the listener to wonder for a moment whether the machine still works. Make two twelve-second mixes with the same click and different delays before the machine answers. Keep them local, spend $0 and give me both files without revealing which is which.

For a scene that almost works, try this.

> Listen once without looking at the timeline. Write down the first word you lose. Keep the performance. Change only the competing sound under that word. Give me the original and the repair at matched listening levels, including the sentence on either side.

**The first useful result is a passage you can play twice and a decision you can make by ear.** In a song that might be the transition into the chorus. In a game it might be the tenth repetition of a common attack. Choose the passage most likely to expose the problem.

| Problem | Start with |
| --- | --- |
| An idea and an empty session | [First hour](#the-first-hour) |
| A moment that feels late or weightless | [The last token](#the-last-token) |
| A voice that changes between lines | [Dialogue](#direct-a-performance) |
| A track that fights the story | [Music](#compose-around-the-turn) |
| Effects that sound pasted on | [Space and contact](#put-sounds-in-a-place) |
| A sound that wears out | [Interactive sound](#design-for-repetition) |
| A generation that almost works | [Diagnosis](#diagnose-by-ear) |
| A paid request | [Cost and provenance](#pay-for-a-specific-answer) |
| An approved mix | [Delivery](#listen-to-the-delivery-file) |

## Working with an agent

Follow the current brief. For a production request, carry the work through editing, export and verification within the authorized scope. Preserve the original recording, the approved take and the last playable mix. Work in a new version. Keep private recordings local by default. External spend starts at zero. Obtain approval for the service, material and price ceiling before submitting a paid job or uploading source material.

Label scratch speech, synthetic performances, live recordings and processed copies in the session. Record which files were actually auditioned, how they were played and which checks were numerical. If listening is unavailable, report the listening pass as open. A waveform can establish when a signal starts. Only a listener can tell you whether the pause feels awkward.

## The first hour

| Time | Action | Evidence |
| --- | --- | --- |
| 0–5 min | Listen straight through at a comfortable fixed level. Mark the first instant attention goes to the wrong place. | A time and a description in ordinary words |
| 5–15 min | Establish the timeline and place the most important voice, action or musical phrase. | One audible beginning, change and ending |
| 15–30 min | Build the minimum context around it using room tone, a scratch performance or a local sound. | A passage that makes sense with eyes closed |
| 30–45 min | Duplicate the passage. Change one variable and compare at similar perceived level. | Two takes and the first audible difference |
| 45–60 min | Put the preferred take back into its surroundings. Export and reopen it. | A playable file, one reason for the choice and the remaining defect |

### Write five lines before spending

1. **Intent.** What should the listener believe or feel by the end?
2. **Foreground.** Which sound owns attention now, and when does that change?
3. **Perspective.** Where are the listener, source and nearest reflecting surfaces?
4. **Continuity.** Which voice, rhythm, location or sound must survive the edit?
5. **Rejection.** What specific thing would make you send the take back?

For the arcade, the listener waits for proof of life. The token owns the first half and the machine owns the second. The ear is at the counter. The room hum continues across the cut. Reject a second impact, an answer before contact or a ring that vanishes at the edit.

### Set the delivery contract

Record destination, runtime, sample rate, channel layout, file format, loudness and peak requirements, accessibility needs and requested separate tracks. For picture, include the exact frame rate, start timecode and picture version. For games, include the engine event, supported playback layouts and loop behavior. For a song, identify the approved arrangement, clean version, instrumental and required ending. Mark unknown delivery values as open. Use the destination’s current specification for the final master.

## The last token

A closed arcade. A token slides across a counter, hits a brass stop and comes to rest. A tiny green lamp wakes up. Nobody enters.

The picture study in *VIDEO.md* moves the light and holds the click fixed. For this listening study, keep the picture out of the first pass. **How long can the machine take to answer before it sounds like something else made the noise?**

At exactly 24 frames per second and 48,000 samples per second, each frame spans 2,000 samples. Count from zero.

| Event | Frame | Sample | Direction |
| --- | ---: | ---: | --- |
| Room begins | 0 | 0 | Low steady electrical hum |
| Slide begins | 96 | 192,000 | A dry scrape that grows as the token approaches |
| Contact | 144 | 288,000 | End the scrape and strike the stop once |
| Early answer | 146 | 292,000 | A short rising pair of tones |
| Late answer | 152 | 304,000 | The same pair of tones, six frames later |
| End, exclusive | 288 | 576,000 | Leave room after the answer |

### Make both takes locally

Save this as `token_audio.py` in a writable folder and run `python3 token_audio.py`. It uses the Python standard library, writes two mono 16-bit WAV files and a private answer key, and refuses to reuse the output folder. The sounds are original timing placeholders. The two takes share the same noise samples and gain.

```python
import math
import random
import sys
import wave
from array import array
from pathlib import Path

out = Path("token-audio")
out.mkdir()
rate = 48000
count = 12 * rate
tau = 2 * math.pi
rng = random.Random(17)
bed = array("d")
for i in range(count):
    t = i / rate
    edge = min(1, t * 20, (12 - t) * 20)
    x = edge * (0.012 * math.sin(tau * 60 * t) + 0.006 * math.sin(tau * 120 * t))
    if 4 <= t < 6:
        x += rng.uniform(-1, 1) * 0.026 * (t - 4)
    if 6 <= t < 6.5:
        u = t - 6
        x += 0.34 * math.exp(-85 * u) * math.cos(tau * 2300 * u)
        x += 0.12 * math.exp(-24 * u) * math.sin(tau * 970 * u)
    bed.append(x)

answer = array("d")
for i in range(rate):
    u = i / rate
    v = u if u < 0.2 else u - 0.2
    hz = 440 if u < 0.2 else 660
    answer.append(0.12 * min(1, v * 200) * math.exp(-18 * v)
                  * math.sin(tau * hz * v))

frames = [146, 152]
random.SystemRandom().shuffle(frames)
key = []
for name, frame in zip("AB", frames):
    mix = bed[:]
    for j, sample in enumerate(answer):
        mix[frame * 2000 + j] += sample
    pcm = array("h", (round(x * 32767) for x in mix))
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(out / (name + ".wav")), "wb") as f:
        f.setparams((1, 2, rate, 0, "NONE", ""))
        f.writeframes(pcm.tobytes())
    key.append(f"{name} answers at frame {frame}")
(out / "key.txt").write_text("\n".join(key) + "\n")
```

### Decide what happened

Play A and B without looking at the key. Ask someone to describe the sound after the token stops. Did they hear one mechanism, a reluctant answer or an unrelated beep? Reverse the order. Write down the preferred take and why before opening the key. If nobody hears a useful difference, try a longer pause while holding the sounds fixed.

The response onsets differ by 12,000 samples, or 250 ms. The first sample of the tone is zero. A sample comparison should find the first difference at index 292,001. Any earlier difference means the comparison changed something else.

Now pair both takes with the same picture cut, lamp on frame 152. Ask whether the earlier tone reads as a relay energizing before the lamp. If the tone is supposed to be the lamp itself, align it to the light. Keep exactly one contact click when replacing the scratch soundtrack. Finally mute the reply entirely. If that version tells the story best, keep the silence.

## Build a small sound palette

Save one approved reference for each recurring voice, environment, musical idea and important action. Keep a short dry example and an example in context. Dry means the source without added room reflections. Write down what can vary and what must remain recognizable.

| Source | Preserve | Allow to change | Check |
| --- | --- | --- | --- |
| Narrator | Pronunciation, vocal placement, attitude, mic distance | Breath, emphasis, pace | Join the first and last paragraphs |
| Arcade | Fan pulse, room size, counter material | Distance and door position | Cross the doorway twice |
| Machine | Two-note interval and attack shape | Register, wear, intensity | Recognize it under dialogue |
| Score | Short melodic figure and instrument family | Tempo, harmony, density | Play adjacent cues back to back |

When extending a project, compare a candidate with the original approved reference and its immediate neighbors. This catches gradual drift across many individually plausible takes.

## Direct a performance

Start with the speaker's intention, who is listening and what just changed. Mark breaths, names, numbers, stress and words that must survive a phone speaker. Keep an exact transcript and a pronunciation list. Record an authorized scratch read to establish duration and pauses.

> A night attendant is trying to keep a child from leaving the arcade. Say “I saved you one.” Quiet conversational voice, close and dry. Start as if the decision has already been made. Give “one” a little space. Leave the breath afterward. No music or other voices.

Try the identical words with stress on “you.” Ask who the listener thinks the token was saved for. Choose the reading that fits the preceding exchange. Save a reference line at the beginning of each session and compare it with the approved voice.

For a pickup, supply the preceding and following lines as context where supported. Generate or record the full thought. Cut at a breath or stable room sound, preserve consonants and match the distance across the join. Audition the join with eyes closed, then check lip closures and visible breaths against picture. For long narration, listen across chapter boundaries and verify every name, number, omission and repeated phrase against the script.

Use an original synthetic voice or a performer authorized for the intended use. For voice replication, document the speaker's explicit permission, permitted uses, language, duration, retention and reuse limits before supplying recordings. Keep consent records and raw takes private. Check the scope again before dubbing, adapting a performance or reusing it in another production.

## Compose around the turn

Mark the moment the audience's understanding changes. Hum or play a simple phrase over it. Test the entrance, the silence before it and where the phrase resolves. For a song, sing the hook without the backing and check that the important syllables land naturally. For a score, leave space around the line or action that carries the scene.

> Eight bars in 4/4 at 96 BPM. Felt piano and a small brushed drum. Repeat a rising two-note question. Drop the drum for bar seven. Let the piano answer in bar eight. Instrumental, no pickup, leave the final decay intact.

At a steady 96 quarter notes per minute, 32 beats occupy 20 seconds before the tail. Check the actual downbeats, tempo drift, phrase length and ending of the returned audio. A prompt describes a target. Mark what the take actually did before cutting it to a grid.

- **Song.** Compare verse and chorus at similar loudness. Mute the lead and check whether the arrangement still makes the change clear. Restore it and transcribe the hook on a small speaker.
- **Score.** Try the same cue entering before, on and after the reveal. Keep one silent cut. Ask when the viewer first guessed what was coming.
- **Loop.** Separate the introduction, repeatable body and exit. Carry decay across the seam where appropriate. Render ten repeats and listen for a displaced beat, a pumping room sound or a conspicuous flourish.
- **Adaptive music.** Print synchronized layers from the same start. Try adding and removing each at allowed musical boundaries. Trigger the exit just before and just after a boundary. Check the wait and the final decay.

Keep the composition, performance and recording provenance with the session. Describe instrumentation, phrasing, dynamics and structure in generation requests. Save the approved melody independently so a later arrangement can be judged against it.

## Put sounds in a place

Choose the listening position first. A player beside the cabinet hears the relay, a visitor at the entrance hears the room answer, and a neighbor upstairs may hear only a vibration through the floor. Build one source and change its perspective across those positions.

### Make contact believable

Record or synthesize the movement, contact, resonance and environment separately when timing matters. For the token, use a coin sliding on wood, one tap against metal and a fading brass ring. Identify the first sharp attack in the file. Align that attack to contact, leaving any preparation before it. Trim the scrape when motion stops. Play the ring through the camera cut.

> One small brass token taps a fixed metal rail once. Close microphone in a quiet room. Short hard attack, a thin pitched ring that dies away naturally, clean space on either side. No bounce, handling, speech, music or room wash.

Reject a take with two inseparable strikes. If the attack works and the ring sounds wrong, keep the attack and replace the ring. Try changing the material or dampening the rail before ordering another take. Compare the result in the full scene at ordinary playback speed.

### Cross a doorway

Build a continuous room bed from a quiet section of the location. Add the nearby fan and a distant machine as separate sources. Make one pass from the hallway to the counter and back. Change the balance of direct sound and reflections, obstruction and level as the listener moves. Let the fan remain in a stable place. Try the route with music muted and ask someone to point out where the door opens.

For a dialogue edit, play room tone alone across the cut. A sudden change of hiss or an identical repeating cough gives away the join. Use a longer clean section or stagger independent layers. Check the transition in mono and on headphones.

## Design for repetition

Give each meaningful event one owner. A fighting game can announce an attack during preparation, emit a burst on release and play an impact only when contact resolves. A miss still has motion. A blocked attack gets a guard response. A silent reset clears pending tails and queued voices. If an online game resimulates an event, use its stable identity to keep it from sounding twice.

| Trial | Expected sound | Reject when |
| --- | --- | --- |
| Start a charge, cancel before release | Charge fades or stops | A projectile sounds anyway |
| Fire and miss | One release, no body hit | A hit is baked into the release |
| Fire into a guard | Release and a distinct block | The listener hears a clean hit |
| Reflect the shot | Release, reflection, impact at the new target if it lands | Both targets sound struck |
| Trigger many attacks together | Important cues remain audible | Repeated tails bury the warning or the mix clips |

Make variations around a recognizable core. For Rex Stone, try a short compressed pop for a projectile, a sustained sputter for propulsion, a rising burst for a launcher and a deep pressure wave for the super. Keep the leading cue stable. Vary the texture and decay. Play ten consecutive triggers, then a crowded round. Ask a listener to identify the move without looking. Check interruption, simultaneous players, pause, reset and rapid retriggering on the target device.

## Diagnose by ear

Identify the first audible defect and mark its time. Keep a copy of the mix. Level-match the examples, change one cause and listen through the surrounding phrase. If two attempts fail the same way, isolate the smallest passage that reproduces it.

| Symptom | First experiment | Keep the change when |
| --- | --- | --- |
| A word disappears under music | Lower the competing phrase just over the word | A fresh listener can repeat it without reading |
| Speech sounds watery | Compare the raw line with less noise reduction | Consonants return and the room stays acceptable |
| Voice identity drifts | Replay the reference line and match pacing and mic perspective | Adjacent lines sound like one performance |
| A splice clicks | Inspect the cut, try a short crossfade away from consonants | The click leaves and the syllable stays intact |
| A heavy impact feels small | Separate the initial strike from the lower resonance and adjust their timing | The hit reads on a small speaker at the same level |
| The effect sounds late | Locate the attack inside the source, then check the exported file | Contact agrees with picture on repeated playback |
| A room sounds empty | Add one distant source with a plausible location and activity | The space reads without distracting from speech |
| A loop gives itself away | Remove the most recognizable repeated event and check the seam | The listener stops anticipating the restart |
| The chorus loses energy | Bypass bus processing at matched level and check arrangement density | The change in intensity survives matching |
| The mix shrinks in mono | Check paired microphones or widened layers individually and together | The center and important notes survive summing |
| A voice ducks the entire world | Shorten or reduce the background level change | The sentence reads and the ambience stays continuous |
| The export sounds different | Compare the decoded deliverable with the approved master at equal level | The change is traced to a specific render or playback step |

## Pay for a specific answer

Write the missing sound in one sentence. Name the cheapest local test, the input you are permitted to share, the provider control you need, the rejection condition and what the take will replace. Check the active model version, supported controls, output format, reuse terms and current price before requesting approval. Keep private reference audio out of prompts and public links.

**Example decision.** The token's dry attack works. The ring sounds like glass. Try a damped metal recording first. If it fails, request a quote for one isolated metallic decay with a clean tail. Reject additional strikes. Stop once the decay fits under the reply. Keep the approved click in every comparison.

1. Price the exact unit the service bills, including minimum duration, generations per request, input processing, variations and optional separation or mastering. Reserve the maximum permitted total before submission.
2. Save a private request record, submit once and persist the job identifier. A timeout leaves the charge unresolved. Check that job before repeating it. Reconcile each reservation with the actual charge once.
3. Preserve the original result. Check that it decodes, has the promised channels and duration, and contains usable beginnings and endings. Audition it in context before accepting it.
4. Record the first defect, time and proposed change for every rejected take. A retry needs a different hypothesis and room in the approved budget.

### Minimal private record

```text
Cue             arcade / stop / ring / take 03
Purpose         Replace glassy decay, retain approved click
Source          Original local recording, no upload
Process         Shorter decay, same onset and gain
Reference       counter_mix_02, contact at 6.000 s
State           Planned
Acceptance      One strike, brass audible, reply remains clear
Spend           Cap 0 USD, reserved 0 USD, billed 0 USD
Next comparison Original and shorter decay under the same reply
```

For generated takes add the exact prompt, model and version, input identifiers, settings, seed if supported, rights record, job status, local source and output paths. Keep credentials and signed URLs out of the record. To compare providers, use the same brief and acceptance test. Divide total spend including rejected takes by approved usable seconds, or by accepted cues for short effects. Report zero accepted outputs explicitly.

## Listen to the delivery file

### Mix in context

Start quietly with the foreground alone. Add the nearest competing layer and listen for the first lost detail. Change arrangement, timing or level where the conflict occurs. Restore the remaining layers. Compare the mix with processing engaged and bypassed at matched perceived level. Check the loudest overlap, the quietest line and the transition between them.

For a spoken scene, listen once without captions and transcribe the difficult phrase. For music, listen through the last decay. For effects, check the first attack after a stretch of silence. For picture, watch the sequence at normal speed, then check a visible contact near each end for drift. Repeat in mono, on headphones and on the smallest intended speaker. Record which devices were actually used.

### Print and reopen

- Preserve a lossless master at the agreed settings. Export the requested distribution copies from that master. Open the exact delivery files in a separate player.
- Check duration, channel order, sample rate, leading silence, tail, clipping, missing channels and unintended fades. Measure integrated loudness over the specified program and true peak on the decoded delivery. Record the values, meter settings and destination limits. A peak reading alone cannot establish intelligibility.
- When requested, print stems, meaning synchronized submixes such as dialogue, music and effects. Give them a common start and end including tails. Recombine at unity gain and compare with the master. Document shared bus processing that changes the sum. Check the music-and-effects version for leaked speech and missing actions.
- Verify caption wording, speaker changes, meaningful sounds and timing against the final cut. If an audio description track is required, check that descriptions fit the available gaps and remain clear.
- Listen through the exported opening and ending, every repaired join and the hardest overlap. For final approval, play the entire delivery without stopping. Note the first failure with a timestamp and preserve the last accepted master.

## Leave a recoverable checkpoint

Keep immutable source takes, an editable session with collected media, approved references, synchronized exports and a brief decision log. Keep rights records, job identifiers and costs private. If an effect depends on a missing plug-in or an online service, print a processed copy alongside the dry source. Reopen a separate copy of the session to check that its media resolves.

```text
Approved file and version
Playback destination and delivery specification
First audible difference between A and B
Chosen take and reason
Source, session, stems and master locations
Listening checks completed and devices used
Measured results and remaining unverified checks
Spend billed, unresolved jobs and remaining authorization
One unresolved defect, timestamp and smallest next test
```

A useful completion note can be as short as this example.

> Play A and B from 00:04. The token lands at 00:06 in both. I kept the later answer because it gives the attendant time to look up. The WAVs were checked on headphones and in mono. Phone playback is still open. No paid jobs were submitted.
