"""역굴러가유~ 서버.

/api/ 로 시작하는 주소는 이 파일의 함수가 답하고,
나머지 주소는 frontend 폴더의 화면 파일을 그대로 보여 준다.
"""

from pathlib import Path

from fastapi import FastAPI

FRONTEND_DIR = Path(__file__).parent / "frontend"

app = FastAPI(title="역굴러가유~")


@app.get("/api/ping")
def ping():
    """서버가 살아 있는지 확인하는 간단한 응답."""
    return {"status": "ok"}


# fallback=None: 없는 주소는 첫 화면으로 돌려보내지 않고 404로 답한다.
app.frontend("/", directory=FRONTEND_DIR, fallback=None)
