"""Passkeys (WebAuthn) ceremonies on py_webauthn (Duo Labs, BSD-3-Clause; pinned in requirements-saas.txt).

M10 Phase 3, FR-22. Optional for patients and family; accepted as the strong factor for staff (with user
verification). Rules (eval section 3):

* RP ID and the allowed origins come from config (SAAS_WEBAUTHN_RP_ID, SAAS_WEBAUTHN_ORIGINS); the RP
  ID must be the final production domain, because a passkey is bound to it.
* residentKey required (discoverable), attestation none, ES256 and RS256 only (what we verify).
* User verification (fingerprint, face or phone PIN) is REQUIRED and checked on the server for every
  ceremony, so a passkey is a multi-factor sign-in on its own.
* The signature counter must go up when the authenticator keeps one; a counter that goes back means a
  cloned key: refused and audited (py_webauthn raises).
* A passkey is never the only way back in: recovery is always the email path with its delay (accounts.py).
Challenges are random 32 bytes, single use, 5 minutes (mb_auth.webauthn_challenges).
"""

from __future__ import annotations

import json
import secrets

from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers.cose import COSEAlgorithmIdentifier
from webauthn.helpers.exceptions import InvalidAuthenticationResponse, InvalidRegistrationResponse
from webauthn.helpers.structs import (
    AttestationConveyancePreference,
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

ALGS = [COSEAlgorithmIdentifier.ECDSA_SHA_256, COSEAlgorithmIdentifier.RSASSA_PKCS1_v1_5_SHA_256]


class PasskeyError(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def new_challenge() -> bytes:
    return secrets.token_bytes(32)


def registration_options(rp_id: str, rp_name: str, user_handle: bytes, user_name: str, challenge: bytes, exclude: list[bytes]) -> dict:
    opts = generate_registration_options(
        rp_id=rp_id,
        rp_name=rp_name,
        user_id=user_handle,
        user_name=user_name,
        user_display_name=user_name,
        challenge=challenge,
        timeout=300000,
        attestation=AttestationConveyancePreference.NONE,
        authenticator_selection=AuthenticatorSelectionCriteria(resident_key=ResidentKeyRequirement.REQUIRED, user_verification=UserVerificationRequirement.REQUIRED),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=c) for c in exclude],
        supported_pub_key_algs=ALGS,
    )
    return json.loads(options_to_json(opts))


def authentication_options(rp_id: str, challenge: bytes, allow: list[bytes]) -> dict:
    opts = generate_authentication_options(
        rp_id=rp_id,
        challenge=challenge,
        timeout=300000,
        allow_credentials=[PublicKeyCredentialDescriptor(id=c) for c in allow],
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    return json.loads(options_to_json(opts))


def verify_registration(credential: dict, challenge: bytes, rp_id: str, origins: tuple[str, ...]):
    try:
        v = verify_registration_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=list(origins),
            require_user_verification=True,
            supported_pub_key_algs=ALGS,
        )
    except (InvalidRegistrationResponse, ValueError, KeyError, TypeError) as e:
        raise PasskeyError("registration_invalid") from e
    if not v.user_verified:
        raise PasskeyError("user_verification_required")
    return v


def verify_authentication(credential: dict, challenge: bytes, rp_id: str, origins: tuple[str, ...], public_key: bytes, sign_count: int):
    try:
        v = verify_authentication_response(
            credential=credential,
            expected_challenge=challenge,
            expected_rp_id=rp_id,
            expected_origin=list(origins),
            credential_public_key=public_key,
            credential_current_sign_count=sign_count,
            require_user_verification=True,
        )
    except InvalidAuthenticationResponse as e:
        raise PasskeyError("counter_went_back" if "sign count" in str(e).lower() else "authentication_invalid") from e
    except (ValueError, KeyError, TypeError) as e:
        raise PasskeyError("authentication_invalid") from e
    if not v.user_verified:
        raise PasskeyError("user_verification_required")
    return v


def credential_id_of(credential: dict) -> bytes:
    from webauthn.helpers import base64url_to_bytes

    raw = credential.get("rawId") or credential.get("id") if isinstance(credential, dict) else None
    if not isinstance(raw, str) or not 16 <= len(raw) <= 1400:
        raise PasskeyError("authentication_invalid")
    try:
        return base64url_to_bytes(raw)
    except ValueError as e:
        raise PasskeyError("authentication_invalid") from e
