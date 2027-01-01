"""추천 이유 서버 확인. 진짜 AI는 부르지 않고 가짜 답으로 본다.

실행: python -m unittest discover tests
"""

import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent.parent))
import app
import reasons
from fastapi import HTTPException, Response

PLACES = [
    {"id": f"tour-{n}", "name": f"장소{n}", "address": "서울", "category": "관광지", "distance": n * 100,
     "lat": 37.5, "lon": 127.1, "image": ""}
    for n in (1, 2)
]


class ReasonsTest(unittest.TestCase):
    def ask(self, answer, found=PLACES, tone="신난 친구"):
        self.response = Response()
        app.find_reasons.cache_clear()
        with (patch("app.find_places", return_value=found),
              patch("reasons.ask_gemini", side_effect=[answer]) as self.gemini):
            return app.reasons("2", "잠실", "볼거리", tone, self.response)["reasons"]

    def assert_fails(self, answer):
        with self.assertRaises(HTTPException) as caught, self.assertLogs("app", "WARNING"):
            self.ask(answer)
        self.assertEqual(caught.exception.status_code, 502)
        self.assertNotIn("Cache-Control", self.response.headers)

    def test_reasons_are_matched_to_places(self):
        answer = json.dumps([{"number": 2, "reason": "둘째\n이유"}, {"number": 1, "reason": "첫째 이유"}])
        self.assertEqual(self.ask(answer), {"tour-1": "첫째 이유", "tour-2": "둘째 이유"})
        self.assertIn("s-maxage", self.response.headers["Cache-Control"])

    def test_missing_and_made_up_places_are_left_out(self):
        answer = json.dumps([{"number": 1, "reason": "이유"}, {"number": 9, "reason": "없는 장소"}])
        self.assertEqual(self.ask(answer), {"tour-1": "이유"})

    def test_failures(self):
        self.assert_fails("JSON이 아닌 답")
        self.assert_fails("[]")
        self.assert_fails(None)
        self.assert_fails(TimeoutError())

    def test_empty_key_is_a_failure(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}), self.assertRaises(reasons.ReasonError):
            reasons.ask_gemini("안녕")

    def test_no_places_does_not_call_gemini(self):
        self.assertEqual(self.ask("[]", found=[]), {})
        self.gemini.assert_not_called()

    def test_prompt_has_only_the_chosen_tone_and_every_blank_is_filled(self):
        prompt = reasons.make_prompt("서울역", "볼거리", "게임 진행자", PLACES)
        self.assertIn(reasons.TONES["게임 진행자"], prompt)
        self.assertNotIn(reasons.TONES["신난 친구"], prompt)
        self.assertIn("장소2", prompt)
        self.assertNotIn("서울역역", prompt)
        for blank in ("{station}", "{kind}", "{tone}", "{places}"):
            self.assertNotIn(blank, prompt)

    def test_tones_match_the_screen(self):
        source = (Path(__file__).parent.parent / "frontend" / "script.js").read_text(encoding="utf-8")
        self.assertIn(f"const TONES = {json.dumps(list(reasons.TONES), ensure_ascii=False)}", source)

    def test_unknown_tone(self):
        with self.assertRaises(HTTPException) as caught:
            self.ask("[]", tone="할아버지")
        self.assertEqual(caught.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
