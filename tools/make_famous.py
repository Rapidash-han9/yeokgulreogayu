"""역마다 1km, 2km 안의 유명한 곳을 정리해 data/famous.json을 만든다.

한국관광공사의 "관광지별 연관 관광지"에는 자동차 내비게이션(티맵)에서 함께 찾는 곳의 순위가 있다.
여러 관광지의 목록에 자주 나오는 곳일수록 유명하다고 본다. 이 자료에는 위치가 없어서,
한국관광공사 관광정보에서 이름이 같은 곳을 찾아 위치와 주소를 가져온다.

실행: python tools/make_famous.py 202611
(뒤의 숫자는 기준 연월. 받은 자료는 두 번째 값으로 적은 폴더에 남겨 두고 다시 쓴다.)
"""

import json
import re
import sys
import tempfile
import time
from collections import defaultdict
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BASE_DIR))
load_dotenv(BASE_DIR / ".env")
from places import MAX_FAMOUS_DISTANCE, STATIONS, call_api, distance_m, tour_category, tour_place  # noqa: E402

TOUR_URL = "https://apis.data.go.kr/B551011/KorService2/areaBasedList2"
RANK_URL = "https://apis.data.go.kr/B551011/TarRlteTarService1/areaBasedList1"
COMMON = {"MobileOS": "WEB", "MobileApp": "yeokgulreogayu", "_type": "json"}

# 역이 있거나 역과 가까운 시·군·구 번호 (시·도 번호 → 시·군·구 번호)
REGIONS = {
    "11": "110 140 170 200 215 230 260 290 305 320 350 380 410 440 470 500 530 545 560 590 620 650 680 710 740",
    "28": "125 177 185 200 237 245 275 290",
    "41": "111 113 115 117 131 133 135 150 171 173 192 194 196 210 220 250 271 273 281 285 287 290 310 360 370 "
          "390 410 430 450 591 593 595 597 630 800",
    "44": "131 133 200",
}

MIN_MENTIONS = 2  # 이만큼은 나와야 유명한 곳으로 본다.
MARKET = "시장"
PLAY = {"테마공원", "레저스포츠시설", "육상레저스포츠", "수상레저스포츠", "기타레저스포츠", "체험관광기타", "공예체험"}
SKIP = {"교통시설", "백화점", "쇼핑몰", "대형마트", "면세점", "기타쇼핑시설", "공연시설"}

# 두 자료의 이름이 달라서 직접 확인하고 이어 준 곳. (순위 자료의 이름 → 관광정보 번호)
SAME_PLACE = {
    "노량진수산시장": "132216", "국립현대미술관/서울관": "1934593", "가락동농수산물도매시장": "132215",
    "롯데월드/잠실점": "126498", "롯데월드어드벤쳐": "126498", "4.19기념탑": "3386415", "창덕궁": "127642",
    "수원화성": "4067984", "동구릉": "125545", "국립현대미술관/과천관": "129764", "SEA LIFE 코엑스아쿠아리움": "130284",
    "성대전통시장": "2759678", "서울경동약령시장": "132220", "서오릉": "125552", "N서울타워": "126535",
    "YTN서울타워": "126535", "정릉": "127616", "오산미니어처빌리지": "3012431", "동묘시장": "2765213",
    "서촌한옥마을": "2037020", "철도박물관": "2463812", "장자호수생태공원": "129550",
    "미사경정공원조정카누경기장": "282240", "서울시립미술관": "130071", "도산근린공원": "126486",
    "응봉산팔각정": "1874105", "어린이대공원": "126490", "왕송호": "4268521", "서삼릉": "125551",
    "화성궐리사": "128060", "국립현대미술관/덕수궁관": "130173", "서울스카이": "2492348", "의릉": "250396",
    "태릉": "126526", "목동실내아이스링크": "130978", "도덕산인공폭포출렁다리": "2994172",
}

# 자동차로는 잘 안 가서 순위 자료에 없지만 누구나 아는 곳: 경복궁, 서울숲, 동대문디자인플라자
EXTRA_PLACES = ("126508", "128611", "2470006")
EXTRA_SCORE = 100


def fetch_all(url, params, path):
    """모든 쪽을 받아 온다. 한 번 받은 자료는 파일로 남겨 두고 다시 쓴다."""
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    items, page = [], 1
    while True:
        found = call_api(url, {**COMMON, **params, "numOfRows": 1000, "pageNo": page})
        items += found
        time.sleep(0.3)  # 짧은 시간에 너무 많이 부르지 않는다.
        if len(found) < 1000:
            break
        page += 1
    path.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
    return items


