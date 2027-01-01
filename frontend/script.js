import {
  LINES, MAX_ROLL, directionsFrom, forkName, isTerminal, lookAhead, nextStations, stationGroups, stepsAhead,
} from "./lines.js";
import { createLineMap } from "./linemap.js";
import { drawFullMap } from "./fullmap.js";
import { FullError, deleteSaved, leave, login, logout, prepareLogin, readSaved, savePlace, saveResult } from "./login.js";

// ---------- 고를 수 있는 것과 지금 상태 ----------

const KINDS = ["맛집", "카페", "놀거리", "볼거리"];
const TONES = ["신난 친구", "게임 진행자"];

// 주사위 숫자마다 점을 찍을 위치
const PIPS = {
  1: [[28, 28]],
  2: [[17, 17], [39, 39]],
  3: [[17, 17], [28, 28], [39, 39]],
  4: [[17, 17], [39, 17], [17, 39], [39, 39]],
  5: [[17, 17], [39, 17], [28, 28], [17, 39], [39, 39]],
  6: [[17, 15], [39, 15], [17, 28], [39, 28], [17, 41], [39, 41]],
};

// 사용자가 고른 값과 게임 진행 상태.
// phase는 "ready"(굴리기 전), "rolling"(이동 중), "choosing"(갈림길에서 고르는 중), "arrived"(도착)이다.
// path는 출발역부터 지나온 역과 앞으로 갈 역이다. 갈림길을 만나면 거기서 끊기고, 고르면 이어진다.
// rolled는 나온 숫자, position은 지금까지 이동한 칸 수다.
// turn은 몇 번째 굴리기인지다. 두 번째부터는 앞에서 도착한 역이 출발역이 된다.
// 갈림길 역에서 이어 가면 direction이 null이고, 굴린 뒤에 고른다. cameFrom은 그 역에 오기 바로 전 역이다.
const state = {
  line: 2, start: "강남", direction: "역삼", kind: "볼거리", tone: "신난 친구",
  phase: "ready", turn: 1, rolled: 0, position: 0, path: [], cameFrom: undefined,
};

const $ = (id) => document.getElementById(id);

const withStation = (name) => (name.endsWith("역") ? name : `${name}역`);

// ---------- 화면 그리기 ----------

function makeButton(text, pressed, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.setAttribute("aria-pressed", String(pressed));
  button.addEventListener("click", onClick);
  return button;
}

// 고르는 버튼을 처음 한 번만 만들고, 그 뒤에는 눌린 표시만 바꾼다. 그래야 키보드 위치가 유지된다.
function makeChoices(id, options, key) {
  const buttons = options.map(([label, value]) => {
    const button = makeButton(label, false, () => {
      state[key] = value;
      render();
    });
    button.dataset.value = value;
    return button;
  });
  $(id).replaceChildren(...buttons);
}

function markChoices(id, value) {
  for (const button of $(id).children) {
    button.setAttribute("aria-pressed", String(button.dataset.value === String(value)));
  }
}

// 출발역이 바뀌면 고를 수 있는 방향도 다시 만든다.
function chooseStart(station) {
  state.start = station;
  const options = directionsFrom(state.line, station);
  makeChoices("directions", options.map((name) => [`${name} 방면`, name]), "direction");
  [state.direction] = options;
  render();
}

function chooseLine(line) {
  state.line = line;
  const groups = stationGroups(line);
  $("start").replaceChildren(...groups.map(({ label, stations }) => {
    const group = document.createElement("optgroup");
    group.label = label;
    group.append(...stations.map((name) => new Option(name, name)));
    return group;
  }));
  // 새 노선에도 같은 역이 있으면(환승역) 그대로 두고, 없으면 노선마다 정해 둔 역으로 바꾼다.
  const hasStart = groups.some(({ stations }) => stations.includes(state.start));
  const start = hasStart ? state.start : LINES[line].start;
  $("start").value = start;
  chooseStart(start);
  loadLineMap(line);
}

// ---------- 전체 노선도 ----------

const stationPlaces = new Map(); // 노선 → 역 이름별 위치
const stationLoads = new Map(); // 노선 → 역 위치를 받아 오는 약속(Promise)
const showLineMap = createLineMap($("line-map-picture"));

// 한 노선의 역 위치를 한 번만 받아 온다. 실패하면 다음에 다시 시도한다.
function loadStations(line) {
  if (!stationLoads.has(line)) {
    stationLoads.set(line, (async () => {
      const response = await fetch(`/api/stations?line=${line}`);
      if (!response.ok) throw new Error(`역 위치 실패: ${response.status}`);
      stationPlaces.set(line, (await response.json()).stations);
      return stationPlaces.get(line);
    })().catch((error) => {
      stationLoads.delete(line);
      throw error;
    }));
  }
  return stationLoads.get(line);
}

// 노선을 처음 고를 때 부른다. 실패하면 노선도만 숨기고, 게임은 그대로 할 수 있다.
async function loadLineMap(line) {
  if (stationPlaces.has(line)) return;
  try {
    await loadStations(line);
    drawLineMap();
  } catch (error) {
    console.warn(error);
  }
}

function drawLineMap() {
  const places = stationPlaces.get(state.line);
  $("line-map").hidden = !places;
  if (!places) return;
  const station = state.path[state.position];
  const isArrived = state.phase === "arrived";
  $("line-map-title").replaceChildren(
    makeElement("span", "line-badge", state.line),
    `호선 노선도 · ${isArrived ? "도착" : "지금"} ${withStation(station)}`,
  );
  $("line-map-title").firstChild.style.color = LINES[state.line].mapTextColor ?? LINES[state.line].textColor;
  showLineMap({
    line: state.line, places, station,
    next: isArrived ? [] : state.path.slice(state.position + 1),
  });
}

