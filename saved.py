"""로그인한 사람의 저장한 결과와 찜한 장소를 Firebase(Firestore)에 저장한다.

화면이 보낸 로그인 토큰을 그대로 Firestore에 전달한다. 토큰이 진짜인지, 자기 자료만 보는지는
Firestore와 그 보안 규칙이 확인한다. 그래서 이 서버에는 모든 자료를 볼 수 있는 비밀 키가 없다.
"""

import base64
import json
import os
import re
import uuid
from datetime import datetime, timezone

import httpx
from pydantic import BaseModel, Field

from places import KINDS, MAX_PLACES

TIMEOUT = 10.0  # 초
RESULTS = "results"
PLACES = "places"

Text = Field(max_length=200)


class SavedError(Exception):
    """저장 공간을 쓰지 못했다."""


class FullError(SavedError):
    """무료로 쓸 수 있는 저장 공간이나 하루 횟수를 다 썼다."""


class LoginError(Exception):
    """로그인하지 않았거나 로그인이 끝났다."""


class Place(BaseModel):
    id: str = Field(pattern=r"^[\w-]{1,80}$")
    name: str = Text
    address: str = Text
    category: str = Text
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    distance: int = Field(ge=0, le=5000)
    top: bool = False
    reason: str = Field(default="", max_length=500)


class SavedPlace(Place):
    station: str = Text  # 어느 역에서 찜했는지


class SavedResult(BaseModel):
    line: int = Field(ge=1, le=9)
    start: str = Text
    direction: str = Text
    rolled: int = Field(ge=1, le=6)
    station: str = Text
    kind: str = Field(pattern=f"^({'|'.join(KINDS)})$")
    tone: str = Text
    places: list[Place] = Field(min_length=1, max_length=MAX_PLACES)


def login_settings():
    """화면에서 구글 로그인 창을 열 때 쓰는 값. 비밀이 아니고, 빠졌으면 None이다."""
    key = os.environ.get("FIREBASE_API_KEY", "").strip()
    project = os.environ.get("FIREBASE_PROJECT_ID", "").strip()
    if not key or not project:
        return None
    return {"apiKey": key, "authDomain": f"{project}.firebaseapp.com", "projectId": project}


def read_token(authorization):
    """"Bearer 토큰"에서 토큰을 꺼낸다."""
    scheme, _, token = (authorization or "").partition(" ")
    if scheme != "Bearer" or not re.fullmatch(r"[A-Za-z0-9_.-]{1,4096}", token):
        raise LoginError("토큰이 없거나 모양이 다름")
    return token


def user_id(token):
    """토큰에 적힌 사용자 번호. 꾸며 낸 토큰이면 뒤에서 Firestore가 거절한다."""
    try:
        body = token.split(".")[1]
        found = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))["sub"]
    except (IndexError, KeyError, RecursionError, TypeError, ValueError):
        raise LoginError("토큰을 읽을 수 없음") from None
    if not isinstance(found, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", found):
        raise LoginError("사용자 번호가 이상함")
    return found


def documents_path():
    project = os.environ.get("FIREBASE_PROJECT_ID", "").strip()
    if not project:
        raise SavedError("환경변수 FIREBASE_PROJECT_ID가 비어 있음")
    return f"projects/{project}/databases/(default)/documents"


def call_store(method, token, path, **options):
    """Firestore를 부른다. path는 "/users/사용자/results"처럼 documents 뒤에 붙는 주소다."""
    url = f"https://firestore.googleapis.com/v1/{documents_path()}{path}"
    try:
        response = httpx.request(method, url, headers={"Authorization": f"Bearer {token}"}, timeout=TIMEOUT, **options)
    except httpx.HTTPError as error:
        raise SavedError(f"연결 실패: {type(error).__name__}") from None
    if response.status_code in (401, 403):
        raise LoginError(f"거절됨: {response.status_code}")
    if response.status_code != 200:
        if response.status_code == 429 or "RESOURCE_EXHAUSTED" in response.text:
            raise FullError(f"한도를 넘음: {response.status_code}")
        raise SavedError(f"응답 {response.status_code}")
    try:
        return response.json()
    except ValueError:
        raise SavedError("응답이 JSON이 아님") from None


def read_all(token, group):
    """저장한 것을 최근 순서로 모두 읽는다."""
    found, page = [], ""
    while True:
        answer = call_store("GET", token, f"/users/{user_id(token)}/{group}", params={"pageSize": 300, "orderBy": "saved_at desc", "pageToken": page})
        for document in answer.get("documents", []):
            try:
                fields = document["fields"]
                item = json.loads(fields["data"]["stringValue"])
                found.append({**item, "id": document["name"].rsplit("/", 1)[1], "saved_at": fields["saved_at"]["timestampValue"]})
            except (KeyError, TypeError, ValueError):
                raise SavedError("저장된 모양이 다름") from None
        page = answer.get("nextPageToken", "")
        if not page:
            return found


def write(token, group, number, item):
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    call_store("PATCH", token, f"/users/{user_id(token)}/{group}/{number}", json={"fields": {
        "data": {"stringValue": json.dumps(item.model_dump(), ensure_ascii=False)},
        "saved_at": {"timestampValue": now},
    }})
    return {"id": number, "saved_at": now}


def save_result(token, result):
    return write(token, RESULTS, uuid.uuid4().hex, result)


def save_place(token, place):
    return write(token, PLACES, place.id, place)


def delete(token, group, number):
    call_store("DELETE", token, f"/users/{user_id(token)}/{group}/{number}")


def delete_all(token):
    mine = f"{documents_path()}/users/{user_id(token)}"
    names = [f"{mine}/{group}/{item['id']}" for group in (RESULTS, PLACES) for item in read_all(token, group)]
    for start in range(0, len(names), 500):  # Firestore에 한 번에 500개까지만 부탁한다.
        call_store("POST", token, ":commit", json={"writes": [{"delete": name} for name in names[start:start + 500]]})
