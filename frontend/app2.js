/* =========================================================
TATTVIQ - one script for all pages
(dashboard, graph, calendar, settings)

How data flows:
1. Page opens -> demo history is generated so graphs are never empty.
2. Page tries to reach the Node server (server.js).
3. When your ESP32 posts real readings, the server pushes them here
and that machine switches from demo data to live data automatically.
========================================================= */
"use strict";

/* ---------- config ---------- */
const METRICS = {
    humidity: { label: "Humidity",    short: "HUMIDITY", unit: "%",   dec: 0 },
    temp:     { label: "Temperature", short: "TEMP",     unit: "degC",  dec: 1 },
    pressure: { label: "Pressure",    short: "PRESSURE", unit: "hPa", dec: 1 },
    length:   { label: "Length",      short: "LENGTH",   unit: "cm",  dec: 1 },
};
const KEYS = Object.keys(METRICS);
const MAXP = 900;                       // points kept per machine
const GREEN = "#25f07a", YELLOW = "#e6ee3b", RED = "#ff4d5e";
const EV_TYPES = {
    alert:  { label: "Alerts", color: RED },
    status: { label: "Status", color: YELLOW },
    system: { label: "System", color: GREEN },
    note:   { label: "Notes",  color: "#2a8fff" },
};

const DEFAULTS = {
    serverUrl: "",
    dataSource: "auto",                   // auto | demo | live
    offlineAfterSec: 15,
    alertCooldownSec: 60,
    sound: false,
    machines: [
        { id: "m1", name: "Machine 1", code: "TQ-EOP-0001", tag: "PROD", enabled: true },
        { id: "m2", name: "Machine 2", code: "TQ-EOP-0002", tag: "PROD", enabled: true },
        { id: "m3", name: "Machine 3", code: "TQ-EOP-0003", tag: "NPD",  enabled: true },
        { id: "m4", name: "Machine 4", code: "TQ-EOP-0004", tag: "PROD", enabled: true },
    ],
    limits: {
        humidity: { min: 30,  max: 70 },
        temp:     { min: 18,  max: 45 },
        pressure: { min: 990, max: 1030 },
        length:   { min: 20,  max: 180 },
    },
};

/* ---------- tiny helpers ---------- */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const pad = (n) => String(n).padStart(2, "0");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtTime = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtVal = (k, v) => (v == null || Number.isNaN(v) ? "--" : Number(v).toFixed(METRICS[k].dec));

/* ---------- global store ---------- */
const TQ = {
    S: null,            // settings
    M: {},              // runtime machines {id:{points,live,lastSeen,cool}}
    events: [],         // merged server + local events
    local: [],          // events saved in this browser
    serverUp: false,
es: null,
subs: new Set(),
on(fn) { this.subs.add(fn); },
emit(type, data) { this.subs.forEach((f) => f(type, data)); },
};
const cfg = (id) => TQ.S.machines.find((m) => m.id === id);
const enabledMachines = () => TQ.S.machines.filter((m) => m.enabled);

/* =========================================================
SETTINGS
========================================================= */
function loadSettings() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("tq_settings") || "null"); } catch { /* ignore */ }
  TQ.hasSaved = !!saved;
  const s = structuredClone(DEFAULTS);
  if (saved) {
    Object.assign(s, saved);
    s.limits = { ...DEFAULTS.limits, ...(saved.limits || {}) };
    s.machines = DEFAULTS.machines.map((d) => ({ ...d, ...((saved.machines || []).find((x) => x.id === d.id) || {}) }));
  }
  TQ.S = s;
}


function saveSettingsLocal() {
    localStorage.setItem("tq_settings", JSON.stringify(TQ.S));
TQ.hasSaved = true;
}

function initMachines() {
    const old = TQ.M;
TQ.M = {};
TQ.S.machines.forEach((m) => {
    TQ.M[m.id] = old[m.id] || { id: m.id, live: false, points: [], lastSeen: 0, cool: {} };
});
}

/* =========================================================
SERVER LINK
========================================================= */
function apiBase() {
    const u = (TQ.S.serverUrl || "").trim().replace(/\/+$/, "");
if (u) return u;
return location.protocol === "file:" ? "http://localhost:3000" : "";
}

async function api(path, opt = {}, timeout = 2500) {
    const ctl = new AbortController();
const tm = setTimeout(() => ctl.abort(), timeout);
try {
    const headers = opt.body ? { "Content-Type": "application/json" } : {};
const r = await fetch(apiBase() + path, { ...opt, headers, signal: ctl.signal });
if (!r.ok) throw new Error("HTTP " + r.status);
return await r.json();
} finally { clearTimeout(tm); }
}

async function connectServer() {
    if (TQ.connecting) return;
TQ.connecting = true;
try {
    const st = await api("/api/state");
TQ.serverUp = true;

if (TQ.S.dataSource !== "demo") {
    for (const [id, sm] of Object.entries(st.machines || {})) {
        const m = TQ.M[id];
    if (!m || !sm.points || !sm.points.length) continue;
m.points = sm.points.slice(-MAXP);
m.live = true;
m.lastSeen = sm.lastSeen;
    }
}
const evs = await api("/api/events");
mergeEvents(evs.map((e) => ({ ...e, source: "server" })));

// keep server limits / names in sync with this browser's settings
if (TQ.hasSaved) api("/api/settings", { method: "POST", body: JSON.stringify(TQ.S) }).catch(() => {});

openStream();
TQ.emit("server");
TQ.emit("events");
} catch {
    TQ.serverUp = false;
}
TQ.connecting = false;
}


