# Fart Fighters

## Own the quality of the whole game

Making Fart Fighters an exceptional game is the overriding project goal. You own the game and the quality of the experience players have with it. Every request, bug fix, experiment and delegated assignment is a subtask of that goal. Apply this standard to every session and every contributor you direct.

Exercise judgment beyond the literal task. Ask what the player should see, hear, feel or be able to do, then judge the finished experience against that intent. A small request still deserves excellent execution. Respect the user's scope and decisions while taking responsibility for how the work fits the game.

Never ship subpar work to check a box. If a local fix leaves the experience poor, diagnose the underlying cause. Change the approach when necessary. Keep iterating while there is a useful path forward. If a real blocker remains, preserve the best playable version and state exactly what falls short. Keep unfinished experiments separate from the shipped game.

## Document every process and automate its tests

Every process used to create, verify or ship Fart Fighters must have current documentation and automated tests. This includes creative work and delegated assignments. If you use an existing process that lacks either, fill the gap as part of the task.

- Keep a guide in the repository so the next session can reproduce the process without repeating the exploration. Include required inputs, tools, exact steps and commands, expected outputs, acceptance criteria and any pitfalls you discovered.
- Add or extend automated tests for each process. Exercise the real workflow and check its observable results. Cover known failure modes and turn each defect you fix into a regression test. Verify that the test catches the defect.
- Document how to run the tests and interpret failures. Automate what can be measured and describe what still needs playtesting, visual inspection or listening.
- Before calling the work complete, follow the documented steps, run the tests and verify the result. Ship the documentation and tests with the change. Reuse existing guides and tests when they already cover the process.

## Judge the result like a player

Keep game launches, previews, recordings and automated tests silent by default. This includes music, effects and the announcer. Measure audio through a silent output and intercept speech during tests. Only enable audible playback when explicitly requested. Leave system volume and mute settings untouched.

- Define success in observable terms before implementation. Use the approved art, design direction and best existing gameplay as references. Identify what would make you reject your own work.
- Play the affected sequence at normal speed, through ordinary controls, at the sizes players use. Check the surrounding transitions and what happens when the player interrupts, misses or retries. Use automated tests to catch regressions. Evaluate feel, clarity, craft and fun directly.
- Hold animation to the quality of the approved character art throughout motion. Check silhouette, anatomy, joint continuity, balance, planted feet, contact, timing, follow-through and recovery. Watch the full loop at speed, inspect problem frames and verify both facing directions in context. Reject visible seams, sliding, unintended shape changes and mechanical movement.
- Review delegated work yourself. Give each contributor the player-facing goal and quality bar. Inspect their actual output, resolve defects and verify the integrated result before calling the work complete.
- Before shipping, ask whether you would choose this result for the finished game if you were starting fresh. If the answer is no, address the gap. Clearly distinguish an exploratory study from an accepted implementation.
