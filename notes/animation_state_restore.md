# Fighter Walk State and Continuity

- Preserve signed travel and the visible stride origin so a fresh client can restore the planted foot after a turn.
- Current speed and elapsed time cannot reconstruct the planted foot after a direction change.
- Preserve the stride phase through stops, low blocks, rises, and turns.
- Keep accumulated travel within one stride when the receiver limits its range.
- Check torso movement and foot contact during walks, stops, and direction changes.
- A planted foot can hide a frozen torso and a sudden body jump.
- Test releases at different stride positions because a short pause can cause foot skid.
