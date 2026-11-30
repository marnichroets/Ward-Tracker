import io
from pypdf import PdfReader
from pptx import Presentation
from test_service_delivery import BASE, app, leader
import main

def test_optional_inventory_meeting_pack(app):
    client, people, store = app
    kevin = leader(client)
    body = {"version":0,"destination":str(people[0]["_id"]),"item":{"category":"Gazebos","quantity":4}}
    assert client.post(BASE + "/inventory/transfer", headers=kevin, json=body).status_code == 200
    auth = {"Authorization": "Bearer " + main.make_leader_token()}
    base = "/api/leader/meeting-pack"
    response = client.get(base, headers=auth)
    assert response.status_code == 200, response.text
    assert "inventory" not in response.json()
    pack = client.get(base+"?include_inventory=true",headers=auth).json()
    assert pack["inventory"]["total"] == 4
    assert pack["inventory"]["categories"] == {"Gazebos":4}
    for suffix in (".pdf",".pptx"):
        response = client.get(base+suffix+"?include_inventory=true",headers=auth)
        assert response.status_code == 200, response.text
        if suffix==".pdf":
            pages = PdfReader(io.BytesIO(response.content)).pages
            assert len(pages)==9 and "Gazebos" in pages[-1].extract_text()
        else:
            deck=Presentation(io.BytesIO(response.content))
            assert len(deck.slides)==9
    response=client.post(base+"/combined.pdf",headers=auth,data={
        "date_from":pack["period"]["start_date"],"date_to":pack["period"]["end_date"],
        "include_inventory":"true","sequence_json":'[{"kind":"generated","page":9}]'})
    assert response.status_code==200,response.text
    assert response.headers["X-Meeting-Pages"]=="1"
