"""
Login check for the Workload Board API.

Verifies that each request carries a valid Microsoft (Entra ID) token,
issued by the Alfa Laval tenant for the Workload Board app registration.

Who may log in at all is controlled in Entra ID ("Assignment required"
+ the team group), so the API only needs to check that the token is real.
"""

import logging
import os

import jwt
from fastapi import HTTPException, Request

log = logging.getLogger("workloadboard.auth")

TENANT_ID = os.environ.get("AZURE_TENANT_ID", "ed5d5f47-52dd-48af-90ca-f7bd83624eb9")
CLIENT_ID = os.environ.get("AZURE_CLIENT_ID", "4a672cb5-a181-40b6-9063-5ce585cbd866")
ISSUER = f"https://login.microsoftonline.com/{TENANT_ID}/v2.0"

# Microsoft's public signing keys. Cached for an hour, and the request
# gives up after 5 seconds, so a slow connection can never hang the app.
_jwks = jwt.PyJWKClient(
    f"https://login.microsoftonline.com/{TENANT_ID}/discovery/v2.0/keys",
    cache_jwk_set=True,
    lifespan=3600,
    timeout=5,
)


def require_user(request: Request):
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(401, "Missing token")
    token = header[7:]

    try:
        key = _jwks.get_signing_key_from_jwt(token).key
    except jwt.PyJWKClientError as err:
        # Could not reach Microsoft or find the key
        log.warning("Could not get signing key: %s", err)
        raise HTTPException(503, "Login service unavailable, try again")
    except Exception:
        raise HTTPException(401, "Invalid token")

    try:
        claims = jwt.decode(
            token, key, algorithms=["RS256"],
            audience=CLIENT_ID, issuer=ISSUER,
        )
    except Exception:
        raise HTTPException(401, "Invalid token")

    request.state.user = claims.get("preferred_username")
    return claims
