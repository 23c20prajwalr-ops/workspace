#!/usr/bin/env node
/* =========================================================
TATTVIQ server  (Node 18+, no npm packages needed)

Run:   node server.js
Open:  http://localhost:3000

ESP32 sends:   POST /api/ingest
{"machine":"m1","humidity":55,"temp":31.2,"pressure":1008,"length":88}

It also:
- streams readings live to the dashboard (Server-Sent Events)
- writes alerts / online / offline events to data/events.json
- remembers settings and recent history across restarts
========================================================= */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
fs.mkdirSync(DATA, { recursive: true });

const FILE = {
    settings: path.join(DATA, "settings.json"),
    events: path.join(DATA, "events.json"),
    history: path.join(DATA, "history.json"),
};
const KEYS = ["humidity", "temp", "pressure", "length"];
const LABEL = { humidity: "Humidity", temp: "Temperature", pressure: "Pressure", length: "Length" };
const UNIT = { humidity: "%", temp: "degC", pressure: "hPa", length: "cm" };
const MAXP = 900;

/* ---------- storage helpers ---------- */
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const writeJSON = (f, v) => { try { fs.writeFileSync(f, JSON.stringify(v)); } catch (e) { console.error("Could not write", f, e.message); } };

const DEFAULT_SETTINGS = {
    offlineAfterSec: 15,
    alertCooldownSec: 60,
    machines: [
        { id: "m1", name: "Machine 1", code: "TQ-EOP-0001", tag: "PROD", enabled: true },
        { id: "m2", name: "Machine 2", code: "TQ-EOP-0002", tag: "PROD", enabled: true },
        { id: "m3", name: "Machine 3", code: "TQ-EOP-0003", tag: "NPD", enabled: true },
        { id: "m4", name: "Machine 4", code: "TQ-EOP-0004", tag: "PROD", enabled: true },
    ],
    limits: {
        humidity: { min: 30, max: 70 },
        temp: { min: 18, max: 45 },
        pressure: { min: 990, max: 1030 },
        length: { min: 20, max: 180 },
    },
};

let settings = { ...DEFAULT_SETTINGS, ...readJSON(FILE.settings, {}) };
let events = readJSON(FILE.events, []);
const savedHistory = readJSON(FILE.history, {});
const machines = {};
let historyDirty = false;

const nameOf = (id) => (settings.machines.find((m) => m.id === id) || {}).name || id;

function mach(id) {
    if (!machines[id]) {
        const pts = Array.isArray(savedHistory[id]) ? savedHistory[id] : [];
        machines[id] = { points: pts, lastSeen: pts.length ? pts[pts.length - 1].t : 0, online: false, cool: {} };
    }
    return machines[id];
}

/* ---------- live stream (SSE) ---------- */
const clients = new Set();
function broadcast(name, data) {
    const msg = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(msg);
}
setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 15000);

/* ---------- events ---------- */
function addEvent(type, machine, title, detail, extra = {}) {
    const ev = {
        id: "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        t: Date.now(), type, machine: machine || "", title, detail: detail || "", ...extra,
    };
    events.push(ev);
    if (events.length > 5000) events = events.slice(-5000);
    writeJSON(FILE.events, events);
    broadcast("event", ev);
    console.log(`[event] ${type.toUpperCase()}  ${title}  ${detail || ""}`);
    return ev;
}

/* ---------- ingest a hardware reading ---------- */
function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

