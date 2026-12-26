"""Domain exceptions mapped to HTTP responses."""

from __future__ import annotations

from typing import Any


class FarmSError(Exception):
    """Base class for every error the API raises deliberately."""

    status_code = 400
    code = "error"

    def __init__(self, message: str, *, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.details = details or {}

    def to_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"error": self.message, "code": self.code}
        if self.details:
            payload["details"] = self.details
        return payload


class ValidationError(FarmSError):
    """The submitted data is not acceptable."""

    status_code = 422
    code = "validation_error"


class GeometryError(ValidationError):
    """The submitted geometry is invalid."""

    code = "invalid_geometry"


class NotFoundError(FarmSError):
    """The requested resource does not exist."""

    status_code = 404
    code = "not_found"


class AuthenticationError(FarmSError):
    """No usable credential was presented."""

    status_code = 401
    code = "authentication_required"


class PermissionError_(FarmSError):
    """The caller is authenticated but does not own the resource."""

    status_code = 403
    code = "forbidden"


class ProviderError(FarmSError):
    """An upstream provider failed or returned something unusable."""

    status_code = 502
    code = "provider_error"


class ConflictError(FarmSError):
    """The request conflicts with existing state."""

    status_code = 409
    code = "conflict"
