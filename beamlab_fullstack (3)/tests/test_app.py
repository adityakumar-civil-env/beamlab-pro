"""Automated pytest suite for BeamLab Pro Flask backend.

Run in VS Code terminal:
  python -m pip install pytest
  pytest -q
"""
import os
import sys
import tempfile

import pytest

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT_DIR)


@pytest.fixture()
def client():
    tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp_db.close()
    os.environ["DATABASE_PATH"] = tmp_db.name
    os.environ["BACKUP_DIR"] = tempfile.mkdtemp()

    import importlib
    import app as beam_app
    importlib.reload(beam_app)
    beam_app.app.config["TESTING"] = True

    with beam_app.app.test_client() as c:
        yield c

    try:
        os.remove(tmp_db.name)
    except OSError:
        pass


def test_health_and_pwa_routes(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.get_json()["status"] == "ok"
    assert client.get("/manifest.json").status_code == 200
    assert client.get("/sw.js").status_code == 200


def test_auth_roles_and_backup(client):
    r1 = client.post("/api/register", json={"name": "Admin", "email": "admin@test.com", "password": "strongpassword1"})
    assert r1.status_code == 201
    assert r1.get_json()["user"]["role"] == "admin"

    users = client.get("/api/team/users")
    assert users.status_code == 200
    assert len(users.get_json()["users"]) == 1

    backup = client.get("/api/admin/backup")
    assert backup.status_code == 200
    assert b"admin@test.com" in backup.data


def test_beam_analysis_and_history_share(client):
    client.post("/api/register", json={"name": "Eng", "email": "eng@test.com", "password": "strongpassword1"})

    for btype in ("ss", "cantilever", "fixed", "propped"):
        res = client.post("/api/analyze", json={
            "beamType": btype, "span": 6, "widthMm": 300, "depthMm": 500,
            "pointLoads": [{"magnitude": 35, "position": 3}], "udls": [{"intensity": 10, "start": 0, "end": 6}],
        })
        assert res.status_code == 200
        assert res.get_json()["astMm2"] > 0

    saved = client.post("/api/history", json={
        "title": "Main G+2 Beam", "beamType": "fixed", "span": 5, "isShared": False,
        "pointLoads": [{"magnitude": 40, "position": 2.5}], "udls": [],
    })
    assert saved.status_code == 201
    item_id = saved.get_json()["id"]

    toggled = client.post(f"/api/history/{item_id}/share", json={"isShared": True})
    assert toggled.status_code == 200
    assert toggled.get_json()["isShared"] is True

    shared = client.get("/api/team/shared").get_json()["items"]
    assert any(x["title"] == "Main G+2 Beam" for x in shared)


def test_custom_404(client):
    api_404 = client.get("/api/does-not-exist")
    assert api_404.status_code == 404
    assert api_404.is_json

    page_404 = client.get("/no-such-page")
    assert page_404.status_code == 404
    assert b"404" in page_404.data


def test_seo_tool_pages_and_sitemap(client):
    for slug in ("beam-calculator", "brick-plaster-calculator", "bbs-steel-weight-calculator", "retaining-wall-load-combos"):
        res = client.get(f"/{slug}")
        assert res.status_code == 200
        assert b"rel=\"canonical\"" in res.data
    sm = client.get("/sitemap.xml")
    assert sm.status_code == 200 and b"/beam-calculator" in sm.data
    rb = client.get("/robots.txt")
    assert rb.status_code == 200 and b"sitemap.xml" in rb.data
def test_privacy_and_terms_pages(client):
    assert client.get("/privacy").status_code == 200
    assert client.get("/terms").status_code == 200


def test_newsletter_subscribe(client):
    bad = client.post("/api/subscribe", json={"email": "not-an-email"})
    assert bad.status_code == 400
    ok = client.post("/api/subscribe", json={"name": "Test", "email": "reader@example.com"})
    assert ok.status_code == 201
    dup = client.post("/api/subscribe", json={"name": "Test", "email": "reader@example.com"})
    assert dup.status_code == 200
    assert dup.get_json()["status"] == "exists"
