# Animation Snapshot History

- When a legacy snapshot has no animation hints, reuse local history only when the snapshot frame also matches.
- Earlier movements can repeat clock and origin values across different animation histories.
- Eventless snapshots cannot always show the exact animation frame during an armored hit.
