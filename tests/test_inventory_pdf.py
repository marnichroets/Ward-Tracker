import io
from pypdf import PdfReader
from test_service_delivery import BASE, app, leader, sign_in

def test_inventory_pdf_permissions_and_content(app):
    client, people, _ = app
    owner = sign_in(client, people[0])
    kevin = leader(client)
    route = BASE + "/inventory"
    assert client.get(route + ".pdf").status_code == 401
    assert client.get(route + ".pdf", headers=owner).status_code == 403
    data = {"version":0,"destination":str(people[0]["_id"]),
            "item":{"category":"Gazebos","quantity":7,"description":"Synthetic <equipment>"}}
    assert client.post(route + "/transfer", headers=kevin, json=data).status_code == 200
    response = client.get(route + ".pdf", headers=kevin)
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    reader = PdfReader(io.BytesIO(response.content))
    content = " ".join(p.extract_text() for p in reader.pages)
    assert "Gazebos" in content and "Councillor One" in content
    assert "Synthetic <equipment>" in content and "7" in content
