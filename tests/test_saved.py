"""저장과 찜 확인. 진짜 Firebase는 부르지 않고 가짜 응답으로 본다."""

import base64
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))
import app
from fastapi.testclient import TestClient

TOKEN = "x." + base64.urlsafe_b64encode(json.dumps({"sub": "user1"}).encode()).decode().rstrip("=") + ".x"
PLACE = {"id": "tour-1", "name": "석촌호수", "address": "송파구", "category": "관광지",
         "lat": 37.5, "lon": 127.1, "distance": 690, "reason": "가자!", "station": "잠실"}
RESULT = {"line": 2, "start": "강남", "direction": "역삼", "rolled": 6, "station": "잠실",
          "kind": "볼거리", "tone": "신난 친구", "places": [PLACE]}


class SavedTest(unittest.TestCase):
    def ask(self, method, path, *replies, token=TOKEN, **options):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        with (patch.dict("os.environ", {"FIREBASE_PROJECT_ID": "test", "FIREBASE_API_KEY": "key"}),
              patch("saved.httpx.request", side_effect=replies) as self.call):
            return TestClient(app.app).request(method, path, headers=headers, **options)

    def test_login_is_needed(self):
        for token in (None, "이상한토큰".encode().hex(), "a.b.c"):
            answer = self.ask("GET", "/api/saved", token=token)
            self.assertEqual(answer.status_code, 401)
            self.call.assert_not_called()

    def test_save_writes_only_under_my_id_with_my_token(self):
        answer = self.ask("POST", "/api/saved/results", httpx.Response(200, json={}), json=RESULT)
        self.assertEqual(answer.status_code, 200)
        self.assertEqual(answer.headers["cache-control"], "private, no-store")
        method, url = self.call.call_args.args
        self.assertEqual(method, "PATCH")
        self.assertTrue(url.endswith(f"/documents/users/user1/results/{answer.json()['id']}"))
        self.assertEqual(self.call.call_args.kwargs["headers"], {"Authorization": f"Bearer {TOKEN}"})

    def test_saved_things_come_back(self):
        def page(item, number, **more):
            return httpx.Response(200, json={"documents": [{
                "name": f"a/b/{number}",
                "fields": {"data": {"stringValue": json.dumps(item)}, "saved_at": {"timestampValue": "2027-01-01T00:00:00Z"}},
            }], **more})
        answer = self.ask("GET", "/api/saved", page(RESULT, "r1", nextPageToken="next"), page(RESULT, "r2"), page(PLACE, "tour-1"))
        self.assertEqual([item["id"] for item in answer.json()["results"]], ["r1", "r2"])
        self.assertEqual(answer.json()["places"][0]["name"], "석촌호수")

    def test_nothing_saved_yet(self):
        answer = self.ask("GET", "/api/saved", httpx.Response(200, json={}), httpx.Response(200, json={}))
        self.assertEqual(answer.json(), {"results": [], "places": []})

    def test_failures(self):
        self.assertEqual(self.ask("GET", "/api/saved", httpx.Response(401)).status_code, 401)
        self.assertEqual(self.ask("GET", "/api/saved", httpx.Response(500)).status_code, 502)
        self.assertEqual(self.ask("GET", "/api/saved", httpx.ConnectTimeout("느림")).status_code, 502)

    def test_full_storage_is_told_apart(self):
        full = {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded."}}
        for status in (429, 503):
            answer = self.ask("POST", "/api/saved/places", httpx.Response(status, json=full), json=PLACE)
            self.assertEqual(answer.status_code, 507)
            self.assertNotIn("Quota", answer.text)
        # 저장한 글에 같은 낱말이 있어도 한도로 잘못 보지 않는다.
        self.assertEqual(self.ask("POST", "/api/saved/places", httpx.Response(200, json=full), json=PLACE).status_code, 200)

    def test_strange_things_are_not_saved(self):
        for path, item in (("places", {**PLACE, "id": "../results/r1"}), ("places", {**PLACE, "name": "가" * 201}),
                           ("results", {**RESULT, "places": []}), ("results", {**RESULT, "places": [PLACE] * 6})):
            self.assertEqual(self.ask("POST", f"/api/saved/{path}", json=item).status_code, 422)
            self.call.assert_not_called()

    def test_leaving_deletes_everything_of_mine(self):
        def page(*numbers):
            return httpx.Response(200, json={"documents": [{
                "name": f"a/b/{number}",
                "fields": {"data": {"stringValue": "{}"}, "saved_at": {"timestampValue": "2027-01-01T00:00:00Z"}},
            } for number in numbers]})
        answer = self.ask("DELETE", "/api/saved", page("r1", "r2"), page("tour-1"), httpx.Response(200, json={}))
        self.assertEqual(answer.status_code, 200)
        self.assertTrue(self.call.call_args.args[1].endswith("/documents:commit"))
        mine = "projects/test/databases/(default)/documents/users/user1"
        self.assertEqual(self.call.call_args.kwargs["json"]["writes"], [
            {"delete": f"{mine}/results/r1"}, {"delete": f"{mine}/results/r2"}, {"delete": f"{mine}/places/tour-1"}])
        self.assertEqual(self.ask("DELETE", "/api/saved", page("r1"), page(), httpx.Response(500)).status_code, 502)
        self.assertEqual(self.ask("DELETE", "/api/saved", page(), page()).status_code, 200)

    def test_delete(self):
        self.assertEqual(self.ask("DELETE", "/api/saved/places/tour-1", httpx.Response(200, json={})).status_code, 200)
        self.assertTrue(self.call.call_args.args[1].endswith("/users/user1/places/tour-1"))
        self.assertEqual(self.ask("DELETE", "/api/saved/else/tour-1").status_code, 422)


if __name__ == "__main__":
    unittest.main()
