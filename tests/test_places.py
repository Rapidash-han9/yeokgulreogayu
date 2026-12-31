"""장소 서버 확인. 진짜 공공데이터는 부르지 않고 가짜 응답으로 본다.

실행: python -m unittest discover tests
"""

import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent))
import app
import places
from fastapi import HTTPException, Response

KEY = "test-secret-key"
LAT, LON = places.STATIONS["2"]["잠실"]


def reply(data, status=200):
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)
    return httpx.Response(status, text=text)


def tour(*items):
    body = {"items": {"item": list(items)} if items else ""}
    return reply({"response": {"header": {"resultCode": "0000", "resultMsg": "OK"}, "body": body}})


def shops(*items):
    return reply({"header": {"resultCode": "00", "resultMsg": "OK"}, "body": {"items": list(items)}})


# step이 클수록 역에서 멀다.
def sight(number, step, code="VE010200", title=None):
    return {"contentid": str(number), "contenttypeid": "39" if code.startswith("FD") else "12", "title": title or f"관광지{number}", "addr1": "서울", "mapx": str(LON),
            "mapy": str(LAT + step / 5000), "firstimage": "http://example.com/a.jpg", "lclsSystm3": code}


def shop(number, step, code="I20101", name=None):
    return {"bizesId": str(number), "bizesNm": name or f"가게{number}", "brchNm": "", "rdnmAdr": "서울", "lnoAdr": "",
            "indsSclsCd": code, "indsSclsNm": "백반/한정식", "lon": LON, "lat": LAT + step / 5000}


def error(code, message="ERROR"):
    return {"OpenAPI_ServiceResponse": {"cmmMsgHeader": {"returnReasonCode": code, "errMsg": message}}}


