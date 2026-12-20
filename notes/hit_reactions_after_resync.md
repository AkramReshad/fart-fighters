# Hit Reactions After Resync

- Store the reaction from the hit that sets the final stun in fighter state.
- Include the reaction in peer snapshots because resync clears transient events and animation history.
- Validate peer reaction data and use the standard hit pose for invalid values.
