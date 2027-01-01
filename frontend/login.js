// 구글 로그인과, 로그인한 사람의 저장·찜을 우리 서버(/api/saved)에 부탁하는 일을 맡는다.
// 화면은 script.js가 그린다.

const FIREBASE = "https://www.gstatic.com/firebasejs/13.5.1";

let ready; // Firebase를 불러오는 중이거나 다 불러왔으면 그 약속(Promise)
let onUserChange = () => {};

// Firebase를 불러온다. 실패하면 다음에 다시 시도한다.
function loadFirebase() {
  ready ??= (async () => {
    const [{ initializeApp }, auth, response] = await Promise.all([
      import(`${FIREBASE}/firebase-app.js`),
      import(`${FIREBASE}/firebase-auth.js`),
      fetch("/api/login-settings"),
    ]);
    if (!response.ok) throw new Error(`로그인 설정 실패: ${response.status}`);
    const current = auth.getAuth(initializeApp(await response.json()));
    current.languageCode = "ko";
    auth.onAuthStateChanged(current, (user) => onUserChange(user));
    // 로그인 창에 필요한 구글 파일도 미리 불러온다. 컴퓨터에서는 Firebase가 버튼을 누른 뒤에야 불러오는데,
    // 누르고 5초쯤 지나면 브라우저가 창을 막는다. Firebase에 공개된 방법이 없어서 안쪽 기능을 쓴다.
    // 버전이 바뀌어 이 기능이 없어져도 로그인은 전처럼 된다.
    current._popupRedirectResolver?._initialize?.(current).catch((error) => console.warn(error));
    return { ...auth, current };
  })().catch((error) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

// 로그인 버튼을 누르기 전에 미리 불러온다. 누른 뒤에 불러오면 브라우저가 로그인 창을 막을 수 있다.
// 로그인 상태가 바뀔 때마다 onChange(로그인한 사람 또는 null)를 부른다.
export function prepareLogin(onChange) {
  onUserChange = onChange;
  loadFirebase().catch((error) => console.warn(error));
}

const QUIET_CODES = ["auth/popup-closed-by-user", "auth/cancelled-popup-request"];

// 로그인 창이 막혔을 때의 안내. 누른 지 오래되어 막힌 것이면 그사이 준비가 끝나서, 다시 누르면 열린다.
// 누르자마자 막혔으면 광고 차단 프로그램이나 브라우저 설정이 막은 것이다.
function blockedMessage() {
  return navigator.userActivation?.isActive === false
    ? "준비하느라 조금 늦었어. 이제 됐으니 한 번 더 눌러 줘."
    : "로그인 창이 막혔어. 광고 차단 프로그램을 쓰고 있으면 이 사이트에서는 끄고, 아니면 브라우저에서 팝업을 허용해 줘.";
}

// 구글 로그인 창을 연다. 로그인하면 true, 사용자가 창을 닫으면 false다.
export async function login() {
  if (/KAKAOTALK|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent)) {
    throw new Error("앱 안에서는 구글 로그인이 안 돼. 크롬이나 사파리로 열어 줘.");
  }
  try {
    const { signInWithPopup, GoogleAuthProvider, current } = await loadFirebase();
    await signInWithPopup(current, new GoogleAuthProvider());
    return true;
  } catch (error) {
    if (QUIET_CODES.includes(error.code)) return false;
    console.warn(error);
    throw new Error(error.code === "auth/popup-blocked"
      ? blockedMessage()
      : "로그인하지 못했어. 잠시 뒤 다시 시도해 줘.");
  }
}

export async function logout() {
  const { signOut, current } = await loadFirebase();
  await signOut(current);
}

// 탈퇴: 구글로 본인인지 한 번 더 확인하고, 저장한 것을 모두 지운 다음 로그인 계정을 지운다.
// 탈퇴하면 true, 사용자가 확인 창을 닫으면 false다.
export async function leave() {
  let isDataDeleted = false;
  try {
    const { reauthenticateWithPopup, deleteUser, GoogleAuthProvider, current } = await loadFirebase();
    await reauthenticateWithPopup(current.currentUser, new GoogleAuthProvider());
    await askSaved("DELETE");
    isDataDeleted = true;
    await deleteUser(current.currentUser);
    return true;
  } catch (error) {
    if (QUIET_CODES.includes(error.code)) return false;
    console.warn(error);
    if (error.code === "auth/popup-blocked") throw new Error(blockedMessage());
    if (error.code === "auth/user-mismatch") throw new Error("지금 로그인한 계정과 다른 계정이야. 같은 계정을 골라 줘.");
    if (error instanceof FullError) throw error;
    throw new Error(isDataDeleted
      ? "저장한 내용은 지웠는데 로그인 계정을 못 지웠어. 한 번 더 눌러 줘."
      : "탈퇴하지 못했어. 잠시 뒤 다시 시도해 줘.");
  }
}

// 무료로 쓸 수 있는 저장 공간을 다 썼을 때. 한 사람 탓이 아닐 수 있어서 누가 많이 썼다고는 하지 않는다.
export class FullError extends Error {
  message = "오늘 저장 공간을 너무 많이 써서 잠깐 멈췄어. 내일 다시 해 줘.";
}

async function askSaved(method, path = "", item = undefined) {
  const { current } = await loadFirebase();
  if (!current.currentUser) throw new Error("로그인이 끝났어. 다시 로그인해 줘.");
  const headers = { Authorization: `Bearer ${await current.currentUser.getIdToken()}` };
  if (item) headers["Content-Type"] = "application/json";
  const response = await fetch(`/api/saved${path}`, { method, headers, body: item && JSON.stringify(item) });
  if (response.status === 507) throw new FullError();
  if (!response.ok) throw new Error(`/api/saved${path} 실패: ${response.status}`);
  return response.json();
}

export const readSaved = () => askSaved("GET");
export const saveResult = (result) => askSaved("POST", "/results", result);
export const savePlace = (place) => askSaved("POST", "/places", place);
export const deleteSaved = (group, id) => askSaved("DELETE", `/${group}/${encodeURIComponent(id)}`);
