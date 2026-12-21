# Signature Preview Initialization

- The animation contact sheet starts moves without normal move initialization.
- Initialize required move state in the preview path or inside the move.
- A move can crash the contact sheet without this state, even when it works during a match.
