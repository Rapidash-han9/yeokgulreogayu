"""보안 보완 확인: 모르는 조건 막기, 추천 이유 기억하기, 공개하지 않는 페이지, 보안 설정."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).parent.parent))
import app
from fastapi.testclient import TestClient

PLACE = {"id": "tour-1", "name": "석촌호수", "address": "송파구", "category": "관광지", "distance": 690}
CHOICES = [("line", "2"), ("station", "잠실"), ("kind", "볼거리")]


class SecurityTest(unittest.TestCase):
    def setUp(self):
        app.find_reasons.cache_clear()
        self.client = TestClient(app.app)

    def test_unknown_choices_do_not_reach_the_data(self):
        with patch("app.find_places") as find:
            for extra in ([("x", "1")], [("far", "1")], [("far", "false")], [("line", "3")]):
                self.assertEqual(self.client.get("/api/places", params=CHOICES + extra).status_code, 400)
            self.assertEqual(self.client.get("/api/places", params=CHOICES[::-1]).status_code, 400)
            find.assert_not_called()

    def test_choices_the_page_sends_are_accepted(self):
        with patch("app.find_places", return_value=[PLACE]), patch("app.write_reasons", return_value={"tour-1": "가자!"}):
            for extra in ([], [("far", "true")]):
                self.assertEqual(self.client.get("/api/places", params=CHOICES + extra).status_code, 200)
                answer = self.client.get("/api/reasons", params=CHOICES + extra + [("tone", "신난 친구")])
                self.assertEqual(answer.json()["reasons"], {"tour-1": "가자!"})

    def test_same_reasons_ask_ai_once_but_failures_are_tried_again(self):
        params = CHOICES + [("tone", "신난 친구")]
        with (patch("app.find_places", return_value=[PLACE]),
              patch("app.write_reasons", side_effect=[app.ReasonError("실패"), {"tour-1": "가자!"}]) as write):
            self.assertEqual([self.client.get("/api/reasons", params=params).status_code for _ in range(3)], [502, 200, 200])
            self.assertEqual(write.call_count, 2)

    def test_errors_do_not_show_the_inside(self):
        answer = self.client.get("/api/places")
        self.assertEqual((answer.status_code, answer.json()), (422, {"detail": "보낸 값이 맞지 않아."}))
        client = TestClient(app.app, raise_server_exceptions=False)
        with patch("app.find_places", side_effect=RuntimeError("비밀")):
            answer = client.get("/api/places", params=CHOICES)
        self.assertEqual((answer.status_code, answer.text), (500, "Internal Server Error"))

    def test_other_sites_cannot_read_answers(self):
        headers = self.client.get("/api/ping", headers={"Origin": "https://other.example"}).headers
        self.assertEqual(headers["access-control-allow-origin"], "https://yeokgulreogayu.vercel.app")

    def test_station_places_for_the_line_map(self):
        answer = self.client.get("/api/stations", params={"line": "8"})
        self.assertEqual(answer.json()["stations"]["잠실"], app.STATIONS["8"]["잠실"])
        self.assertEqual(self.client.get("/api/stations", params={"line": "10"}).status_code, 404)

    def test_disguised_addresses_are_rejected(self):
        """뜻은 같고 적는 방법만 다른 주소로 횟수 제한이나 기억해 둔 답을 피해 가지 못한다."""
        expected = {"/api/%73tations?line=1": 404, "/api/stations/?line=1": 404, "/api/stations?lin%65=1": 400,
                    "/api/stations?line=1&": 400, "/api/stations?line=1&x=1": 400, "/api/stations?line=1": 200}
        for address, status in expected.items():
            self.assertEqual(self.client.get(address, follow_redirects=False).status_code, status, address)

    def test_both_ways_of_writing_a_space_are_accepted(self):
        """브라우저는 띄어쓰기를 +로 보내는데 Vercel이 %20으로 바꿔서 서버에 넘긴다."""
        words = [quote(word) for word in ("없는역", "볼거리", "신난")] + [quote("친구")]
        for space in ("+", "%20"):
            address = "/api/reasons?line=2&station={}&kind={}&tone={}{}{}".format(*words[:3], space, words[3])
            answer = self.client.get(address)
            self.assertEqual((answer.status_code, answer.json()["detail"]), (404, "그 노선에 없는 역이야."), space)

    def test_broken_login_tokens_are_rejected(self):
        with patch("saved.httpx.request") as store:
            for token in ("x.eyJzdWIiOiJhIn0.\u00e9", "a b", "x" * 5000, ".."):
                headers = {"Authorization": f"Bearer {token}".encode()}
                self.assertEqual(self.client.get("/api/saved", headers=headers).status_code, 401)
            store.assert_not_called()

    def test_hidden_pages_and_headers(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.client.get(path).status_code, 404)
        headers = self.client.get("/").headers
        self.assertIn("frame-ancestors 'none'", headers["content-security-policy"])
        self.assertEqual(headers["x-content-type-options"], "nosniff")


if __name__ == "__main__":
    unittest.main()
