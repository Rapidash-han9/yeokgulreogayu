// 이동 규칙 확인. 실행: node --test tests/lines.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  LINES, MAX_ROLL, directionsFrom, forkName, isTerminal, lookAhead, nextStations, stationGroups, stepsAhead,
} from "../frontend/lines.js";

const allStations = (line) => stationGroups(line).flatMap((group) => group.stations);

// 갈림길마다 choices에 적은 역을 차례로 골라 roll칸 이동한 길을 돌려준다.
function move(line, start, direction, roll, choices = []) {
  let path = lookAhead(line, [start, direction]);
  const left = [...choices];
  while (path.length <= roll) {
    const options = nextStations(line, path.at(-1), path.at(-2));
    const choice = left.shift();
    assert.ok(options.includes(choice), `${path.at(-1)}에서 ${choice} 쪽을 고를 수 없음: ${options}`);
    path = lookAhead(line, [...path, choice]);
  }
  assert.equal(left.length, 0, "쓰지 않은 갈림길 선택이 남음");
  return path.slice(0, roll + 1);
}

test("역 개수", () => {
  const counts = Object.keys(LINES).map((line) => allStations(line).length);
  assert.deepEqual(counts, [102, 51, 44, 51, 56, 39, 53, 24, 38]);
});

test("같은 노선에 같은 역 이름이 두 번 나오지 않는다", () => {
  for (const line of Object.keys(LINES)) {
    assert.equal(new Set(allStations(line)).size, allStations(line).length);
    assert.ok(allStations(line).includes(LINES[line].start));
  }
});

test("갈림길은 기획서의 여섯 곳뿐이고, 모두 길 이름이 있다", () => {
  const forks = [];
  for (const line of Object.keys(LINES)) {
    for (const station of allStations(line)) {
      const options = directionsFrom(line, station);
      if (options.length < 3) continue;
      forks.push(`${line} ${station}`);
      for (const next of options) assert.ok(forkName(line, station, next));
    }
  }
  assert.deepEqual(forks.sort(), ["1 구로", "1 금천구청", "1 병점", "2 성수", "2 신도림", "5 강동"]);
});

test("종점은 노선마다 맞다", () => {
  const ends = Object.keys(LINES).map((line) => allStations(line).filter((name) => isTerminal(line, name)));
  assert.deepEqual(ends, [
    ["연천", "인천", "신창", "광명", "서동탄"], ["신설동", "까치산"], ["대화", "오금"], ["진접", "오이도"],
    ["방화", "하남검단산", "마천"], ["신내"], ["장암", "석남"], ["별내", "모란"], ["개화", "중앙보훈병원"],
  ]);
});

test("종점에서 되돌아온다", () => {
  assert.deepEqual(move(3, "경찰병원", "오금", 4), ["경찰병원", "오금", "경찰병원", "가락시장", "수서"]);
});

test("기획서의 1호선 예시", () => {
  assert.equal(move(1, "신도림", "구로", 4, ["구일"]).at(-1), "오류동");
  assert.equal(move(1, "신도림", "구로", 4, ["가산디지털단지"]).at(-1), "금천구청");
  assert.equal(move(1, "개봉", "구일", 4, ["신도림"]).at(-1), "영등포");
  assert.deepEqual(move(1, "독산", "금천구청", 4, ["광명", "석수"]), ["독산", "금천구청", "광명", "금천구청", "석수"]);
});

test("갈림길에서 딱 끝나면 고르지 않는다", () => {
  assert.equal(move(5, "천호", "강동", 1).at(-1), "강동");
});

test("지선 끝에서 돌아와 갈림길을 다시 만나면 또 고른다", () => {
  assert.equal(move(1, "세류", "병점", 4, ["서동탄", "세마"]).at(-1), "세마");
  assert.equal(move(2, "용답", "성수", 2, ["뚝섬"]).at(-1), "뚝섬");
});

test("6호선 응암 고리는 한 방향이다", () => {
  assert.deepEqual(directionsFrom(6, "불광"), ["독바위"]);
  assert.deepEqual(move(6, "새절", "응암", 6), ["새절", "응암", "역촌", "불광", "독바위", "연신내", "구산"]);
  assert.deepEqual(move(6, "연신내", "구산", 4), ["연신내", "구산", "응암", "새절", "증산"]);
});

test("2호선은 시청과 충정로가 이어진다", () => {
  assert.deepEqual(move(2, "아현", "충정로", 3), ["아현", "충정로", "시청", "을지로입구"]);
});

test("모든 역, 방향, 숫자, 갈림길에서 끝까지 이동한다", () => {
  let cases = 0;
  for (const line of Object.keys(LINES)) {
    const follow = (path) => {
      const ahead = lookAhead(line, path);
      cases += 1;
      for (let i = 1; i < ahead.length; i += 1) {
        assert.ok(directionsFrom(line, ahead[i - 1]).includes(ahead[i]), ahead.join(" > "));
      }
      if (ahead.length > MAX_ROLL) return;
      const options = nextStations(line, ahead.at(-1), ahead.at(-2));
      assert.equal(options.length, 2, ahead.join(" > "));
      options.forEach((next) => follow([...ahead, next]));
    };
    for (const station of allStations(line)) {
      directionsFrom(line, station).forEach((next) => follow([station, next]));
    }
  }
  assert.ok(cases > 900);
});

test("전체 노선도에 표시할, 갈 수 있는 역", () => {
  // 갈림길 역에서는 두 길을 모두 보여 주고, 종점에 갔다가 돌아오는 것도 센다.
  const atFork = stepsAhead(2, "성수", { previous: "건대입구" });
  assert.deepEqual([atFork.get("뚝섬"), atFork.get("용답"), atFork.get("신답"), atFork.get("신설동")], [[1], [1], [2, 6], [4]]);
  assert.equal(atFork.has("건대입구"), false);
  // 방향을 골랐으면 그쪽만, 남은 칸이 적으면 그만큼만 보여 준다.
  assert.deepEqual([...stepsAhead(2, "강남", { first: "역삼" }).keys()], ["역삼", "선릉", "삼성", "종합운동장", "잠실새내", "잠실"]);
  assert.deepEqual([...stepsAhead(2, "성수", { previous: "뚝섬", limit: 1 }).keys()], ["건대입구", "용답"]);
});

test("갈 수 있는 역은 실제로 굴렸을 때 도착하는 역과 같다", () => {
  for (const line of Object.keys(LINES)) {
    for (const start of allStations(line)) {
      for (const first of directionsFrom(line, start)) {
        const steps = stepsAhead(line, start, { first });
        const walk = (path) => {
          const count = path.length - 1;
          assert.ok(steps.get(path.at(-1)).includes(count), `${line}호선 ${path.join(" ")}`);
          if (count < MAX_ROLL) for (const next of nextStations(line, path.at(-1), path.at(-2))) walk([...path, next]);
        };
        walk([start, first]);
      }
    }
  }
});
