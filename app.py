"""역굴러가유~ 서버.

/api/ 로 시작하는 주소는 이 파일의 함수가 답하고,
나머지 주소는 frontend 폴더의 화면 파일을 그대로 보여 준다.
"""

import logging
import os
from pathlib import Path
from typing import Annotated, Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi import Path as UrlPath
from fastapi.responses import JSONResponse

import saved
from places import KINDS, STATIONS, PlaceDataError, find_famous, find_places
from reasons import TONES, ReasonError, write_reasons
from saved import LoginError, SavedError, SavedPlace, SavedResult

BASE_DIR = Path(__file__).parent
FRONTEND_DIR = BASE_DIR / "frontend"

# 내 컴퓨터에서는 .env 파일에서, 배포된 곳에서는 Vercel 환경변수에서 키를 읽는다.
load_dotenv(BASE_DIR / ".env")

logger = logging.getLogger(__name__)

# 같은 조건은 Vercel이 하루 동안 기억해 두고 답한다. 공공데이터와 AI를 덜 부르게 된다.
CACHE_CONTROL = "public, max-age=300, s-maxage=86400"

# 한 사람의 자료는 Vercel도 브라우저도 기억해 두지 않는다.
PRIVATE = {"Cache-Control": "private, no-store"}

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


# ---------- 로그인한 사람의 저장과 찜 ----------

@app.exception_handler(LoginError)
def login_needed(request: Request, error: LoginError):
    return JSONResponse({"detail": "다시 로그인해 줘."}, status_code=401, headers=PRIVATE)


@app.exception_handler(SavedError)
def saving_failed(request: Request, error: SavedError):
    logger.warning("저장 공간 실패 (%s): %s", request.method, error)
    return JSONResponse({"detail": "저장 공간에 연결하지 못했어. 잠시 뒤 다시 시도해 줘."}, status_code=502, headers=PRIVATE)


def login_token(response: Response, authorization: Annotated[str | None, Header()] = None):
    response.headers.update(PRIVATE)
    return saved.read_token(authorization)


Token = Annotated[str, Depends(login_token)]
SavedId = Annotated[str, UrlPath(pattern=r"^[\w-]{1,80}$")]


@app.get("/api/login-settings")
def login_settings():
    """화면에서 구글 로그인 창을 열 때 쓰는 값."""
    settings = saved.login_settings()
    if not settings:
        logger.warning("FIREBASE_API_KEY나 FIREBASE_PROJECT_ID가 없음")
        raise HTTPException(status_code=503, detail="로그인을 준비하지 못했어.")
    return settings


@app.get("/api/saved")
def read_saved(token: Token):
    """저장한 결과와 찜한 장소를 최근 순서로 돌려준다."""
    return {"results": saved.read_all(token, saved.RESULTS), "places": saved.read_all(token, saved.PLACES)}


@app.post("/api/saved/results")
def add_result(result: SavedResult, token: Token):
    return saved.save_result(token, result)


@app.post("/api/saved/places")
def add_place(place: SavedPlace, token: Token):
    return saved.save_place(token, place)


@app.delete("/api/saved/{group}/{number}")
def delete_saved(group: Literal["results", "places"], number: SavedId, token: Token):
    saved.delete(token, group, number)
    return {"status": "ok"}


# fallback=None: 없는 주소는 첫 화면으로 돌려보내지 않고 404로 답한다.
app.frontend("/", directory=FRONTEND_DIR, fallback=None)
