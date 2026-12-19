import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getDatabase, ref, set, update, remove, push, onValue, get, query, orderByValue, endAt, onDisconnect
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { firebaseConfig, RETENTION_DAYS } from "./firebase-config.js";

const TEMPLATES = {
  ssc:  { label: "Start / Stop / Continue", cols: ["Start", "Stop", "Continue"] },
  glad: { label: "Mad / Sad / Glad", cols: ["Mad", "Sad", "Glad"] },
  wwi:  { label: "Went well / To improve / Ideas", cols: ["Went well", "To improve", "Ideas"] },
  fourl: { label: "4Ls (Liked / Learned / Lacked / Longed for)", cols: ["Liked", "Learned", "Lacked", "Longed for"] }
};

// check-in scales: five steps each, from the left end of the half pie to the right end
const SCALES = {
  mood:     { label: "Mood",     steps: [["😫", "Awful"], ["😟", "Low"], ["😐", "So-so"], ["🙂", "Good"], ["🤩", "Great"]] },
  weather:  { label: "Weather",  steps: [["⛈️", "Stormy"], ["🌧️", "Rainy"], ["☁️", "Cloudy"], ["🌤️", "Mostly sunny"], ["☀️", "Sunny"]] },
  energy:   { label: "Energy",   steps: [["😴", "Empty"], ["🥱", "Tired"], ["😐", "OK"], ["😃", "Lively"], ["😎", "Charged"]] },
  workload: { label: "Workload", steps: [["😌", "Light"], ["🙂", "Easy"], ["😐", "Balanced"], ["😓", "Heavy"], ["🤯", "Too much"]] }
};
const GAUGE = { cx: 200, cy: 205, r: 195 };
// drawn area, larger than the pie so that the icons sit outside it and the names get the whole pie
const VIEW = { x: -20, y: -30, w: 440, h: 250 };
const leftPct = (x) => ((x - VIEW.x) / VIEW.w) * 100;
const topPct = (y) => ((y - VIEW.y) / VIEW.h) * 100;

// a point of the half pie is stored as x, y in viewBox units; only its angle gives the value (1 to 5)
function gaugeValue(p) {
  return 1 + 4 * (1 - Math.atan2(Math.max(0, GAUGE.cy - p.y), p.x - GAUGE.cx) / Math.PI);
}
function clampToGauge(x, y) {
  let dx = x - GAUGE.cx, dy = Math.min(0, y - GAUGE.cy);
  const d = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, GAUGE.r / d);
  return { x: Math.round(GAUGE.cx + dx * k), y: Math.round(GAUGE.cy + dy * k) };
}
function gaugeSvg(steps) {
  const at = (deg, r) => `${(GAUGE.cx - r * Math.cos(deg * Math.PI / 180)).toFixed(1)} ${(GAUGE.cy - r * Math.sin(deg * Math.PI / 180)).toFixed(1)}`;
  return `<svg viewBox="${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}" aria-hidden="true">${steps.map(([icon, label], i) => {
    const [x, y] = at(i * 36 + 18, GAUGE.r + 18).split(" ");
    return `<g><title>${label}</title><path class="slice s${i + 1}" d="M ${GAUGE.cx} ${GAUGE.cy} L ${at(i * 36, GAUGE.r)} A ${GAUGE.r} ${GAUGE.r} 0 0 1 ${at((i + 1) * 36, GAUGE.r)} Z"/>
      <text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="middle">${icon}</text></g>`;
  }).join("")}</svg>`;
}
// with many people names would cover each other: move them for display only, mostly along the
// radius (distance does not count), at worst with a small turn; the stored point is unchanged
function declutter() {
  document.querySelectorAll(".gauge").forEach((gauge) => {
    const k = gauge.getBoundingClientRect().width / VIEW.w;
    if (!k) return;
    const taken = [];
    gauge.querySelectorAll(".chip").forEach((chip) => {
      const x = Number(chip.dataset.x), y = Number(chip.dataset.y);
      const angle = Math.atan2(Math.max(0, GAUGE.cy - y), x - GAUGE.cx);
      const radius = Math.hypot(x - GAUGE.cx, y - GAUGE.cy);
      const w = chip.offsetWidth / k + 1, h = chip.offsetHeight / k + 1;
      let spot = { x, y };
      search: for (const turn of [0, 0.06, -0.06, 0.12, -0.12, 0.18, -0.18]) {
        for (let i = 0; i <= 24; i++) {
          const r = radius + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * h * 0.8;
          const a = angle + turn;
          const p = { x: GAUGE.cx + Math.cos(a) * r, y: GAUGE.cy - Math.sin(a) * r };
          if (r < 20 || r > GAUGE.r || p.y > GAUGE.cy) continue;
          if (taken.every((t) => Math.abs(t.x - p.x) >= (t.w + w) / 2 || Math.abs(t.y - p.y) >= (t.h + h) / 2)) { spot = p; break search; }
        }
      }
      taken.push({ ...spot, w, h });
      chip.style.left = `${leftPct(spot.x)}%`;
      chip.style.top = `${topPct(spot.y)}%`;
    });
  });
}
window.addEventListener("resize", declutter);
const scalesOf = (meta) => String(meta.scales || "mood").split(",").filter((k) => SCALES[k]);
function checkinStats(data, key) {
  const values = Object.values(data || {}).filter((v) => v[key]).map((v) => gaugeValue(v[key]));
  return values.length ? { n: values.length, average: (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1) } : null;
}

const PHASES = [
  { key: "mood",    label: "1. Check-in", help: "How are you today? Put your name anywhere on the half pie, also between two slices: drag it there, or click the spot." },
  { key: "write",   label: "2. Write",   help: "Write your cards. Other people's cards stay hidden until the facilitator moves on." },
  { key: "share",   label: "3. Share",   help: "Each person reads out their cards and explains them. The facilitator picks who is reading: their cards light up on every screen." },
  { key: "group",   label: "4. Group",   help: "Drag a card onto another one to group similar topics. Use Ungroup, or drag a card to a column background, to take it out." },
  { key: "vote",    label: "5. Vote",    help: "Spread your votes across groups or put several on the same one." },
  { key: "results", label: "6. Results", help: "Every topic and its votes, most voted first. Then the discussion takes them one at a time, in this order." },
  // the key stays "discuss" so that boards already in this phase keep working
  { key: "discuss", label: "7. Plan actions", help: "One topic at a time, most voted first: decide what we will do about it and write it down as action items. The facilitator moves to the next topic." },
  { key: "recap",   label: "8. Recap",   help: "All action items, topic by topic." }
];

// shown under each column title while writing, for people new to retrospectives
const COLUMN_HELP = {
  "Start": "Something we don't do yet and should.",
  "Stop": "Something that gets in the way and we should drop. Talk about the habit, not the person.",
  "Continue": "Something that works and we want to keep.",
  "Mad": "What frustrated you. Describe what happened, not who did it.",
  "Sad": "What disappointed you, or what you missed.",
  "Glad": "What made you happy or helped you.",
  "Went well": "What worked: a habit, some help you got, a result. Small things count.",
  "To improve": "What slowed you down or made work harder. Describe the problem, not the person.",
  "Ideas": "Something we could try, even small. It doesn't need to be fully worked out.",
  "Liked": "What you enjoyed or found useful.",
  "Learned": "Something new you found out, about the work or about us.",
  "Lacked": "What was missing: information, tools, time, support.",
  "Longed for": "What you wish we had."
};