function openStream() {
  if (TQ.es) TQ.es.close();
  const es = new EventSource(apiBase() + "/api/stream");
  TQ.es = es;
  es.onopen = () => { TQ.serverUp = true; TQ.emit("server"); };
  es.onerror = () => { TQ.serverUp = false; TQ.emit("server"); };
  es.addEventListener("reading", (e) => { const d = JSON.parse(e.data); onLive(d.machine, d.point); });
  es.addEventListener("event", (e) => {
    const ev = JSON.parse(e.data);
    mergeEvents([{ ...ev, source: "server" }]);
    if (ev.type === "alert") beep();
    TQ.emit("events");
  });
}
function onLive(id, p) {
  const m = TQ.M[id];
  if (!m || TQ.S.dataSource === "demo") return;
  if (!m.live) {                       // first real reading: throw away demo data
    m.live = true;
    m.points = [];
    toast(`${cfg(id).name} is live. Showing real hardware data.`);
  }
  m.points.push(p);
  if (m.points.length > MAXP) m.points.splice(0, m.points.length - MAXP);
  m.lastSeen = p.t;
  TQ.emit("point", id);
}

/* =========================================================
DEMO DATA (first graph values, then keeps moving until
real hardware sends data)
========================================================= */
function demoValue(mi, key, t) {
    const L = TQ.S.limits[key];
const mid = (L.min + L.max) / 2, half = (L.max - L.min) / 2;
const amp = [0.55, 0.6, 1.04, 0.5][mi % 4];
const k = KEYS.indexOf(key) + 1;
const v = mid + half * amp * (0.75 * Math.sin(t / (14 + k * 3) + mi * 1.7 + k) + 0.25 * Math.sin(t / 4.1 + mi * 2.3))
+ (Math.random() - 0.5) * half * 0.05;
return v;
}

function demoPoint(mi, t) {
    const p = { t, demo: true };
KEYS.forEach((k) => { p[k] = +demoValue(mi, k, t / 1000).toFixed(2); });
return p;
}

function seedDemo() {
    if (TQ.S.dataSource === "live") return;
const now = Date.now();
TQ.S.machines.forEach((c, mi) => {
    const m = TQ.M[c.id];
m.points = [];
for (let i = 120; i > 0; i--) m.points.push(demoPoint(mi, now - i * 2000));
m.lastSeen = now;
});
}

function startDemoTicker() {
    setInterval(() => {
        if (TQ.S.dataSource === "live") return;
    const now = Date.now();
TQ.S.machines.forEach((c, mi) => {
    const m = TQ.M[c.id];
if (m.live) return;
const p = demoPoint(mi, now);
m.points.push(p);
if (m.points.length > MAXP) m.points.shift();
m.lastSeen = now;
demoAlerts(m, c, p);
TQ.emit("point", c.id);
});
}, 2000);
}

/* demo readings that cross a limit are written to the calendar too */
function demoAlerts(m, c, p) {
  KEYS.forEach((k) => {
    const L = TQ.S.limits[k], v = p[k];
    const dir = v < L.min ? "below" : v > L.max ? "above" : null;
    if (!dir) return;
    if (p.t - (m.cool[k] || 0) < TQ.S.alertCooldownSec * 1000) return;
    m.cool[k] = p.t;
    addEvent({
      type: "alert", machine: c.id, demo: true,
      title: `${c.name}: ${METRICS[k].label} ${dir} limit`,
      detail: `${fmtVal(k, v)} ${METRICS[k].unit} (allowed ${L.min} to ${L.max} ${METRICS[k].unit})`,
    });
  });
}


/* =========================================================
CLASSIFY / STATUS / TIMELINE
========================================================= */
function classify(p) {
    let worst = "g";
    for (const k of KEYS) {
        const v = p[k], L = TQ.S.limits[k];
        if (v == null || Number.isNaN(v)) continue;
        if (v < L.min || v > L.max) return "r";
        const mid = (L.min + L.max) / 2, half = (L.max - L.min) / 2;
        if (Math.abs(v - mid) > half * 0.8) worst = "y";
    }
    return worst;
}

function statusOf(m) {
    const last = m.points[m.points.length - 1];
    if (!last) return { label: "NO DATA", cls: "off", color: "#46665a" };
    if (m.live && Date.now() - last.t > TQ.S.offlineAfterSec * 1000) return { label: "OFFLINE", cls: "off", color: "#46665a" };
    const c = classify(last);
    if (c === "r") return { label: "ALERT", cls: "alert", color: RED };
    if (c === "y") return { label: "WARNING", cls: "warn", color: YELLOW };
    return { label: "ACTIVE", cls: "", color: GREEN };
}

function timeline(m, slots = 48, slotMs = 4000) {
    const rank = { g: 0, y: 1, r: 2 };
    const start = Date.now() - slots * slotMs;
    const b = Array(slots).fill(null);
    for (let i = m.points.length - 1; i >= 0; i--) {
        const p = m.points[i];
        if (p.t < start) break;
        const idx = Math.min(slots - 1, Math.floor((p.t - start) / slotMs));
        const c = classify(p);
        if (b[idx] === null || rank[c] > rank[b[idx]]) b[idx] = c;
    }
    return b.map((x) => x || "x");
}

/* =========================================================
EVENTS (calendar storage)
server events live in server/data/events.json
demo + offline events live in this browser (localStorage)
========================================================= */
function loadLocalEvents() {
    try { TQ.local = JSON.parse(localStorage.getItem("tq_events") || "[]"); } catch { TQ.local = []; }
    TQ.events = TQ.local.map((e) => ({ ...e, source: "local" }));
    sortEvents();
}
const saveLocal = () => localStorage.setItem("tq_events", JSON.stringify(TQ.local.slice(-500)));
const sortEvents = () => TQ.events.sort((a, b) => b.t - a.t);

function mergeEvents(list) {
    const ids = new Set(TQ.events.map((e) => e.id));
    list.forEach((e) => { if (!ids.has(e.id)) { TQ.events.push(e); ids.add(e.id); } });
    sortEvents();
}

