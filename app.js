import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getDatabase, ref, set, update, remove, push, onValue, get, query, orderByValue, endAt
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { firebaseConfig, RETENTION_DAYS } from "./firebase-config.js";

const TEMPLATES = {
  ssc:  { label: "Start / Stop / Continue", cols: ["Start", "Stop", "Continue"] },
  glad: { label: "Mad / Sad / Glad", cols: ["Mad", "Sad", "Glad"] },
  wwi:  { label: "Went well / To improve / Ideas", cols: ["Went well", "To improve", "Ideas"] },
  fourl: { label: "4Ls (Liked / Learned / Lacked / Longed for)", cols: ["Liked", "Learned", "Lacked", "Longed for"] }
};

const PHASES = [
  { key: "write",   label: "1. Write",   help: "Write your cards. Other people's cards stay hidden until the facilitator moves on." },
  { key: "group",   label: "2. Group",   help: "Drag a card onto another one to group similar topics. Drag a card out to a column background to ungroup." },
  { key: "vote",    label: "3. Vote",    help: "You have 3 votes. Vote for the groups that matter most to you (click again to remove)." },
  { key: "discuss", label: "4. Discuss", help: "One topic at a time, most voted first. The facilitator moves to the next one. Write down action items." }
];

const MAX_VOTES = 3;
const $app = document.getElementById("app");

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

let db, uid = null, boardId = null, unsub = null, state = null;
let myName = (() => { try { return localStorage.getItem("retro.name") || ""; } catch (_) { return ""; } })();
const MAX_NAME = 40;

function saveName(name) {
  myName = name.trim().slice(0, MAX_NAME);
  try { localStorage.setItem("retro.name", myName); } catch (_) { /* storage unavailable */ }
}
const drafts = {};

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
  cleanupExpired().catch(() => {});
  window.addEventListener("hashchange", route);
  route();
}