function setUp() {
  const lineButtons = Object.entries(LINES).map(([line, { color, textColor }]) => {
    const button = makeButton(line, false, () => chooseLine(Number(line)));
    button.dataset.value = line;
    button.setAttribute("aria-label", `${line}호선`);
    button.style.background = color;
    button.style.color = textColor;
    return button;
  });
  $("lines").replaceChildren(...lineButtons);
  $("start").addEventListener("change", (event) => chooseStart(event.target.value));

  makeChoices("kinds", KINDS.map((name) => [name, name]), "kind");
  makeChoices("result-kinds", KINDS.map((name) => [name, name]), "kind");
  $("result-tone").replaceChildren(...TONES.map((name) => new Option(name, name)));
  $("result-tone").addEventListener("change", (event) => {
    state.tone = event.target.value;
    render();
    showReasons();
  });
  $("reason-retry").addEventListener("click", showReasons);
  makeChoices("tones", TONES.map((name) => [name, name]), "tone");
  $("roll").addEventListener("click", roll);
  $("see").addEventListener("click", openResult);
  $("open-full-map").addEventListener("click", openFullMap);
  $("close-full-map").addEventListener("click", () => $("full-map").close());
  $("full-map").addEventListener("click", (event) => {
    if (event.target === $("full-map")) $("full-map").close(); // 노선도 바깥의 어두운 곳을 눌렀다.
  });
  window.addEventListener("resize", () => {
    if ($("full-map").open) showFullMap();
  });
  $("retry").addEventListener("click", showPlaces);
  $("copy").addEventListener("click", copyResult);
  $("save").addEventListener("click", saveThisResult);
  $("continue").addEventListener("click", continueGame);
  $("login").addEventListener("click", toggleLogin);
  $("open-saved").addEventListener("click", openSaved);
  $("saved-login").addEventListener("click", () => ensureLogin());
  $("saved-retry").addEventListener("click", loadSaved);
  $("leave-open").addEventListener("click", () => showLeave($("leave-check").hidden));
  $("leave-cancel").addEventListener("click", () => {
    showLeave(false);
    $("leave-open").focus();
  });
  $("leave").addEventListener("click", leaveService);
  $("far-choices").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    farChoices.set(state.kind, button.dataset.far === "yes");
    showPlaces();
  });
  $("result-kinds").addEventListener("click", (event) => {
    if (event.target.closest("button")) showPlaces();
  });
  $("photo-image").addEventListener("error", () => { $("photo").hidden = true; });
  // 결과를 보다가 뒤로 가기를 누르면 노선도로 돌아간다.
  history.replaceState(null, "");
  history.scrollRestoration = "manual"; // 화면을 바꿀 때 어디부터 보여 줄지는 showView가 정한다.
  window.addEventListener("popstate", ({ state: page }) => {
    // 이어서 진행한 뒤 앞으로 가기를 눌러도 지난 결과로는 돌아가지 않는다.
    const isOld = page?.view === "result" && page.turn !== state.turn;
    showView(isOld ? "board" : page?.view ?? "board");
  });
  $("stops").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-next]");
    if (button) onForkChosen(button.dataset.next);
  });
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function makeStop(name, i) {
  const item = document.createElement("li");
  item.append(
    makeElement("span", "stop-number", i === 0 ? "" : i),
    makeElement("span", "stop-name", i === 0 ? `${name} 출발` : name),
  );
  if (i === 0) {
    item.className = "is-start";
  } else if (i === state.position && state.phase === "arrived") {
    item.className = "is-here";
    item.append(makeElement("span", "here-badge", "도착"));
  } else {
    if (i === state.position) item.className = "is-passing";
    if (isTerminal(state.line, name)) item.append(makeElement("span", "end-note", "종점"));
  }
  item.classList.toggle("is-long", name.length >= 8);
  return item;
}

// 지금 길이 갈림길에서 끊겼으면 갈림길 역과 고를 수 있는 다음 역들을, 아니면 null을 돌려준다.
function forkAhead() {
  if (state.path.length > MAX_ROLL) return null;
  const station = state.path.at(-1);
  return { station, options: nextStations(state.line, station, state.path.at(-2) ?? state.cameFrom) };
}

function makeForkItem({ station, options }) {
  const item = makeElement("li", "is-fork", "");
  const body = makeElement("div", "fork-body", "");
  const names = options.map((next) => forkName(state.line, station, next));
  if (state.phase === "choosing") {
    const text = makeElement("p", "fork-text", `${station}에서 갈림길! ${state.rolled - state.position}칸 남았어. 어디로 갈래?`);
    text.id = "fork-text";
    text.tabIndex = -1;
    const choices = makeElement("div", "fork-choices", "");
    options.forEach((next, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.next = next;
      button.append(names[i]);
      if (names[i] !== `${next} 쪽`) button.append(makeElement("small", "", `다음 역 ${next}`));
      choices.append(button);
    });
    body.append(text, choices);
  } else {
    body.append(makeElement("p", "fork-text", `갈림길! 여기서 ${names.join(", ")} 중에 골라`));
  }
  item.append(makeElement("span", "stop-number", "?"), body);
  return item;
}