const DEFAULT_VOTES = 3, DEFAULT_MINUTES = 7, DEFAULT_TEMPLATE = "wwi";
const $app = document.getElementById("app");

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

let db, uid = null, boardId = null, unsub = null, state = null;
// boardId is the database key; linkPath is what the URL shows: "b/<id>", or "p/<id>" for a
// board with a password, whose key can only be derived from the id and the password together
let linkPath = null;
const boardKeys = {};

const toHex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
async function passwordKey(id, password) {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(`retro-board:${id}`), iterations: 200000 }, material, 128);
  return `p${toHex(bits)}`;
}
function savedKey(id) {
  try { return boardKeys[id] || localStorage.getItem(`retro.key.${id}`); } catch (_) { return boardKeys[id]; }
}
function saveKey(id, key) {
  boardKeys[id] = key;
  try { localStorage.setItem(`retro.key.${id}`, key); } catch (_) { /* storage unavailable */ }
}
function forgetKey(id) {
  delete boardKeys[id];
  try { localStorage.removeItem(`retro.key.${id}`); } catch (_) { /* storage unavailable */ }
}
let myName = (() => { try { return localStorage.getItem("retro.name") || ""; } catch (_) { return ""; } })();
const MAX_NAME = 40;

function saveName(name) {
  myName = name.trim().slice(0, MAX_NAME);
  try { localStorage.setItem("retro.name", myName); } catch (_) { /* storage unavailable */ }
}
const drafts = {};
// local view state, reset when another board is opened
let editing = null;      // id of your own card being edited in the Write phase
let authorFilter = null; // uid whose cards are highlighted in the Group phase

// presence: everyone who opens a board is listed under people/<uid>, and shown offline when they leave
let announced = null; // board where this device is marked online
const presenceRef = (id) => ref(db, `boards/${id}/people/${uid}`);
async function announce() {
  if (!boardId || !myName || !uid) return;
  const r = presenceRef(boardId);
  announced = boardId;
  try {
    await update(r, { name: myName, online: true, seen: Date.now() });
    // only once the entry exists: the rules check it has a name, and a bare { online: false } has none
    await onDisconnect(r).update({ online: false });
  } catch (e) { console.warn("Presence not saved:", e.message); }
}
// closing the tab: say so at once instead of waiting for the server to notice
window.addEventListener("pagehide", () => {
  if (announced) update(presenceRef(announced), { online: false }).catch(() => {});
});
function leave(gone = false) {
  if (!announced) return;
  const r = presenceRef(announced);
  announced = null;
  onDisconnect(r).cancel().catch(() => {});
  // a deleted board must not get a people entry back
  if (!gone) update(r, { online: false }).catch(() => {});
}
let clockOffset = 0; // server time minus this device's time, so everyone sees the same countdown

const secondsLeft = (end) => Math.ceil((end - (Date.now() + clockOffset)) / 1000);
function timerText(end) {
  const s = secondsLeft(end);
  return s > 0 ? `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} left` : "⏱ Time's up";
}
// only the timer is redrawn, so typing is not interrupted
setInterval(() => {
  const el = $app.querySelector("[data-timer]");
  if (!el) return;
  el.textContent = timerText(Number(el.dataset.timer));
  el.classList.toggle("expired", secondsLeft(Number(el.dataset.timer)) <= 0);
}, 500);

// buttons are never disabled: when an action is not possible we say why
function notify(text) {
  document.querySelector(".toast")?.remove();
  const el = Object.assign(document.createElement("div"), { className: "toast", textContent: text });
  el.setAttribute("role", "status");
  document.body.append(el);
  setTimeout(() => el.remove(), 3000);
}