function ingest(body) {
    const id = String(body.machine || "").toLowerCase();
    const cfg = settings.machines.find((m) => m.id === id);
    if (!cfg) throw httpErr(400, "unknown machine id: " + id + " (use m1, m2, m3 or m4)");

    const p = { t: Date.now() };
    let n = 0;
    for (const k of KEYS) {
        const raw = body[k];
        if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) { p[k] = Math.round(Number(raw) * 100) / 100; n++; }
    }
    if (!n) throw httpErr(400, "no numeric sensor values in request");

    const m = mach(id);
    const last = m.points[m.points.length - 1];
    KEYS.forEach((k) => { if (p[k] === undefined) p[k] = last && last[k] !== undefined ? last[k] : null; });

    const wasOnline = m.online;
    m.points.push(p);
    if (m.points.length > MAXP) m.points.splice(0, m.points.length - MAXP);
    m.lastSeen = p.t;
    m.online = true;
    historyDirty = true;

    if (!wasOnline) addEvent("status", id, `${cfg.name} connected`, "Hardware is sending data");

    for (const k of KEYS) {
        const v = p[k], L = settings.limits[k];
        if (v == null || !L) continue;
        const dir = v < L.min ? "below" : v > L.max ? "above" : null;
        if (!dir) continue;
        if (p.t - (m.cool[k] || 0) < settings.alertCooldownSec * 1000) continue;
        m.cool[k] = p.t;
        addEvent("alert", id, `${cfg.name}: ${LABEL[k]} ${dir} limit`, `${v} ${UNIT[k]} (allowed ${L.min} to ${L.max} ${UNIT[k]})`);
    }

    broadcast("reading", { machine: id, point: p });
    return p;
}

/* mark machines offline when data stops */
setInterval(() => {
    const now = Date.now();
for (const [id, m] of Object.entries(machines)) {
    if (m.online && now - m.lastSeen > settings.offlineAfterSec * 1000) {
        m.online = false;
    addEvent("status", id, `${nameOf(id)} went offline`, `No data for ${settings.offlineAfterSec} seconds`);
}
}
}, 3000);

/* save history now and then */
function saveHistory() {
    if (!historyDirty) return;
const out = {};
for (const [id, m] of Object.entries(machines)) out[id] = m.points.slice(-MAXP);
writeJSON(FILE.history, out);
historyDirty = false;
}
setInterval(saveHistory, 20000);

/* ---------- http helpers ---------- */
function cors(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}
function send(res, status, obj) {
    res.writeHead(status, { "Content-Type": "application/json" });
res.end(JSON.stringify(obj));
}
function readBody(req, limit = 1e6) {
    return new Promise((resolve, reject) => {
        let s = "";
    req.on("data", (c) => { s += c; if (s.length > limit) { reject(httpErr(413, "body too large")); req.destroy(); } });
req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(httpErr(400, "invalid JSON")); } });
req.on("error", reject);
});
}

/* ---------- API routes ---------- */
async function handleApi(req, res, url) {
    const p = url.pathname, method = req.method;

if (p === "/api/health" && method === "GET") {
    const online = Object.values(machines).filter((m) => m.online).length;
return send(res, 200, { ok: true, name: "tattviq", time: Date.now(), machines: settings.machines.length, online });
}

if (p === "/api/ingest" && method === "POST") {
    const body = await readBody(req);
const list = Array.isArray(body) ? body : [body];
const out = list.map(ingest);
return send(res, 200, { ok: true, saved: out.length });
}

if (p === "/api/state" && method === "GET") {
    const out = {};
for (const c of settings.machines) {
    const m = mach(c.id);
out[c.id] = { points: m.points, lastSeen: m.lastSeen, online: m.online };
}
return send(res, 200, { serverTime: Date.now(), machines: out });
}

if (p === "/api/stream" && method === "GET") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "X-Accel-Buffering": "no" });
res.write("retry: 3000\n\n");
clients.add(res);
req.on("close", () => clients.delete(res));
return;
}

if (p === "/api/events" && method === "GET") {
    const from = Number(url.searchParams.get("from")) || 0;
const to = Number(url.searchParams.get("to")) || Infinity;
return send(res, 200, events.filter((e) => e.t >= from && e.t <= to).slice(-2000));
}

