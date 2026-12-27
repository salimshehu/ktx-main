"""Authentication and authorisation.

The farmer session is shared with the Node service: both resolve the same
``tx_user_session`` cookie against the same ``user_sessions`` table, so a
farmer's identity means the same thing on either side and ownership checks are
identical.

Browser callers authenticate with the session cookie. API clients that cannot
hold a cookie authenticate with a bearer JWT.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
from typing import Annotated

import jwt
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.errors import AuthenticationError, PermissionError_
from app.geography.models import Farm
from app.identity.models import AdminAccount, User, UserSession

USER_SESSION_COOKIE = "tx_user_session"
ADMIN_SESSION_COOKIE = "tx_admin_session"

#: The Node service stores session tokens as a SHA-256 hex digest.
_TOKEN_HASH_ALGORITHM = "sha256"


def hash_session_token(token: str) -> str:
    """Hash a session token the same way the Node service does."""
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def _parse_cookie(cookie_header: str | None, name: str) -> str | None:
    if not cookie_header:
        return None
    for part in cookie_header.split(";"):
        key, _, value = part.strip().partition("=")
        if key == name:
            from urllib.parse import unquote

            try:
                return unquote(value)
            except Exception:
                return value
    return None


def resolve_user_session(request: Request, db: Session) -> User | None:
    """Resolve the farmer session cookie to a user, or ``None``."""
    token = _parse_cookie(request.headers.get("cookie"), USER_SESSION_COOKIE)
    if not token:
        return None

    stmt = (
        select(User)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_hash == hash_session_token(token),
            UserSession.expires_at > dt.datetime.now(dt.timezone.utc),
        )
    )
    return db.execute(stmt).scalar_one_or_none()


def resolve_admin_session(request: Request, db: Session) -> dict | None:
    """Resolve the admin console session cookie to an account, or ``None``.

    The admin token is a signed ``payload.signature`` pair, verified with the
    same ``SESSION_SECRET`` the Node service uses.
    """
    token = _parse_cookie(request.headers.get("cookie"), ADMIN_SESSION_COOKIE)
    if not token or "." not in token:
        return None

    payload_b64, signature = token.split(".", 1)
    settings = get_settings()
    expected = hmac.new(
        settings.session_secret.encode("utf-8"),
        payload_b64.encode("utf-8"),
        hashlib.sha256,
    ).digest()

    import base64

    try:
        supplied = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))
    except Exception:
        return None
    if not hmac.compare_digest(supplied, expected):
        return None

    try:
        data = jwt.decode(payload_b64, options={"verify_signature": False})
    except Exception:
        return None
    if not data.get("exp") or dt.datetime.now(dt.timezone.utc).timestamp() > data["exp"]:
        return None

    stmt = select(AdminAccount).where(
        AdminAccount.username == data.get("user"),
        AdminAccount.is_active.is_(True),
    )
    return db.execute(stmt).scalar_one_or_none()


def issue_access_token(user: User, settings: Settings) -> tuple[str, int]:
    """Issue a bearer JWT for API clients that cannot hold a cookie."""
    if not settings.jwt_secret:
        raise AuthenticationError(
            "JWT_SECRET is not configured, so bearer tokens cannot be issued."
        )
    expires_in = settings.jwt_expire_minutes * 60
    payload = {
        "sub": str(user.id),
        "user": user.full_name,
        "exp": dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=settings.jwt_expire_minutes),
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return token, expires_in


def current_user(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> User:
    """Require an authenticated farmer, by cookie or bearer token."""
    authorization = request.headers.get("authorization", "")
    if authorization.lower().startswith("bearer "):
        settings = get_settings()
        if not settings.jwt_secret:
            raise AuthenticationError("Bearer tokens are not configured.")
        try:
            payload = jwt.decode(
                authorization.split(" ", 1)[1],
                settings.jwt_secret,
                algorithms=[settings.jwt_algorithm],
            )
        except jwt.InvalidTokenError as exc:
            raise AuthenticationError("The bearer token is invalid or has expired.") from exc
        user = db.get(User, int(payload["sub"]))
        if user is None:
            raise AuthenticationError("The bearer token does not identify a known farmer.")
        return user

    user = resolve_user_session(request, db)
    if user is None:
        raise AuthenticationError("Sign in to access this resource.")
    return user


def require_admin(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> dict:
    """Require an authenticated admin console session."""
    admin = resolve_admin_session(request, db)
    if admin is None:
        raise PermissionError_("Admin privileges are required for this resource.")
    return {
        "id": admin.id,
        "username": admin.username,
        "role": admin.role,
        "privileges": admin.privileges or [],
    }


def owned_farm(
    farm_id: int,
    user: Annotated[User, Depends(current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> Farm:
    """Load a farm the caller owns, or refuse."""
    farm = db.get(Farm, farm_id)
    if farm is None:
        from app.core.errors import NotFoundError

        raise NotFoundError(f"Farm {farm_id} was not found.")
    if farm.owner_user_id is None or farm.owner_user_id != user.id:
        raise PermissionError_("This farm belongs to another account.")
    return farm
