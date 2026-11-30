import io

from openpyxl import load_workbook
from test_service_delivery import BASE, app, leader, sign_in


def test_zero_confirmation_and_atomic_transfer(app):
    client, people, _ = app
    owner = sign_in(client, people[0])
    kevin = leader(client)
    route = BASE + "/inventory"
    assert client.get(route).status_code == 401
    before = client.get(route, headers=owner).json()
    assert before["holders"][0]["confirmed_at"] is None
    assert client.put(route + "/mine", headers=owner, json={"version": 0, "items": []}).json()["confirmed_at"]
    state = client.get(route, headers=kevin).json()
    source, target = [str(p["_id"]) for p in people]
    item = {"category": "Tables", "quantity": 3}
    body = {"version": state["version"], "destination": source, "item": item}
    assert client.post(route + "/transfer", headers=owner, json=body).status_code == 403
    assert client.post(route + "/transfer", headers=kevin, json=body).status_code == 200
    state = client.get(route, headers=kevin).json()
    body = {"version": state["version"], "source": source, "destination": target, "item": item}
    assert client.post(route + "/transfer", headers=kevin, json=body).status_code == 200
    assert client.post(route + "/transfer", headers=kevin, json=body).status_code == 409
    state = client.get(route, headers=kevin).json()
    assert state["summary"]["categories"] == {"Tables": 3}
    assert next(h for h in state["holders"] if h["id"] == source)["items"] == []
    response = client.get(route + ".xlsx", headers=kevin)
    assert response.status_code == 200
    workbook = load_workbook(io.BytesIO(response.content))
    assert list(workbook["Category totals"].values)[1] == ("Tables", 3)


def test_pdf_is_leadership_only_and_contains_recorded_items(app):
    from pypdf import PdfReader
    client, people, _ = app
    owner = sign_in(client, people[0])
    kevin = leader(client)
    route = BASE + "/inventory"
    assert client.get(route + ".pdf").status_code == 401
    assert client.get(route + ".pdf", headers=owner).status_code == 403
    response = client.put(route + "/mine", headers=owner, json={
        "version": 0, "items": [{"category": "Tables", "quantity": 3, "condition": "damaged"}],
        "request_2027": "Two gazebos"
    })
    assert response.status_code == 200, response.text
    response = client.get(route + ".pdf", headers=kevin)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    content = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(response.content)).pages)
    for value in ("Tables", "Damaged", "Two gazebos", "Councillor One", "Unconfirmed"):
        assert value in content
