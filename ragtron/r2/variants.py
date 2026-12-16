"""Deterministic identity helpers for Round 2 team starter variants."""

from __future__ import annotations

from hashlib import sha256
import hmac


def variant_identity(secret: bytes, room_pin: str, team_name: str, *, starter_version: str = "1.0.0") -> str:
    """Return a stable, organizer-only variant identifier for one room/team.

    The caller must keep ``secret`` outside participant-visible files. This
    identifier is later written into the issued manifest; it is not a secret.
    """
    if not isinstance(secret, bytes) or len(secret) < 16:
        raise ValueError("variant secret must contain at least 16 bytes")
    if not isinstance(room_pin, str) or len(room_pin) != 6 or not room_pin.isdigit():
        raise ValueError("room_pin must be a six-digit string")
    if not isinstance(team_name, str) or not team_name:
        raise ValueError("team_name is required")
    message = f"ragtron-r2\0{starter_version}\0{room_pin}\0{team_name}".encode("utf-8")
    return hmac.new(secret, message, sha256).hexdigest()[:24]
