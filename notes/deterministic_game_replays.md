# Deterministic Game Replays

- Apply replay inputs before each simulation tick because a rendered frame can contain multiple ticks.
- Restart a replay after focus loss clears buffered attacks during hit stop. Held keys cannot recreate sampled attacks.
- Test single-tick transitions in the simulation because recorded video can skip them.
