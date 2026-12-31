// ---------- 노선 정보 ----------

// 노선 번호: [바탕색, 글자색]
const LINE_COLORS = {
  1: ["#0052a4", "#ffffff"],
  2: ["#00a84d", "#ffffff"],
  3: ["#ef7c1c", "#111111"],
  4: ["#00a5de", "#111111"],
  5: ["#996cac", "#ffffff"],
  6: ["#cd7c2f", "#111111"],
  7: ["#747f00", "#ffffff"],
  8: ["#e6186c", "#ffffff"],
  9: ["#bdb092", "#111111"],
};

// 지금은 2호선의 동그란 구간만 넣었다. 다른 노선과 갈림길은 다음 단계에서 추가한다.
const LINE_2 = [
  "시청", "을지로입구", "을지로3가", "을지로4가", "동대문역사문화공원", "신당", "상왕십리", "왕십리",
  "한양대", "뚝섬", "성수", "건대입구", "구의", "강변", "잠실나루", "잠실", "잠실새내", "종합운동장",
  "삼성", "선릉", "역삼", "강남", "교대", "서초", "방배", "사당", "낙성대", "서울대입구", "봉천", "신림",
  "신대방", "구로디지털단지", "대림", "신도림", "문래", "영등포구청", "당산", "합정", "홍대입구", "신촌",
  "이대", "아현", "충정로",
];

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

// 사용자가 고른 값. direction은 1이면 목록의 다음 역, -1이면 이전 역 쪽이다.
// phase는 "ready"(굴리기 전), "rolling"(굴러가는 중), "arrived"(도착) 순서로 바뀐다.
// rolled는 나온 숫자, position은 지금까지 이동한 칸 수다.
const state = {
  line: 2, start: "강남", direction: -1, kind: "볼거리", tone: "신난 친구",
  phase: "ready", rolled: 0, position: 0,
};

const $ = (id) => document.getElementById(id);

// ---------- 이동 계산 ----------

// 출발역에서 한 칸씩 이동하며 지나는 역 이름을 돌려준다. 2호선은 끝이 없어 계속 돈다.
function stationsAhead(direction, count) {
  const from = LINE_2.indexOf(state.start);
  const total = LINE_2.length;
  return Array.from({ length: count }, (_, i) => LINE_2[(from + direction * (i + 1) + total) % total]);
}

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

function setUp() {
  const lineButtons = Object.entries(LINE_COLORS).map(([number, [background, color]]) => {
    const button = makeButton(number, Number(number) === state.line, () => {
      if (Number(number) !== 2) showToast(`${number}호선은 준비 중이야. 지금은 2호선만 굴릴 수 있어.`);
    });
    button.setAttribute("aria-label", `${number}호선`);
    button.style.background = background;
    button.style.color = color;
    return button;
  });
  $("lines").replaceChildren(...lineButtons);

  $("start").replaceChildren(...LINE_2.map((name) => new Option(name, name)));
  $("start").value = state.start;
  $("start").addEventListener("change", (event) => {
    state.start = event.target.value;
    render();
  });

  makeChoices("directions", [["", -1], ["", 1]], "direction");
  makeChoices("kinds", KINDS.map((name) => [name, name]), "kind");
  makeChoices("tones", TONES.map((name) => [name, name]), "tone");
  $("roll").addEventListener("click", roll);

  document.querySelectorAll("[data-soon]").forEach((button) => {
    button.addEventListener("click", () => showToast(button.dataset.soon));
  });
}

function renderStops() {
  const names = [state.start, ...stationsAhead(state.direction, 6)];
  const items = names.map((name, i) => {
    const item = document.createElement("li");
    const number = document.createElement("span");
    const label = document.createElement("span");
    number.className = "stop-number";
    number.textContent = i === 0 ? "" : i;
    label.className = "stop-name";
    label.textContent = i === 0 ? `${name} 출발` : name;
    item.append(number, label);
    if (i === 0) item.className = "is-start";
    if (i > 0 && i === state.position && state.phase === "rolling") item.className = "is-passing";
    if (i > 0 && i === state.rolled && state.phase === "arrived") {
      const badge = document.createElement("span");
      badge.className = "here-badge";
      badge.textContent = "도착";
      item.className = "is-here";
      item.append(badge);
    }
    return item;
  });
  $("stops").replaceChildren(...items);
}

function render() {
  const locked = state.phase !== "ready";
  const arrived = state.phase === "arrived";

  for (const button of $("directions").children) {
    button.textContent = `${stationsAhead(Number(button.dataset.value), 1)[0]} 방면`;
  }
  markChoices("directions", state.direction);
  markChoices("kinds", state.kind);
  markChoices("tones", state.tone);

  // 무르기 없음: 굴린 뒤에는 노선, 출발역, 방향을 바꿀 수 없다.
  $("start").disabled = locked;
  for (const button of [...$("lines").children, ...$("directions").children]) button.disabled = locked;
  $("roll").disabled = locked;

  $("route").style.setProperty("--line-color", LINE_COLORS[state.line][0]);
  $("route-title").textContent = arrived ? "여기로 가자!" : "지금 굴리면 이 중 한 역으로 가";
  renderStops();

  $("before-roll").hidden = arrived;
  $("after-roll").hidden = !arrived;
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

// 노선도에서 한 칸씩 이동한다. 휴대폰처럼 노선도가 아래에 있으면 그쪽을 먼저 보여 준다.
async function playMove(number) {
  const box = $("route").getBoundingClientRect();
  const outOfView = box.top > window.innerHeight * .5;
  if (outOfView) {
    $("route").scrollIntoView({ behavior: "smooth", block: "start" });
    await wait(500);
  }
  for (let i = 1; i <= number; i += 1) {
    state.position = i;
    render();
    await wait(STEP_TIME);
  }
  return outOfView;
}

async function roll() {
  if (state.phase !== "ready") return;
  const number = 1 + Math.floor(Math.random() * 6);
  const arrived = stationsAhead(state.direction, 6)[number - 1];
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let scrolled = false;

  state.phase = "rolling";
  state.rolled = number;
  render();

  // 움직임을 줄이도록 설정한 사람에게는 결과만 바로 보여 준다.
  if (!reduceMotion) {
    await playRoll(number);
    scrolled = await playMove(number);
  }

  state.phase = "arrived";
  state.position = number;
  $("pips").replaceChildren(...makePips(number, 4.6));
  $("arrived-text").textContent = `${number}칸 이동, ${withStation(arrived)} 도착!`;
  render();

  if (scrolled) await wait(1200); // 노선도에서 도착역을 잠깐 본 뒤 버튼이 있는 곳으로 돌아간다.
  $("arrived-text").focus({ preventScroll: true }); // 화면을 읽어 주는 프로그램이 결과를 읽게 한다.
  $("after-roll").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest" });
}

// ---------- 잠깐 보이는 안내 ----------

let toastTimer;

function showToast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
}

setUp();
setUpCube();
render();
