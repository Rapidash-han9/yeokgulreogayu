"""역굴러가유~ 서버.

/api/ 로 시작하는 주소는 이 파일의 함수가 답하고,
나머지 주소는 frontend 폴더의 화면 파일을 그대로 보여 준다.
"""

import logging
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Response

from places import KINDS, STATIONS, PlaceDataError, find_famous, find_places
from reasons import TONES, ReasonError, write_reasons

BASE_DIR = Path(__file__).parent
FRONTEND_DIR = BASE_DIR / "frontend"

# 내 컴퓨터에서는 .env 파일에서, 배포된 곳에서는 Vercel 환경변수에서 키를 읽는다.
load_dotenv(BASE_DIR / ".env")

logger = logging.getLogger(__name__)

# 같은 조건은 Vercel이 하루 동안 기억해 두고 답한다. 공공데이터와 AI를 덜 부르게 된다.
CACHE_CONTROL = "public, max-age=300, s-maxage=86400"

app = FastAPI(title="역굴러가유~")


@app.get("/api/ping")
def ping():
    """서버가 살아 있는지 확인하는 간단한 응답."""
    return {"status": "ok"}


def look_up(line, station, kind, far):
    """조건이 맞는지 보고 장소를 찾는다. 잘못되면 화면에 알려 줄 오류로 바꾼다."""
    if station not in STATIONS.get(line, {}):
        raise HTTPException(status_code=404, detail="그 노선에 없는 역이야.")
    if kind not in KINDS:
        raise HTTPException(status_code=400, detail="고를 수 없는 장소 종류야.")
    try:
        return find_places(line, station, kind, far)
    except PlaceDataError as error:
        logger.warning("장소 데이터 실패 (%s %s): %s", station, kind, error)
        raise HTTPException(status_code=502, detail="장소 정보를 불러오지 못했어. 잠시 뒤 다시 시도해 줘.")


@app.get("/api/places")
def places(line: str, station: str, kind: str, response: Response, far: bool = False):
    """도착역 근처의 장소를 최대 5곳 돌려준다. 장소가 없으면 빈 목록이다.

    far_famous가 참이면 1km 안에는 유명한 곳이 없고 2km 안에는 있다는 뜻이다.
    사용자가 가겠다고 하면 far=true로 다시 부른다.
    """
    found = look_up(line, station, kind, far)
    response.headers["Cache-Control"] = CACHE_CONTROL
    far_famous = find_famous(line, station, kind)[1] is not None
    lat, lon = STATIONS[line][station]
    return {"station": station, "center": {"lat": lat, "lon": lon}, "kind": kind, "places": found, "far_famous": far_famous}


@app.get("/api/map-key")
def map_key():
    """카카오맵 지도를 그릴 때 쓰는 JavaScript 키.

    지도는 화면에서 그려서 브라우저가 이 키를 알아야 한다. 카카오에 등록한 우리 주소에서만 작동한다.
    """
    key = os.environ.get("KAKAO_MAP_KEY", "").strip()
    if not key:
        logger.warning("KAKAO_MAP_KEY가 없음")
        raise HTTPException(status_code=503, detail="지도를 준비하지 못했어.")
    return {"key": key}


@app.get("/api/reasons")
def reasons(line: str, station: str, kind: str, tone: str, response: Response, far: bool = False):
    """/api/places와 같은 장소마다 AI가 쓴 추천 이유를 장소 id별로 돌려준다."""
    if tone not in TONES:
        raise HTTPException(status_code=400, detail="고를 수 없는 말투야.")
    found = look_up(line, station, kind, far)
    try:
        written = write_reasons(station, kind, tone, found) if found else {}
    except ReasonError as error:
        logger.warning("추천 이유 실패 (%s %s %s): %s", station, kind, tone, error)
        raise HTTPException(status_code=502, detail="추천 이유를 불러오지 못했어. 잠시 뒤 다시 시도해 줘.")
    response.headers["Cache-Control"] = CACHE_CONTROL
    return {"station": station, "kind": kind, "tone": tone, "reasons": written}


# fallback=None: 없는 주소는 첫 화면으로 돌려보내지 않고 404로 답한다.
app.frontend("/", directory=FRONTEND_DIR, fallback=None)