def simple_name(name):
    """괄호 설명, 앞에 붙은 지역 이름, 띄어쓰기를 뺀 이름."""
    name = re.sub(r"\(.*?\)|\[.*?\]", "", name).strip()
    name = re.sub(r"^(서울|인천|고양|구리|부천|수원|안양|안산)\s+", "", name)
    return re.sub(r"[^0-9a-z가-힣]", "", name.lower())


def kinds_of(item, group):
    """이 장소가 들어갈 장소 종류들."""
    if item["contenttypeid"] == "39":
        return [kind for kind in ("맛집", "카페") if tour_category(kind, item)]
    if item["contenttypeid"] == "38":
        return ["볼거리"] if group == MARKET else []
    if item["contenttypeid"] == "28":
        return ["놀거리"]
    return ["볼거리", "놀거리"] if group in PLAY else ["볼거리"]


def main(month, folder):
    folder.mkdir(parents=True, exist_ok=True)
    tour, by_name, mentions = {}, defaultdict(list), defaultdict(lambda: [0, 0, "", ""])
    for area, districts in REGIONS.items():
        for district in districts.split():
            region = area + district
            for item in fetch_all(TOUR_URL, {"lDongRegnCd": area, "lDongSignguCd": district}, folder / f"tour-{region}.json"):
                if item["contenttypeid"] in ("12", "14", "28", "38", "39") and float(item["mapy"] or 0) > 30:
                    tour[item["contentid"]] = item
                    by_name[region, item["contenttypeid"] == "39", simple_name(item["title"])].append(item)
            ranks = fetch_all(RANK_URL, {"baseYm": month, "areaCd": area, "signguCd": region}, folder / f"rank-{region}-{month}.json")
            for row in ranks:
                if row["rlteCtgrySclsNm"] not in SKIP and row["rlteCtgryLclsNm"] != "숙박":
                    mention = mentions[row["rlteTatsNm"], row["rlteSignguCd"]]
                    mention[0] += 1
                    mention[1] += int(row["rlteRank"])
                    mention[2:] = row["rlteCtgryLclsNm"], row["rlteCtgrySclsNm"]

    famous = {}  # (관광정보 번호) → 장소
    for (name, region), (count, ranks, large, group) in mentions.items():
        if name in SAME_PLACE:
            items = [tour[SAME_PLACE[name]]]
        else:
            first, *branch = name.split("/")
            names = (simple_name(name), simple_name(first)) if branch else (simple_name(name),)
            items = next((found for key in names if (found := by_name.get((region, large == "음식", key)))), [])
        if not items or count < MIN_MENTIONS:
            continue
        item = items[0]
        known = famous.setdefault(item["contentid"], {"item": item, "group": group, "score": (0, 0)})
        known["score"] = max(known["score"], (count, -ranks / count))

    for number in EXTRA_PLACES:
        famous[number] = {"item": tour[number], "group": "", "score": (EXTRA_SCORE, 0)}

    result = {}
    for line, stations in STATIONS.items():
        for station, center in stations.items():
            for known in sorted(famous.values(), key=lambda known: known["score"], reverse=True):
                item = known["item"]
                distance = distance_m(center, (float(item["mapy"]), float(item["mapx"])))
                if distance > MAX_FAMOUS_DISTANCE:
                    continue
                for kind in kinds_of(item, known["group"]):
                    chosen = result.setdefault(line, {}).setdefault(station, {}).setdefault(kind, [])
                    near = [number for number, meters in chosen if meters <= 1000]
                    # 1km 안은 5곳까지, 그 밖은 1km 안에 하나도 없을 때 제일 유명한 한 곳만 남긴다.
                    if (distance <= 1000 and len(near) < 5) or not chosen:
                        chosen.append((item["contentid"], round(distance)))
    used = set()
    for stations in result.values():
        for kinds in stations.values():
            for kind, chosen in list(kinds.items()):
                near = [number for number, meters in chosen if meters <= 1000]
                kinds[kind] = near or [chosen[0][0]]
                used.update(kinds[kind])
    places = {number: tour_place(tour[number]) for number in sorted(used, key=int)}
    text = json.dumps({"month": month, "places": places, "stations": result}, ensure_ascii=False, indent=0)
    (BASE_DIR / "data" / "famous.json").write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"유명한 곳 {len(places)}곳 저장")


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]) if len(sys.argv) > 2 else Path(tempfile.mkdtemp()))