class PlacesTest(unittest.TestCase):
    def ask(self, *replies, kind="맛집", key=KEY, famous=(), far=False):
        """가짜 응답을 차례로 돌려주면서 /api/places 함수를 부른다. famous는 [(번호, step)]이다."""
        data = {
            "places": {str(n): places.tour_place(sight(n, step, title=f"유명한 곳{n}")) for n, step in famous},
            "stations": {"2": {"잠실": {kind: [str(n) for n, _ in famous]}}},
        }
        self.response = Response()
        places.find_places.cache_clear()
        with (patch.dict(os.environ, {"DATA_GO_KR_KEY": key}), patch("places.time.sleep"),
              patch("places.FAMOUS", data), patch("places.httpx.get", side_effect=replies) as self.get):
            self.answer = app.places("2", "잠실", kind, self.response, far)
            return self.answer["places"]

    def assert_fails(self, *replies, **options):
        with self.assertRaises(HTTPException) as caught, self.assertLogs("app", "WARNING") as logs:
            self.ask(*replies, **options)
        self.assertEqual(caught.exception.status_code, 502)
        self.assertNotIn("Cache-Control", self.response.headers)
        self.assertNotIn(KEY, caught.exception.detail + "".join(logs.output))

    def test_introduced_places_come_first_and_shops_fill(self):
        found = self.ask(tour(sight(1, 30, "FD010100")), shops(*[shop(n, n) for n in range(6)]))
        self.assertEqual([place["name"] for place in found], ["관광지1", "가게0", "가게1", "가게2", "가게3"])
        self.assertTrue(found[0]["image"].startswith("https://"))
        self.assertIn("s-maxage", self.response.headers["Cache-Control"])

    def test_famous_places_come_first(self):
        found = self.ask(tour(sight(9, 1), sight(1, 2)), tour(), kind="볼거리", famous=[(1, 3), (2, 2)])
        self.assertEqual([place["id"] for place in found], ["tour-1", "tour-2", "tour-9"])
        self.assertEqual([place.get("top", False) for place in found], [True, False, False])
        self.assertFalse(self.answer["far_famous"])

    def test_far_famous_place_is_added_only_when_wanted(self):
        far_away = [(1, 60)]  # 역에서 1.3km쯤
        found = self.ask(tour(sight(9, 1)), tour(), kind="볼거리", famous=far_away)
        self.assertEqual([place["id"] for place in found], ["tour-9"])
        self.assertTrue(self.answer["far_famous"])
        found = self.ask(tour(sight(9, 1)), tour(), kind="볼거리", famous=far_away, far=True)
        self.assertEqual([place["id"] for place in found], ["tour-1", "tour-9"])
        self.assertTrue(found[0]["top"])

    def test_answer_has_station_location_for_the_map(self):
        self.ask(tour(sight(1, 1)), tour(), kind="볼거리")
        lat, lon = places.STATIONS["2"]["잠실"]
        self.assertEqual(self.answer["center"], {"lat": lat, "lon": lon})

    def test_missing_map_key_is_an_error(self):
        with patch.dict("os.environ", {"KAKAO_MAP_KEY": "map-key"}):
            self.assertEqual(app.map_key(), {"key": "map-key"})
        with patch.dict("os.environ", {"KAKAO_MAP_KEY": ""}), self.assertRaises(HTTPException) as caught:
            app.map_key()
        self.assertEqual(caught.exception.status_code, 503)

    def test_famous_data_is_complete(self):
        for line, stations in places.FAMOUS["stations"].items():
            for station, kinds in stations.items():
                for kind, numbers in kinds.items():
                    self.assertIn(kind, places.KINDS)
                    near, far = places.find_famous(line, station, kind)
                    self.assertTrue(len(near) == len(numbers) <= 5 or (far and len(numbers) == 1))
                    self.assertLessEqual((near or [far])[0]["distance"], places.MAX_FAMOUS_DISTANCE)

    def test_wrong_categories_companies_and_same_names_are_left_out(self):
        found = self.ask(
            tour(sight(1, 1, "FD050100")),
            shops(shop(1, 1, "I21101"), shop(2, 2, name="제이에스컴퍼니"),
                  shop(3, 3, name="할머니 국수"), shop(4, 4, name="할머니국수")),
            shops(),
        )
        self.assertEqual([place["name"] for place in found], ["할머니 국수"])

    def test_no_places_is_not_a_failure(self):
        self.assertEqual(self.ask(tour(), tour(), kind="볼거리"), [])

    def test_error_message_in_200_response_is_a_failure(self):
        self.assert_fails(reply(error("30")))

    def test_failures(self):
        self.assert_fails(reply(error("30"), 403))
        self.assert_fails(reply("<html>점검 중</html>", 500))
        self.assert_fails(reply("[]"))
        self.assert_fails(httpx.ReadTimeout(f"https://example.com?serviceKey={KEY}"))
        self.assert_fails(tour({"title": "모양이 다른 장소", "lclsSystm3": "FD010100"}))
        self.assert_fails(key="")

    def test_too_many_requests_is_tried_once_more(self):
        self.assertEqual(self.ask(reply(error("23"), 429), tour(), tour(), kind="볼거리"), [])
        self.assert_fails(reply(error("23"), 429), reply(error("23"), 429))

    def test_unknown_station_and_kind(self):
        for args, status in ((("2", "없는역", "맛집"), 404), (("99", "잠실", "맛집"), 404), (("2", "잠실", "숙소"), 400)):
            with self.assertRaises(HTTPException) as caught:
                app.places(*args, Response())
            self.assertEqual(caught.exception.status_code, status)

    def test_every_station_on_screen_has_a_position(self):
        source = (Path(__file__).parent.parent / "frontend" / "lines.js").read_text(encoding="utf-8")
        for stations in places.STATIONS.values():
            for name in stations:
                self.assertIn(f'"{name}"', source)
        self.assertEqual([len(stations) for stations in places.STATIONS.values()], [102, 51, 44, 51, 56, 39, 53, 24, 38])


if __name__ == "__main__":
    unittest.main()
