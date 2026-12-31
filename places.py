"""도착역 근처의 장소를 공공데이터에서 찾는다.

한국관광공사에 소개된 곳을 먼저 넣고, 모자라면 상가정보에서 가까운 가게로 채운다.
볼거리는 한국관광공사 정보만 쓴다.
"""

import json
import logging
import math
import os
import re
import time
from functools import lru_cache
from pathlib import Path

import httpx

logger = logging.getLogger(__name__)
# httpx는 부른 주소를 기록에 남길 수 있는데, 그 주소에 API 키가 들어 있어서 끈다.
logging.getLogger("httpx").setLevel(logging.WARNING)

# 노선 → 역 이름 → [위도, 경도]
STATIONS = json.loads((Path(__file__).parent / "data" / "stations.json").read_text(encoding="utf-8"))

# 미리 정리해 둔 유명한 곳. tools/make_famous.py로 만든다.
# places: 관광정보 번호 → 장소, stations: 노선 → 역 → 장소 종류 → 유명한 순서로 적은 번호
FAMOUS = json.loads((Path(__file__).parent / "data" / "famous.json").read_text(encoding="utf-8"))

MAX_PLACES = 5  # 화면에 보여 주고 AI에 보낼 장소 수
MAX_DISTANCE = 1000  # 역에서 이만큼(m) 안에서만 찾는다.
MAX_FAMOUS_DISTANCE = 2000  # 1km 안에 유명한 곳이 없으면 이만큼까지 찾아보고 갈지 물어본다.
SHOP_DISTANCES = (300, MAX_DISTANCE)  # 가게는 아주 많아서 가까운 곳부터 찾고, 모자라면 넓힌다.

TOUR_URL = "https://apis.data.go.kr/B551011/KorService2/locationBasedList2"
# 장소 종류 → [(관광 타입, {분류 코드의 앞부분: 화면에 보여 줄 이름})]. 여기 없는 분류는 뺀다.
TOUR_KINDS = {
    "볼거리": [("12", {"": "관광지"}), ("14", {"": "문화시설"})],
    "맛집": [("39", {
        "FD01": "한식", "FD0201": "중식", "FD0202": "일식", "FD0203": "서양식", "FD0204": "외국 음식",
        "FD0205": "퓨전 음식", "FD0302": "피자·버거", "FD0303": "치킨", "FD0304": "분식",
    })],
    "카페": [("39", {"FD0501": "카페", "FD0502": "찻집"})],
    "놀거리": [("28", {"": "레포츠"})],
}

SHOP_URL = "https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius"
# 장소 종류 → (물어볼 업종, 그중 보여 줄 업종 소분류)
SHOP_KINDS = {
    "맛집": ({"indsLclsCd": "I2"}, {
        "I20101", "I20102", "I20103", "I20104", "I20105", "I20106", "I20107", "I20108", "I20109",
        "I20110", "I20111", "I20112", "I20113", "I20199",  # 한식
        "I20201", "I20202",  # 중식
        "I20301", "I20302", "I20303", "I20399",  # 일식
        "I20401", "I20402", "I20403", "I20499",  # 서양식
        "I20501", "I20599", "I20601",  # 동남아시아, 그 밖의 외국 음식
        "I20702",  # 뷔페
        "I21003", "I21004", "I21005", "I21006", "I21007",  # 피자, 버거, 샌드위치, 치킨, 분식
    }),
    "카페": ({"indsMclsCd": "I212"}, {"I21201"}),
    "놀거리": ({"indsLclsCd": "R1"}, {
        "R10309", "R10310", "R10313",  # 볼링장, 당구장, 탁구장
        "R10404", "R10405", "R10406", "R10407",  # 전자 게임장, 기타 오락장, PC방, 노래방
        "R10408", "R10409",  # 낚시터, 수상 레저
    }),
}
KINDS = tuple(TOUR_KINDS)
# 이름 뒤에 붙은 "[유네스코 세계유산]", "(서울)" 같은 설명
NAME_NOTE = re.compile(r"\s*(\[.*?\]|\((서울|인천|부천|과천|수원|안양|안산|고양|의정부|천안|아산|서대문)\))")
TOUR_TYPE_NAMES = {"12": "관광지", "14": "문화시설", "28": "레포츠", "38": "시장"}

