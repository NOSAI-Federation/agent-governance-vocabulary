# security_posture evidence: AgentGraph

Evidence for the `security_posture` re-date at the 2026-12-08 review (issue #284).

- `attestation.jws` is the compact JWS from AgentGraph's public scan endpoint for
  `agent-passport-system/agent-passport-system`, issued 2026-12-07T18:59:56Z, kid
  `agentgraph-security-v1`. The attestation expires 24 hours after issuance, so this file
  shows what the issuer signed, not a current score.
- `jwks-snapshot.json` wraps a snapshot of `https://agentgraph.co/.well-known/jwks.json` taken the same day.
- `verify.py` checks the signature against that key and checks that a copy with
  `scan.trustScore` changed is rejected. Run `python3 verify.py`, or `python3 verify.py --live`
  to use the published JWKS.

To repeat the check on a fresh attestation, request
`https://agentgraph.co/api/v1/public/scan/{owner}/{repo}` for any public repository (the first
request may return 202 while the scan runs) and verify the `jws` member the same way.

The scanned repository belongs to the Agent Passport System, so no third party's data is
published here. A signature shows which key signed the attestation. It does not establish that
the scan's findings are correct.
