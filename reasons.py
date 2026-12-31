"""장소마다 추천 이유 한 문장을 Gemini에게 받는다.

AI에는 역 이름, 장소 정보, 말투만 보낸다. 장소 이름과 주소는 AI의 답에서 읽지 않는다.
"""

import json
import os
from pathlib import Path

from google import genai
from google.genai import types

MODEL = "gemini-3.5-flash-lite"  # 다른 Gemini 모델로 바꾸려면 이 이름만 고친다.
PROMPT_DIR = Path(__file__).parent / "prompts"
PROMPT = (PROMPT_DIR / "reason.txt").read_text(encoding="utf-8")
TONES = json.loads((PROMPT_DIR / "tones.json").read_text(encoding="utf-8"))  # 말투 이름 → 설명

# AI가 지켜야 하는 답의 모양: [{"number": 1, "reason": "..."}, ...]
ANSWER_SCHEMA = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {"number": {"type": "integer"}, "reason": {"type": "string"}},
        "required": ["number", "reason"],
    },
}


class ReasonError(Exception):
    """추천 이유를 받지 못했다."""


def make_prompt(station, kind, tone, places):
    """프롬프트 파일의 빈칸에 역, 장소 종류, 말투, 장소 목록을 넣는다."""
    listed = [
        {"number": number, "name": place["name"], "category": place["category"],
         "address": place["address"], "distance_m": place["distance"]}
        for number, place in enumerate(places, start=1)
    ]
    values = {
        "{station}": station if station.endswith("역") else f"{station}역",
        "{kind}": kind,
        "{tone}": f"{tone} - {TONES[tone]}",
        "{places}": json.dumps(listed, ensure_ascii=False, indent=1),
    }
    prompt = PROMPT
    for blank, value in values.items():
        prompt = prompt.replace(blank, value)
    return prompt


def ask_gemini(prompt):
    """Gemini에게 물어보고 답(JSON 글)을 돌려준다."""
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        raise ReasonError("환경변수 GEMINI_API_KEY가 비어 있음")
    client = genai.Client(api_key=key, http_options=types.HttpOptions(
        timeout=15_000,  # 15초 안에 답이 없으면 포기한다.
        retry_options=types.HttpRetryOptions(attempts=2),
    ))
    response = client.models.generate_content(
        model=MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_json_schema=ANSWER_SCHEMA,
            thinking_config=types.ThinkingConfig(thinking_level="low"),
        ),
    )
    return response.text


def write_reasons(station, kind, tone, places):
    """장소 id마다 추천 이유를 담아 돌려준다. AI가 빠뜨린 장소는 들어 있지 않다."""
    try:
        answers = json.loads(ask_gemini(make_prompt(station, kind, tone, places)))
        written = {answer["number"]: " ".join(answer["reason"].split()) for answer in answers}
    except ReasonError:
        raise
    except Exception as error:  # 연결 실패, 한도 초과, 읽을 수 없는 답 모두 "이유 없음"으로 다룬다.
        code = getattr(error, "code", "")
        raise ReasonError(f"{type(error).__name__} {code}".strip()) from None
    reasons = {place["id"]: written.get(number) for number, place in enumerate(places, start=1)}
    reasons = {place_id: reason for place_id, reason in reasons.items() if reason}
    if not reasons:
        raise ReasonError("답에 추천 이유가 없음")
    return reasons
