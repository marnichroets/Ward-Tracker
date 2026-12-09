from datetime import date

import leadership_reporting as lr


def test_cross_area_activity_report_shows_actual_location_but_not_fake_roster_attribution():
    person = {
        "name": "Synthetic Raymond Councillor",
        "name_slug": "synthetic-raymond-councillor",
        "ward": "Ward 4",
        "municipality": "Raymond Mhlaba",
        "actual_ward": "Ward 4",
    }
    activity = {
        "name": person["name"], "person_id": person["name_slug"], "ward": "Ward 4",
        "week_key": "2026-12-06", "day": "tue", "activity_date": "2026-12-08",
        "type": "Door to Door", "type_display": "Door to Door",
        "venue": "Synthetic community hall", "start_time": "10:00", "end_time": "11:00",
        "work_municipality": "Amahlathi", "work_ward": "Ward 8",
    }
    context = lr.build_roster_context([person], [activity])
    records = lr.latest_activity([activity], date(2026, 12, 8), context=context, limit=None)
    assert len(records) == 1
    assert records[0]["municipality"] == "Raymond Mhlaba"  # Official reporting owner
    assert records[0]["ward"] == "Ward 4"
    assert records[0]["work_location"] == "Amahlathi · Ward 8"
    workbook = lr.workbook_entries([activity], [], [person])
    assert workbook[0][7] == "Synthetic community hall [Work location: Amahlathi · Ward 8]"
    assert workbook[0][3] == "Ward 4"
    normal_activity = {k:v for k,v in activity.items() if not k.startswith("work_")}
    assert lr.workbook_entries([normal_activity], [], [person])[0][7] == "Synthetic community hall"
