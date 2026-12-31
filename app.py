"""역굴러가유~ 서버.

/api/ 로 시작하는 주소는 이 파일의 함수가 답하고,
나머지 주소는 frontend 폴더의 화면 파일을 그대로 보여 준다.
"""

import logging
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Response

from places import KINDS, STATIONS, PlaceDataError, find_places

BASE_DIR = Path(__file__).parent
FRONTEND_DIR = BASE_DIR / "frontend"

# 내 컴퓨터에서는 .env 파일에서, 배포된 곳에서는 Vercel 환경변수에서 키를 읽는다.
load_dotenv(BASE_DIR / ".env")

logger = logging.getLogger(__name__)

app = FastAPI(title="역굴러가유~")


@app.get("/api/ping")
def ping():
    """서버가 살아 있는지 확인하는 간단한 응답."""
    return {"status": "ok"}


@app.get("/api/places")
def places(line: str, station: str, kind: str, response: Response):
    """도착역 근처의 장소를 최대 5곳 돌려준다. 장소가 없으면 빈 목록이다."""
    if station not in STATIONS.get(line, {}):
        raise HTTPException(status_code=404, detail="그 노선에 없는 역이야.")
    if kind not in KINDS:
        raise HTTPException(status_code=400, detail="고를 수 없는 장소 종류야.")

    try:
        found = find_places(line, station, kind)
    except PlaceDataError as error:
        logger.warning("장소 데이터 실패 (%s %s): %s", station, kind, error)
        raise HTTPException(status_code=502, detail="장소 정보를 불러오지 못했어. 잠시 뒤 다시 시도해 줘.")

    # 같은 역과 종류는 Vercel이 하루 동안 기억해 두고 답한다. 공공데이터를 덜 부르게 된다.
    response.headers["Cache-Control"] = "public, max-age=300, s-maxage=86400"
    return {"station": station, "kind": kind, "places": found}


# fallback=None: 없는 주소는 첫 화면으로 돌려보내지 않고 404로 답한다.
app.frontend("/", directory=FRONTEND_DIR, fallback=None)
