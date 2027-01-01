// 모든 역 이름이 나오는 전체 노선도. "전체 노선도 보기"를 누르면 열린다.
// 모양이 두 가지 있다. 아래 STYLE만 바꾸면 다른 모양이 나온다.
//   "board": 보드게임판 (역이 한 칸씩 이어진다)
//   "sign": 지하철 안내판 (지하철 문 위에 붙은 노선도처럼 생겼다. signmap.js)

import { LINES, directionsFrom } from "./lines.js";
import { drawSign } from "./signmap.js";

const STYLE = "board";

const isFork = (line, station) => directionsFrom(line, station).length > 2;

// 이어서 그릴 길들. 갈라지는 길은 갈림길 역부터 따로 그린다. isLoop는 마지막 역 다음이 다시 첫 역이라는 뜻이다.
function listRoads(line) {
  const { tracks, oneWay } = LINES[line];
  const roads = tracks.map((track, i) => {
    const isLoop = track[0] === track.at(-1);
    return { title: i === 0 ? "" : `${track[0]}에서 갈라지는 길`, stations: isLoop ? track.slice(0, -1) : track, isLoop };
  });
  if (oneWay) roads.push({ title: `${oneWay[0]}에서 한 방향으로 도는 길`, stations: oneWay, isLoop: true });
  return roads;
}

function makeElement(tag, className, text = "") {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

// 역마다 붙일 짧은 글. 남은 칸 수를 알면(left) 딱 멈추는 역에는 "도착"이라고 적는다.
function tagText(name, { line, station, steps, left }) {
  if (name === station) return "지금 여기";
  const counts = steps.get(name);
  if (counts) return counts.includes(left) ? "도착" : `${counts.join("·")}칸`;
  return isFork(line, name) ? "갈림길" : "";
}

// 역을 왼쪽에서 오른쪽, 다음 줄은 오른쪽에서 왼쪽으로 구불구불 놓는다.
function makeBoard(stations, columns, info) {
  const board = makeElement("ol", "game-map");
  board.style.setProperty("--columns", columns);
  board.append(...stations.map((name, i) => {
    const row = Math.floor(i / columns);
    const isBackward = row % 2 === 1;
    const place = i % columns;
    const tile = makeElement("li", "game-tile");
    tile.style.gridRow = row + 1;
    tile.style.gridColumn = isBackward ? columns - place : place + 1;
    if (i < stations.length - 1) {
      tile.classList.add(place === columns - 1 ? "goes-down" : isBackward ? "goes-left" : "goes-right");
    }
    tile.classList.toggle("is-here", name === info.station);
    tile.classList.toggle("is-next", info.steps.has(name));
    tile.classList.toggle("is-fork", isFork(info.line, name));
    tile.append(makeElement("span", "game-name", name));
    const tag = tagText(name, info);
    if (tag) tile.append(makeElement("span", "game-tag", tag));
    return tile;
  }));
  return board;
}

function drawBoard(container, roads, width, info) {
  const columns = Math.min(10, Math.max(4, Math.floor((width + 14) / 106)));
  container.replaceChildren(...roads.flatMap(({ title, stations, isLoop }) => [
    ...(title ? [makeElement("h3", "full-map-road", title)] : []),
    makeBoard(stations, columns, info),
    ...(isLoop ? [makeElement("p", "full-map-loop", `${stations.at(-1)} 다음은 다시 ${stations[0]}. 한 바퀴 돌아!`)] : []),
  ]));
}

// info: line(노선), station(지금 있는 역), steps(역 이름 → 몇 칸 뒤인지 목록), left(굴린 뒤 남은 칸 수. 굴리기 전이면 없다)
export function drawFullMap(container, info) {
  const { paddingLeft, paddingRight } = getComputedStyle(container);
  const width = container.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
  const draw = STYLE === "sign" ? drawSign : drawBoard;
  draw(container, listRoads(info.line), width, { ...info, isFork: (name) => isFork(info.line, name) });
  // 역이 많으면 지금 있는 역이 바로 보이게 내려 둔다.
  container.querySelector(".is-here")?.scrollIntoView({ block: "center" });
}