if (p === "/api/events" && method === "POST") {
    const b = await readBody(req);
const title = String(b.title || "").trim().slice(0, 120);
if (!title) throw httpErr(400, "title is required");
const type = ["alert", "status", "system", "note"].includes(b.type) ? b.type : "note";
const ev = addEvent(type, String(b.machine || ""), title, String(b.detail || "").slice(0, 400), { t: Number(b.t) || Date.now() });
return send(res, 200, ev);
}

if (p === "/api/events" && method === "DELETE") {
    events = [];
writeJSON(FILE.events, events);
return send(res, 200, { ok: true });
}

if (p.startsWith("/api/events/") && method === "DELETE") {
    const id = decodeURIComponent(p.slice("/api/events/".length));
events = events.filter((e) => e.id !== id);
writeJSON(FILE.events, events);
return send(res, 200, { ok: true });
}

if (p === "/api/settings" && method === "GET") return send(res, 200, settings);

if (p === "/api/settings" && method === "POST") {
    const b = await readBody(req);
const next = { ...settings };
if (Number.isFinite(+b.offlineAfterSec)) next.offlineAfterSec = Math.max(3, +b.offlineAfterSec);
if (Number.isFinite(+b.alertCooldownSec)) next.alertCooldownSec = Math.max(5, +b.alertCooldownSec);
if (Array.isArray(b.machines)) {
    next.machines = DEFAULT_SETTINGS.machines.map((d) => {
        const x = b.machines.find((m) => m.id === d.id) || {};
    return { id: d.id, name: String(x.name || d.name).slice(0, 24), code: String(x.code || d.code).slice(0, 24), tag: ["PROD", "NPD", "TEST"].includes(x.tag) ? x.tag : d.tag, enabled: x.enabled !== false };
});
}
if (b.limits && typeof b.limits === "object") {
    next.limits = { ...settings.limits };
for (const k of KEYS) {
    const L = b.limits[k];
if (L && Number.isFinite(+L.min) && Number.isFinite(+L.max) && +L.min < +L.max) next.limits[k] = { min: +L.min, max: +L.max };
}
}
settings = next;
writeJSON(FILE.settings, settings);
return send(res, 200, { ok: true });
}

throw httpErr(404, "not found");
}

/* ---------- static files (only the dashboard files) ---------- */
const STATIC = {
    "/": "index.html", "/index.html": "index.html", "/graph.html": "graph.html",
"/calendar.html": "calendar.html", "/settings.html": "settings.html",
"/style.css": "style.css", "/app.js": "app.js",
};
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

function serveStatic(req, res, p) {
    const file = STATIC[p];
if (!file) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Not found"); }
let target = path.join(ROOT, file);
// forgiving fallback: some people save it as "calender.html"
if (file === "calendar.html" && !fs.existsSync(target) && fs.existsSync(path.join(ROOT, "calender.html"))) {
    target = path.join(ROOT, "calender.html");
}
fs.readFile(target, (err, buf) => {
    if (err) {
        res.writeHead(500, { "Content-Type": "text/plain" });
    return res.end(`Could not read "${file}".\nLooked in: ${ROOT}\nMake sure ${file} is saved in that exact folder with that exact name.`);
}
res.writeHead(200, { "Content-Type": MIME[path.extname(file)], "Cache-Control": "no-cache" });
res.end(buf);
});
}

/* ---------- start ---------- */
const server = http.createServer(async (req, res) => {
    cors(res);
if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
const url = new URL(req.url, "http://localhost");
try {
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
return serveStatic(req, res, url.pathname);
} catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.message });
if (!e.status) console.error(e);
}
});

server.listen(PORT, "0.0.0.0", () => {
    console.log("\nTATTVIQ server is running\n");
console.log(`  Dashboard:   http://localhost:${PORT}`);
const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal);
ips.forEach((i) => console.log(`  ESP32 URL:   http://${i.address}:${PORT}/api/ingest`));
console.log("\n  Waiting for hardware...  (test without hardware: node fake-hardware.js)\n");
});

function shutdown() { saveHistory(); process.exit(0); }
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