# 상가정보에는 가게 이름 대신 회사 이름으로 등록된 곳이 있다. 찾아가기 어려우니 뺀다.
COMPANY_NAME = re.compile(r"컴퍼니|에프앤비|에프엔비|주식회사|\(주\)|홀딩스|(코리아|엔터테인먼트)$")

LIMIT_CODES = {"22", "23"}  # 하루 한도 초과, 1초 한도 초과


class PlaceDataError(Exception):
    """장소 데이터를 받지 못했다."""


def distance_m(a, b):
    """두 위치(위도, 경도) 사이의 직선거리(m)."""
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def read_header(data):
    """응답에서 (결과 코드, 설명, 본문)을 꺼낸다. 오류 응답은 모양이 달라서 따로 읽는다."""
    error = data.get("OpenAPI_ServiceResponse")
    if error:
        header = error.get("cmmMsgHeader", {})
        return header.get("returnReasonCode"), header.get("errMsg"), {}
    data = data.get("response", data)
    header = data.get("header", {})
    return header.get("resultCode"), header.get("resultMsg"), data.get("body") or {}


def call_api(url, params):
    """공공데이터 API를 부르고 장소 목록을 돌려준다. 실패하면 PlaceDataError를 낸다."""
    key = os.environ.get("DATA_GO_KR_KEY", "").strip()
    if not key:
        raise PlaceDataError("환경변수 DATA_GO_KR_KEY가 비어 있음")

    for attempt in range(2):
        try:
            response = httpx.get(url, params={"serviceKey": key, **params}, timeout=10)
        except httpx.HTTPError as error:
            # 오류 글에 키가 든 주소가 섞일 수 있어서 종류만 남긴다.
            raise PlaceDataError(f"연결 실패: {type(error).__name__}") from None
        try:
            code, message, body = read_header(json.loads(response.text, strict=False))
        except (ValueError, AttributeError):
            raise PlaceDataError(f"읽을 수 없는 응답: HTTP {response.status_code}") from None

        if response.is_success and code in ("00", "0000"):
            items = body.get("items") or []  # 0건이면 빈 글자가 온다.
            return items.get("item", []) if isinstance(items, dict) else items
        if code == "03":  # 자료 없음 = 0건
            return []
        if code in LIMIT_CODES and attempt == 0:
            time.sleep(1)  # 짧은 시간에 몰렸을 때는 잠깐 쉬고 한 번만 다시 부른다.
            continue
        raise PlaceDataError(f"HTTP {response.status_code}, 코드 {code}, {message}")


def tour_category(kind, item):
    """관광정보 분류 코드를 화면에 보여 줄 이름으로 바꾼다. 이 종류에 안 맞으면 None이다."""
    for type_id, categories in TOUR_KINDS[kind]:
        if item["contenttypeid"] == type_id:
            for prefix, name in categories.items():
                if item.get("lclsSystm3", "").startswith(prefix):
                    return name
    return None


def tour_place(item, category=""):
    return {
        "id": f"tour-{item['contentid']}",
        "name": NAME_NOTE.sub("", item["title"]).strip(),
        "address": item.get("addr1", "").strip(),
        "category": category or TOUR_TYPE_NAMES.get(item["contenttypeid"]) or tour_category("맛집", item) or tour_category("카페", item),
        "lat": float(item["mapy"]),
        "lon": float(item["mapx"]),
        "image": item.get("firstimage", "").replace("http://", "https://", 1),
    }