function routeTitle(fork) {
  if (state.phase === "arrived") return "여기로 가자!";
  if (state.phase === "choosing") return "잠깐, 길을 골라 줘!";
  if (state.phase === "rolling") return "이동하는 중";
  if (!state.direction) return "여기서 길이 갈라져!";
  return fork ? "지금 굴리면 이 길로 가" : "지금 굴리면 이 중 한 역으로 가";
}

function render() {
  const locked = state.phase !== "ready";
  const arrived = state.phase === "arrived";
  if (!locked) state.path = state.direction ? lookAhead(state.line, [state.start, state.direction]) : [state.start];

  markChoices("lines", state.line);
  markChoices("directions", state.direction);
  markChoices("kinds", state.kind);
  markChoices("result-kinds", state.kind);
  markChoices("tones", state.tone);
  $("result-tone").value = state.tone;

  // 무르기 없음: 굴린 뒤에는 노선, 출발역, 방향을 바꿀 수 없다. 이어서 할 때도 노선과 출발역은 잠근다.
  $("start").disabled = locked || state.turn > 1;
  for (const button of $("lines").children) button.disabled = locked || state.turn > 1;
  for (const button of $("directions").children) button.disabled = locked;
  $("roll").disabled = locked;
  $("open-full-map").disabled = state.phase === "rolling"; // 이동하는 동안에는 지금 역이 계속 바뀐다.

  const fork = arrived ? null : forkAhead();
  const items = state.path.map(makeStop);
  if (fork) items.push(makeForkItem(fork));
  $("stops").replaceChildren(...items);
  document.body.style.setProperty("--line-color", LINES[state.line].mapColor ?? LINES[state.line].color);
  $("route-title").textContent = routeTitle(fork);
  drawLineMap();

  $("before-roll").hidden = arrived;
  $("after-roll").hidden = !arrived;
}

// 모든 역 이름이 나오는 큰 노선도. 굴리기 전에는 주사위로 갈 수 있는 역을, 갈림길에서는 남은 칸으로 갈 수 있는 역을 표시한다.
function showFullMap() {
  const { line, phase, direction, cameFrom, path, position, rolled } = state;
  const station = path[position];
  const left = phase === "choosing" ? rolled - position : undefined;
  let steps = new Map();
  if (phase === "ready") steps = stepsAhead(line, station, { first: direction, previous: cameFrom });
  if (left) steps = stepsAhead(line, station, { previous: path[position - 1] ?? cameFrom, limit: left });

  $("full-map-title").replaceChildren(
    makeElement("span", "line-badge", line),
    `호선 전체 노선도 · ${phase === "arrived" ? "도착" : "지금"} ${withStation(station)}`,
  );
  $("full-map-title").firstChild.style.color = LINES[line].mapTextColor ?? LINES[line].textColor;
  const guides = {
    ready: "노란 칸은 지금 굴리면 갈 수 있는 역이야. 몇 칸 뒤인지 적어 뒀어.",
    choosing: `${left}칸 남았어. 어느 길로 가면 어디에 도착하는지 확인해 봐.`,
  };
  $("full-map-guide").textContent = guides[phase] ?? "빨간 칸이 도착한 역이야.";
  drawFullMap($("full-map-body"), { line, station, steps, left });
}

function openFullMap() {
  $("full-map").showModal();
  showFullMap();
}

// ---------- 주사위 ----------

const ROLL_TIME = 1500; // 주사위가 굴러가는 시간(1000이 1초)
const HOLD_TIME = 900; // 멈춘 숫자를 보여 주는 시간
const STEP_TIME = 380; // 역 하나를 지나는 시간

// 면마다 붙는 위치. 진짜 주사위처럼 마주 보는 두 면의 합은 7이다.
const FACE_SIDES = {
  1: "rotateY(0deg)", 6: "rotateY(180deg)",
  2: "rotateY(90deg)", 5: "rotateY(-90deg)",
  3: "rotateX(90deg)", 4: "rotateX(-90deg)",
};

// 그 숫자를 윗면으로 보내는 회전 [앞뒤로 구르기, 옆으로 구르기]
const FACE_TURNS = { 1: [90, 0], 6: [-90, 0], 2: [0, -90], 5: [0, 90], 3: [0, 0], 4: [180, 0] };

const wait = (time) => new Promise((resolve) => { setTimeout(resolve, time); });

