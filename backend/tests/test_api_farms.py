"""Farm API: authentication, ownership, and server-measured geometry.

These tests run against the real PostgreSQL instance, because the point of
them is that the geospatial service and the Node service agree about who a
farmer is and which farms they own.
"""

from __future__ import annotations

import base64
import datetime as dt
import hashlib
import itertools
import os
import secrets
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app

#: A roughly square field near Kano.
KANO_SQUARE = [
    [8.5200, 11.9800],
    [8.5240, 11.9800],
    [8.5240, 11.9840],
    [8.5200, 11.9840],
]

#: Every registration needs its own boundary: the service refuses to register
#: the same field twice, so a shared fixture would collide.
_boundary_counter = itertools.count()


def _unique_square() -> list[list[float]]:
    """A square field, distinct from every other one produced here.

    Offsets are chosen from a random seed per test session, so two fields
    created by different test modules in the same suite never collide on
    the duplicate-boundary fingerprint either.
    """
    offset = next(_boundary_counter) * 0.01
    seed = secrets.randbelow(10000) / 100
    return [
        [seed + offset, 11.9800 + offset],
        [seed + offset + 0.004, 11.9800 + offset],
        [seed + offset + 0.004, 11.9840 + offset],
        [seed + offset, 11.9840 + offset],
    ]