// Anyone opening the app deletes boards older than RETENTION_DAYS.
async function cleanupExpired() {
  const cutoff = Date.now() - RETENTION_DAYS * 86400000;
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
  state = null;
  const m = location.hash.match(/^#\/b\/([A-Za-z0-9_-]+)$/);
  if (!m) { boardId = null; renderHome(); return; }
  boardId = m[1];
  $app.innerHTML = `<p class="loading">Loading board…</p>`;
  unsub = onValue(ref(db, `boards/${boardId}`), (snap) => {
    const v = snap.val();
    if (!v || !v.meta) {
      $app.innerHTML = `<div class="err">Board not found, or it has expired.<br><br><a href="#/">Back to start</a></div>`;
      return;
    }
    state = v;
    renderBoard();
  }, (err) => {
    $app.innerHTML = `<div class="err">Cannot read this board: ${esc(err.message)}</div>`;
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
    localStorage.setItem("retro.recent", JSON.stringify(list.slice(0, 8)));
  } catch (_) { /* storage unavailable */ }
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
          ${Object.entries(TEMPLATES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join("")}
        </select>
        <div class="row"><button type="submit">Create board</button></div>
      </form>
      ${recent.length ? `<div class="recent"><b>Recent on this device</b>
        ${recent.map((b) => `<a href="#/b/${esc(b.id)}">${esc(b.name)}</a>`).join("")}</div>` : ""}
      <p class="note">Boards are deleted automatically after ${RETENTION_DAYS} days.</p>
    </div>`;
  $app.querySelector("#create").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $app.querySelector("#name").value.trim();
    const template = $app.querySelector("#tpl").value;
    if (!name) return;
    const bytes = crypto.getRandomValues(new Uint8Array(9));
    const id = Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 12);
    const createdAt = Date.now();
    const btn = e.target.querySelector("button[type=submit]");
    const form = e.target;
    form.querySelector(".err")?.remove();
    btn.disabled = true;
    try {
      await set(ref(db, `boards/${id}/meta`), { name, template, phase: "write", facilitator: uid, createdAt });
      await set(ref(db, `index/${id}`), createdAt);
    } catch (err) {
      btn.disabled = false;
      const hint = /permission/i.test(err.message)
        ? "The database refused the write. Check that the rules in database.rules.json are published in the Firebase console."
        : "Check your connection and try again.";
      form.insertAdjacentHTML("beforeend",
        `<div class="err"><b>Could not create the board.</b><br>${esc(err.message)}<br>${hint}</div>`);
      return;
    }
    rememberBoard(id, name);
    location.hash = `#/b/${id}`;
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
  const m = state.meta;
  const isFac = m.facilitator === uid;
  const phaseIdx = Math.max(0, PHASES.findIndex((p) => p.key === m.phase));
  const phase = PHASES[phaseIdx];
  const cols = (TEMPLATES[m.template] || TEMPLATES.ssc).cols;
  rememberBoard(boardId, m.name);

  const cards = Object.entries(state.cards || {}).map(([id, c]) => ({ id, ...c }));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const votes = state.votes || {};
  // grouping only applies from the group phase onwards
  const grouped = phase.key !== "write";
  const rootOf = (c) => (grouped && c.group && byId.has(c.group) && !byId.get(c.group).group) ? c.group : null;
  const roots = cards.filter((c) => !rootOf(c));
  const childrenOf = (rid) => cards.filter((c) => rootOf(c) === rid);
  // one vote per person per group; the union also keeps votes cast before a regroup
  const voters = (r) => new Set([r, ...childrenOf(r.id)].flatMap((c) => Object.keys(votes[c.id] || {})));
  const used = roots.filter((r) => voters(r).has(uid)).length;

  const cardHtml = (c) => {
    const mine = c.uid === uid;
    if (phase.key === "write" && !mine) {
      return `<div class="card hidden" data-id="${c.id}">•••</div>`;
    }
    // the author is shown once cards are revealed (from the group phase on)
    const who = phase.key === "write" ? "<span></span>" : `<span class="author">${esc(c.author || "Anonymous")}</span>`;
    let right = "";
    if (phase.key === "write" && mine) {
      right = `<button class="ghost small" data-act="del-card" data-id="${c.id}">Delete</button>`;
    } else if (phase.key === "group" && (mine || isFac) && c.group) {
      right = `<button class="ghost small" data-act="ungroup" data-id="${c.id}">Ungroup</button>`;
    }
    const meta = (right || phase.key !== "write") ? `<div class="meta">${who}${right}</div>` : "";
    const drag = phase.key === "group" ? ` draggable="true"` : "";
    return `<div class="card ${mine ? "mine" : ""}" data-id="${c.id}"${drag}>${esc(c.text)}${meta}</div>`;
  };

  const colHtml = (name) => {
    const list = roots.filter((c) => c.col === name).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const body = list.map((r) => {
      const kids = childrenOf(r.id);
      const on = voters(r).has(uid);
      const vote = phase.key === "vote" ? `<button class="votebtn small groupvote ${on ? "on" : ""}" data-act="vote" data-id="${r.id}"
        ${!on && used >= MAX_VOTES ? "disabled" : ""}>${on ? "Voted ✓" : "Vote"}</button>` : "";
      return `<div class="group ${kids.length ? "multi" : ""}"><div class="stack">${cardHtml(r)}${kids.map(cardHtml).join("")}</div>${vote}</div>`;
    }).join("");
    const form = phase.key === "write" ? `
      <form data-col="${esc(name)}" class="addcard">
        <textarea maxlength="500" placeholder="Write a card…" data-draft="${esc(name)}"></textarea>
        <button type="submit">Add</button>
      </form>` : "";
    return `<section class="col" data-col="${esc(name)}"><h3>${esc(name)}</h3>${form}${body}</section>`;
  };

  // discussion shows one group at a time instead of the board
  const topicHtml = () => {
    const topics = [...roots].sort((a, b) => voters(b).size - voters(a).size || (a.createdAt || 0) - (b.createdAt || 0));
    if (!topics.length) return `<p class="note">No cards to discuss.</p>`;
    const t = Math.min(Math.max(0, m.topic || 0), topics.length - 1);
    const items = [topics[t], ...childrenOf(topics[t].id)].map((c) => `<div class="card">${esc(c.text)}<div class="meta"><span class="author">${esc(c.author || "Anonymous")}</span><span class="author">${esc(c.col)}</span></div></div>`);
    const nav = isFac ? `<div class="topicnav">
      <button class="ghost" data-act="topic" data-to="${t - 1}" ${t === 0 ? "disabled" : ""}>◀ Previous topic</button>
      <button data-act="topic" data-to="${t + 1}" ${t === topics.length - 1 ? "disabled" : ""}>Next topic ▶</button></div>` : "";
    return `<section class="topic">
      <div class="topichead"><b>Topic ${t + 1} of ${topics.length}</b><span class="total">${voters(topics[t]).size} ▲</span></div>
      <div class="stack">${items.join("")}</div>${nav}</section>`;
  };

  const actions = Object.entries(state.actions || {}).map(([id, a]) => ({ id, ...a }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const actionsHtml = phase.key === "discuss" ? `
    <div class="actions-panel">
      <h3>Action items</h3>
      <form class="add" id="addaction">
        <input maxlength="300" placeholder="Write an action item (no names needed)…" data-draft="__action">
        <button type="submit">Add</button>
      </form>
      <ul>${actions.map((a) => `<li>${esc(a.text)} <button class="ghost small" data-act="del-action" data-id="${a.id}">×</button></li>`).join("")}</ul>
    </div>` : "";

  // keep typed text and focus across live re-renders
  const active = document.activeElement;
  const activeDraft = active && active.dataset ? active.dataset.draft : null;

  $app.innerHTML = `
    <div class="wrap">
      <div class="topbar">
        <h2>${esc(m.name)}</h2>
        <div class="actions">
          <button class="ghost" data-act="rename" title="Change the name shown on your new cards">You: ${esc(myName)}</button>
          <button class="ghost" data-act="copy">Copy link</button>
          <button class="ghost" data-act="home">Home</button>
          ${isFac ? `<button class="ghost" data-act="back" ${phaseIdx === 0 ? "disabled" : ""}>◀ Back</button>
            <button data-act="next" ${phaseIdx === PHASES.length - 1 ? "disabled" : ""}>Next phase ▶</button>
            <button class="danger" data-act="delete-board">Delete board</button>` : ""}
        </div>
      </div>
      <div class="steps">${PHASES.map((p, i) => `<span class="step ${i < phaseIdx ? "done" : ""} ${i === phaseIdx ? "current" : ""}">${p.label}</span>`).join("")}</div>
      <div class="hint">${esc(phase.help)}${phase.key === "vote" ? ` Votes left: <b>${MAX_VOTES - used}</b>` : ""}</div>
      ${phase.key === "discuss" ? topicHtml() : `<div class="cols">${cols.map(colHtml).join("")}</div>`}
      ${actionsHtml}
      <p class="note">${isFac ? "You are the facilitator of this board. " : ""}Cards show their author's name from the Group phase on. Votes stay anonymous. Boards are deleted automatically after ${RETENTION_DAYS} days.</p>
    </div>`;

  $app.querySelectorAll("[data-draft]").forEach((el) => {
    if (drafts[el.dataset.draft]) el.value = drafts[el.dataset.draft];
    if (el.dataset.draft === activeDraft) {
      el.focus();
      try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) { /* not supported */ }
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
  } else if (f.id === "setname") {
    const name = f.querySelector("#myname").value.trim();
    if (!name) return;
    saveName(name);
    renderBoard();
  } else if (f.id === "addaction") {
    const inp = f.querySelector("input");
    const text = inp.value.trim();
    if (!text) return;
    drafts.__action = "";
    inp.value = "";
    await push(ref(db, `boards/${boardId}/actions`), { text, createdAt: Date.now() });
  }
});

$app.addEventListener("keydown", (e) => {
  // Ctrl/Cmd+Enter submits a card
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.tagName === "TEXTAREA") {
    e.target.form.requestSubmit();
  }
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
      if (name && name.trim()) { saveName(name); renderBoard(); }
      break;
    }
    case "next": case "back": {
      const i = PHASES.findIndex((p) => p.key === state.meta.phase);
      const j = btn.dataset.act === "next" ? i + 1 : i - 1;
      if (PHASES[j]) await update(ref(db, `${base}/meta`), { phase: PHASES[j].key, topic: 0 });
      break;
    }
    case "delete-board":
      if (confirm("Delete this board for everyone, right now?")) {
        await remove(ref(db, base));
        await remove(ref(db, `index/${boardId}`));
        location.hash = "#/";
      }
      break;
    case "del-card": await remove(ref(db, `${base}/cards/${id}`)); await remove(ref(db, `${base}/votes/${id}`)).catch(() => {}); break;
    case "del-action": await remove(ref(db, `${base}/actions/${id}`)); break;
    case "ungroup": await remove(ref(db, `${base}/cards/${id}/group`)); break;
    case "topic": await update(ref(db, `${base}/meta`), { topic: Number(btn.dataset.to) }); break;
    case "vote": {
      // id is the group's first card; my vote may sit on any member if the board was regrouped
      const mine = Object.entries(state.cards || {})
        .filter(([cid, c]) => (cid === id || c.group === id) && state.votes?.[cid]?.[uid])
        .map(([cid]) => cid);
      if (mine.length) await Promise.all(mine.map((cid) => remove(ref(db, `${base}/votes/${cid}/${uid}`))));
      else await set(ref(db, `${base}/votes/${id}/${uid}`), true);
      break;
    }
  }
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