// the facilitator's download: action items first, then topics by votes
function exportMarkdown() {
  const cards = Object.entries(state.cards || {}).map(([id, c]) => ({ id, ...c }));
  const ids = new Set(cards.map((c) => c.id));
  const isChild = (c) => c.group && ids.has(c.group);
  const members = (r) => [r, ...cards.filter((c) => c.group === r.id)];
  const points = (r) => members(r).reduce((s, c) => s + Object.values(state.votes?.[c.id] || {}).reduce((a, v) => a + Number(v), 0), 0);
  const line = (t) => String(t).replace(/\s*\n\s*/g, " ");
  const titleOf = (r) => members(r).map((c) => state.meta.titles?.[c.id]).find(Boolean);
  const actions = Object.values(state.actions || {}).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const out = [`# ${line(state.meta.name)}`, "", new Date(state.meta.createdAt).toLocaleDateString("en-GB"), "", "## Action items", ""];
  const stats = scalesOf(state.meta).map((key) => [SCALES[key].label, checkinStats(state.checkin, key)]).filter(([, st]) => st);
  if (stats.length) out.splice(3, 0, "", "## Check-in", "", ...stats.map(([label, st]) => `- ${label}: ${st.average} out of 5 (${st.n} ${st.n === 1 ? "answer" : "answers"})`));
  const topicOf = (a) => cards.filter((c) => !isChild(c)).find((r) => members(r).some((c) => c.id === a.topic));
  const actionLine = (a) => `- [ ] ${line(a.text)}${topicOf(a) ? ` (topic: ${line(titleOf(topicOf(a)) || topicOf(a).text)})` : ""}`;
  out.push(...(actions.length ? actions.map(actionLine) : ["None."]), "", "## Topics by votes");
  cards.filter((c) => !isChild(c)).sort((a, b) => points(b) - points(a)).forEach((r, i) => {
    out.push("", `### ${i + 1}. ${titleOf(r) ? `${line(titleOf(r))}, ` : ""}${points(r)} ${points(r) === 1 ? "vote" : "votes"}`, "",
      ...members(r).map((c) => `- [${c.col}] ${line(c.text)} (${line(c.author || "Anonymous")})`));
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([out.join("\n") + "\n"], { type: "text/markdown" }));
  a.download = `${state.meta.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "retro"}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// theme: follows the system until the person picks one
const systemDark = matchMedia("(prefers-color-scheme: dark)");
let theme = (() => { try { return localStorage.getItem("retro.theme"); } catch (_) { return null; } })();
const themeBtn = Object.assign(document.createElement("button"), { className: "ghost small themebtn", type: "button" });
function applyTheme() {
  const dark = theme ? theme === "dark" : systemDark.matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  themeBtn.textContent = dark ? "☀ Light" : "☾ Dark";
}
themeBtn.addEventListener("click", () => {
  theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  try { localStorage.setItem("retro.theme", theme); } catch (_) { /* storage unavailable */ }
  applyTheme();
});
systemDark.addEventListener("change", applyTheme);
applyTheme();
document.body.append(themeBtn);

/* ---------- startup ---------- */

async function init() {
  if (!firebaseConfig.apiKey) {
    $app.innerHTML = `<div class="err"><b>Firebase is not configured.</b><br>
      Fill in <code>firebase-config.js</code> (see README) and reload.</div>`;
    return;
  }
  try {
    const app = initializeApp(firebaseConfig);
    db = getDatabase(app);
    const cred = await signInAnonymously(getAuth(app));
    uid = cred.user.uid;
  } catch (e) {
    $app.innerHTML = `<div class="err"><b>Could not connect.</b><br>${esc(e.message)}<br><br>
      Check that Anonymous sign-in is enabled in Firebase, and that your network allows
      <code>*.firebaseio.com</code> and <code>*.googleapis.com</code>.</div>`;
    return;
  }
  onValue(ref(db, ".info/serverTimeOffset"), (snap) => { clockOffset = snap.val() || 0; });
  // after a dropped connection the server has marked us offline: say we are back
  onValue(ref(db, ".info/connected"), (snap) => { if (snap.val() && announced) announce(); });
  cleanupExpired().catch(() => {});
  window.addEventListener("hashchange", route);
  route();
}

// Anyone opening the app deletes boards older than RETENTION_DAYS.
async function cleanupExpired() {
  // the rules only allow listing expired boards; the extra hour absorbs a fast local clock
  const cutoff = Date.now() - RETENTION_DAYS * 86400000 - 3600000;
  const snap = await get(query(ref(db, "index"), orderByValue(), endAt(cutoff)));
  const ids = [];
  snap.forEach((c) => { ids.push(c.key); });
  for (const id of ids) {
    try {
      await remove(ref(db, `boards/${id}`));
      await remove(ref(db, `index/${id}`));
    } catch (_) { /* ignore */ }
  }
}

function route() {
  if (unsub) { unsub(); unsub = null; }
  leave();
  state = null;
  editing = null;
  authorFilter = null;
  const m = location.hash.match(/^#\/([bp])\/([A-Za-z0-9_-]+)$/);
  if (!m) { boardId = null; renderHome(); return; }
  const [, kind, id] = m;
  linkPath = `${kind}/${id}`;
  boardId = kind === "p" ? savedKey(id) : id;
  if (!boardId) { renderPassword(id); return; }
  $app.innerHTML = `<p class="loading">Loading board…</p>`;
  unsub = onValue(ref(db, `boards/${boardId}`), (snap) => {
    const v = snap.val();
    if (!v || !v.meta) {
      leave(true);
      if (kind === "p") { forgetKey(id); renderPassword(id, "Wrong password, or the board was deleted or has expired."); return; }
      $app.innerHTML = `<div class="err">Board not found, or it has expired.<br><br><a href="#/">Back to start</a></div>`;
      return;
    }
    state = v;
    renderBoard();
  }, (err) => {
    $app.innerHTML = `<div class="err">Cannot read this board: ${esc(err.message)}</div>`;
  });
}

function renderPassword(id, error = "") {
  $app.innerHTML = `
    <div class="home">
      <h1>Retro Board</h1>
      <form id="unlock">
        <label for="pw">Board password</label>
        <input id="pw" type="password" maxlength="100" required autocomplete="off">
        ${error ? `<div class="err">${esc(error)}</div>` : ""}
        <div class="row"><button type="submit" class="accent">Open board</button></div>
      </form>
    </div>`;
  $app.querySelector("#unlock").addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = $app.querySelector("#pw").value.trim();
    if (!password) return;
    saveKey(id, await passwordKey(id, password));
    route();
  });
}

/* ---------- home ---------- */

function recentBoards() {
  try { return JSON.parse(localStorage.getItem("retro.recent") || "[]"); } catch (_) { return []; }
}
function rememberBoard(id, name) {
  try {
    const list = recentBoards().filter((b) => b.id !== id);
    list.unshift({ id, name });
    localStorage.setItem("retro.recent", JSON.stringify(list.slice(0, 30)));
  } catch (_) { /* storage unavailable */ }
}

const boardKey = (path) => {
  const [kind, id] = path.split("/");
  return kind === "p" ? savedKey(id) : id;
};
const recentPath = (b) => (b.id.includes("/") ? b.id : `b/${b.id}`);
function dropRecent(ids) {
  try { localStorage.setItem("retro.recent", JSON.stringify(recentBoards().filter((b) => !ids.includes(b.id)))); } catch (_) { /* storage unavailable */ }
  $app.querySelectorAll(".recentrow").forEach((row) => { if (ids.includes(row.dataset.id)) row.remove(); });
  const box = $app.querySelector(".recent");
  if (box && !box.querySelector(".recentrow")) box.remove();
}

// Drop from the recent list the boards that no longer exist, and offer "Delete" next to those
// created on this device. An entry that cannot be checked (no saved key, or offline) stays.
async function checkRecent() {
  const gone = [];
  await Promise.all(recentBoards().map(async (b) => {
    const key = boardKey(recentPath(b));
    if (!key) return;
    let meta;
    try {
      meta = await get(ref(db, `boards/${key}/meta`));
    } catch (_) { return; }
    if (!meta.exists()) { gone.push(b.id); return; }
    if (meta.val()?.facilitator !== uid) return;
    const row = [...$app.querySelectorAll(".recentrow")].find((r) => r.dataset.id === b.id);
    if (!row || row.querySelector("button")) return;
    row.insertAdjacentHTML("beforeend", `<button type="button" class="danger">Delete</button>`);
    row.querySelector("button").addEventListener("click", async () => {
      if (!confirm(`Delete "${b.name}" for everyone?`)) return;
      if (announced === key) leave(true);
      try {
        await remove(ref(db, `boards/${key}`));
      } catch (err) {
        notify(`Could not delete the board: ${err.message}`);
        return;
      }
      await remove(ref(db, `index/${key}`)).catch(() => {});
      dropRecent([b.id]);
    });
  }));
  if (gone.length) dropRecent(gone);
}

function renderHome() {
  const recent = recentBoards();
  $app.innerHTML = `
    <div class="home">
      <h1>Retro Board</h1>
      <form id="create">
        <label for="name">Board name</label>
        <input id="name" maxlength="80" placeholder="Sprint 42 retro" required>
        <label for="tpl">Format</label>
        <select id="tpl">
          ${Object.entries(TEMPLATES).map(([k, t]) => `<option value="${k}" ${k === DEFAULT_TEMPLATE ? "selected" : ""}>${esc(t.label)}</option>`).join("")}
        </select>
        <label for="minutes">Writing time (minutes)</label>
        <input id="minutes" type="number" min="1" max="60" value="${DEFAULT_MINUTES}" required>
        <label for="maxvotes">Votes per person</label>
        <input id="maxvotes" type="number" min="1" max="20" value="${DEFAULT_VOTES}" required>
        <label for="password">Password (optional, at least 6 characters)</label>
        <input id="password" type="text" maxlength="100" autocomplete="off" placeholder="Share it separately from the link">
        <label>Check-in scales</label>
        <div class="checks">${Object.entries(SCALES).map(([k, sc]) => `<label><input type="checkbox" name="scale" value="${k}" ${k === "mood" ? "checked" : ""}> ${sc.label}</label>`).join("")}</div>
        <div class="row"><button type="submit" class="accent">Create board</button></div>
      </form>
      ${recent.length ? `<div class="recent"><b>Recent on this device</b>
        ${recent.map((b) => `<div class="recentrow" data-id="${esc(b.id)}"><a href="#/${esc(recentPath(b))}">${esc(b.name)}</a></div>`).join("")}</div>` : ""}
      <p class="note">Boards are deleted automatically after ${RETENTION_DAYS} days.</p>
    </div>`;
  checkRecent();
  $app.querySelector("#create").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $app.querySelector("#name").value.trim();
    const template = $app.querySelector("#tpl").value;
    if (!name) return;
    const minutes = Number($app.querySelector("#minutes").value);
    const votes = Number($app.querySelector("#maxvotes").value);
    const scales = [...$app.querySelectorAll("input[name=scale]:checked")].map((el) => el.value).join(",");
    if (!scales) { notify("Pick at least one check-in scale."); return; }
    const password = $app.querySelector("#password").value.trim();
    if (password && password.length < 6) { notify("Use at least 6 characters for the password."); return; }
    const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const path = `${password ? "p" : "b"}/${id}`;
    const createdAt = Date.now();
    const btn = e.target.querySelector("button[type=submit]");
    const form = e.target;
    if (form.dataset.busy) return;
    form.dataset.busy = "1";
    form.querySelector(".err")?.remove();
    btn.textContent = "Creating…";
    try {
      const key = password ? await passwordKey(id, password) : id;
      if (password) saveKey(id, key);
      await set(ref(db, `boards/${key}/meta`), { name, template, minutes, votes, scales, phase: "mood", facilitator: uid, createdAt });
      await set(ref(db, `index/${key}`), createdAt);
    } catch (err) {
      delete form.dataset.busy;
      btn.textContent = "Create board";
      const hint = /permission/i.test(err.message)
        ? "The database refused the write. Check that the rules in database.rules.json are published in the Firebase console."
        : "Check your connection and try again.";
      form.insertAdjacentHTML("beforeend",
        `<div class="err"><b>Could not create the board.</b><br>${esc(err.message)}<br>${hint}</div>`);
      return;
    }
    rememberBoard(path, name);
    location.hash = `#/${path}`;
  });
}