def _hash_token(token: str) -> str:
    """The Node service stores session tokens as a SHA-256 hex digest."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@pytest.fixture()
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def farmer():
    """Create a farmer with a live session, and clean up afterwards."""
    session = SessionLocal()
    token = secrets.token_urlsafe(32)
    phone = f"+234 9{uuid.uuid4().int % 10_000_000_000:010d}"

    from app.identity.models import User, UserSession

    user = User(
        full_name="Phase One Test Farmer",
        phone_number=phone,
        email="phase1@test.local",
        location="Kano, Dawakin Tofa",
        id_type="NIN",
        id_number="12345678901",
        id_verification_status="pending",
        selected_services=["farmS"],
        password_hash="",
    )
    session.add(user)
    session.flush()

    session.add(
        UserSession(
            user_id=user.id,
            token_hash=_hash_token(token),
            expires_at=dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=1),
        )
    )
    session.commit()

    user_id = user.id
    session.close()

    yield {
        "user_id": user_id,
        "phone": phone,
        "cookie": f"tx_user_session={token}",
    }

    _cleanup_farmer(user_id)


def _cleanup_farmer(user_id: int) -> None:
    """Remove the farms and the account a test created.

    Farms are removed too: the boundary fingerprint of a leftover farm would
    make the next test collide on the duplicate-boundary check.
    """
    from app.geography.models import Farm
    from app.identity.models import User, UserSession

    cleanup = SessionLocal()
    try:
        cleanup.query(Farm).filter(Farm.owner_user_id == user_id).delete(
            synchronize_session=False
        )
        cleanup.query(UserSession).filter(UserSession.user_id == user_id).delete()
        cleanup.query(User).filter(User.id == user_id).delete()
        cleanup.commit()
    finally:
        cleanup.close()


@pytest.fixture()
def other_farmer():
    """A second farmer, used to prove that farms are not shared."""
    session = SessionLocal()
    token = secrets.token_urlsafe(32)

    from app.identity.models import User, UserSession

    user = User(
        full_name="Other Test Farmer",
        phone_number=f"+234 8{uuid.uuid4().int % 10_000_000_000:010d}",
        email="other@test.local",
        location="Kaduna",
        id_type="NIN",
        id_number="99999999999",
        id_verification_status="pending",
        selected_services=["farmS"],
        password_hash="",
    )
    session.add(user)
    session.flush()
    session.add(
        UserSession(
            user_id=user.id,
            token_hash=_hash_token(token),
            expires_at=dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=1),
        )
    )
    session.commit()
    user_id = user.id
    session.close()

    yield {"user_id": user_id, "cookie": f"tx_user_session={token}"}

    _cleanup_farmer(user_id)


def _payload(name: str = "Phase One Test Farm", geometry: list | None = None) -> dict:
    return {
        "farm_name": name,
        "crop_type": "Maize",
        "location": "Kano, Dawakin Tofa",
        "farmer_name": "Phase One Test Farmer",
        "phone_number": "+234 803 451 9021",
        "id_type": "NIN",
        "id_number": "12345678901",
        "plan_tier": "free",
        "preferred_language": "ha",
        "boundary": {"geometry": geometry or _unique_square(), "source": "drawn"},
    }


def test_health_reports_postgis(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["postgis"], "PostGIS should be reported as available"


def test_farms_require_authentication(client):
    response = client.get("/api/v1/farms")
    assert response.status_code == 401
    assert response.json()["code"] == "authentication_required"


def test_registering_a_farm_measures_it_on_the_server(client, farmer):
    response = client.post(
        "/api/v1/farms",
        json=_payload(),
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    assert response.status_code == 201, response.text
    body = response.json()

    # The area is the server's measurement, not anything the client supplied.
    assert 18.5 < body["area_hectares"] < 20.0
    from app.geography import crs as crs_policy

    first_vertex = body["boundary"]["coordinates"][0][0]
    assert body["utm_zone"] == crs_policy.utm_zone_for_longitude(first_vertex[0])
    assert body["boundary"]["type"] == "Polygon"
    assert len(body["boundary_versions"]) == 1
    assert body["boundary_versions"][0]["version"] == 1
    assert body["boundary_versions"][0]["source"] == "drawn"

    # The farm is owned by the caller.
    listed = client.get(
        "/api/v1/farms", cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]}
    )
    assert listed.status_code == 200
    assert any(f["id"] == body["id"] for f in listed.json())


def test_a_farmer_cannot_read_another_farmers_farm(client, farmer, other_farmer):
    created = client.post(
        "/api/v1/farms",
        json=_payload(),
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    assert created.status_code == 201
    farm_id = created.json()["id"]

    forbidden = client.get(
        f"/api/v1/farms/{farm_id}",
        cookies={"tx_user_session": other_farmer["cookie"].split("=", 1)[1]},
    )
    assert forbidden.status_code == 403
    assert forbidden.json()["code"] == "forbidden"


def test_a_farmer_cannot_add_a_boundary_to_another_farmers_farm(client, farmer, other_farmer):
    created = client.post(
        "/api/v1/farms",
        json=_payload(),
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    farm_id = created.json()["id"]

    forbidden = client.post(
        f"/api/v1/farms/{farm_id}/boundaries",
        json={"geometry": KANO_SQUARE, "source": "drawn"},
        cookies={"tx_user_session": other_farmer["cookie"].split("=", 1)[1]},
    )
    assert forbidden.status_code == 403


def test_a_farmer_only_sees_their_own_farms(client, farmer, other_farmer):
    mine = client.post(
        "/api/v1/farms",
        json=_payload("Mine"),
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    theirs = client.post(
        "/api/v1/farms",
        json=_payload("Theirs"),
        cookies={"tx_user_session": other_farmer["cookie"].split("=", 1)[1]},
    )
    assert mine.status_code == 201
    assert theirs.status_code == 201

    listed = client.get(
        "/api/v1/farms", cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]}
    )
    ids = {f["id"] for f in listed.json()}
    assert mine.json()["id"] in ids
    assert theirs.json()["id"] not in ids


def test_invalid_geometry_is_rejected_with_a_useful_message(client, farmer):
    payload = _payload()
    payload["boundary"]["geometry"] = [
        [8.5200, 11.9800],
        [8.5240, 11.9840],
        [8.5240, 11.9800],
        [8.5200, 11.9840],
    ]
    response = client.post(
        "/api/v1/farms",
        json=payload,
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_geometry"


def test_a_second_boundary_version_is_recorded(client, farmer):
    created = client.post(
        "/api/v1/farms",
        json=_payload(),
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    farm_id = created.json()["id"]

    moved = _unique_square()
    response = client.post(
        f"/api/v1/farms/{farm_id}/boundaries",
        json={"geometry": moved, "source": "mobile-gps"},
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    assert response.status_code == 201, response.text
    assert response.json()["version"] == 2
    assert response.json()["source"] == "mobile-gps"

    versions = client.get(
        f"/api/v1/farms/{farm_id}/boundaries",
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    assert [v["version"] for v in versions.json()] == [2, 1]


def test_a_crop_cycle_is_recorded(client, farmer):
    created = client.post(
        "/api/v1/farms",
        json=_payload(),
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    farm_id = created.json()["id"]

    response = client.post(
        f"/api/v1/farms/{farm_id}/crop-cycles",
        json={
            "crop_type": "Maize",
            "season": "2026 Wet",
            "planting_date": "2026-06-15",
            "harvest_date": "2026-10-20",
        },
        cookies={"tx_user_session": farmer["cookie"].split("=", 1)[1]},
    )
    assert response.status_code == 201, response.text
    assert response.json()["crop_type"] == "Maize"
