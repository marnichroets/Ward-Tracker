"""The internal directory must never expose unapproved contact details."""
from uuid import uuid4

from test_service_delivery import BASE, app, leader, sign_in


def contact(**changes):
    return {
        "authority": "Synthetic water office", "department": "water",
        "municipality": "Amahlathi", "telephone": "012 000 0000",
        "email": "demo@example.invalid", "request_id": str(uuid4()), **changes,
    }


def test_contact_approval_and_privacy(app):
    client, people, _ = app
    owner = sign_in(client, people[0])
    kevin = leader(client)
    route = BASE + "/directory"
    assert client.get(route).status_code == 401
    payload = contact()
    response = client.post(route, headers=owner, json=payload)
    assert response.status_code == 201, response.text
    cid = response.json()["id"]
    assert client.post(route, headers=owner, json=payload).json()["id"] == cid
    assert client.get(route, headers=owner).json()["contacts"] == []
    assert "demo@example.invalid" not in client.get(BASE + "/contacts").text
    pending = client.get(route, headers=kevin).json()["contacts"]
    assert len(pending) == 1 and pending[0]["status"] == "pending"
    assert pending[0]["telephone"] == "+27120000000"
    review = {"version": 1, "decision": "approved", "source": "Synthetic office confirmation"}
    assert client.patch(route + "/" + cid, headers=owner, json=review).status_code == 403
    assert client.patch(route + "/" + cid, headers=kevin, json=review).status_code == 200
    visible = client.get(route, headers=owner).json()["contacts"]
    assert visible[0]["verified_at"] and "review_source" not in visible[0]
    assert client.patch(route + "/" + cid, headers=kevin, json=review).status_code == 409
    assert client.patch(route + "/" + cid, headers=kevin, json={
        "version": 2, "decision": "inactive", "source": "Office contact replaced"
    }).status_code == 200
    assert client.get(route, headers=owner).json()["contacts"] == []


def test_contact_validation(app):
    client, people, _ = app
    owner = sign_in(client, people[0])
    route = BASE + "/directory"
    for body in (contact(telephone="javascript:alert(1)"),
                 contact(telephone="", email="", whatsapp=""),
                 contact(email="not-an-email"),
                 contact(status="approved")):
        assert client.post(route, headers=owner, json=body).status_code == 422
