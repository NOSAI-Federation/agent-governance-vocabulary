Qualifying emitted crosswalk row for `bilateral_receipt` (issue #300).

What the row carries: `match: exact`, `evidence: emitted`, with `source_path`
into a vendored fixture whose signed preimage carries `purpose`. The
wall-clock specimen was emitted by the generation path named in the row;
issue #300 records the maintainer's independent verification of the preimage
hash and both Ed25519 signatures, and the negative vectors (tampered purpose,
single signature, substituted key) are vendored alongside so the checks are
falsifiable, not just repeatable.

Addresses the promotion trigger's four conjunctive conditions: both-party
signatures over one JCS canonical preimage, purpose signed in-preimage,
content-addressed action_ref to a prior event (the action-ref-v1 vector
independently confirmed in giskard09/action-ref-conformance#1), and signed
issued_at. Implementation is the Trustmere continuation of the nobulex
receipt work; the public code pointer will be updated when the nobulex
repository's restoration completes, per the note in #300.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