function makeSvg(tag, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

const makePips = (number, radius) => PIPS[number].map(([cx, cy]) => makeSvg("circle", { cx, cy, r: radius, fill: "#ff3d3d" }));

function setUpCube() {
  const faces = Object.entries(FACE_SIDES).map(([number, side]) => {
    const face = document.createElement("div");
    const picture = makeSvg("svg", { viewBox: "0 0 56 56", "aria-hidden": "true" });
    picture.append(makeSvg("rect", { width: 56, height: 56, rx: 7, fill: "#ffffff" }), ...makePips(number, 5));
    face.className = "face";
    face.style.transform = `${side} translateZ(calc(var(--size) / 2))`;
    face.append(picture);
    return face;
  });
  $("cube").replaceChildren(...faces);
}

// 주사위가 화면 왼쪽에서 통통 튀며 굴러 들어와, 나온 숫자를 윗면으로 하고 멈춘다.
async function playRoll(number) {
  const [x, z] = FACE_TURNS[number];
  $("roll-number").textContent = "";
  $("roll-scene").hidden = false;
  $("roll-status").textContent = "주사위가 굴러가는 중이야.";

  const timing = { duration: ROLL_TIME, fill: "forwards" };
  const spin = $("cube").animate([
    { transform: `rotateX(${x - 720}deg) rotateY(-1080deg) rotateZ(${z}deg)` },
    { transform: `rotateX(${x}deg) rotateY(0deg) rotateZ(${z}deg)` },
  ], { ...timing, easing: "cubic-bezier(.2, .6, .3, 1)" });
  $("cube-path").animate([
    { transform: "translate(-70vw, -45vh)", easing: "ease-in" },
    { transform: "translate(-32vw, 16vh)", offset: .3, easing: "ease-out" },
    { transform: "translate(-15vw, -16vh)", offset: .5, easing: "ease-in" },
    { transform: "translate(-4vw, 6vh)", offset: .7, easing: "ease-out" },
    { transform: "translate(-1vw, -4vh)", offset: .85, easing: "ease-in" },
    { transform: "translate(0, 0)" },
  ], timing);

  await spin.finished;
  $("roll-number").textContent = `${number}칸 이동!`;
  await wait(HOLD_TIME);
  $("roll-scene").hidden = true;
}

// 휴대폰처럼 노선도가 아래에 있으면 그쪽을 먼저 보여 준다.
async function showRoute() {
  if ($("route").getBoundingClientRect().top <= window.innerHeight * .5) return;
  $("route").scrollIntoView({ behavior: "smooth", block: "start" });
  await wait(500);
}

// 갈림길 버튼을 누르면 실행할 일. 화면을 다시 그려도 버튼이 계속 눌리도록 따로 둔다.
let onForkChosen = () => {};

// 갈림길에서 멈추고, 사용자가 고른 다음 역을 돌려준다.
function askFork(behavior) {
  state.phase = "choosing";
  render();
  $("fork-text").focus({ preventScroll: true }); // 화면을 읽어 주는 프로그램이 질문을 읽게 한다.
  $("fork-text").closest("li").scrollIntoView({ behavior, block: "nearest" });
  return new Promise((resolve) => {
    onForkChosen = (next) => {
      onForkChosen = () => {}; // 두 번 눌러도 한 번만 고른다.
      state.phase = "rolling";
      resolve(next);
    };
  });
}

async function roll() {
  if (state.phase !== "ready") return;
  // 움직임을 줄이도록 설정한 사람에게는 움직이는 장면 없이 보여 준다.
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior = reduceMotion ? "auto" : "smooth";

  state.phase = "rolling";
  state.rolled = 1 + Math.floor(Math.random() * MAX_ROLL);
  render();
  if (!reduceMotion) {
    await playRoll(state.rolled);
    await showRoute();
  }

  // 한 칸씩 이동한다. 숫자가 남았는데 길이 끊겼으면 갈림길이다.
  while (state.position < state.rolled) {
    if (state.position === state.path.length - 1) {
      state.path = lookAhead(state.line, [...state.path, await askFork(behavior)]);
      state.direction ??= state.path[1];
    }
    state.position += 1;
    render();
    if (!reduceMotion) await wait(STEP_TIME);
  }

  state.phase = "arrived";
  $("pips").replaceChildren(...makePips(state.rolled, 4.6));
  $("arrived-text").textContent = `${state.rolled}칸 이동, ${withStation(arrivedStation())} 도착!`;
  render();

  // 결과가 화면 밖에 있으면 노선도에서 도착역을 잠깐 본 뒤 돌아간다.
  const hidden = $("after-roll").getBoundingClientRect().top < 0;
  if (hidden && !reduceMotion) await wait(1200);
  $("arrived-text").focus({ preventScroll: true }); // 화면을 읽어 주는 프로그램이 결과를 읽게 한다.
  $("after-roll").scrollIntoView({ behavior, block: "nearest" });
}

// 도착한 역을 새 출발역으로 삼아 노선도로 돌아간다. 가던 방향을 미리 골라 두고, 굴리기 전에 바꿀 수 있다.
// 갈림길 역이면 미리 고르지 않고, 가다가 갈림길을 만났을 때처럼 굴린 뒤에 물어본다.
function continueGame() {
  if (state.phase !== "arrived") return;
  const station = arrivedStation();
  const cameFrom = state.path[state.rolled - 1];
  const options = nextStations(state.line, station, cameFrom);
  const isFork = options.length > 1;
  Object.assign(state, { cameFrom, phase: "ready", turn: state.turn + 1, rolled: 0, position: 0 });
  farChoices.clear();
  $("start").value = station;
  chooseStart(station);
  state.direction = isFork ? null : options[0];
  render();
  $("intro").textContent = `${state.turn}번째 굴리기! ${withStation(station)}에서 이어서 가자. ${isFork ? "갈림길이라 굴리고 나서 길을 골라." : "방향은 바꿔도 돼."}`;

  window.addEventListener("popstate", () => {
    $("intro").focus({ preventScroll: true }); // 화면을 읽어 주는 프로그램이 안내를 읽게 한다.
    $("before-roll").scrollIntoView({ block: "nearest" });
  }, { once: true });
  history.back(); // 추천 결과를 열기 전의 노선도로 간다.
}

// ---------- 추천 결과 ----------

const arrivedStation = () => state.path[state.rolled];
// 받아 온 것은 기억해 두고, 같은 것을 다시 고르면 서버를 또 부르지 않는다.
const foundPlaces = new Map(); // 노선, 역, 장소 종류와 2km 선택 → 장소 목록과 far_famous
const foundReasons = new Map(); // 위의 조건과 말투 → 장소 id별 추천 이유
const farChoices = new Map(); // 장소 종류 → 2km 안의 유명한 곳까지 갈지 고른 답

// 서버에 보낼 장소 조건. 사용자가 가겠다고 했을 때만 far를 넣는다.
const placeChoices = (kind) => (farChoices.get(kind) ? { kind, far: true } : { kind });
const placesKey = () => JSON.stringify([state.line, arrivedStation(), placeChoices(state.kind)]);
const reasonsKey = () => JSON.stringify([placesKey(), state.tone]);

// 보여 줄 화면은 "board"(노선도), "result"(추천 결과), "saved"(저장한 결과) 중 하나다.
function showView(view) {
  $("full-map").close();
  for (const id of ["board", "result", "saved"]) $(id).hidden = id !== view;
  window.scrollTo(0, 0);
}

function openResult() {
  $("result-path").textContent = `${state.line}호선 ${withStation(state.start)}에서 ${state.direction} 방면으로 ${state.rolled}칸`;
  $("result-title").textContent = `${withStation(arrivedStation())} 도착!`;
  $("result-pips").replaceChildren(...makePips(state.rolled, 4.6));
  history.pushState({ view: "result", turn: state.turn }, "");
  showView("result");
  $("result-title").focus({ preventScroll: true });
  showPlaces();
}

// 장소 목록 대신 안내 글을 보여 준다. title이 없으면 안내를 숨긴다.
// buttons는 함께 보여 줄 버튼의 id("retry" 또는 "far-choices")다.
function showNotice(title = "", text = "", buttons = "") {
  $("notice").hidden = !title;
  $("notice-title").textContent = title;
  $("notice-text").textContent = text;
  $("retry").hidden = buttons !== "retry";
  $("far-choices").hidden = buttons !== "far-choices";
}

const distanceText = (meters) => (meters >= 995
  ? `약 ${Number((meters / 1000).toFixed(1))}km`
  : `약 ${Math.max(10, Math.round(meters / 10) * 10)}m`);

// 카카오맵 길찾기 주소의 한 지점: 이름,위도,경도
const mapSpot = (name, lat, lon) => `${encodeURIComponent(name)},${lat},${lon}`;

const findLine = (station) => Object.keys(LINES).map(Number)
  .find((line) => stationGroups(line).some(({ stations }) => stations.includes(station)));

// 도착역에서 장소까지 걸어가는 길을 연다. 역 위치를 모르면 출발지가 빈 길찾기를 연다.
async function setDirections(link, place) {
  const goal = mapSpot(place.name, place.lat, place.lon);
  link.href = `https://map.kakao.com/link/to/${goal}`;
  const station = place.station ?? arrivedStation();
  // 찜한 장소에는 노선이 없어서 역 이름으로 찾는다.
  const line = place.station ? place.line ?? findLine(station) : state.line;
  try {
    const [lat, lon] = (await loadStations(line))[station];
    link.href = `https://map.kakao.com/link/by/walk/${mapSpot(withStation(station), lat, lon)}/${goal}`;
  } catch (error) {
    console.warn(error);
  }
}

function makePlace(place, i) {
  const item = document.createElement("li");
  const info = makeElement("div", "place-info", "");
  info.append(
    makeElement("h2", "", place.name),
    makeElement("p", "", `${place.category} · ${place.station ? withStation(place.station) : "역"}에서 ${distanceText(place.distance)}`),
    makeElement("p", "place-address", place.address),
    makeElement("p", "place-reason", ""),
  );
  info.querySelector(".place-reason").textContent = place.reason ?? "";
  if (place.top) info.querySelector("h2").append(" ", makeElement("span", "top-badge", "이 역 대표"));

  const directions = makeElement("a", "directions-link", "길찾기");
  setDirections(directions, place);
  directions.target = "_blank";
  directions.rel = "noopener";
  directions.setAttribute("aria-label", `${place.name} 길찾기 (카카오맵 새 창)`);

  item.dataset.id = place.id;
  const buttons = makeElement("div", "place-buttons", "");
  buttons.append(makeHeart(place), directions);
  item.append(makeElement("span", "place-number", i + 1), info, buttons);
  return item;
}

function drawPlaces(places) {
  $("reason-error").hidden = true;
  $("place-list").replaceChildren(...places.map(makePlace));
  $("save").hidden = places.length === 0;
  $("copy").hidden = places.length === 0;
  markResultSaved();
  $("result-side").hidden = places.length === 0;
  const pictured = places.find((place) => place.image);
  $("photo").hidden = !pictured;
  if (pictured) {
    $("photo-image").src = pictured.image;
    $("photo-image").alt = `${pictured.name} 사진`;
    $("photo-name").textContent = pictured.name;
  } else {
    $("photo-image").removeAttribute("src");
  }
}

async function askServer(path, choices) {
  const query = new URLSearchParams({ line: state.line, station: arrivedStation(), ...choices });
  const response = await fetch(`${path}?${query}`);
  if (!response.ok) throw new Error(`${path} 실패: ${response.status}`);
  return response.json();
}

function writeReasons(makeText, isWaiting = false) {
  for (const item of $("place-list").children) {
    const text = item.querySelector(".place-reason");
    text.textContent = makeText(item.dataset.id);
    text.classList.toggle("is-waiting", isWaiting);
  }
}

// 보이는 장소마다 추천 이유를 채운다. 실패해도 장소 목록은 그대로 둔다.
async function showReasons() {
  const { kind, tone } = state;
  const choices = placeChoices(kind);
  const key = reasonsKey();
  const isCurrent = () => key === reasonsKey();
  $("reason-error").hidden = true;
  markResultSaved();
  if ($("place-list").children.length === 0) return;

  if (!foundReasons.has(key)) {
    writeReasons(() => "추천 이유 쓰는 중…", true);
    try {
      foundReasons.set(key, (await askServer("/api/reasons", { ...choices, tone })).reasons);
    } catch {
      if (!isCurrent()) return; // 기다리는 동안 다른 종류나 말투를 골랐거나, 이어서 진행했다.
      writeReasons(() => "");
      $("reason-error").hidden = false;
      return;
    }
  }
  if (isCurrent()) writeReasons((id) => foundReasons.get(key)[id] ?? "이 장소는 추천 이유를 못 받았어.");
}

async function showPlaces() {
  const { kind } = state;
  const near = `${withStation(arrivedStation())} 근처`;
  const choices = placeChoices(kind);
  const key = placesKey();
  drawPlaces([]);
  if (!foundPlaces.has(key)) showNotice(`${near} ${kind} 찾는 중이야…`, "조금만 기다려 줘!");

  let found;
  try {
    if (!foundPlaces.has(key)) foundPlaces.set(key, await askServer("/api/places", choices));
    found = foundPlaces.get(key);
  } catch {
    if (key === placesKey()) showNotice("장소 정보를 불러오지 못했어.", "잠시 뒤 다시 시도해 줘. 도착한 역은 그대로야.", "retry");
    return;
  }
  if (key !== placesKey()) return; // 기다리는 동안 다른 종류를 골랐거나, 이어서 진행했다.
  if (found.far_famous && !farChoices.has(kind)) {
    showNotice("앗, 1km 안에는 유명한 데가 없네!", "대신 2km 안에 제일 유명한 곳이 있어. 추천해 줄까?", "far-choices");
  } else if (found.places.length === 0) {
    showNotice(`${near} 1km 안에는 맞는 ${kind} 정보가 없어.`, "다른 종류를 골라 봐. 도착한 역은 그대로야.");
  } else {
    showNotice();
    drawPlaces(found.places);
    showMap(found);
    showReasons();
  }
}

// ---------- 지도 ----------

let mapReady; // 카카오맵을 불러오는 중이거나 다 불러왔으면 그 약속(Promise)
let map;
let mapMarks = [];

// 지도를 처음 쓸 때 한 번만 카카오맵을 불러온다. 실패하면 다음에 다시 시도한다.
function loadMap() {
  mapReady ??= (async () => {
    const response = await fetch("/api/map-key");
    if (!response.ok) throw new Error(`지도 키 실패: ${response.status}`);
    const { key } = await response.json();
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false`;
      script.onload = resolve;
      script.onerror = () => reject(new Error("카카오맵을 불러오지 못함"));
      document.head.append(script);
    });
    await new Promise((resolve) => { kakao.maps.load(resolve); });
  })().catch((error) => {
    mapReady = undefined;
    throw error;
  });
  return mapReady;
}

function makeMapNumber(place, i) {
  const button = makeElement("button", place.top ? "map-number is-top" : "map-number", i + 1);
  button.type = "button";
  button.title = place.name;
  button.setAttribute("aria-label", `${i + 1}번 ${place.name}, 목록에서 보기`);
  button.addEventListener("click", () => {
    $("place-list").children[i].scrollIntoView({ block: "center", behavior: "smooth" });
  });
  return button;
}

// 도착역과 추천 장소를 지도에 표시한다. 지도가 안 되어도 장소 목록은 그대로 둔다.
async function showMap({ places, center }) {
  const key = placesKey();
  try {
    await loadMap();
    if (key !== placesKey() || $("result-side").hidden) return; // 기다리는 동안 다른 종류를 골랐거나, 이어서 진행했다.
    $("map").hidden = false;
    $("map-error").hidden = true;

    const spot = ({ lat, lon }) => new kakao.maps.LatLng(lat, lon);
    map ??= new kakao.maps.Map($("map"), { center: spot(center), level: 5 });
    map.relayout(); // 숨겨 두었다가 다시 보이면 크기를 새로 재야 한다.

    for (const mark of mapMarks) mark.setMap(null);
    const station = makeElement("div", "map-station", withStation(arrivedStation()));
    mapMarks = [
      new kakao.maps.CustomOverlay({ map, position: spot(center), content: station, yAnchor: 1.3, zIndex: 1 }),
      // 앞 번호가 뒤 번호에 가려지지 않게 위에 둔다.
      ...places.map((place, i) => new kakao.maps.CustomOverlay({
        map, position: spot(place), content: makeMapNumber(place, i), zIndex: 10 - i, clickable: true,
      })),
    ];

    const bounds = new kakao.maps.LatLngBounds();
    for (const point of [center, ...places]) bounds.extend(spot(point));
    map.setBounds(bounds, 36, 36, 36, 36);
    if (map.getLevel() < 3) map.setLevel(3); // 너무 가까우면 어디인지 알기 어렵다.
  } catch (error) {
    console.warn(error);
    $("map").hidden = true;
    $("map-error").hidden = false;
  }
}

// ---------- 결과 복사 ----------

function resultText() {
  const { places } = foundPlaces.get(placesKey());
  const reasons = foundReasons.get(reasonsKey()) ?? {};
  const lines = places.map((place, i) => [
    `${i + 1}. ${place.name} (${place.category}, 역에서 ${distanceText(place.distance)})`,
    reasons[place.id],
    place.address,
  ].filter(Boolean).join("\n"));
  return [
    `🎲 ${$("result-path").textContent}, ${$("result-title").textContent}`,
    `${state.kind} 추천`,
    ...lines,
    `역굴러가유~ ${location.origin}`,
  ].join("\n\n");
}

async function copyResult() {
  try {
    await navigator.clipboard.writeText(resultText());
    showToast("복사했어! 단톡방에 붙여넣어 봐.");
  } catch {
    showToast("복사하지 못했어. 브라우저에서 복사를 허용했는지 확인해 줘.");
  }
}

// ---------- 로그인, 저장, 찜 ----------

let isLoggedIn = false;
let savedResults = [];
let savedPlaces = new Map(); // 장소 id → 찜한 장소
const savedHere = new Map(); // 몇 번째 굴리기인지와 결과의 조건 → 저장한 결과의 id

const resultKey = () => JSON.stringify([state.turn, reasonsKey()]);

function markResultSaved() {
  const isSaved = savedHere.has(resultKey());
  $("save").disabled = isSaved;
  $("save").textContent = isSaved ? "저장했어" : "결과 저장";
}

function markHearts() {
  for (const heart of document.querySelectorAll(".heart")) {
    heart.setAttribute("aria-pressed", String(savedPlaces.has(heart.dataset.id)));
  }
}

function onUserChange(user) {
  isLoggedIn = Boolean(user);
  $("login").textContent = isLoggedIn ? "로그아웃" : "로그인";
  savedResults = [];
  savedPlaces = new Map();
  savedHere.clear();
  showLeave(false);
  markResultSaved();
  markHearts();
  if (isLoggedIn) loadSaved();
  else drawSaved();
}

// 로그인되어 있는지 본다. 아니면 구글 로그인 창을 열고, 로그인했는지 돌려준다.
async function ensureLogin() {
  if (isLoggedIn) return true;
  try {
    return await login();
  } catch (error) {
    showToast(error.message);
    return false;
  }
}

async function toggleLogin() {
  if (!isLoggedIn) {
    if (await ensureLogin()) showToast("로그인했어!");
    return;
  }
  try {
    await logout();
    showToast("로그아웃했어.");
  } catch {
    showToast("로그아웃하지 못했어. 다시 눌러 줘.");
  }
}

// 탈퇴하기를 누르면 바로 지우지 않고, 무엇이 지워지는지 먼저 보여 준다.
function showLeave(isOpen) {
  $("leave-check").hidden = !isOpen;
  $("leave-open").setAttribute("aria-expanded", String(isOpen));
}

function leaveService() {
  return whileBusy($("leave"), async () => {
    try {
      if (await leave()) showToast("탈퇴했어. 저장한 내용도 모두 지웠어.");
    } catch (error) {
      showToast(error.message);
      if (!isLoggedIn) return;
      // 서버에서는 이미 지워졌을 수 있어서, 화면에 있던 것을 비우고 다시 불러온다.
      savedResults = [];
      savedPlaces = new Map();
      savedHere.clear();
      markResultSaved();
      loadSaved();
    }
  });
}

// 버튼을 누른 일이 끝날 때까지 다시 못 누르게 한다.
async function whileBusy(button, work) {
  if (button.getAttribute("aria-busy") === "true") return;
  button.setAttribute("aria-busy", "true");
  try {
    await work();
  } finally {
    button.removeAttribute("aria-busy");
  }
}

// 저장 공간을 다 썼으면 그렇다고 알려 주고, 아니면 usual을 보여 준다.
function showSavingProblem(error, usual) {
  showToast(error instanceof FullError ? error.message : usual);
}

// 서버에 보낼 장소. 추천 이유를 함께 넣는다.
function placeToSave(place, reason = "") {
  const { id, name, address, category, lat, lon, distance, top = false } = place;
  return { id, name, address, category, lat, lon, distance, top, reason };
}

function saveThisResult() {
  return whileBusy($("save"), async () => {
    if (document.querySelector("#place-list .is-waiting")) {
      showToast("추천 이유를 쓰는 중이야. 조금만 기다려 줘.");
      return;
    }
    // 로그인하는 동안 화면이 바뀔 수 있어서, 저장할 것을 먼저 정해 둔다.
    const key = resultKey();
    const reasons = foundReasons.get(reasonsKey()) ?? {};
    const { places } = foundPlaces.get(placesKey());
    const result = {
      line: state.line, start: state.start, direction: state.direction, rolled: state.rolled,
      station: arrivedStation(), kind: state.kind, tone: state.tone,
      places: places.map((place) => placeToSave(place, reasons[place.id])),
    };
    if (!await ensureLogin()) return;
    try {
      const { id, saved_at } = await saveResult(result);
      savedResults.unshift({ ...result, id, saved_at });
      savedHere.set(key, id);
      markResultSaved();
      drawSavedResults();
      showToast("결과를 저장했어!");
    } catch (error) {
      console.warn(error);
      showSavingProblem(error, "저장하지 못했어. 잠시 뒤 다시 시도해 줘.");
    }
  });
}

function makeHeart(place) {
  const button = makeElement("button", "heart", "");
  button.type = "button";
  button.dataset.id = place.id;
  button.setAttribute("aria-label", `${place.name} 찜`);
  button.setAttribute("aria-pressed", String(savedPlaces.has(place.id)));
  button.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5 4.2 12.9a4.9 4.9 0 0 1 7-6.9l.8.8.8-.8a4.9 4.9 0 0 1 7 6.9z"/></svg>';
  const station = place.station ?? arrivedStation();
  button.addEventListener("click", () => whileBusy(button, async () => {
    const reason = place.reason ?? foundReasons.get(reasonsKey())?.[place.id];
    const wasLoggedIn = isLoggedIn;
    if (!await ensureLogin()) return;
    // 방금 로그인했으면 전에 찜한 곳을 지우지 않고 찜하기만 한다.
    const remove = wasLoggedIn && savedPlaces.has(place.id);
    try {
      if (remove) {
        await deleteSaved("places", place.id);
        savedPlaces.delete(place.id);
      } else {
        const item = { ...placeToSave(place, reason), station };
        const { saved_at } = await savePlace(item);
        savedPlaces = new Map([[place.id, { ...item, saved_at }], ...savedPlaces]);
      }
      markHearts();
      drawSavedPlaces();
      showToast(remove ? "찜을 지웠어." : "찜했어!");
    } catch (error) {
      console.warn(error);
      showSavingProblem(error, remove ? "찜을 지우지 못했어. 다시 눌러 줘." : "찜하지 못했어. 다시 눌러 줘.");
    }
  }));
  return button;
}

function makeSavedResult(result) {
  const item = document.createElement("li");
  const info = makeElement("div", "saved-result", "");
  const date = new Date(result.saved_at).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
  const details = document.createElement("details");
  const list = makeElement("ol", "place-list", "");
  list.append(...result.places.map((place, i) => makePlace({ ...place, line: result.line, station: result.station }, i)));
  details.append(makeElement("summary", "", `추천 장소 ${result.places.length}곳 보기`), list);
  info.append(
    makeElement("h2", "", `${withStation(result.station)} ${result.kind}`),
    makeElement("p", "", `${result.line}호선 ${withStation(result.start)}에서 ${result.direction} 방면으로 ${result.rolled}칸 · ${date}`),
  );

  const remove = makeElement("button", "delete", "삭제");
  remove.type = "button";
  remove.setAttribute("aria-label", `${withStation(result.station)} ${result.kind} 결과 삭제`);
  remove.addEventListener("click", () => whileBusy(remove, async () => {
    if (!window.confirm("이 결과를 삭제할까? 되돌릴 수 없어.")) return;
    try {
      await deleteSaved("results", result.id);
      savedResults = savedResults.filter(({ id }) => id !== result.id);
      for (const [key, id] of savedHere) if (id === result.id) savedHere.delete(key);
      markResultSaved();
      drawSavedResults();
      showToast("삭제했어.");
    } catch (error) {
      console.warn(error);
      showSavingProblem(error, "삭제하지 못했어. 다시 눌러 줘.");
    }
  }));
  item.append(info, remove, details);
  return item;
}

// problem은 "loading"(불러오는 중), "failed"(실패), "full"(저장 공간을 다 씀) 중 하나다. 문제가 없으면 목록을 보여 준다.
function drawSaved(problem = "") {
  const notices = {
    login: ["로그인하면 저장한 결과를 볼 수 있어.", "구글 로그인 정보(이름, 이메일)와 저장한 내용은 구글 Firebase에 보관돼. AI에는 보내지 않아."],
    loading: ["저장한 결과를 불러오는 중이야…", "조금만 기다려 줘!"],
    failed: ["저장한 결과를 불러오지 못했어.", "저장한 건 그대로 있어. 잠시 뒤 다시 시도해 줘."],
    full: ["오늘 저장 공간을 너무 많이 써서 잠깐 멈췄어.", "저장한 건 그대로 있어. 내일 다시 와 줘."],
  };
  const notice = isLoggedIn ? problem : "login";
  const [title, text] = notices[notice] ?? ["", ""];
  $("saved-notice").hidden = !notice;
  $("saved-notice-title").textContent = title;
  $("saved-notice-text").textContent = text;
  $("saved-login").hidden = notice !== "login";
  $("saved-privacy").hidden = notice !== "login";
  $("saved-retry").hidden = notice !== "failed";
  $("saved-lists").hidden = Boolean(notice);
  drawSavedResults();
  drawSavedPlaces();
}

function drawSavedResults() {
  $("saved-results").replaceChildren(...savedResults.map(makeSavedResult));
  $("results-empty").hidden = savedResults.length > 0;
}

function drawSavedPlaces() {
  const places = [...savedPlaces.values()];
  $("saved-places").replaceChildren(...places.map(makePlace));
  $("places-empty").hidden = places.length > 0;
}

async function loadSaved() {
  drawSaved("loading");
  try {
    const { results, places } = await readSaved();
    // 기다리는 동안 새로 저장하거나 찜한 것을 잃지 않게 합친다.
    const newResults = savedResults.filter(({ id }) => !results.some((result) => result.id === id));
    const newPlaces = [...savedPlaces].filter(([id]) => !places.some((place) => place.id === id));
    savedResults = [...newResults, ...results];
    savedPlaces = new Map([...newPlaces, ...places.map((place) => [place.id, place])]);
    markHearts();
    drawSaved();
  } catch (error) {
    console.warn(error);
    drawSaved(error instanceof FullError ? "full" : "failed");
  }
}

function openSaved() {
  if (!$("saved").hidden) return;
  history.pushState({ view: "saved" }, "");
  showView("saved");
  $("saved-title").focus({ preventScroll: true });
}

// ---------- 잠깐 보이는 안내 ----------

let toastTimer;

function showToast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  // 긴 글은 다 읽을 수 있게 더 오래 보여 준다.
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, Math.max(3500, message.length * 120));
}

setUp();
setUpCube();
chooseLine(state.line);
drawSaved();
prepareLogin(onUserChange);
