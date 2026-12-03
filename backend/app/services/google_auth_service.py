"""Google OAuth ID token verification service using Google RS256 JWKS."""

import base64
import json
import time
from typing import Any, Dict

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi import HTTPException, status
import httpx

from app.config import get_settings

GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}


def _b64url_decode(segment: str) -> bytes:
    pad = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(f"{segment}{pad}")


def _b64url_uint(segment: str) -> int:
    return int.from_bytes(_b64url_decode(segment), byteorder="big")


class GoogleAuthService:
    """Verifies Google Identity Services ID tokens against Google's RS256 public keys."""

    def __init__(self):
        self._jwks_by_kid: Dict[str, rsa.RSAPublicKey] = {}
        self._jwks_fetched_at: float = 0.0

    def _require_client_id(self) -> str:
        client_id = get_settings().resolved_google_client_id
        if not client_id:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Google OAuth is not configured yet. Set GOOGLE_CLIENT_ID in environment variables.",
            )
        return client_id

    def _fetch_jwks(self, force: bool = False) -> Dict[str, rsa.RSAPublicKey]:
        now = time.time()
        if not force and self._jwks_by_kid and (now - self._jwks_fetched_at) < 3600:
            return self._jwks_by_kid
        try:
            resp = httpx.get(GOOGLE_JWKS_URL, timeout=6.0)
            resp.raise_for_status()
            keys = resp.json().get("keys", [])
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Unable to reach Google OAuth verification keys.",
            ) from exc

        parsed: Dict[str, rsa.RSAPublicKey] = {}
        for jwk in keys:
            if jwk.get("kty") != "RSA" or not jwk.get("kid") or not jwk.get("n") or not jwk.get("e"):
                continue
            pub_numbers = rsa.RSAPublicNumbers(_b64url_uint(jwk["e"]), _b64url_uint(jwk["n"]))
            parsed[jwk["kid"]] = pub_numbers.public_key()
        self._jwks_by_kid = parsed
        self._jwks_fetched_at = now
        return parsed

    def verify_id_token(self, id_token: str) -> Dict[str, Any]:
        """Validate Google ID token signature, audience, issuer, expiry, and verified email."""
        client_id = self._require_client_id()
        parts = (id_token or "").strip().split(".")
        if len(parts) != 3:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Malformed Google ID token.",
            )
        header_b64, payload_b64, sig_b64 = parts
        try:
            header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
            claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
            signature = _b64url_decode(sig_b64)
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Google ID token encoding.",
            ) from exc

        if header.get("alg") != "RS256" or not header.get("kid"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Unsupported Google token algorithm.",
            )

        keys = self._fetch_jwks()
        pub_key = keys.get(header["kid"])
        if pub_key is None:
            keys = self._fetch_jwks(force=True)
            pub_key = keys.get(header["kid"])
        if pub_key is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Google signing key not recognized.",
            )

        try:
            pub_key.verify(
                signature,
                f"{header_b64}.{payload_b64}".encode("ascii"),
                padding.PKCS1v15(),
                hashes.SHA256(),
            )
        except InvalidSignature as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Google ID token signature verification failed.",
            ) from exc

        if claims.get("iss") not in GOOGLE_ISSUERS:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Untrusted Google token issuer.",
            )
        if claims.get("aud") != client_id:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Google token audience does not match this portal.",
            )
        if int(claims.get("exp", 0)) <= int(time.time()):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Google sign-in session expired. Please try again.",
            )

        email = (claims.get("email") or "").strip().lower()
        email_verified = str(claims.get("email_verified", "false")).lower() == "true"
        if not email or not email_verified:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="A Google account with a verified email address is required.",
            )

        return {
            "sub": claims.get("sub") or email,
            "email": email,
            "name": (claims.get("name") or email.split("@")[0]).strip(),
            "picture": (claims.get("picture") or "").strip(),
            "email_verified": True,
        }