/* ---------- board ---------- */

function renderBoard() {
  if (!myName) {
    // live updates must not wipe what is being typed in the name field
    if ($app.querySelector("#setname")) return;
    $app.innerHTML = `
      <div class="home">
        <h1>${esc(state.meta.name)}</h1>
        <form id="setname">
          <label for="myname">Your name (shown on your cards)</label>
          <input id="myname" maxlength="${MAX_NAME}" placeholder="e.g. Valentina" required autocomplete="name">
          <div class="row"><button type="submit">Join board</button></div>
        </form>
      </div>`;
    $app.querySelector("#myname").focus();
    return;
  }
  if (announced !== boardId) announce();
  const m = state.meta;
  const isFac = m.facilitator === uid;
  const phaseIdx = Math.max(0, PHASES.findIndex((p) => p.key === m.phase));
  const phase = PHASES[phaseIdx];
  const cols = (TEMPLATES[m.template] || TEMPLATES.ssc).cols;
  rememberBoard(linkPath, m.name);

  const cards = Object.entries(state.cards || {}).map(([id, c]) => ({ id, ...c }));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const votes = state.votes || {};
  // grouping only applies from the group phase onwards
  const grouped = phase.key !== "write" && phase.key !== "share";
  const rootOf = (c) => (grouped && c.group && byId.has(c.group) && !byId.get(c.group).group) ? c.group : null;
  const roots = cards.filter((c) => !rootOf(c));
  const childrenOf = (rid) => cards.filter((c) => rootOf(c) === rid);
  // a person can put several points on the same group; sum over members keeps points cast before a regroup
  const maxVotes = m.votes || DEFAULT_VOTES;
  const membersOf = (r) => [r, ...childrenOf(r.id)];
  const points = (r) => membersOf(r).reduce((s, c) => s + Object.values(votes[c.id] || {}).reduce((a, v) => a + Number(v), 0), 0);
  const myPoints = (r) => membersOf(r).reduce((s, c) => s + Number(votes[c.id]?.[uid] || 0), 0);
  const used = roots.reduce((s, r) => s + myPoints(r), 0);

  const colClass = (col) => `c${Math.max(0, cols.indexOf(col))}`;

  // group names live under meta, so only the facilitator writes them; any member's name survives a regroup
  const titleOf = (r) => membersOf(r).map((c) => m.titles?.[c.id]).find(Boolean) || "";
  const titleHtml = (r) => {
    const title = titleOf(r);
    const button = isFac ? `<button class="ghost small" data-act="name-topic" data-id="${r.id}">${title ? "✎" : "✎ Name"}</button>` : "";
    return title || button ? `<div class="gtitle"><b>${esc(title)}</b>${button}</div>` : "";
  };

  if (phase.key !== "write" || !byId.has(editing)) editing = null;
  // whose cards are lit up: in Share the facilitator's pick, for everyone; in Group each viewer's own filter
  const highlight = phase.key === "share" ? (m.speaker || null) : phase.key === "group" ? authorFilter : null;

  // extra: controls shown next to the author (the group's votes, on its first card)
  const cardHtml = (c, extra = "") => {
    const mine = c.uid === uid;
    if (phase.key === "write" && !mine) {
      return `<div class="card hidden" data-id="${c.id}">•••</div>`;
    }
    if (editing === c.id) {
      const key = `__edit:${c.id}`;
      if (drafts[key] === undefined) drafts[key] = c.text;
      return `<div class="card ${colClass(c.col)} mine" data-id="${c.id}"><form class="editcard" data-id="${c.id}">
        <textarea maxlength="500" data-draft="${key}" aria-label="Edit card"></textarea>
        <div class="meta"><span class="author">Ctrl+Enter saves, Esc cancels</span><span class="btns">
          <button type="button" class="ghost small" data-act="cancel-edit">Cancel</button>
          <button type="submit" class="small">Save</button></span></div></form></div>`;
    }
    // the author is shown once cards are revealed (from the group phase on)
    const who = phase.key === "write" ? "<span></span>" : `<span class="author">${esc(c.author || "Anonymous")}</span>`;
    let right = extra;
    if (phase.key === "write" && mine) {
      right = `<span class="btns"><button class="ghost small" data-act="edit-card" data-id="${c.id}">Edit</button>
        <button class="ghost small" data-act="del-card" data-id="${c.id}">Delete</button></span>`;
    } else if (phase.key === "group" && (mine || isFac) && (c.group || childrenOf(c.id).length)) {
      right = `<button class="ghost small" data-act="ungroup" data-id="${c.id}">Ungroup</button>`;
    }
    // the name and the buttons float at the top right, so a short card takes a single line
    const meta = (right || phase.key !== "write") ? `<div class="meta">${who}${right}</div>` : "";
    const drag = phase.key === "group" ? ` draggable="true"` : "";
    const focus = highlight ? (c.uid === highlight ? "picked" : "dim") : "";
    return `<div class="card ${colClass(c.col)} ${mine ? "mine" : ""} ${focus}" data-id="${c.id}"${drag}>${meta}${esc(c.text)}</div>`;
  };

  const colHtml = (name) => {
    const list = roots.filter((c) => c.col === name).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const body = list.map((r) => {
      const kids = childrenOf(r.id);
      const mine = myPoints(r);
      const vote = phase.key === "vote" ? `<span class="groupvote" title="Your votes on this ${kids.length ? "group" : "card"}">
        <button class="votebtn small" data-act="vote" data-delta="-1" data-id="${r.id}" aria-label="Remove a vote">−</button>
        <b class="${mine ? "mine" : ""}" aria-label="${mine} of your votes">${mine}</b>
        <button class="votebtn small ${mine ? "on" : ""}" data-act="vote" data-delta="1" data-id="${r.id}" aria-label="Add a vote">+</button></span>` : "";
      // votes belong to the group: a group of several cards gets a header with its name and the votes;
      // a card on its own is a group of one, so its votes sit on the card
      const head = phase.key === "group" && kids.length ? titleHtml(r)
        : phase.key === "vote" && kids.length ? `<div class="gtitle votehead"><b>${esc(titleOf(r) || `Group of ${kids.length + 1} cards`)}</b>${vote}</div>` : "";
      return `<div class="group ${kids.length ? "multi" : ""}">${head}<div class="stack">${cardHtml(r, kids.length ? "" : vote)}${kids.map((k) => cardHtml(k)).join("")}</div></div>`;
    }).join("");
    const form = phase.key === "write" ? `
      <form data-col="${esc(name)}" class="addcard">
        <textarea maxlength="500" placeholder="Write a card…" data-draft="${esc(name)}"></textarea>
        <button type="submit">Add</button>
      </form>` : "";
    return `<section class="col ${colClass(name)}" data-col="${esc(name)}"><h3>${esc(name)}</h3>${phase.key === "write" ? `<p class="colhelp">${esc(COLUMN_HELP[name] || "")}</p>` : ""}${form}<div class="cards">${body}</div></section>`;
  };

  // discussion shows one group at a time instead of the board; the recap is a phase of its own
  const topicIdx = Math.max(0, Math.min(m.topic || 0, roots.length - 1));
  const recap = phase.key === "recap";
  const topics = [...roots].sort((a, b) => points(b) - points(a) || (a.createdAt || 0) - (b.createdAt || 0));
  const topicHtml = () => {
    if (recap) {
      return `<section class="topic"><div class="topichead"><b>Recap</b><span class="author">${topics.length} topics</span></div>
        ${checkinSummary ? `<div>${checkinSummary}</div>` : ""}</section>`;
    }
    if (!topics.length) return `<section class="topic"><p class="note">No topics to discuss.</p></section>`;
    const t = topicIdx;
    const items = [topics[t], ...childrenOf(topics[t].id)].map((c) => `<div class="card ${colClass(c.col)}">${esc(c.text)}<div class="meta"><span class="author">${esc(c.author || "Anonymous")}</span><span class="author">${esc(c.col)}</span></div></div>`);
    const nav = isFac ? `<div class="topicnav">
      ${t > 0 ? `<button class="ghost" data-act="topic" data-to="${t - 1}">◀ Previous topic</button>` : "<span></span>"}
      ${t < topics.length - 1 ? `<button data-act="topic" data-to="${t + 1}">Next topic ▶</button>` : ""}</div>` : "";
    return `<section class="topic">
      <div class="topichead"><b>Topic ${t + 1} of ${topics.length}</b><span class="total">${points(topics[t])} ▲</span></div>
      ${titleHtml(topics[t])}<div class="stack">${items.join("")}</div>${nav}</section>`;
  };

  const people = Object.entries(state.checkin || {}).map(([id, v]) => ({ id, ...v }));
  const checkinSummary = scalesOf(m).map((key) => {
    const st = checkinStats(state.checkin, key);
    return st ? `${SCALES[key].label}: ${st.average} out of 5 (${st.n})` : "";
  }).filter(Boolean).join(" · ");
  const checkinHtml = () => `<div class="gauges">${scalesOf(m).map((key) => {
    const scale = SCALES[key];
    const chips = people.filter((x) => x[key]).map((x) => `<span class="chip ${x.id === uid ? "me" : ""}" ${x.id === uid ? `draggable="true"` : ""} title="${esc(x.name)}" data-x="${Number(x[key].x)}" data-y="${Number(x[key].y)}"
      style="left:${leftPct(x[key].x).toFixed(2)}%;top:${topPct(x[key].y).toFixed(2)}%">${esc(x.name)}</span>`).join("");
    const placed = people.some((x) => x.id === uid && x[key]);
    return `<section class="gaugebox"><h3>${scale.label}</h3>
      <div class="tray">${placed ? "" : `<span class="chip me" draggable="true">${esc(myName)}</span> ← drag your name onto the pie`}</div>
      <div class="gauge" data-scale="${key}" tabindex="0" role="slider" aria-label="${scale.label}: left and right arrows move your name" aria-valuemin="1" aria-valuemax="5">${gaugeSvg(scale.steps)}${chips}</div>
      <div class="ends"><span>${scale.steps[0][1]}</span><span>${scale.steps[4][1]}</span></div></section>`;
  }).join("")}</div>`;

  const actions = Object.entries(state.actions || {}).map(([id, a]) => ({ id, ...a }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  // an action belongs to a topic if it was written on any card of that group
  const actionsOf = (r) => { const ids = new Set(membersOf(r).map((c) => c.id)); return actions.filter((a) => ids.has(a.topic)); };
  // editable while discussing a topic, read-only in the recap
  const actionList = (list, editable) => `<ul>${list.map((a) => `<li>${esc(a.text)}${editable ? `
    <button class="ghost small" data-act="edit-action" data-id="${a.id}" aria-label="Edit action item">✎</button>
    <button class="ghost small" data-act="del-action" data-id="${a.id}" aria-label="Delete action item">×</button>` : ""}</li>`).join("")}</ul>`;
  const actionsPanel = () => {
    if (recap) {
      const sections = topics.map((r, i) => ({ title: `Topic ${i + 1}: ${titleOf(r) || r.text}`, list: actionsOf(r) }));
      const placed = new Set(sections.flatMap((x) => x.list.map((a) => a.id)));
      sections.push({ title: "Other", list: actions.filter((a) => !placed.has(a.id)) });
      return `<h3>All action items (${actions.length})</h3>${sections.filter((x) => x.list.length)
        .map((x) => `<h4>${esc(x.title)}</h4>${actionList(x.list, false)}`).join("") || `<p class="note">No action items.</p>`}`;
    }
    const topic = topics[topicIdx];
    if (!topic) return "";
    return `<h3>Action items for this topic</h3>
      <form class="add" id="addaction" data-topic="${topic.id}">
        <input maxlength="300" placeholder="Write an action item (no names needed)…" data-draft="__action:${topic.id}">
        <button type="submit">Add</button>
      </form>${actionList(actionsOf(topic), true)}`;
  };
  // vote reveal: all topics on one screen, ranked, before discussing them one by one
  const resultsHtml = () => {
    if (!topics.length) return `<section class="topic"><p class="note">No topics.</p></section>`;
    const top = Math.max(1, points(topics[0]));
    const rows = topics.map((r, i) => {
      const n = points(r);
      const rank = topics.findIndex((t) => points(t) === n) + 1; // ties share a rank
      const members = membersOf(r);
      const title = titleOf(r) || (members.length > 1 ? "" : r.text);
      const pills = (title === r.text ? [] : members).map((c) =>
        `<span class="pill ${colClass(c.col)}">${esc(c.text)} <span class="author">${esc(c.author || "Anonymous")}</span></span>`).join("");
      const tag = isFac ? "button" : "div";
      return `<${tag} class="result ${n ? "" : "novotes"}" ${isFac ? `data-act="discuss-from" data-to="${i}" title="Start the discussion from this topic"` : ""}>
        <span class="rank">${rank}</span>
        <span class="rbody">
          <span class="rhead"><b>${esc(title || `Group of ${members.length} cards`)}</b>${title === r.text ? ` <span class="author">${esc(r.author || "Anonymous")} · ${esc(r.col)}</span>` : ""}</span>
          ${pills ? `<span class="pills">${pills}</span>` : ""}
        </span>
        <span class="rvotes"><span class="bar"><span style="width:${(n / top * 100).toFixed(1)}%"></span></span><b>${n}</b></span>
      </${tag}>`;
    }).join("");
    const total = topics.reduce((sum, r) => sum + points(r), 0);
    return `<section class="results"><div class="topichead"><b>Results</b><span class="author">${topics.length} topics · ${total} votes${isFac ? " · click a topic to start the discussion from it" : ""}</span></div>${rows}</section>`;
  };

  const actionsHtml = phase.key === "discuss" || recap ? `<div class="actions-panel">${actionsPanel()}</div>` : "";

  // names come from the check-in and from the cards; the latest card wins, as it carries the current name
  const names = new Map();
  Object.entries(state.checkin || {}).forEach(([u, v]) => { if (v.name) names.set(u, v.name); });
  [...cards].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).forEach((c) => { if (c.uid && c.author) names.set(c.uid, c.author); });
  // people/<uid> holds the name each person uses now, and lists also who has not written anything yet
  const roster = state.people || {};
  Object.entries(roster).forEach(([u, v]) => { if (v?.name) names.set(u, v.name); });
  const nameOf = (u) => (u === uid ? myName : names.get(u)) || "Someone";
  const byName = (a, b) => nameOf(a).localeCompare(nameOf(b));

  // voting progress: how many votes each person has used, never where they went
  let progressHtml = "";
  if (phase.key === "vote") {
    const spent = new Map([...names.keys()].map((u) => [u, 0]));
    Object.values(votes).forEach((v) => Object.entries(v || {}).forEach(([u, n]) => spent.set(u, (spent.get(u) || 0) + Number(n))));
    const list = [...spent.keys()].sort(byName);
    const done = list.filter((u) => spent.get(u) >= maxVotes).length;
    progressHtml = `<div class="panelrow"><b>${done} of ${list.length} ${list.length === 1 ? "person has" : "people have"} used all their votes</b>
      <div class="chips">${list.map((u) => {
        const n = Math.min(spent.get(u), maxVotes);
        return `<span class="chip ${n >= maxVotes ? "done" : ""} ${u === uid ? "you" : ""}">${esc(nameOf(u))} ${n}/${maxVotes}${n >= maxVotes ? " ✓" : ""}</span>`;
      }).join("")}</div>
      <span class="author">Everyone sees how many votes each person has used, not where they went.</span></div>`;
  }

  // group phase: highlight one person's cards while they talk about them (each viewer picks their own)
  let filterHtml = "";
  if (phase.key === "group") {
    const count = new Map();
    cards.forEach((c) => count.set(c.uid, (count.get(c.uid) || 0) + 1));
    if (authorFilter && !count.has(authorFilter)) authorFilter = null;
    const authors = [...count.keys()].sort(byName);
    filterHtml = `<div class="panelrow"><b>Show cards of</b><div class="chips">
      <button class="chip ${authorFilter ? "" : "on"}" data-act="filter" aria-pressed="${!authorFilter}">Everyone</button>
      ${authors.map((u) => `<button class="chip ${authorFilter === u ? "on" : ""}" data-act="filter" data-uid="${esc(u)}" aria-pressed="${authorFilter === u}">${esc(nameOf(u))} (${count.get(u)})</button>`).join("")}
    </div></div>`;
  }

  // share phase: who is reading now, who has already read
  if (phase.key === "share") {
    const count = new Map();
    cards.forEach((c) => count.set(c.uid, (count.get(c.uid) || 0) + 1));
    const authors = [...count.keys()].sort(byName);
    const spoken = m.spoken || {};
    const next = authors.slice(authors.indexOf(m.speaker) + 1).concat(authors).find((u) => !spoken[u] && u !== m.speaker);
    const chip = (u) => {
      const label = `${esc(nameOf(u))} (${count.get(u)})${spoken[u] && u !== m.speaker ? " ✓" : ""}`;
      const cls = `chip ${m.speaker === u ? "on" : ""} ${spoken[u] && u !== m.speaker ? "spoken" : ""}`;
      return isFac ? `<button class="${cls}" data-act="speaker" data-uid="${esc(u)}" aria-pressed="${m.speaker === u}">${label}</button>` : `<span class="${cls}">${label}</span>`;
    };
    const done = authors.filter((u) => spoken[u] && u !== m.speaker).length;
    filterHtml = `<div class="panelrow"><b>${m.speaker ? `Reading now: ${esc(nameOf(m.speaker))}` : done ? "Nobody is reading" : "Who reads first?"}</b>
      <div class="chips">${isFac ? `<button class="chip ${m.speaker ? "" : "on"}" data-act="speaker" aria-pressed="${!m.speaker}">Everyone</button>` : ""}${authors.map(chip).join("")}</div>
      ${isFac ? `<button class="small" data-act="speaker" ${next ? `data-uid="${esc(next)}">Next: ${esc(nameOf(next))} ▶` : `>Done ✓`}</button>` : ""}
      <span class="author">${done} of ${authors.length} have shared</span></div>`;
  }

  // who is on the board: online people first, then those who have left
  const present = Object.keys(roster).sort((a, b) => Number(!!roster[b].online) - Number(!!roster[a].online) || byName(a, b));
  const online = present.filter((u) => roster[u].online).length;
  const initials = (n) => n.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] || "").join("").toUpperCase() || "?";
  const presenceHtml = present.length ? `<div class="people" aria-label="People on this board">
    ${present.map((u) => `<span class="avatar ${roster[u].online ? "online" : ""} ${u === uid ? "you" : ""} ${u === m.facilitator ? "fac" : ""}"
      title="${esc(nameOf(u))}${u === m.facilitator ? " (facilitator)" : ""}${roster[u].online ? "" : " (left)"}">${esc(initials(nameOf(u)))}</span>`).join("")}
    <span class="author">${online} online${present.length > online ? ` · ${present.length - online} left` : ""}</span></div>` : "";

  let timerHtml = "";
  if (phase.key === "write" && m.minutes) {
    if (m.writeEndsAt) {
      const end = Number(m.writeEndsAt);
      timerHtml = `<div class="timer ${secondsLeft(end) <= 0 ? "expired" : ""}" data-timer="${end}">${timerText(end)}</div>`;
    } else {
      timerHtml = `<div class="timer">${isFac
        ? `<button class="accent" data-act="start-timer">▶ Start timer (${Number(m.minutes)} min)</button>`
        : `Writing time: ${Number(m.minutes)} min. Waiting for the facilitator to start the timer.`}</div>`;
    }
  }

  // keep typed text and focus across live re-renders
  const active = document.activeElement;
  const activeDraft = active && active.dataset ? active.dataset.draft : null;
  const caret = activeDraft ? [active.selectionStart, active.selectionEnd] : null;

  $app.innerHTML = `
    <div class="wrap board">
      <div class="topbar">
        <div class="title"><h2>${esc(m.name)}</h2>${presenceHtml}</div>
        <div class="actions">
          <button class="ghost" data-act="rename" title="Change the name shown on your new cards">You: ${esc(myName)}</button>
          <button class="ghost" data-act="copy">Copy link</button>
          <button class="ghost" data-act="home">Home</button>
          ${isFac ? `${phaseIdx > 0 ? `<button class="ghost" data-act="back">◀ Back</button>` : ""}
            ${phaseIdx < PHASES.length - 1 ? `<button data-act="next">Next phase ▶</button>` : ""}
            ${recap ? `<button data-act="export">Export (.md)</button>` : ""}
            <button class="danger" data-act="delete-board">Delete board</button>` : ""}
        </div>
      </div>
      <div class="steps">${PHASES.map((p, i) => `<span class="step ${i < phaseIdx ? "done" : ""} ${i === phaseIdx ? "current" : ""}">${p.label}</span>`).join("")}</div>
      <div class="hint">${esc(phase.help)}${phase.key === "vote" ? ` Votes left: <b>${Math.max(0, maxVotes - used)}</b> of ${maxVotes}` : ""}</div>
      ${timerHtml}
      ${progressHtml}${filterHtml}
      ${phase.key === "mood" ? checkinHtml() : phase.key === "results" ? resultsHtml()
        // discussion: the topic on the left, its action items on the right
        : phase.key === "discuss" ? `<div class="discuss">${topicHtml()}${actionsHtml}</div>`
        : recap ? topicHtml() : `<div class="cols">${cols.map(colHtml).join("")}</div>`}
      ${phase.key === "discuss" ? "" : actionsHtml}
      <p class="note">${isFac ? "You are the facilitator of this board. " : ""}Cards show their author's name from the Share phase on. Votes stay anonymous: during voting you see how many each person has used, not where. Boards are deleted automatically after ${RETENTION_DAYS} days.</p>
    </div>`;

  declutter();
  $app.querySelectorAll("[data-draft]").forEach((el) => {
    if (drafts[el.dataset.draft]) el.value = drafts[el.dataset.draft];
    if (el.dataset.draft === activeDraft) {
      el.focus();
      try { el.setSelectionRange(...caret); } catch (_) { /* not supported */ }
    }
  });
}

