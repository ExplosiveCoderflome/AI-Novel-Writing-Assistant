# skills/ — Progressive-Disclosure Skill Library

- **L0 Index (`<= 3 KB`)**: Lightweight trigger summary only.
- **L1 Playbook**: Loaded on demand when a skill matches the active mission.
- **L2 Scripts & Fixtures**: Executed inside Tier 1/2 sandboxes under `ga-core` constitutional gates.
- Lifecycle: `candidate -> sandbox_verified -> active -> superseded/archived` (zero physical deletion).
