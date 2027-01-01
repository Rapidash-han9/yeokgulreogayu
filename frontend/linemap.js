// 고른 노선의 전체 노선도를 그리고, 지금 있는 역을 표시한다.
// 방향은 실제 지도와 비슷하게, 역 사이 간격은 고르게 그린다. 실제 거리대로 그리면 시내 역들이 겹친다.

import { LINES, directionsFrom } from "./lines.js";

export const WIDTH = 300; // 그림 안에서 쓰는 너비. 화면에서는 자리에 맞게 커지거나 작아진다.
const PADDING = 26;
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 470;
const LABEL_SIZE = 14;

function makeSvg(tag, attributes = {}, text = "") {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text) element.textContent = text;
  return element;
}

const allTracks = ({ tracks, oneWay }) => (oneWay ? [...tracks, [...oneWay, oneWay[0]]] : tracks);

// 역마다 그림에서의 위치를 정한다. places는 역 이름 → [위도, 경도]다.
export function layOut(line, places) {
  const spots = {};
  for (const track of allTracks(LINES[line])) {
    const points = [spots[track[0]] ?? { x: 0, y: 0 }];
    for (let i = 1; i < track.length; i += 1) {
      const [fromLat, fromLon] = places[track[i - 1]];
      const [toLat, toLon] = places[track[i]];
      const dx = (toLon - fromLon) * Math.cos((toLat * Math.PI) / 180);
      const dy = fromLat - toLat;
      const distance = Math.hypot(dx, dy) || 1e-6;
      const step = (distance * 100) ** 0.3; // 먼 역 사이는 조금만 더 길게 그린다.
      points.push({ x: points[i - 1].x + (dx / distance) * step, y: points[i - 1].y + (dy / distance) * step });
    }
    // 한 바퀴 도는 길은 시작과 끝이 만나도록, 어긋난 만큼을 모든 역에 조금씩 나눈다.
    if (track[0] === track.at(-1)) {
      const gap = { x: points.at(-1).x - points[0].x, y: points.at(-1).y - points[0].y };
      points.forEach((point, i) => {
        point.x -= (gap.x * i) / (points.length - 1);
        point.y -= (gap.y * i) / (points.length - 1);
      });
    }
    track.forEach((name, i) => { spots[name] ??= points[i]; });
  }

  const xs = Object.values(spots).map(({ x }) => x);
  const ys = Object.values(spots).map(({ y }) => y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const [wide, tall] = [Math.max(...xs) - left, Math.max(...ys) - top];
  const scale = Math.min((WIDTH - PADDING * 2) / wide, (MAX_HEIGHT - PADDING * 2) / tall);
  const height = Math.max(MIN_HEIGHT, tall * scale + PADDING * 2);
  const [moveX, moveY] = [(WIDTH - wide * scale) / 2, (height - tall * scale) / 2];
  for (const [name, { x, y }] of Object.entries(spots)) {
    spots[name] = { x: (x - left) * scale + moveX, y: (y - top) * scale + moveY };
  }
  return { spots, height };
}

const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// 글자가 놓일 자리를 오른쪽, 왼쪽, 아래, 위, 대각선 중에서 고른다.
// 이미 놓은 글자(used)와 겹치거나 그림 밖이면 쓰지 않고, 노선을 제일 적게 가리는 곳을 고른다.
function labelBox(text, { x, y }, size, gap, height, dots, used) {
  const width = text.length * size * 0.95;
  const tall = size * 1.3;
  const center = Math.min(Math.max(x - width / 2, 4), WIDTH - 4 - width);
  const boxes = [[x + gap, y - tall / 2], [x - gap - width, y - tall / 2], [center, y + gap * 0.8], [center, y - gap * 0.8 - tall],
    [x + gap, y + 3], [x + gap, y - 3 - tall], [x - gap - width, y + 3], [x - gap - width, y - 3 - tall]]
    .map(([left, top]) => ({ left, right: left + width, top, bottom: top + tall }))
    .filter((box) => box.left >= 2 && box.right <= WIDTH - 2 && box.top >= 0 && box.bottom <= height
      && !used.some((other) => overlaps(box, other)));
  const hidden = (box) => dots.filter(({ x: dotX, y: dotY }) => (
    dotX > box.left - 4 && dotX < box.right + 4 && dotY > box.top - 2 && dotY < box.bottom + 2)).length;
  return boxes.sort((a, b) => hidden(a) - hidden(b))[0];
}

export function createLineMap(svg) {
  const base = makeSvg("g");
  const ahead = makeSvg("g");
  const labels = makeSvg("g");
  const marker = makeSvg("g", { class: "map-marker" });
  marker.append(makeSvg("circle", { class: "map-pulse", r: 9 }), makeSvg("circle", { class: "map-dot", r: 7 }));
  svg.replaceChildren(base, ahead, labels, marker);
  let drawn = { line: null, spots: {}, height: 0 };

  function drawBase(line, places) {
    const { spots, height } = layOut(line, places);
    const paths = allTracks(LINES[line]).map((track) => track.map((name) => `${spots[name].x},${spots[name].y}`).join(" "));
    const tracks = paths.map((points) => makeSvg("polyline", { class: "map-track", points }));
    const stations = Object.entries(spots).map(([name, { x, y }]) => {
      const dot = makeSvg("circle", { class: "map-station-dot", cx: x, cy: y, r: 2.6 });
      dot.append(makeSvg("title", {}, name));
      return dot;
    });
    svg.setAttribute("viewBox", `0 0 ${WIDTH} ${height}`);
    base.replaceChildren(...tracks, ...stations);
    drawn = { line, spots, height };
  }

  // station은 지금 있는 역, next는 주사위로 갈 수 있는 역들이다.
  return function show({ line, places, station, next }) {
    const isNewLine = drawn.line !== line;
    if (isNewLine) drawBase(line, places);
    const { spots, height } = drawn;
    // 갈 수 있는 역은 이름에 가려지지 않게 더 무겁게 센다.
    const dots = [...Object.values(spots), ...next.flatMap((name) => [spots[name], spots[name]])];
    const here = spots[station];

    marker.classList.toggle("is-jumping", isNewLine); // 노선을 바꿨을 때는 미끄러지지 않고 바로 옮긴다.
    marker.style.transform = `translate(${here.x}px, ${here.y}px)`;
    ahead.replaceChildren(...next.map((name) => makeSvg("circle", { class: "map-next", cx: spots[name].x, cy: spots[name].y, r: 4.8 })));

    // 지금 있는 역 이름을 먼저 놓고, 종점과 갈림길 이름은 겹치지 않는 것만 놓는다.
    const used = [{ left: here.x - 10, right: here.x + 10, top: here.y - 10, bottom: here.y + 10 }];
    const items = [];
    const addLabel = (name, size, gap, className) => {
      const box = labelBox(name, spots[name], size, gap, height, dots, used);
      if (!box) return;
      used.push(box);
      items.push(makeSvg("text", { class: className, x: box.left, y: box.bottom - size * 0.33 }, name));
    };
    addLabel(station, 17, 14, "map-here");
    for (const name of Object.keys(spots)) {
      if (name !== station && directionsFrom(line, name).length !== 2) addLabel(name, LABEL_SIZE, 8, "map-name");
    }
    labels.replaceChildren(...items);
  };
}