/* ---------- events (delegated) ---------- */

$app.addEventListener("input", (e) => {
  if (e.target.dataset && e.target.dataset.draft) drafts[e.target.dataset.draft] = e.target.value;
});

$app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.classList.contains("addcard")) {
    const ta = f.querySelector("textarea");
    const text = ta.value.trim();
    if (!text) return;
    drafts[f.dataset.col] = "";
    ta.value = "";
    await push(ref(db, `boards/${boardId}/cards`), { col: f.dataset.col, text, uid, author: myName, createdAt: Date.now() });
  } else if (f.classList.contains("editcard")) {
    const id = f.dataset.id;
    const key = `__edit:${id}`;
    const text = f.querySelector("textarea").value.trim();
    if (!text) { notify("A card can't be empty. Use Delete to remove it."); return; }
    editing = null;
    delete drafts[key];
    if (state.cards?.[id] && text !== state.cards[id].text) await update(ref(db, `boards/${boardId}/cards/${id}`), { text });
    else renderBoard();
  } else if (f.id === "setname") {
    const name = f.querySelector("#myname").value.trim();
    if (!name) return;
    saveName(name);
    renderBoard();
  } else if (f.id === "addaction") {
    const inp = f.querySelector("input");
    const text = inp.value.trim();
    if (!text) return;
    drafts[inp.dataset.draft] = "";
    inp.value = "";
    await push(ref(db, `boards/${boardId}/actions`), { text, topic: f.dataset.topic, createdAt: Date.now() });
  }
});

