# Fighter Update Order

- When you predict an attack, use the simulation update order for both player slots.
- Calculate fighter orientation after any earlier fighter movement.
- Preserve fighter orientation when positions are equal.
- When an attack launches, sample the target after its update.
- These rules prevent missed attack opportunities and slot-dependent targeting errors.
