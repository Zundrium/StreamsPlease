# Friends and invitations

- `session.svelte.ts` owns the local identity, friendship requests, presence and sharing preferences. `together.svelte.ts` coordinates invitations and room transitions.
- `queue-actions.ts` chooses between playing, queuing and removing episodes, checks for missing friends and announces additions. `../room/queue.ts` stores the queue and owns release details.
- `codes.ts` extracts stable friend IDs. `protocol.ts` checks incoming requests. The Rust room endpoint authenticates the peer. Keep display names and relay addresses separate from identity.
- `shared-series.svelte.ts` owns accepted series links, missing friends and shared resume positions. `watching.ts` validates stored marks and verifies identity before selecting a release. Keep room and playback generations intact when awaiting an invitation or episode lookup.
- `components/` contains the friends panel and invitation picker. `tests/social/` exercises online status, cancellation, invitations and shared progress.