$app.addEventListener("keydown", (e) => {
  // Ctrl/Cmd+Enter submits a card
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.tagName === "TEXTAREA") {
    e.target.form?.requestSubmit();
  }
  if (e.key === "Escape" && e.target.closest?.(".editcard")) cancelEdit();
});

$app.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn || !state) return;
  const id = btn.dataset.id;
  const base = `boards/${boardId}`;
  switch (btn.dataset.act) {
    case "copy":
      try { await navigator.clipboard.writeText(location.href); btn.textContent = "Copied ✓"; } catch (_) { prompt("Copy this link:", location.href); }
      break;
    case "home": location.hash = "#/"; break;
    case "rename": {
      const name = prompt("Your name (shown on the cards you write from now on):", myName);
      if (name && name.trim()) {
        saveName(name);
        if (state.checkin?.[uid]) await update(ref(db, `${base}/checkin/${uid}`), { name: myName });
        await update(ref(db, `${base}/people/${uid}`), { name: myName });
        renderBoard();
      }
      break;
    }
    case "next": case "back": {
      const i = PHASES.findIndex((p) => p.key === state.meta.phase);
      const j = btn.dataset.act === "next" ? i + 1 : i - 1;
      if (!PHASES[j]) break;
      const change = { phase: PHASES[j].key, writeEndsAt: null };
      // the discussion starts from the first topic; coming back from the recap keeps the last one
      if (change.phase === "discuss" && j > i) change.topic = 0;
      await update(ref(db, `${base}/meta`), change);
      break;
    }
    case "delete-board":
      if (confirm("Delete this board for everyone, right now?")) {
        const id = boardId;
        leave(true);
        try {
          await remove(ref(db, base));
        } catch (err) {
          notify(`Could not delete the board: ${err.message}`);
          break;
        }
        await remove(ref(db, `index/${id}`)).catch(() => {});
        location.hash = "#/";
      }
      break;
    case "edit-card": {
      editing = id;
      delete drafts[`__edit:${id}`];
      renderBoard();
      const ta = $app.querySelector(".editcard textarea");
      if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
      break;
    }
    case "cancel-edit": cancelEdit(); break;
    case "speaker": {
      // whoever was reading counts as done once the facilitator moves on
      const prev = state.meta.speaker;
      const change = { speaker: btn.dataset.uid || null };
      if (prev && prev !== change.speaker) change[`spoken/${prev}`] = true;
      await update(ref(db, `${base}/meta`), change);
      break;
    }
    case "filter":
      authorFilter = btn.dataset.uid || null;
      renderBoard();
      break;
    case "del-card": if (editing === id) cancelEdit(); await remove(ref(db, `${base}/cards/${id}`)); await remove(ref(db, `${base}/votes/${id}`)).catch(() => {}); break;
    case "name-topic": {
      // id is the group's first card
      const members = [id, ...Object.keys(state.cards || {}).filter((k) => state.cards[k].group === id)];
      const current = members.map((k) => state.meta.titles?.[k]).find(Boolean) || "";
      const answer = prompt("Name this topic (leave empty to remove the name):", current);
      if (answer === null) break;
      const names = Object.fromEntries(members.map((k) => [k, null]));
      if (answer.trim()) names[id] = answer.trim().slice(0, 80);
      await update(ref(db, `${base}/meta/titles`), names);
      break;
    }
    case "edit-action": {
      const text = prompt("Edit action item:", state.actions?.[id]?.text || "")?.trim().slice(0, 300);
      if (text && state.actions?.[id]) await update(ref(db, `${base}/actions/${id}`), { text });
      break;
    }
    case "del-action": await remove(ref(db, `${base}/actions/${id}`)); break;
    case "ungroup": {
      const all = state.cards || {};
      if (all[id]?.group) { await remove(ref(db, `${base}/cards/${id}/group`)); break; }
      // the group's first card leaves: the oldest of the others takes its place
      const rest = Object.keys(all).filter((k) => all[k].group === id)
        .sort((a, b) => (all[a].createdAt || 0) - (all[b].createdAt || 0));
      if (!rest.length) break;
      const [next, ...others] = rest;
      await update(ref(db, `${base}/cards`), Object.fromEntries([[`${next}/group`, null], ...others.map((k) => [`${k}/group`, next])]));
      // only the facilitator can write topic names, so only then can the name stay with the group
      const title = state.meta.titles?.[id];
      if (title && state.meta.facilitator === uid) await update(ref(db, `${base}/meta/titles`), { [id]: null, [next]: title });
      break;
    }
    case "discuss-from": await update(ref(db, `${base}/meta`), { phase: "discuss", topic: Number(btn.dataset.to), writeEndsAt: null }); break;
    case "topic": await update(ref(db, `${base}/meta`), { topic: Number(btn.dataset.to) }); break;
    case "export": exportMarkdown(); break;
    case "start-timer":
      await update(ref(db, `${base}/meta`), { writeEndsAt: Date.now() + clockOffset + state.meta.minutes * 60000 });
      break;
    case "vote": {
      // id is the group's first card; points may sit on any member if the board was regrouped
      const pts = (cid) => Number(state.votes?.[cid]?.[uid] || 0);
      if (Number(btn.dataset.delta) > 0) {
        const max = state.meta.votes || DEFAULT_VOTES;
        const spent = Object.values(state.votes || {}).reduce((s, v) => s + Number(v[uid] || 0), 0);
        if (spent >= max) { notify("No votes left. Remove one first."); break; }
        await set(ref(db, `${base}/votes/${id}/${uid}`), pts(id) + 1);
        break;
      }
      const cid = [id, ...Object.keys(state.cards || {}).filter((k) => state.cards[k].group === id)].find(pts);
      if (!cid) { notify("You have no vote on this group."); break; }
      const mine = ref(db, `${base}/votes/${cid}/${uid}`);
      if (pts(cid) > 1) await set(mine, pts(cid) - 1);
      else await remove(mine);
      break;
    }
  }
});