def find_introduced(center, kind):
    """한국관광공사에 소개된 곳."""
    places = []
    for type_id, _ in TOUR_KINDS[kind]:
        items = call_api(TOUR_URL, {
            "MobileOS": "WEB", "MobileApp": "yeokgulreogayu", "_type": "json",
            "mapX": center[1], "mapY": center[0], "radius": MAX_DISTANCE,
            "contentTypeId": type_id, "arrange": "E", "numOfRows": 100, "pageNo": 1,
        })
        places += [tour_place(item, category) for item in items if (category := tour_category(kind, item))]
    return places


def find_shops(center, kind, radius):
    """상가정보에 등록된 가게."""
    category, wanted = SHOP_KINDS[kind]
    items = call_api(SHOP_URL, {
        "type": "json", "cx": center[1], "cy": center[0], "radius": radius,
        "numOfRows": 1000, "pageNo": 1, **category,
    })
    return [{
        "id": f"shop-{item['bizesId']}",
        "name": f"{item['bizesNm']} {item['brchNm']}".strip(),
        "address": item["rdnmAdr"] or item["lnoAdr"],
        "category": item["indsSclsNm"],
        "lat": float(item["lat"]),
        "lon": float(item["lon"]),
        "image": "",
    } for item in items if item["indsSclsCd"] in wanted and not COMPANY_NAME.search(item["bizesNm"])]


def find_famous(line, station, kind):
    """(1km 안의 유명한 곳들, 1km 안에 없을 때 2km 안에서 제일 유명한 곳)"""
    center = STATIONS[line][station]
    numbers = FAMOUS["stations"].get(line, {}).get(station, {}).get(kind, [])
    places = [{**FAMOUS["places"][number]} for number in numbers]
    for place in places:
        place["distance"] = round(distance_m(center, (place["lat"], place["lon"])))
    near = [place for place in places if place["distance"] <= MAX_DISTANCE]
    return near, (places[0] if places and not near else None)


def add_places(chosen, places):
    """고른 목록(chosen)에 차례로 더 넣는다. 최대 5곳이고, 같은 곳은 한 번만 넣는다."""
    known = {place["id"] for place in chosen} | {place["name"].replace(" ", "") for place in chosen}
    for place in places:
        name = place["name"].replace(" ", "")
        if len(chosen) < MAX_PLACES and place["id"] not in known and name not in known:
            chosen.append(place)
            known |= {place["id"], name}


def nearest_first(places, center):
    for place in places:
        place["distance"] = round(distance_m(center, (place["lat"], place["lon"])))
    return sorted(places, key=lambda place: place["distance"])


@lru_cache(maxsize=500)  # 장소 목록과 추천 이유를 따로 물어봐도 공공데이터는 한 번만 부른다.
def find_places(line, station, kind, far=False):
    """역 근처의 장소를 최대 5곳 찾는다. 유명한 곳, 소개된 곳, 가까운 가게 순서로 채운다.

    far가 참이면 1km 안에 유명한 곳이 없을 때 2km 안의 제일 유명한 곳을 맨 위에 넣는다.
    """
    center = STATIONS[line][station]
    near_famous, far_famous = find_famous(line, station, kind)
    top = near_famous or ([far_famous] if far and far_famous else [])
    chosen = []
    add_places(chosen, top)
    if chosen:
        chosen[0]["top"] = True  # 화면에 "이 역 대표"라고 보여 준다.
    try:
        if len(chosen) < MAX_PLACES:
            add_places(chosen, nearest_first(find_introduced(center, kind), center))
        if kind in SHOP_KINDS:
            for radius in SHOP_DISTANCES:
                if len(chosen) < MAX_PLACES:
                    add_places(chosen, nearest_first(find_shops(center, kind, radius), center))
    except (KeyError, TypeError, ValueError) as error:
        raise PlaceDataError(f"응답 모양이 다름: {type(error).__name__}") from None
    return chosen