async function addEvent(ev) {
    const e = { id: "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(), ...ev };
    if (!ev.demo && TQ.serverUp) {
        try {
            const r = await api("/api/events", { method: "POST", body: JSON.stringify(e) });
            mergeEvents([{ ...e, ...r, source: "server" }]);
            TQ.emit("events");
            return;
        } catch { /* fall back to local */ }
    }
    TQ.local.push(e);
    saveLocal();
    TQ.events.unshift({ ...e, source: "local" });
    sortEvents();
    if (e.type === "alert") beep();
    TQ.emit("events");
}

async function removeEvent(id) {
  const e = TQ.events.find((x) => x.id === id);
  if (!e) return;
  if (e.source === "server") {
    try { await api("/api/events/" + encodeURIComponent(id), { method: "DELETE" }); }
    catch { toast("Could not reach server", true); return; }
  }
  TQ.local = TQ.local.filter((x) => x.id !== id);
  saveLocal();
  TQ.events = TQ.events.filter((x) => x.id !== id);
  TQ.emit("events");
}
function exportCSV() {
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const rows = [["time", "type", "machine", "title", "detail", "source"].join(",")];
  TQ.events.slice().reverse().forEach((e) => {
    const name = (cfg(e.machine) || {}).name || e.machine || "";
    rows.push([q(new Date(e.t).toISOString()), q(e.type), q(name), q(e.title), q(e.detail), q(e.demo ? "demo" : e.source)].join(","));
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
  a.download = `tattviq-events-${dayKey(Date.now())}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

let AC;
function beep() {
    if (!TQ.S.sound) return;
    try {
        AC = AC || new (window.AudioContext || window.webkitAudioContext)();
        const o = AC.createOscillator(), g = AC.createGain();
        o.type = "sine"; o.frequency.value = 880; g.gain.value = 0.05;
        o.connect(g); g.connect(AC.destination);
        o.start(); o.stop(AC.currentTime + 0.18);
    } catch { /* ignore */ }
}

function toast(msg, err = false) {
    const box = $("#toasts");
    if (!box) return;
    const el = document.createElement("div");
    el.className = "toast" + (err ? " err" : "");
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3800);
}

/* =========================================================
CHART (canvas, used by dashboard cards and graph page)
========================================================= */
function drawChart(cv, o) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
    }
    const c = cv.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    
    const full = !o.compact;
    const L = full ? 62 : 8, R = full ? 18 : 8, T = full ? 16 : 22, B = full ? 30 : 8;
    const cw = w - L - R, ch = h - T - B;
    const tMax = Date.now(), tMin = tMax - o.windowMs;
    const ser = o.series.map((s) => ({ ...s, d: s.data.filter((p) => p[1] != null && p[0] >= tMin - 6000) }));
    
    let lo = o.yMin, hi = o.yMax;
    if (lo == null || hi == null) {
        let a = Infinity, b = -Infinity;
        ser.forEach((s) => s.d.forEach((p) => { if (p[1] < a) a = p[1]; if (p[1] > b) b = p[1]; }));
        if (!isFinite(a)) { a = 0; b = 1; }
        const sp = Math.max(b - a, o.minSpan || 1), mid = (a + b) / 2;
        lo = mid - sp * 0.65; hi = mid + sp * 0.65;
    }
    const X = (t) => L + ((t - tMin) / (tMax - tMin)) * cw;
    const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * ch;
    const fmt = (v) => Number(v).toFixed(o.dec ?? 1) + (o.unit ? " " + o.unit : "");
    
    // grid + labels
    // const rows = full ? 5 : 3;
    // c.font = "11px Rajdhani, sans-serif";
    // c.lineWidth = 1;
    // for (let i = 0; i < rows; i++) {
    // const y = T + (i / (rows - 1)) * ch;
    // c.strokeStyle = "rgba(123,145,137,0.14)";
    // c.beginPath(); c.moveTo(L, y); c.lineTo(w - R, y); c.stroke();
    // if (full) {
    // c.fillStyle = "#7b9189"; c.textAlign = "right"; c.textBaseline = "middle";
    // c.fillText(Number(hi - (i / (rows - 1)) * (hi - lo)).toFixed(o.dec ?? 1), L - 8, y);
    // }
    }
if (full) {
    c.textBaseline = "top";
for (let i = 0; i < 5; i++) {
    const t = tMin + (i / 4) * (tMax - tMin);
c.fillStyle = "#7b9189";
c.textAlign = i === 0 ? "left" : i === 4 ? "right" : "center";
c.fillText(fmtTime(t), L + (i / 4) * cw, h - B + 9);
}
}

c.save();
c.beginPath(); c.rect(L, T - 2, cw, ch + 4); c.clip();

  // limit lines
  (o.band || []).forEach((lim) => {
    const y = Y(lim);
    if (y < T || y > T + ch) return;
    c.setLineDash([5, 5]);
    c.strokeStyle = "rgba(230,238,59,0.5)";
    c.beginPath(); c.moveTo(L, y); c.lineTo(w - R, y); c.stroke();
    c.setLineDash([]);
  });

  // series
  ser.forEach((s) => {
    const pts = s.d.map((p) => ({ x: X(p[0]), y: Y(p[1]) }));
    if (pts.length < 2) return;
    const path = () => {
      c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        c.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
      }
      c.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    };
    path();
    c.lineTo(pts[pts.length - 1].x, T + ch); c.lineTo(pts[0].x, T + ch); c.closePath();
    const g = c.createLinearGradient(0, T, 0, T + ch);
    g.addColorStop(0, s.color + "30"); g.addColorStop(1, s.color + "00");
    c.fillStyle = g; c.fill();

    path();
    c.strokeStyle = s.color; c.lineWidth = full ? 2.6 : 2; c.lineJoin = "round";
    c.shadowColor = s.color; c.shadowBlur = 10; c.stroke(); c.shadowBlur = 0;

    const e = pts[pts.length - 1];
    c.beginPath(); c.arc(e.x, e.y, 3.8, 0, Math.PI * 2); c.fillStyle = s.color; c.fill();
  });
  c.restore();

  // hover crosshair + tooltip (graph page)
  if (full && o.hoverX != null && o.hoverX >= L && o.hoverX <= w - R) {
    const tt = tMin + ((o.hoverX - L) / cw) * (tMax - tMin);
    const hits = ser.map((s) => {
      let best = null;
      s.d.forEach((p) => { if (!best || Math.abs(p[0] - tt) < Math.abs(best[0] - tt)) best = p; });
      return best && Math.abs(best[0] - tt) < 8000 ? { s, p: best } : null;
    }).filter(Boolean);
    if (hits.length) {
      const hx = X(hits[0].p[0]);
      c.strokeStyle = "rgba(232,245,238,0.35)"; c.setLineDash([3, 4]);
      c.beginPath(); c.moveTo(hx, T); c.lineTo(hx, T + ch); c.stroke(); c.setLineDash([]);
      hits.forEach(({ s, p }) => { c.beginPath(); c.arc(hx, Y(p[1]), 5, 0, Math.PI * 2); c.fillStyle = s.color; c.fill(); c.strokeStyle = "#040807"; c.lineWidth = 2; c.stroke(); });
      const lines = [fmtTime(hits[0].p[0]), ...hits.map(({ s, p }) => `${s.name}: ${fmt(p[1])}`)];
      c.font = "600 12px Rajdhani, sans-serif";
      const bw = Math.max(...lines.map((l) => c.measureText(l).width)) + 20, bh = lines.length * 18 + 10;
      const bx = hx + 14 + bw > w - R ? hx - 14 - bw : hx + 14, by = T + 8;
      c.fillStyle = "rgba(6,14,11,0.96)"; c.strokeStyle = "#25f07a55"; c.lineWidth = 1;
      c.beginPath(); c.roundRect(bx, by, bw, bh, 8); c.fill(); c.stroke();
      c.textAlign = "left"; c.textBaseline = "middle";
      lines.forEach((l, i) => { c.fillStyle = i === 0 ? "#7b9189" : hits[i - 1].s.color; c.fillText(l, bx + 10, by + 14 + i * 18); });
    }
  }



/* =========================================================
PAGE SHELL (logo, top bar, sidebar)
========================================================= */
const ICONS = {
    dashboard: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 15v-3M11 15V9M15 15v-5M19 15v-2" transform="translate(-2 0)"/></svg>',
    graph: '<svg viewBox="0 0 24 24"><path d="M5 20V10M12 20V4M19 20v-7"/></svg>',
    calendar: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>',
    settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};
const NAV = [
    ["dashboard", "index.html", "DASHBOARD", "Machine Dashboard"],
    ["graph", "graph.html", "GRAPH", "Sensor Graph"],
    ["calendar", "calendar.html", "CALENDAR", "Event Calendar"],
    ["settings", "settings.html", "SETTINGS", "Settings"],
];

function buildShell(page) {
    const title = NAV.find((n) => n[0] === page)[3];
    document.title = "TATTVIQ | " + title;
    document.body.insertAdjacentHTML("afterbegin", `
        <div class="logo"><span>TATTVIQ</span></div>
        <header class="topbar">
        <h1>${title}</h1>
        <div class="top-right">
        <span class="chip" id="conn"><i class="dot"></i><b>CONNECTING</b></span>
        <span class="clock" id="clock"></span>
        </div>
        </header>
        <nav class="sidebar" aria-label="Main">
        ${NAV.map((n) => `<a class="nav-item${n[0] === page ? " active" : ""}" href="${n[1]}"${n[0] === page ? ' aria-current="page"' : ""}>${ICONS[n[0]]}${n[2]}</a>`).join("")}
        </nav>
        <main id="view"></main>
        <div class="toasts" id="toasts"></div>`);
    }
    
    function updateTop() {
        const clock = $("#clock");
        if (clock) clock.textContent = fmtTime(Date.now());
        const chip = $("#conn");
        if (!chip) return;
        const en = enabledMachines();
        const liveOn = en.filter((c) => { const m = TQ.M[c.id]; return m && m.live && statusOf(m).cls !== "off"; }).length;
        const src = TQ.S.dataSource;
        let cls = "demo", text;
        if (liveOn > 0) { cls = "ok"; text = `LIVE - ${liveOn}/${en.length} ONLINE`; }
        else if (src === "live") { cls = "bad"; text = TQ.serverUp ? "WAITING FOR HARDWARE" : "SERVER OFFLINE"; }
        else if (src === "demo") text = "DEMO MODE";
        else text = TQ.serverUp ? "DEMO DATA - WAITING FOR HARDWARE" : "DEMO DATA - SERVER OFFLINE";
        chip.className = "chip " + cls;
        chip.querySelector("b").textContent = text;
    }
    
    /* =========================================================
    PAGE: DASHBOARD  (2 columns x 2 rows)
    ========================================================= */
    function pageDashboard() {
        const view = $("#view");
        const list = enabledMachines();
        if (!list.length) { view.innerHTML = '<p class="empty">No machines enabled. Turn some on in Settings.</p>'; return; }
        
        const today = dayKey(Date.now()).split("-").reverse().join("-");
        const sel = {};
        list.forEach((c, i) => { sel[c.id] = KEYS[(i + 1) % 4]; });
        
        view.innerHTML = `<section class="grid2">${list.map((c, i) => `
            <article class="card" data-id="${c.id}" style="--i:${i}">
            <span class="badge">${esc(c.tag)}</span>
            <header class="card-head">
            <div class="ring"></div>
            <div class="card-title"><h2><a href="graph.html?m=${c.id}">${esc(c.name)}</a></h2><span>${esc(c.code)}</span></div>
            <div class="status-box"><b class="status">--</b><span class="ago">--</span></div>
            </header>
            <div class="readings">${KEYS.map((k) => `
                <button class="reading" data-k="${k}" title="Show ${METRICS[k].label} on the chart">
                <small>${METRICS[k].short}</small><b><span data-v>--</span><i>${METRICS[k].unit}</i></b>
                </button>`).join("")}
                </div>
                <div class="chart-wrap"><canvas></canvas><span class="chart-label"></span></div>
                <div class="bars">
                <div class="bar-row"><span>Normal</span><div class="track"><div class="fill g" data-bar="g"></div></div><em data-pct="g">0%</em></div>
                <div class="bar-row"><span>Warning</span><div class="track"><div class="fill y" data-bar="y"></div></div><em data-pct="y">0%</em></div>
                <div class="bar-row"><span>Offline</span><div class="track"><div class="fill o" data-bar="o"></div></div><em data-pct="o">0%</em></div>
                </div>
                <div class="timeline"></div>
                <footer class="card-foot"><span>${today}</span><span data-src>--</span></footer>
                </article>`).join("")}</section>`;
                
                view.addEventListener("click", (e) => {
                    const b = e.target.closest(".reading");
                if (!b) return;
            const id = b.closest(".card").dataset.id;
        sel[id] = b.dataset.k;
    renderCard(id);
    });

function renderCard(id) {
    const card = $(`.card[data-id="${id}"]`, view);
const m = TQ.M[id];
if (!card || !m) return;
const last = m.points[m.points.length - 1];
const st = statusOf(m);

card.classList.remove("warn", "alert", "off");
if (st.cls) card.classList.add(st.cls);
$(".status", card).textContent = st.label;
$(".ago", card).textContent = last ? Math.max(0, Math.round((Date.now() - last.t) / 1000)) + "s ago" : "waiting";

$$(".reading", card).forEach((b) => {
    const k = b.dataset.k, v = last ? last[k] : null, L = TQ.S.limits[k];
$("[data-v]", b).textContent = fmtVal(k, v);
let s = "g";
if (v != null) {
    const mid = (L.min + L.max) / 2, half = (L.max - L.min) / 2;
s = v < L.min || v > L.max ? "r" : Math.abs(v - mid) > half * 0.8 ? "y" : "g";
}
b.dataset.s = s;
b.classList.toggle("sel", k === sel[id]);
});

const tl = timeline(m);
$(".timeline", card).innerHTML = tl.map((x) => `<span class="${x}"></span>`).join("");
const n = tl.length;
const g = tl.filter((x) => x === "g").length, y = tl.filter((x) => x === "y" || x === "r").length, o = n - g - y;
[["g", g], ["y", y], ["o", o]].forEach(([k, v]) => {
    const pct = Math.round((v / n) * 100);
$(`[data-bar="${k}"]`, card).style.width = pct + "%";
$(`[data-pct="${k}"]`, card).textContent = pct + "%";
});

$("[data-src]", card).textContent = m.live ? "LIVE HARDWARE" : "DEMO DATA";
const k = sel[id], L = TQ.S.limits[k], span = L.max - L.min;
$(".chart-label", card).textContent = `${METRICS[k].label.toUpperCase()} - LAST 3 MIN`;
drawChart($("canvas", card), {
    compact: true, windowMs: 180000, dec: METRICS[k].dec,
series: [{ name: c_name(id), color: st.cls === "off" ? "#46665a" : st.color, data: m.points.map((p) => [p.t, p[k]]) }],
yMin: L.min - span * 0.12, yMax: L.max + span * 0.12, band: [L.min, L.max],
});
}
const c_name = (id) => cfg(id).name;

const all = () => list.forEach((c) => renderCard(c.id));
TQ.on((t, d) => { if (t === "point") renderCard(d); });
window.addEventListener("resize", all);
setInterval(all, 1000);
all();
    }

/* =========================================================
PAGE: GRAPH
========================================================= */
function pageGraph() {
    const view = $("#view");
const list = enabledMachines();
if (!list.length) { view.innerHTML = '<p class="empty">No machines enabled. Turn some on in Settings.</p>'; return; }

const q = new URLSearchParams(location.search).get("m");
let A = list.find((c) => c.id === q) ? q : list[0].id;
let B = (list.find((c) => c.id !== A) || list[0]).id;
let metric = "temp", win = 180000;

const opts = (sel) => list.map((c) => `<option value="${c.id}"${c.id === sel ? " selected" : ""}>${esc(c.name)}</option>`).join("");

view.innerHTML = `
<section class="panel">
<div class="panel-head">
<h3>Machine trends</h3>
<div class="controls">
<select id="gm" aria-label="Metric">${KEYS.map((k) => `<option value="${k}"${k === metric ? " selected" : ""}>${METRICS[k].label}</option>`).join("")}</select>
<select id="ga" aria-label="Green line machine">${opts(A)}</select>
<select id="gb" aria-label="Yellow line machine">${opts(B)}</select>
<select id="gw" aria-label="Time window">
<option value="60000">Last 1 min</option><option value="180000" selected>Last 3 min</option>
<option value="600000">Last 10 min</option><option value="1800000">Last 30 min</option>
</select>
</div>
</div>
<div class="chart-big"><canvas id="chart" role="img" aria-label="Line chart of the selected sensor"></canvas></div>
<div class="legend"><span><i style="background:${GREEN}"></i><span id="la"></span></span><span><i style="background:${YELLOW}"></i><span id="lb"></span></span><span>Dashed lines are your limits. Hover the chart for exact values.</span></div>
</section>
<section class="stats" id="stats"></section>
<div class="two-col">
<section class="panel">
<div class="panel-head"><h3>Recent readings</h3></div>
<div class="table-wrap"><table>
<thead><tr><th>TIME</th><th>MACHINE</th>${KEYS.map((k) => `<th>${METRICS[k].short}</th>`).join("")}<th>STATE</th></tr></thead>
<tbody id="rows"></tbody>
</table></div>
</section>
<section class="panel">
<div class="panel-head"><h3>Recent events</h3><a class="link" href="calendar.html">Open calendar</a></div>
<ul class="ev-list" id="evs"></ul>
</section>
</div>`;

const cv = $("#chart");
cv._hx = null;
cv.addEventListener("pointermove", (e) => { cv._hx = e.clientX - cv.getBoundingClientRect().left; drawChart(); });
cv.addEventListener("pointerleave", () => { cv._hx = null; drawChart(); });

$("#gm").onchange = (e) => { metric = e.target.value; drawChart(); renderStats(); };
$("#ga").onchange = (e) => { A = e.target.value; drawChart(); renderStats(); renderRows(); };
$("#gb").onchange = (e) => { B = e.target.value; drawChart(); renderStats(); renderRows(); };
$("#gw").onchange = (e) => { win = +e.target.value; drawChart(); renderStats(); };

function draw() {
    const M = METRICS[metric], L = TQ.S.limits[metric];
    $("#la").textContent = cfg(A).name;
    $("#lb").textContent = A === B ? "(same machine)" : cfg(B).name;
    const series = [{ name: cfg(A).name, color: GREEN, data: TQ.M[A].points.map((p) => [p.t, p[metric]]) }];
    if (B !== A) series.push({ name: cfg(B).name, color: YELLOW, data: TQ.M[B].points.map((p) => [p.t, p[metric]]) });
    drawChart(cv, { windowMs: win, series, band: [L.min, L.max], unit: M.unit, dec: M.dec, minSpan: (L.max - L.min) * 0.15, hoverX: cv._hx });
}

function renderStats() {
    const M = METRICS[metric];
    const tile = (id, color) => {
        const m = TQ.M[id], pts = M.points.filter((p) => p.t >= Date.now() - win && p[metric] != null).map((p) => p[metric]);
        const last = M.points[m.points.length - 1];
        const st = statusOf(m);
        const avg = pts.length ? pts.reduce((a, b) => a + b, 0) / pts.length : null;
        return `
        <div class="stat" style="--sc:${color}"><small>${esc(cfg(id).name).toUpperCase()} - NOW</small>
        <b>${fmtVal(metric, last ? last[metric] : null)}<i>${M.unit}</i></b><span>${st.label} - ${m.live ? "live hardware" : "demo data"}</span></div>
        <div class="stat" style="--sc:${color}"><small>${esc(cfg(id).name).toUpperCase()} - AVERAGE</small>
        <b>${fmtVal(metric, avg)}<i>${M.unit}</i></b><span>low ${fmtVal(metric, pts.length ? Math.min(...pts) : null)} - high ${fmtVal(metric, pts.length ? Math.max(...pts) : null)}</span></div>`;
    };
    $("#stats").innerHTML = tile(A, GREEN) + (B !== A ? tile(B, YELLOW) : "");
}

function renderRows() {
    const rows = [];
    [...new Set([A, B])].forEach((id) => TQ.M[id].points.slice(-8).forEach((p) => rows.push({ id, p })));
    rows.sort((x, y) => y.p.t - x.p.t);
    $("#rows").innerHTML = rows.slice(0, 10).map(({ id, p }) => {
        const c = classify(p);
    const word = c === "r" ? "ALERT" : c === "y" ? "WARNING" : "NORMAL";
return `<tr><td>${fmtTime(p.t)}</td><td>${esc(cfg(id).name)}</td>${KEYS.map((k) => `<td>${fmtVal(k, p[k])}</td>`).join("")}<td class="${c}">${word}</td></tr>`;
}).join("");
}

function renderEvents() {
    const evs = TQ.events.slice(0, 6);
$("#evs").innerHTML = evs.length ? evs.map((e) => `
<li class="ev ${e.type}" style="grid-template-columns:auto 1fr auto"><span class="tag">${e.type.toUpperCase()}</span>
<div><b>${esc(e.title)}</b><small>${esc(e.detail || "")}</small></div><time>${fmtTime(e.t)}</time></li>`).join("")
: '<li class="empty">Nothing has happened yet.</li>';
}

const tick = () => { draw(); renderRows(); };
window.addEventListener("resize", draw);
TQ.on((t) => { if (t === "events") renderEvents(); });
setInterval(tick, 1000);
setInterval(renderStats, 2000);
draw(); renderStats(); renderRows(); renderEvents();
}

/* =========================================================
PAGE: CALENDAR
========================================================= */
function pageCalendar() {
    const view = $("#view");
    const now = new Date();
    let cur = new Date(now.getFullYear(), now.getMonth(), 1);
    let sel = dayKey(Date.now());
    const on = new Set(Object.keys(EV_TYPES));
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    
    view.innerHTML = `
    <div class="cal-layout">
    <section class="panel">
    <div class="cal-head">
    <div class="cal-nav"><button class="btn" id="prev" aria-label="Previous month">&lsaquo;</button><h3 id="mt"></h3><button class="btn" id="next" aria-label="Next month">&rsaquo;</button></div>
    <button class="btn" id="today">Today</button>
    </div>
    <div class="chips" id="chips"></div>
    <div class="cal-grid" id="dows">${["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((d) => `<div class="dow">${d}</div>`).join("")}</div>
    <div class="cal-grid" id="days"></div>
    </section>
    <section class="panel side">
    <div class="panel-head"><h3 id="dt"></h3><button class="btn" id="csv">Download CSV</button></div>
    <ul class="ev-list" id="dl"></ul>
    <form class="note-form" id="nf">
    <h4>Add a note to this day</h4>
    <input id="nt" placeholder="What happened?" maxlength="120" required />
    <select id="nm" style="width:100%"><option value="">All machines</option>${TQ.S.machines.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select>
    <textarea id="nd" rows="2" placeholder="Details (optional)" maxlength="400"></textarea>
    <button class="btn primary" type="submit">Save note</button>
    </form>
    </section>
    </div>`;
    
    $("#chips").innerHTML = Object.entries(EV_TYPES).map(([k, v]) =>
    `<button class="chip-btn on" data-t="${k}" style="--dc:${v.color}"><i></i>${v.label}</button>`).join("");
$("#chips").onclick = (e) => {
    const b = e.target.closest(".chip-btn"); if (!b) return;
const t = b.dataset.t;
if (on.has(t)) on.delete(t); else on.add(t);
b.classList.toggle("on", on.has(t));
renderAll();
};
$("#prev").onclick = () => { cur = new Date(cur.getFullYear(), cur.getMonth() - 1, 1); renderGrid(); };
$("#next").onclick = () => { cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1); renderGrid(); };
$("#today").onclick = () => { cur = new Date(now.getFullYear(), now.getMonth(), 1); sel = dayKey(Date.now()); renderAll(); };
$("#csv").onclick = exportCSV;

$("#nf").onsubmit = async (e) => {
    e.preventDefault();
const [y, mo, d] = sel.split("-").map(Number);
const isToday = sel === dayKey(Date.now());
const t = isToday ? Date.now() : new Date(y, mo - 1, d, 12, 0, 0).getTime();
await addEvent({ type: "note", machine: $("#nm").value, title: $("#nt").value.trim(), detail: $("#nd").value.trim(), t });
$("#nt").value = ""; $("#nd").value = "";
toast("Note saved");
};

$("#dl").onclick = (e) => {
    const b = e.target.closest(".x"); if (!b) return;
removeEvent(b.dataset.id);
};

function renderGrid() {
    $("#mt").textContent = `${MONTHS[cur.getMonth()]} ${cur.getFullYear()}`;
const byDay = {};
TQ.events.forEach((e) => { if (on.has(e.type)) (byDay[dayKey(e.t)] ||= []).push(e); });

const first = new Date(cur.getFullYear(), cur.getMonth(), 1);
const offset = (first.getDay() + 6) % 7;           // Monday first
// const start = new Date(cur.getFullYear(), cur.getMonth(), 1 - offset);
// const todayK = dayKey(Date.now());
// let html = "";
// for (let i = 0; i < 42; i++) {
// const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
// const k = dayKey(d), evs = byDay[k] || [];
// const types = [...new Set(evs.map((e) => e.type))];
// html += `<button class="day${d.getMonth() !== cur.getMonth() ? " out" : ""}${k === todayK ? " today" : ""}${k === sel ? " sel" : ""}" data-k="${k}">
// <span class="n">${d.getDate()}</span>
// <span class="dots">${types.map((t) => `<i style="--dc:${EV_TYPES[t].color}"></i>`).join("")}${evs.length ? `<span>${evs.length}</span>` : ""}</span></button>`;
// }
$("#days").innerHTML = HTMLAllCollection;
}
$("#days").onclick = (e) => {
    const b = e.target.closest(".day"); if (!b) return;
sel = b.dataset.k;
const [y, m] = sel.split("-").map(Number);
if (m - 1 !== cur.getMonth()) cur = new Date(y, m - 1, 1);
renderAll();
};

function renderDay() {
    const [y, m, d] = sel.split("-").map(Number);
$("#dt").textContent = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
const evs = TQ.events.filter((e) => on.has(e.type) && dayKey(e.t) === sel);
$("#dl").innerHTML = evs.length ? evs.map((e) => {
    const name = e.machine ? (cfg(e.machine) || {}).name || e.machine : "";
return `<li class="ev ${e.type}"><span class="tag">${e.type.toUpperCase()}</span>
<div><b>${esc(e.title)}${e.demo ? "<em>demo</em>" : ""}</b><small>${esc([name, e.detail].filter(Boolean).join(" - "))}</small></div>
<time>${fmtTime(e.t)}</time><button class="x" data-id="${esc(e.id)}" title="Delete" aria-label="Delete event">&times;</button></li>`;
}).join("") : '<li class="empty">Nothing recorded on this day. Alerts, machine connect/disconnect and your notes show up here.</li>';
}

function renderAll() { renderGrid(); renderDay(); }
TQ.on((t) => { if (t === "events") renderAll(); });
renderAll();
}

/* =========================================================
PAGE: SETTINGS
========================================================= */
function pageSettings() {
    const view = $("#view");
    const S = TQ.S;
    const ingest = (apiBase() || location.origin) + "/api/ingest";
    
    view.innerHTML = `
    <form class="settings" id="sf" autocomplete="off">
    <section class="panel">
    <div class="panel-head"><h3>Hardware connection</h3></div>
    <div class="form-grid">
    <label>Server address
    <input id="serverUrl" placeholder="Leave empty to use this page's address" value="${esc(S.serverUrl)}" />
    <small>Example: http://192.168.1.50:3000. If you open the HTML files straight from disk, http://localhost:3000 is used.</small>
    </label>
    <label>Data source
    <select id="dataSource" style="width:100%">
    <option value="auto">Auto: demo data until hardware sends real data</option>
    <option value="demo">Demo only</option>
    <option value="live">Live only: no demo data at all</option>
    </select>
    </label>
    </div>
    <div class="row-inline"><button type="button" class="btn" id="test">Test connection</button><span class="muted" id="testOut">Not tested yet</span></div>
    <div class="code-box">Your ESP32 should POST JSON to: <code>${esc(ingest)}</code><br />Use your PC's network IP instead of "localhost" in the ESP32 code, and use machine ids m1, m2, m3, m4.</div>
    </section>
    
    <section class="panel">
    <div class="panel-head"><h3>Machines</h3></div>
    ${S.machines.map((m) => `
        <div class="m-row" data-id="${m.id}">
        <b>${m.id}</b>
        <input data-f="name" value="${esc(m.name)}" aria-label="Name for ${m.id}" maxlength="24" />
        <input data-f="code" value="${esc(m.code)}" aria-label="Code for ${m.id}" maxlength="24" />
        <select data-f="tag" aria-label="Tag for ${m.id}">${["PROD", "NPD", "TEST"].map((t) => `<option${t === m.tag ? " selected" : ""}>${t}</option>`).join("")}</select>
        <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" data-f="enabled"${m.enabled ? " checked" : ""} />On</label>
        </div>`).join("")}
        </section>
        
        <section class="panel">
        <div class="panel-head"><h3>Alert limits</h3><span class="muted">A reading outside these limits is an alert and is written to the calendar.</span></div>
        ${KEYS.map((k) => `
            <div class="lim-row">
            <b>${METRICS[k].label}</b>
            <label>Min<input type="number" step="any" id="min-${k}" value="${S.limits[k].min}" /></label>
            <label>Max<input type="number" step="any" id="max-${k}" value="${S.limits[k].max}" /></label>
            <span class="muted">${METRICS[k].unit}</span>
            </div>`).join("")}
            </section>
            
            <section class="panel">
            <div class="panel-head"><h3>Alerts and timing</h3></div>
            <div class="form-grid">
            <label>Mark a machine offline after (seconds without data)<input type="number" min="3" id="offlineAfterSec" value="${S.offlineAfterSec}" /></label>
            <label>Repeat the same alert at most every (seconds)<input type="number" min="5" id="alertCooldownSec" value="${S.alertCooldownSec}" /></label>
            <label style="display:flex;align-items:center;gap:10px"><input type="checkbox" id="sound"${S.sound ? " checked" : ""} />Play a beep when an alert happens</label>
            </div>
            </section>
            
            <section class="panel">
            <div class="panel-head"><h3>Data</h3></div>
            <div class="row-inline" style="margin-top:0">
            <button type="button" class="btn" id="csv">Download events (CSV)</button>
            <button type="button" class="btn danger" id="clrLocal">Clear events in this browser</button>
            <button type="button" class="btn danger" id="clrServer">Clear events on server</button>
            <button type="button" class="btn danger" id="reset">Reset all settings</button>
            </div>
            </section>
            
            <div class="savebar"><button class="btn primary" type="submit">Save settings</button><span class="muted" id="saveOut"></span></div>
            </form>`;
            
            $("#dataSource").value = S.dataSource;
            
            $("#test").onclick = async () => {
                const out = $("#testOut");
                out.textContent = "Testing...";
                const prev = TQ.S.serverUrl;
                TQ.S.serverUrl = $("#serverUrl").value;
                try {
                    const h = await api("/api/health");
                    out.textContent = `Connected. ${h.online} of ${h.machines} machines sending data.`;
                    out.style.color = GREEN;
                } catch {
                    out.textContent = "Cannot reach the server. Is `node server.js` running?";
                    out.style.color = RED;
                }
                TQ.S.serverUrl = prev;
            };
            
            $("#csv").onclick = exportCSV;
            $("#clrLocal").onclick = () => {
                if (!confirm("Delete all events saved in this browser?")) return;
                TQ.local = []; saveLocal();
                TQ.events = TQ.events.filter((e) => e.source === "server");
                toast("Browser events cleared");
            };
            $("#clrServer").onclick = async () => {
                if (!confirm("Delete ALL events stored on the server?")) return;
                try { await api("/api/events", { method: "DELETE" }); TQ.events = TQ.events.filter((e) => e.source !== "server"); toast("Server events cleared"); }
                catch { toast("Could not reach server", true); }
            };
            $("#reset").onclick = () => {
                if (!confirm("Reset every setting to default?")) return;
                localStorage.removeItem("tq_settings");
                location.reload();
            };
            
            $("#sf").onsubmit = async (e) => {
                e.preventDefault();
                const next = structuredClone(TQ.S);
                next.serverUrl = $("#serverUrl").value.trim();
                next.dataSource = $("#dataSource").value;
                next.offlineAfterSec = Math.max(3, +$("#offlineAfterSec").value || 15);
                next.alertCooldownSec = Math.max(5, +$("#alertCooldownSec").value || 60);
                next.sound = $("#sound").checked;
                $$(".m-row").forEach((row) => {
                    const m = next.machines.find((x) => x.id === row.dataset.id);
                m.name = $('[data-f="name"]', row).value.trim() || m.id;
            m.code = $('[data-f="code"]', row).value.trim();
        m.tag = $('[data-f="tag"]', row).value;
    m.enabled = $('[data-f="enabled"]', row).checked;
            });
        for (const k of KEYS) {
            const mn = parseFloat($("#min-" + k).value), mx = parseFloat($("#max-" + k).value);
        if (!(mn < mx)) { toast(`${METRICS[k].label}: min must be lower than max`, true); return; }
    next.limits[k] = { min: mn, max: mx };
        }
    TQ.S = next;
saveSettingsLocal();
let msg = "Settings saved";
try { await api("/api/settings", { method: "POST", body: JSON.stringify(next) }); msg += " and sent to the server"; }
catch { msg += " (server not reachable, saved in this browser)"; }
$("#saveOut").textContent = msg;
toast(msg);
            };
}

/* =========================================================
BOOT
========================================================= */
(function boot() {
    const page = document.body.dataset.page || "dashboard";
loadSettings();
initMachines();
loadLocalEvents();
buildShell(page);
seedDemo();

({ dashboard: pageDashboard, graph: pageGraph, calendar: pageCalendar, settings: pageSettings }[page])();

startDemoTicker();
TQ.on((t) => { if (t === "server") updateTop(); });
setInterval(updateTop, 1000);
updateTop();

connectServer();
setInterval(() => { if (!TQ.serverUp) { if (TQ.es) { TQ.es.close(); TQ.es = null; } connectServer(); } }, 8000);
})();