function cancelEdit() {
  if (editing) delete drafts[`__edit:${editing}`];
  editing = null;
  renderBoard();
}

/* check-in: drag your own name, click a spot, or use the arrow keys */

const place = (scale, p) => update(ref(db, `boards/${boardId}/checkin/${uid}`), { name: myName, [scale]: p });
function pointIn(gauge, e) {
  const box = gauge.getBoundingClientRect();
  return clampToGauge(VIEW.x + (e.clientX - box.left) / box.width * VIEW.w, VIEW.y + (e.clientY - box.top) / box.height * VIEW.h);
}
let draggingMe = false;
$app.addEventListener("dragstart", (e) => {
  if (!e.target.closest?.(".chip.me")) return;
  draggingMe = true;
  e.dataTransfer.setData("text/plain", "me");
});
$app.addEventListener("dragover", (e) => { if (draggingMe && e.target.closest(".gauge")) e.preventDefault(); });
$app.addEventListener("dragend", () => { draggingMe = false; });
$app.addEventListener("drop", async (e) => {
  const gauge = draggingMe && e.target.closest(".gauge");
  draggingMe = false;
  if (!gauge) return;
  e.preventDefault();
  await place(gauge.dataset.scale, pointIn(gauge, e));
});
$app.addEventListener("click", async (e) => {
  const gauge = e.target.closest(".gauge");
  if (gauge) await place(gauge.dataset.scale, pointIn(gauge, e));
});
$app.addEventListener("keydown", async (e) => {
  const step = { ArrowLeft: -0.25, ArrowRight: 0.25 }[e.key];
  if (!step || !e.target.classList?.contains("gauge")) return;
  e.preventDefault();
  const scale = e.target.dataset.scale;
  const current = state.checkin?.[uid]?.[scale];
  const value = Math.min(5, Math.max(1, (current ? gaugeValue(current) : 3) + step));
  const angle = Math.PI * (1 - (value - 1) / 4);
  await place(scale, clampToGauge(GAUGE.cx + Math.cos(angle) * GAUGE.r * 0.5, GAUGE.cy - Math.sin(angle) * GAUGE.r * 0.5));
  $app.querySelector(`.gauge[data-scale="${scale}"]`)?.focus();
});

