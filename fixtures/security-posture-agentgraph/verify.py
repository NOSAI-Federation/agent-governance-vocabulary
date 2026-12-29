#!/usr/bin/env python3
"""Verify the AgentGraph SecurityPostureAttestation in this folder.

Checks the compact JWS in attestation.jws against kid agentgraph-security-v1 in
jwks-snapshot.json (snapshot of https://agentgraph.co/.well-known/jwks.json), then checks
that a copy with scan.trustScore changed does not verify. Requires `cryptography`.

    python3 verify.py            # use the snapshot
    python3 verify.py --live     # fetch the JWKS from agentgraph.co instead
"""
import base64, json, pathlib, sys, urllib.request
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.exceptions import InvalidSignature

HERE = pathlib.Path(__file__).resolve().parent
KID = "agentgraph-security-v1"

def b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")

def main() -> int:
    if "--live" in sys.argv:
        with urllib.request.urlopen("https://agentgraph.co/.well-known/jwks.json", timeout=20) as r:
            jwks = json.load(r)
    else:
        jwks = json.loads((HERE / "jwks-snapshot.json").read_text())["jwks"]
    header_b64, payload_b64, sig_b64 = (HERE / "attestation.jws").read_text().strip().split(".")
    header, payload = json.loads(b64d(header_b64)), json.loads(b64d(payload_b64))
    if header.get("alg") != "EdDSA" or header.get("kid") != KID:
        print(f"unexpected header {header}"); return 1
    key = next((k for k in jwks["keys"] if k.get("kid") == KID), None)
    if key is None:
        print(f"{KID} not in JWKS"); return 1
    pub = Ed25519PublicKey.from_public_bytes(b64d(key["x"]))
    try:
        pub.verify(b64d(sig_b64), f"{header_b64}.{payload_b64}".encode())
    except InvalidSignature:
        print("FAIL: signature does not verify"); return 1
    tampered = dict(payload, scan=dict(payload["scan"], trustScore=payload["scan"]["trustScore"] + 1))
    try:
        pub.verify(b64d(sig_b64), f"{header_b64}.{b64e(json.dumps(tampered, separators=(',', ':')).encode())}".encode())
        print("FAIL: tampered copy verified"); return 1
    except InvalidSignature:
        pass
    print(f"OK {payload['type']} subject={payload['subject']['id']} issuedAt={payload['issuedAt']} "
          f"expiresAt={payload['expiresAt']} trustScore={payload['scan']['trustScore']} (tampered copy rejected)")
    return 0

if __name__ == "__main__":
    sys.exit(main())
