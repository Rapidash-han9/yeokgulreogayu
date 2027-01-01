// 전체 노선도의 다른 모양: 지하철 안내판. 지금은 쓰지 않고, fullmap.js의 STYLE을 "sign"으로 바꾸면 나온다.

const LABEL_SIZE = 14;
const RACETRACK_WIDTH = 900; // 이보다 넓으면 한 바퀴 도는 노선을 고리 모양으로 그린다.

function makeSvg(tag, attributes = {}, text = "") {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text) element.textContent = text;
  return element;
}

function drawStation(group, name, x, y, { station, steps, isFork }) {
  const counts = steps.get(name);
  if (name === station) {
    group.append(makeSvg("circle", { class: "sign-here is-here", cx: x, cy: y, r: 11 }));
  } else if (counts) {
    const half = counts.length > 1 ? 15 : 10;
    group.append(
      makeSvg("rect", { class: "sign-next", x: x - half, y: y - 10, width: half * 2, height: 20, rx: 10 }),
      makeSvg("text", { x, y: y + 4, "text-anchor": "middle", "font-size": counts.length > 1 ? 10.5 : 12, "font-weight": 800 }, counts.join("·")),
    );
  } else {
    group.append(makeSvg("circle", { class: isFork(name) ? "sign-dot is-fork" : "sign-dot", cx: x, cy: y, r: isFork(name) ? 7 : 5 }));
  }
}

// side는 "up"(위로 기울임), "down"(아래로 기울임), "right"(오른쪽에 똑바로)이다.
function drawLabel(group, name, x, y, side, { station, steps, isFork }) {
  const transform = {
    up: `translate(${x + 1} ${y - 15}) rotate(-45)`,
    down: `translate(${x - 3} ${y + 18}) rotate(45)`,
    right: `translate(${x + 20} ${y + 5})`,
  }[side];
  const isHere = name === station;
  group.append(makeSvg("text", {
    transform, "font-size": isHere ? LABEL_SIZE + 3 : LABEL_SIZE, "font-weight": isHere ? 800 : steps.has(name) || isFork(name) ? 700 : 500,
  }, name));
}

// 한 바퀴 도는 노선(2호선)을 고리 모양으로 그리고, 갈라지는 길은 고리 안쪽에 세로로 그린다.
function drawRacetrack(group, [loop, ...branches], width, info) {
  const half = Math.ceil(loop.stations.length / 2);
  // 첫 갈림길이 위쪽 줄의 오른쪽에 오도록 시작하는 역을 옮긴다.
  const first = (loop.stations.indexOf(branches[0].stations[0]) - half + 6 + loop.stations.length) % loop.stations.length;
  const turned = [...loop.stations.slice(first), ...loop.stations.slice(0, first)];
  const [left, right, top] = [86, width - 104, 120];
  const bottom = top + 230;
  const gap = (right - left) / (half - 1);
  const spots = new Map(turned.map((name, i) => (i < half
    ? [name, { x: left + i * gap, y: top, side: "up" }]
    : [name, { x: right - gap / 2 - (i - half) * gap, y: bottom, side: "down" }])));

  group.append(makeSvg("rect", { class: "sign-track", x: left - 66, y: top, width: right - left + 132, height: bottom - top, rx: 60 }));
  for (const { stations: [fork, ...stations] } of branches) {
    const { x, y } = spots.get(fork);
    const step = y === top ? 40 : -40;
    group.append(makeSvg("line", { class: "sign-track", x1: x, y1: y, x2: x, y2: y + step * stations.length }));
    stations.forEach((name, i) => {
      drawStation(group, name, x, y + step * (i + 1), info);
      drawLabel(group, name, x, y + step * (i + 1), "right", info);
    });
  }
  for (const [name, { x, y, side }] of spots) {
    drawLabel(group, name, x, y, side, info);
    drawStation(group, name, x, y, info);
  }
  return bottom + 125;
}

// 길 하나를 줄마다 방향을 바꿔 가며 구불구불 그리고, 다 그린 높이를 돌려준다.
function drawWinding(group, { title, stations, isLoop }, startY, width, info) {
  let y = startY;
  if (title) {
    y += 22;
    group.append(makeSvg("text", { x: 0, y, "font-size": 16, "font-weight": 800 }, title));
  }
  const perRow = Math.min(17, Math.max(6, Math.floor(width / 60)));
  const [left, right] = [36, width - 64];
  const gap = (right - left) / (perRow - 1);
  const spots = stations.map((name, i) => {
    const row = Math.floor(i / perRow);
    const moved = (i % perRow) * gap;
    return { name, row, x: row % 2 ? right - moved : left + moved, y: y + 108 + row * 118 };
  });
  const path = spots.map((spot, i) => {
    const before = spots[i - 1];
    if (!before) return `M${spot.x} ${spot.y}`;
    if (before.row === spot.row) return `L${spot.x} ${spot.y}`;
    const bend = spot.row % 2 ? 34 : -34;
    return `C${before.x + bend} ${before.y} ${spot.x + bend} ${spot.y} ${spot.x} ${spot.y}`;
  });
  group.append(makeSvg("path", { class: "sign-track", d: path.join("") }));
  for (const spot of spots) drawLabel(group, spot.name, spot.x, spot.y, "up", info);
  for (const spot of spots) drawStation(group, spot.name, spot.x, spot.y, info);
  y = spots.at(-1).y + 20;
  if (isLoop) {
    y += 16;
    group.append(makeSvg("text", { x: 0, y, "font-size": LABEL_SIZE }, `${stations.at(-1)} 다음은 다시 ${stations[0]}. 한 바퀴 돌아!`));
  }
  return y;
}

export function drawSign(container, roads, width, info) {
  const group = makeSvg("g");
  let height = 0;
  if (roads[0].isLoop && roads.length > 1 && width >= RACETRACK_WIDTH) {
    height = drawRacetrack(group, roads, width, info);
  } else {
    for (const road of roads) height = drawWinding(group, road, height, width, info);
  }
  const picture = makeSvg("svg", {
    class: "sign-map", viewBox: `0 0 ${width} ${height + 14}`, width, height: height + 14, role: "img",
    "aria-label": roads.map(({ title, stations }) => `${title} ${stations.join(", ")}`.trim()).join(". "),
  });
  picture.append(group);
  container.replaceChildren(picture);
}