/* drag & drop grouping */

let dragId = null;
$app.addEventListener("dragstart", (e) => {
  const c = e.target.closest && e.target.closest(".card[draggable]");
  if (!c) return;
  dragId = c.dataset.id;
  e.dataTransfer.setData("text/plain", dragId);
  e.dataTransfer.effectAllowed = "move";
});
$app.addEventListener("dragover", (e) => {
  if (!dragId) return;
  e.preventDefault();
  $app.querySelectorAll(".over, .dropzone").forEach((el) => el.classList.remove("over", "dropzone"));
  const card = e.target.closest(".card");
  if (card && card.dataset.id !== dragId) card.classList.add("over");
  else if (!card) { const col = e.target.closest(".col"); if (col) col.classList.add("dropzone"); }
});
$app.addEventListener("dragend", () => { dragId = null; $app.querySelectorAll(".over, .dropzone").forEach((el) => el.classList.remove("over", "dropzone")); });
$app.addEventListener("drop", async (e) => {
  if (!dragId || !state) return;
  e.preventDefault();
  const id = dragId; dragId = null;
  const base = `boards/${boardId}/cards`;
  const cards = state.cards || {};
  const targetEl = e.target.closest(".card");
  const dragged = cards[id];
  if (!dragged) return;
  if (targetEl) {
    const tid = targetEl.dataset.id;
    const target = cards[tid];
    if (!target || tid === id) return;
    const rootId = target.group && cards[target.group] ? target.group : tid;
    if (rootId === id) return;
    const upd = { [`${id}/group`]: rootId };
    // children of the dragged card follow it
    Object.entries(cards).forEach(([cid, c]) => { if (c.group === id) upd[`${cid}/group`] = rootId; });
    await update(ref(db, base), upd);
  } else if (e.target.closest(".col") && dragged.group) {
    await remove(ref(db, `${base}/${id}/group`));
  }
});

init();
