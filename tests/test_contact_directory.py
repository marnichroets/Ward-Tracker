from test_service_delivery import BASE, app, leader, sign_in

def test_contact_approval_and_visibility(app):
    client, people, _ = app
    councillor = sign_in(client, people[0])
    kevin = leader(client)
    path = BASE + "/contact-directory"
    body = {"authority": "Amathole District Municipality", "municipality": "Amahlathi",
            "department": "Synthetic water office", "email": "water@example.invalid"}
    assert client.get(path).status_code == 401
    assert client.post(path, headers=councillor, json=body).status_code == 201
    assert client.get(path, headers=councillor).json()["contacts"] == []
    assert "example.invalid" not in client.get(BASE + "/contacts").text
    pending = client.get(path, headers=kevin).json()["contacts"][0]
    assert pending["status"] == "pending"
    route = path + "/" + pending["id"]
    update = {**body, "version": 1, "verification": "Synthetic approval source"}
    assert client.put(route, headers=councillor, json=update).status_code == 403
    assert client.put(route, headers=kevin, json={**update,"verification":""}).status_code == 422
    response = client.put(route, headers=kevin, json=update)
    assert response.status_code == 200, response.text
    assert response.json()["verified_at"]
    approved = client.get(path, headers=councillor).json()["contacts"][0]
    assert approved["email"] == body["email"]
    assert "verification" not in approved and "created_by" not in approved
    assert client.put(route, headers=kevin, json=update).status_code == 409
    assert client.patch(route, headers=kevin, json={"version":2,"status":"inactive"}).status_code == 200
    assert client.get(path, headers=councillor).json()["contacts"] == []

def test_contact_validation_and_direct_approval(app):
    client, people, _ = app
    kevin = leader(client)
    path = BASE + "/contact-directory"
    body = {"authority":"Amahlathi Local Municipality","department":"Synthetic electricity office",
            "email":"office@example.invalid","verification":"Synthetic source"}
    for invalid in ({"email":""},{"phone":"javascript:alert(1)"},{"municipality":"Raymond Mhlaba"},{"verification":""}):
        assert client.post(path, headers=kevin, json={**body,**invalid}).status_code == 422
    assert client.post(path, headers=kevin, json=body).status_code == 201
