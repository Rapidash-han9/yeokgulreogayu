# 역굴러가유~

**고민되면 주사위 굴려~**

친구들과 지하철 노선 하나를 정하고 주사위를 굴리면, 나온 숫자만큼 이동한 역에서 갈 만한 곳을 추천해 주는 웹 서비스입니다. 주말에 어디 갈지 못 정하는 친구, 동료, 동호회를 위해 만들었습니다.

**배포 주소:** https://yeokgulreogayu.vercel.app

## 사용 방법

1. 노선(서울 지하철 1~9호선), 출발역, 방향을 고릅니다.
2. 장소 종류(맛집, 카페, 놀거리, 볼거리)와 추천 말투(신난 친구, 게임 진행자)를 고릅니다.
3. **전체 노선도 보기**를 누르면 모든 역 이름과 주사위로 갈 수 있는 역이 보입니다. **주사위 굴리기**를 누릅니다. 이동하다가 갈림길을 만나면 갈 길을 고르고, 종점에 닿으면 되돌아옵니다.
4. 도착한 역에서 **추천 보기**를 누르면 장소를 최대 5곳 보여 주고, 장소마다 AI가 쓴 추천 이유를 함께 보여 줍니다.
5. 지도에서 위치를 보거나, 카카오맵 길찾기를 열거나, 결과를 복사해 친구에게 보냅니다.
6. 남겨 두고 싶으면 구글로 로그인해서 결과를 저장하거나 장소를 찜합니다. 주사위와 추천은 로그인 없이 쓸 수 있습니다. 저장한 결과 화면에서 탈퇴하면 로그인 정보와 저장한 내용이 모두 지워집니다.
7. **이어서 진행**을 누르면 도착한 역에서 이어서 주사위를 굴립니다. 노선과 출발역은 잠기고, 몇 번이든 이어 갈 수 있습니다.

나온 역으로 무조건 갑니다. 다시 굴리기 버튼은 없습니다.

## 사용한 것

| 하는 일 | 사용한 것 |
|---|---|
| 추천 이유를 쓰는 LLM 모델 | Google Gemini `gemini-3.5-flash-lite` |
| 서버 | Python, FastAPI |
| 화면 | HTML, CSS, JavaScript |
| 배포 | Vercel |
| 장소 정보 | 한국관광공사 국문 관광정보, 소상공인시장진흥공단 상가(상권)정보 |
| 유명한 순위 | 한국관광공사 관광지별 연관 관광지 정보 |
| 지도와 길찾기 | 카카오맵 |
| 로그인과 저장 | Firebase Authentication, Cloud Firestore |
| 역 위치 | © [OpenStreetMap](https://www.openstreetmap.org/copyright) 기여자 |

추천 이유는 AI가 써서 사실과 다를 수 있습니다. 장소 이름과 주소는 공공데이터에서 받은 값을 그대로 보여 줍니다.

## 환경변수

배포 서비스의 환경변수나 내 컴퓨터의 `.env` 파일에 넣습니다. 값은 저장소에 올리지 않습니다.

| 이름 | 쓰는 곳 |
|---|---|
| `DATA_GO_KR_KEY` | 공공데이터포털 인증키 (장소 정보) |
| `GEMINI_API_KEY` | Gemini API 키 (추천 이유) |
| `KAKAO_MAP_KEY` | 카카오 개발자 사이트의 JavaScript 키 (지도) |
| `FIREBASE_API_KEY` | Firebase 웹 앱 설정의 `apiKey` (로그인) |
| `FIREBASE_PROJECT_ID` | Firebase 프로젝트 ID (로그인과 저장) |

카카오와 Firebase에는 서비스를 열 주소도 등록해야 합니다.

Firestore 보안 규칙은 [`firestore.rules`](firestore.rules)에 있습니다. 로그인한 사람이 자기 자료만 읽고 쓰게 하고, 정해진 모양과 크기만 저장하게 합니다. 바꾸면 Firebase 콘솔의 Firestore 규칙에도 붙여넣고 게시해야 합니다.

`vercel.json`에는 화면에서 연결할 수 있는 주소를 정한 보안 설정이 있습니다. 다른 Firebase 프로젝트를 쓰려면 이 파일의 `firebaseapp.com` 주소도 바꿔야 합니다.

## 내 컴퓨터에서 실행하기

[uv](https://docs.astral.sh/uv/)가 필요합니다.

1. 라이브러리를 설치합니다.

   ```
   uv venv
   uv pip install -r requirements.txt
   ```

2. `.env.example`을 복사해 `.env`를 만들고 값을 채웁니다.
3. 서버를 켜고 http://localhost:8000 을 엽니다.

   ```
   uv run --no-project uvicorn app:app --reload --port 8000
   ```

테스트는 이렇게 실행합니다. 이동 규칙 테스트에는 Node.js가 필요합니다.

```
uv run --no-project python -m unittest discover tests
node --test tests/lines.test.mjs tests/linemap.test.mjs
```

## 폴더 구조

| 위치 | 내용 |
|---|---|
| `app.py` | 서버. `/api/` 주소의 요청에 답하고 화면 파일을 보여 줍니다 |
| `places.py` | 장소 정보 가져오기 |
| `reasons.py` | AI에게 추천 이유 받기 |
| `saved.py` | 결과 저장과 찜 |
| `prompts/` | AI에게 보내는 프롬프트와 말투 설명 |
| `frontend/` | 화면. `lines.js`에 노선 자료와 이동 규칙, `linemap.js`에 작은 노선도, `fullmap.js`에 전체 노선도가 있습니다. 전체 노선도의 모양은 `fullmap.js`의 `STYLE`에서 바꿉니다(`board` 보드게임판, `sign` 지하철 안내판) |
| `data/` | 역 위치와 역마다 유명한 곳 |
| `tools/` | `data/famous.json`을 다시 만드는 도구 |
| `tests/` | 테스트 |
| `firestore.rules` | 저장 공간의 보안 규칙 |
| `vercel.json` | 배포할 때 쓰는 보안 설정 |
| `기획서.md` | 기획서 |
