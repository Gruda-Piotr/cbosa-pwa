// Copyright (c) 2026 Gruda-Piotr. Wszelkie prawa zastrzeżone. Licencja testowa – zob. LICENSE.
// CBOSA PWA – statyczne dane z data/*.json (aktualizowane przez GitHub Actions)
// oraz wyszukiwanie w całym CBOSA przez pośrednika (Cloudflare Worker).
import { parseList, parseDoc } from "./parse.js";

const CBOSA = "https://orzeczenia.nsa.gov.pl";
const PAGE = 30;
const view = document.getElementById("view");

const state = {
  meta: null,
  catalog: [],
  rulings: [],
  byId: new Map(),
  symbolNames: new Map(),
  groupNames: new Map(),
  latest: { kind: "all", shown: PAGE },
  theses: { shown: PAGE },
  f: loadFilter(),
  qf: { q: "", kind: "all", thesis: false, final: false, period: "all", group: "all", shown: PAGE },
  remote: new Map(),
  showEmpty: false,
};

// ---------- helpers ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const fold = (s) =>
  String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");

const fmtDate = (iso) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"][Number(m) - 1]} ${y}`;
};

const plural = (n, one, few, many) => {
  const t = n % 10, h = n % 100;
  if (n === 1) return one;
  if (t >= 2 && t <= 4 && (h < 12 || h > 14)) return few;
  return many;
};

const icon = {
  star: '<svg viewBox="0 0 24 24"><path d="M6.5 4h11v16l-5.5-4-5.5 4z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 8l5-5 5 5M5 14v5h14v-5"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
  ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
};

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

const isNSA = (r) => /^NSA/.test(r.court);

// ---------- podział: NSA → izby, WSA → sądy ----------
const CHAMBERS = [["F", "Izba Finansowa", "Finansowa"], ["G", "Izba Gospodarcza", "Gospodarcza"], ["O", "Izba Ogólnoadministracyjna", "Ogólnoadministracyjna"]];
const chamberName = (c) => CHAMBERS.find((x) => x[0] === c)?.[1] || "";
const chamberOf = (r) => (isNSA(r) ? (r.sig.match(/^[IVX]+\s+([FGO])/) || [])[1] || "" : "");

function loadFilter() {
  try { return { court: "all", izba: "all", wsa: "all", ...JSON.parse(localStorage.getItem("cbosa.filter") || "{}") }; }
  catch { return { court: "all", izba: "all", wsa: "all" }; }
}

function applyFilter(items) {
  const f = state.f;
  if (f.court === "all") return items;
  if (f.court === "NSA") return items.filter((r) => isNSA(r) && (f.izba === "all" || r._ch === f.izba));
  return items.filter((r) => !isNSA(r) && (f.wsa === "all" || r.court === f.wsa));
}

function filterBar(base) {
  const f = state.f;
  const nsa = base.filter(isNSA);
  const wsa = base.filter((r) => !isNSA(r));
  const n = (k) => `<span class="sn">${k}</span>`;
  let second = "";
  if (f.court === "NSA") {
    second = seg("izba", [["all", `Wszystkie izby ${n(nsa.length)}`],
      ...CHAMBERS.map(([c, , short]) => [c, `${short} ${n(nsa.filter((r) => r._ch === c).length)}`])], f.izba);
  } else if (f.court === "WSA") {
    const courts = [...wsa.reduce((m, r) => m.set(r.court, (m.get(r.court) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
    if (f.wsa !== "all" && !courts.some(([c]) => c === f.wsa)) courts.push([f.wsa, 0]);
    second = `<select class="select" data-f="wsa" aria-label="Sąd">
      <option value="all">Wszystkie WSA (${wsa.length})</option>
      ${courts.map(([c, k]) => `<option value="${esc(c)}" ${c === f.wsa ? "selected" : ""}>${esc(c)} (${k})</option>`).join("")}
    </select>`;
  }
  return `<div class="filters">
    ${seg("court", [["all", `Wszystkie ${n(base.length)}`], ["NSA", `NSA ${n(nsa.length)}`], ["WSA", `WSA ${n(wsa.length)}`]], f.court)}
    ${second}
  </div>`;
}

function bindFilter(rerender) {
  const save = () => { localStorage.setItem("cbosa.filter", JSON.stringify(state.f)); rerender(); };
  view.querySelectorAll('[data-seg="court"] button, [data-seg="izba"] button').forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.parentElement.dataset.seg;
      state.f[key] = b.dataset.v;
      if (key === "court") { state.f.izba = "all"; state.f.wsa = "all"; }
      save();
    }));
  view.querySelector('[data-f="wsa"]')?.addEventListener("change", (e) => { state.f.wsa = e.target.value; save(); });
}

function filterLabel() {
  const f = state.f;
  if (f.court === "NSA") return f.izba === "all" ? "NSA" : `NSA – ${chamberName(f.izba)}`;
  if (f.court === "WSA") return f.wsa === "all" ? "WSA" : f.wsa;
  return "";
}

function countBySymbol(items) {
  const m = new Map();
  for (const r of items) {
    for (const code of new Set([...r.symbols, ...r.symbols.map((s) => s.slice(0, 3))])) m.set(code, (m.get(code) || 0) + 1);
  }
  return m;
}

// ---------- saved (localStorage) ----------
const saved = {
  all() {
    try { return JSON.parse(localStorage.getItem("cbosa.saved") || "[]"); } catch { return []; }
  },
  has(id) { return this.all().some((r) => r.id === id); },
  toggle(r) {
    let list = this.all();
    const on = !list.some((x) => x.id === r.id);
    list = on ? [{ ...r, savedAt: Date.now() }, ...list] : list.filter((x) => x.id !== r.id);
    localStorage.setItem("cbosa.saved", JSON.stringify(list));
    return on;
  },
};

// ---------- data ----------
async function getJSON(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

async function loadData() {
  const [meta, catalog, rulings] = await Promise.all([
    getJSON("data/meta.json"),
    getJSON("data/catalog.json"),
    getJSON("data/rulings.json"),
  ]);
  state.meta = meta;
  state.catalog = catalog;
  state.rulings = rulings;
  state.byId = new Map(rulings.map((r) => [r.id, r]));
  for (const g of catalog) {
    state.groupNames.set(g.code, g.name);
    for (const s of g.subs) state.symbolNames.set(s.code, s.name);
  }
  for (const r of rulings) {
    r._ch = chamberOf(r);
    r._text = fold([r.sig, r.court, r.kind, r.organ, r.outcome, r.th, ...(r.kw || []),
      ...r.symbols.map((s) => `${s} ${state.symbolNames.get(s) || ""}`)].join(" "));
  }
  const upd = new Date(meta.updated);
  document.getElementById("updated").textContent =
    `Aktualizacja: ${upd.toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" })}.`;
}

// ---------- components ----------
function symbolChip(code) {
  const name = state.symbolNames.get(code) || "";
  return `<a class="chip" href="#/katalog/${code.slice(0, 3)}/${code}" title="${esc(name)}"><b>${code}</b> ${esc(name)}</a>`;
}

function card(r) {
  return `
    <a class="card" href="#/orzeczenie/${r.id}">
      <div class="meta">
        <span class="kind k-${esc(r.kind)}">${esc(r.kind)}</span>
        <span>${esc(r.court)}${r._ch ? ` · ${chamberName(r._ch)}` : ""}</span><span>·</span><span>${fmtDate(r.date)}</span>
        ${r.final ? '<span class="final">· prawomocne</span>' : ""}
      </div>
      <div class="sig">${esc(r.sig)}</div>
      ${r.outcome ? `<div class="outcome">${esc(r.outcome)}</div>` : ""}
      ${r.th ? `<div class="thesis-preview">${esc(r.th)}</div>` : ""}
      ${r.excerpt ? `<div class="outcome">„${esc(r.excerpt)}”</div>` : ""}
      <div class="tags">
        ${r.symbols.map((s) => `<span class="chip"><b>${s}</b> ${esc(state.symbolNames.get(s) || "")}</span>`).join("")}
        ${r.organ ? `<span class="chip">${esc(r.organ)}</span>` : ""}
      </div>
    </a>`;
}

function listWithMore(items, shown, onMoreId) {
  if (!items.length) return '<div class="empty">Brak orzeczeń.</div>';
  return `
    <div class="list">${items.slice(0, shown).map(card).join("")}</div>
    ${items.length > shown ? `<div class="more"><button class="btn" id="${onMoreId}">Pokaż więcej (${items.length - shown})</button></div>` : ""}`;
}

function seg(name, options, value) {
  return `<div class="seg" role="group" data-seg="${name}">
    ${options.map(([v, label]) => `<button type="button" data-v="${v}" aria-pressed="${v === value}">${label}</button>`).join("")}
  </div>`;
}

// ---------- views ----------
function viewLatest() {
  const L = state.latest;
  let items = [...state.rulings];
  items.sort((a, b) => b.date.localeCompare(a.date) || a.sig.localeCompare(b.sig));
  const base = items;
  items = applyFilter(items);
  if (L.kind !== "all") items = items.filter((r) => r.kind === L.kind);

  view.innerHTML = `
    <h1 class="title">Najnowsze orzeczenia</h1>
    <p class="lead">Orzeczenia Naczelnego i wojewódzkich sądów administracyjnych od najnowszych. Podział: NSA według izb, WSA według sądów.</p>
    ${filterBar(base)}
    <div class="toolbar">
      ${seg("kind", [["all", "Każdy rodzaj"], ["Wyrok", "Wyroki"], ["Postanowienie", "Postanowienia"], ["Uchwała", "Uchwały"]], L.kind)}
      <span class="count">${items.length} ${plural(items.length, "orzeczenie", "orzeczenia", "orzeczeń")}</span>
    </div>
    ${listWithMore(items, L.shown, "more")}`;

  bindFilter(() => { L.shown = PAGE; viewLatest(); });
  view.querySelectorAll('[data-seg="kind"] button').forEach((b) =>
    b.addEventListener("click", () => { L.kind = b.dataset.v; L.shown = PAGE; viewLatest(); }));
  view.querySelector("#more")?.addEventListener("click", () => { L.shown += PAGE; viewLatest(); });
}

function viewTheses() {
  const L = state.theses;
  const base = state.rulings.filter((r) => r.th);
  const items = applyFilter(base);
  view.innerHTML = `
    <h1 class="title">Tezy</h1>
    <p class="lead">Najnowsze orzeczenia z tezą – sentencja prawna sformułowana przez sąd. Tezę ma tylko część orzeczeń, głównie NSA.</p>
    ${filterBar(base)}
    <div class="toolbar">
      <span class="count" style="margin-left:0">${items.length} ${plural(items.length, "teza", "tezy", "tez")}${filterLabel() ? ` · ${esc(filterLabel())}` : ""}</span>
    </div>
    ${listWithMore(items, L.shown, "more")}`;
  bindFilter(() => { L.shown = PAGE; viewTheses(); });
  view.querySelector("#more")?.addEventListener("click", () => { L.shown += PAGE; viewTheses(); });
}

function viewCatalogs(params) {
  const q = params.get("q") || "";
  const counts = countBySymbol(applyFilter(state.rulings));
  const render = () => {
    const f = fold(view.querySelector("#gq")?.value ?? q);
    const groups = state.catalog.filter((g) =>
      !f || fold(`${g.code} ${g.name} ${g.subs.map((s) => `${s.code} ${s.name}`).join(" ")}`).includes(f));
    view.querySelector("#groups").innerHTML = groups.length
      ? groups.map((g) => `
        <a class="group ${counts.get(g.code) ? "" : "empty-g"}" href="#/katalog/${g.code}">
          <span class="code">${g.code}</span>
          <span class="name">${esc(g.name)}</span>
          <span class="n">${counts.get(g.code) || 0}</span>
        </a>`).join("")
      : '<div class="empty">Brak katalogów pasujących do wyszukiwania.</div>';
  };
  const total = state.catalog.reduce((n, g) => n + g.subs.length, 0);
  view.innerHTML = `
    <h1 class="title">Katalogi tematyczne</h1>
    <p class="lead">${state.catalog.length} katalogów według symboli spraw CBOSA, ${total} podkatalogów. Liczby: orzeczenia w archiwum aplikacji (ostatnie ${state.meta.groupDays} dni).</p>
    ${filterBar(state.rulings)}
    <div class="toolbar">
      <label class="searchbox">${icon.search}<input id="gq" type="search" placeholder="Filtruj katalogi, np. podatki, budowlane, 6042" value="${esc(q)}" aria-label="Filtruj katalogi"></label>
    </div>
    <div class="groups" id="groups"></div>`;
  render();
  view.querySelector("#gq").addEventListener("input", render);
  bindFilter(() => viewCatalogs(new URLSearchParams({ q: view.querySelector("#gq").value })));
}

function viewGroup(code, sub) {
  const g = state.catalog.find((x) => x.code === code);
  if (!g) return viewNotFound();
  const subObj = sub ? g.subs.find((s) => s.code === sub) : null;
  const inGroup = state.rulings.filter((r) => r.symbols.some((s) => s.startsWith(code)));
  const filtered = applyFilter(inGroup);
  const counts = countBySymbol(filtered);
  const cnt = (c) => counts.get(c) || 0;
  let items = sub ? filtered.filter((r) => r.symbols.includes(sub)) : filtered;
  const subs = state.showEmpty ? g.subs : g.subs.filter((s) => cnt(s.code) || s.code === sub);
  const hidden = g.subs.length - subs.length;
  let shown = PAGE;

  view.innerHTML = `
    <div class="crumbs"><a href="#/katalogi">Katalogi</a><span>›</span><a href="#/katalog/${g.code}">${g.code}</a>${sub ? `<span>›</span><span>${sub}</span>` : ""}</div>
    <h1 class="title">${esc(subObj ? subObj.name : g.name)}</h1>
    <p class="lead">${subObj ? `Symbol ${sub} · katalog ${g.code}: ${esc(g.name)}` : `Symbol ${g.code}`}</p>

    ${filterBar(sub ? inGroup.filter((r) => r.symbols.includes(sub)) : inGroup)}
    <h2 class="section">Podkatalogi${filterLabel() ? ` – ${esc(filterLabel())}` : ""}</h2>
    <div class="subs">
      <a class="sub ${sub ? "" : "active"}" href="#/katalog/${g.code}"><span class="scode">${g.code}</span><span>Wszystkie w katalogu</span><span class="n">${cnt(g.code)}</span></a>
      ${subs.map((s) => `
        <a class="sub ${s.code === sub ? "active" : ""} ${cnt(s.code) ? "" : "zero"}" href="#/katalog/${g.code}/${s.code}">
          <span class="scode">${s.code}</span><span>${esc(s.name)}</span><span class="n">${cnt(s.code)}</span>
        </a>`).join("")}
    </div>
    ${hidden || state.showEmpty ? `<button class="toggle-empty" id="te">${state.showEmpty ? "Ukryj puste podkatalogi" : `Pokaż puste podkatalogi (${hidden})`}</button>` : ""}

    <h2 class="section">Orzeczenia ${sub ? `– symbol ${sub}` : ""}</h2>
    <div id="items"></div>
    <div class="notice">Starsze orzeczenia z tego tematu znajdziesz w <a href="${CBOSA}/cbo/query" target="_blank" rel="noopener">wyszukiwarce CBOSA</a> – wpisz w polu „Symbol sprawy”: <b>${sub || g.code + "*"}</b>.</div>`;

  const draw = () => {
    view.querySelector("#items").innerHTML = listWithMore(items, shown, "more");
    view.querySelector("#more")?.addEventListener("click", () => { shown += PAGE; draw(); });
  };
  draw();
  view.querySelector("#te")?.addEventListener("click", () => { state.showEmpty = !state.showEmpty; viewGroup(code, sub); });
  bindFilter(() => viewGroup(code, sub));
}

// ---------- Szukaj: tryb szybki (archiwum aplikacji) ----------
const PERIODS = [["all", "Każdy okres"], ["7", "7 dni"], ["30", "30 dni"], ["90", "3 miesiące"], ["365", "Rok"]];

function searchTabs(active) {
  return `<div class="modes" role="tablist">
    <a role="tab" href="#/szukaj" aria-selected="${active === "app"}">Szybkie <small>archiwum aplikacji · ${state.rulings.length}</small></a>
    <a role="tab" href="#/szukaj/cbosa" aria-selected="${active === "cbosa"}">Całe CBOSA <small>ponad 1 mln orzeczeń</small></a>
  </div>`;
}

function viewSearch(params) {
  const Q = state.qf;
  if (params.has("q")) Q.q = params.get("q");
  view.innerHTML = `
    <h1 class="title">Szukaj</h1>
    ${searchTabs("app")}
    <div class="toolbar">
      <label class="searchbox">${icon.search}<input id="q" type="search" placeholder="np. II GSK 923/23, gry losowe, SKO Kraków, cash-out" value="${esc(Q.q)}" aria-label="Szukaj" autofocus></label>
    </div>
    <div id="results"></div>`;

  const input = view.querySelector("#q");
  const run = () => {
    Q.q = input.value;
    history.replaceState(null, "", `#/szukaj${Q.q ? `?q=${encodeURIComponent(Q.q)}` : ""}`);
    const words = fold(Q.q).split(/\s+/).filter(Boolean);
    const since = Q.period === "all" ? "" : new Date(Date.now() - Number(Q.period) * 864e5).toISOString().slice(0, 10);
    let all = state.rulings.filter((r) =>
      words.every((w) => r._text.includes(w))
      && (Q.kind === "all" || r.kind === Q.kind)
      && (!Q.thesis || r.th)
      && (!Q.final || r.final)
      && (!since || r.date >= since)
      && (Q.group === "all" || r.symbols.some((s) => s.startsWith(Q.group))));
    all = all.sort((a, b) => b.date.localeCompare(a.date));
    const items = applyFilter(all);
    const out = view.querySelector("#results");
    out.innerHTML = `
      ${filterBar(all)}
      <div class="quick">
        ${seg("qkind", [["all", "Każdy rodzaj"], ["Wyrok", "Wyroki"], ["Postanowienie", "Postanowienia"], ["Uchwała", "Uchwały"]], Q.kind)}
        <button class="pill" data-q="thesis" aria-pressed="${Q.thesis}">Z tezą</button>
        <button class="pill" data-q="final" aria-pressed="${Q.final}">Prawomocne</button>
        <select class="select" data-q="period" aria-label="Okres">${PERIODS.map(([v, l]) => `<option value="${v}" ${v === Q.period ? "selected" : ""}>${l}</option>`).join("")}</select>
        <select class="select" data-q="group" aria-label="Katalog"><option value="all">Wszystkie katalogi</option>
          ${state.catalog.map((g) => `<option value="${g.code}" ${g.code === Q.group ? "selected" : ""}>${g.code} ${esc(g.name.slice(0, 60))}</option>`).join("")}</select>
        ${quickActive() ? '<button class="pill pill-clear" id="qclear">Wyczyść filtry</button>' : ""}
      </div>
      <div class="toolbar"><span class="count" style="margin-left:0">${items.length} ${plural(items.length, "wynik", "wyniki", "wyników")}</span></div>
      ${listWithMore(items, Q.shown, "more")}
      <div class="notice">Nie ma tu tego, czego szukasz? Przeszukaj <a href="#/szukaj/cbosa${Q.q ? `?q=${encodeURIComponent(Q.q)}` : ""}">całe CBOSA</a> – ponad milion orzeczeń, wszystkie filtry.</div>`;
    out.querySelector("#more")?.addEventListener("click", () => { Q.shown += PAGE; run(); });
    out.querySelectorAll('[data-seg="qkind"] button').forEach((b) => b.addEventListener("click", () => { Q.kind = b.dataset.v; Q.shown = PAGE; run(); }));
    out.querySelectorAll("button[data-q]").forEach((b) => b.addEventListener("click", () => { Q[b.dataset.q] = !Q[b.dataset.q]; Q.shown = PAGE; run(); }));
    out.querySelectorAll("select[data-q]").forEach((s) => s.addEventListener("change", () => { Q[s.dataset.q] = s.value; Q.shown = PAGE; run(); }));
    out.querySelector("#qclear")?.addEventListener("click", () => { Object.assign(Q, { kind: "all", thesis: false, final: false, period: "all", group: "all", shown: PAGE }); run(); });
    bindFilter(() => { Q.shown = PAGE; run(); });
  };
  let t;
  input.addEventListener("input", () => { clearTimeout(t); Q.shown = PAGE; t = setTimeout(run, 150); });
  run();
  input.focus();
}

function quickActive() {
  const Q = state.qf;
  return Q.kind !== "all" || Q.thesis || Q.final || Q.period !== "all" || Q.group !== "all";
}

// ---------- Szukaj: całe CBOSA (przez pośrednika) ----------
const COURTS = ["Naczelny Sąd Administracyjny", ...["Białymstoku", "Bydgoszczy", "Gdańsku", "Gliwicach", "Gorzowie Wlkp.", "Kielcach",
  "Krakowie", "Lublinie", "Łodzi", "Olsztynie", "Opolu", "Poznaniu", "Rzeszowie", "Szczecinie", "Warszawie"].map((c) => `Wojewódzki Sąd Administracyjny w ${c}`),
"Wojewódzki Sąd Administracyjny we Wrocławiu", "NSA w Warszawie (przed reformą)",
...["Białymstoku", "Bydgoszczy", "Gdańsku", "Katowicach", "Krakowie", "Lublinie", "Łodzi", "Poznaniu", "Rzeszowie", "Szczecinie"].map((c) => `NSA oz. w ${c}`),
"NSA oz. we Wrocławiu"];
const TRI = [["final", "Prawomocne"], ["ending", "Kończące sprawę"], ["thesis", "Z tezą"], ["reasons", "Z uzasadnieniem"], ["dissent", "Ze zdaniem odrębnym"]];
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const PRESETS = [
  ["Uchwały NSA", { court: "Naczelny Sąd Administracyjny", kind: "Uchwała" }],
  ["NSA – ostatni miesiąc", { court: "Naczelny Sąd Administracyjny", from: daysAgo(30) }],
  ["Z tezą – ostatni rok", { thesis: "t", from: daysAgo(365) }],
  ["Prawomocne wyroki – rok", { kind: "Wyrok", final: "t", from: daysAgo(365) }],
  ["Ze zdaniem odrębnym", { dissent: "t" }],
  ["Glosowane", { glos: "1" }],
];

function apiBase() {
  return (localStorage.getItem("cbosa.api") || window.CBOSA_CONFIG?.apiBase || "").replace(/\/+$/, "");
}

let dicts = null;
async function loadDicts() {
  if (!dicts) dicts = await getJSON("data/dicts.json").catch(() => ({ organy: [], hasla: [] }));
  return dicts;
}

function cbosaForm(p) {
  const v = (k) => esc(p.get(k) || "");
  const opt = (k, val, label, def) => `<option value="${esc(val)}" ${(p.get(k) || def) === val ? "selected" : ""}>${esc(label)}</option>`;
  const more = ["judge", "organ", "kw", "act", "prov", "pub", "glos", "ending", "reasons", "dissent", "odm"].some((k) => p.get(k));
  return `
  <form id="cf" class="cform" autocomplete="off">
    <div class="presets">${PRESETS.map(([l], i) => `<button type="button" class="pill" data-preset="${i}">${l}</button>`).join("")}</div>
    <div class="frow">
      <label class="searchbox grow">${icon.search}<input name="q" type="search" value="${v("q")}" placeholder="Szukane słowa, np. członek zarządu odpowiedzialność" aria-label="Szukane słowa"></label>
      <select name="scope" class="select" aria-label="Gdzie szukać">${["gdziekolwiek", "w sentencji", "w tezach", "w uzasadnieniu"].map((s) => opt("scope", s, s === "gdziekolwiek" ? "w całej treści" : s, "gdziekolwiek")).join("")}</select>
    </div>
    <div class="fgrid">
      <label>Sygnatura<input name="sig" value="${v("sig")}" placeholder="np. II FSK 960/25 lub II FSK"></label>
      <label>Sąd<select name="court"><option value="">dowolny</option>${COURTS.map((c) => opt("court", c, c.replace("Wojewódzki Sąd Administracyjny", "WSA"), "")).join("")}</select></label>
      <label>Rodzaj<select name="kind">${["dowolny", "Wyrok", "Postanowienie", "Uchwała"].map((k) => opt("kind", k, k, "dowolny")).join("")}</select></label>
      <label>Symbol sprawy<input name="sym" list="dl-sym" value="${v("sym")}" placeholder="np. 6042 albo 611*"></label>
      <label>Data od<input name="from" type="date" value="${v("from")}"></label>
      <label>Data do<input name="to" type="date" value="${v("to")}"></label>
    </div>
    <div class="dates">${[["30 dni", 30], ["6 mies.", 182], ["Rok", 365], ["5 lat", 1826]].map(([l, d]) => `<button type="button" class="pill" data-days="${d}">${l}</button>`).join("")}<button type="button" class="pill" data-days="0">Bez daty</button></div>
    <div class="tri">${TRI.map(([k, l]) => `<label>${l}<select name="${k}">${opt(k, "", "dowolnie", "")}${opt(k, "t", "tak", "")}${opt(k, "n", "nie", "")}</select></label>`).join("")}</div>
    <details ${more ? "open" : ""}><summary>Więcej filtrów: sędzia, organ, hasła, przepisy, publikacje</summary>
      <div class="fgrid">
        <label>Sędzia<input name="judge" value="${v("judge")}" placeholder="imię i nazwisko"></label>
        <label>Funkcja sędziego<select name="role">${["dowolna", "przewodniczący", "sprawozdawca", "autor uzasadnienia"].map((k) => opt("role", k, k, "dowolna")).join("")}</select></label>
        <label>Rodzaj skarżonego organu<input name="organ" list="dl-organ" value="${v("organ")}" placeholder="np. Samorządowe Kolegium Odwoławcze"></label>
        <label>Hasła tematyczne<input name="kw" list="dl-kw" value="${v("kw")}" placeholder="np. Podatek od nieruchomości"></label>
        <label class="span2">Akt prawny<input name="act" value="${v("act")}" placeholder="np. Ustawa z dnia 29 sierpnia 1997 r. - Ordynacja podatkowa"></label>
        <label>Przepis<input name="prov" value="${v("prov")}" placeholder="np. art. 116"></label>
      </div>
      <div class="checks">
        <label><input type="checkbox" name="odm" value="1" ${p.get("odm") ? "checked" : ""}> Szukaj z odmianą słów</label>
        <label><input type="checkbox" name="pub" value="1" ${p.get("pub") ? "checked" : ""}> Opublikowane w urzędowym zbiorze</label>
        <label><input type="checkbox" name="glos" value="1" ${p.get("glos") ? "checked" : ""}> Glosowane</label>
      </div>
    </details>
    <div class="factions">
      <button class="btn btn-primary" type="submit">${icon.search}Szukaj w CBOSA</button>
      <button class="btn" type="button" id="creset">Wyczyść</button>
    </div>
    <datalist id="dl-sym">${state.catalog.flatMap((g) => [`<option value="${g.code}*">${esc(g.name)}</option>`, ...g.subs.map((s) => `<option value="${s.code}">${esc(s.name)}</option>`)]).join("")}</datalist>
    <datalist id="dl-organ"></datalist><datalist id="dl-kw"></datalist>
  </form>`;
}

function setupNotice() {
  return `<div class="notice">
    <b>Wyszukiwarka całego CBOSA nie jest jeszcze połączona.</b> Potrzebny jest darmowy pośrednik (Cloudflare Worker) – instrukcja w README projektu.
    Do tego czasu możesz użyć <a href="${CBOSA}/cbo/query" target="_blank" rel="noopener">formularza CBOSA ↗</a>.
    <form id="apiform" class="frow" style="margin-top:10px">
      <input name="api" class="grow" placeholder="Adres pośrednika, np. https://cbosa-proxy.twoja-nazwa.workers.dev" value="${esc(localStorage.getItem("cbosa.api") || "")}">
      <button class="btn" type="submit">Zapisz</button>
    </form></div>`;
}

async function viewCbosa(params) {
  const api = apiBase();
  const hasQuery = [...params.keys()].some((k) => k !== "page");
  view.innerHTML = `
    <h1 class="title">Szukaj</h1>
    ${searchTabs("cbosa")}
    <p class="lead">Wyszukiwanie w pełnej Centralnej Bazie Orzeczeń Sądów Administracyjnych – wszystkie lata, wszystkie filtry CBOSA.</p>
    ${api ? "" : setupNotice()}
    ${cbosaForm(params)}
    <div id="cres"></div>`;

  const form = view.querySelector("#cf");
  const go = (p) => { location.hash = `#/szukaj/cbosa?${p.toString()}`; };
  const formParams = () => {
    const p = new URLSearchParams();
    for (const [k, val] of new FormData(form)) {
      if (!val || (k === "scope" && val === "gdziekolwiek") || (k === "kind" && val === "dowolny") || (k === "role" && val === "dowolna")) continue;
      p.set(k, val);
    }
    return p;
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); go(formParams()); });
  view.querySelector("#creset").addEventListener("click", () => { location.hash = "#/szukaj/cbosa"; });
  view.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => go(new URLSearchParams(PRESETS[b.dataset.preset][1]))));
  view.querySelectorAll("[data-days]").forEach((b) => b.addEventListener("click", () => {
    const d = Number(b.dataset.days);
    form.from.value = d ? daysAgo(d) : "";
    form.to.value = d ? daysAgo(0) : "";
  }));
  view.querySelector("#apiform")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = e.target.api.value.trim();
    if (val && !/^https:\/\//.test(val)) return toast("Adres musi zaczynać się od https://");
    if (val) localStorage.setItem("cbosa.api", val); else localStorage.removeItem("cbosa.api");
    toast(val ? "Zapisano adres pośrednika" : "Usunięto adres");
    route();
  });
  loadDicts().then((d) => {
    view.querySelector("#dl-organ")?.replaceChildren(...d.organy.map((o) => new Option(o)));
    view.querySelector("#dl-kw")?.replaceChildren(...d.hasla.map((o) => new Option(o)));
  });

  if (!hasQuery || !api) return;
  const myHash = location.hash;
  const out = view.querySelector("#cres");
  out.innerHTML = '<div class="loading">Szukam w CBOSA…</div>';
  const page = Number(params.get("page") || 1);
  try {
    const res = await fetch(`${api}/search?${params.toString()}`);
    if (!res.ok) throw new Error(await res.text());
    const data = parseList(await res.text());
    if (location.hash !== myHash) return;
    for (const r of data.items) { r._ch = chamberOf(r); state.remote.set(r.id, r); }
    const pageLink = (n) => { const p = new URLSearchParams(params); p.set("page", n); return `#/szukaj/cbosa?${p.toString()}`; };
    out.innerHTML = data.items.length ? `
      <div class="toolbar"><span class="count" style="margin-left:0">Znaleziono ${data.total.toLocaleString("pl-PL")} ${plural(data.total, "orzeczenie", "orzeczenia", "orzeczeń")} · strona ${data.page} z ${data.pages.toLocaleString("pl-PL")}</span></div>
      <div class="list">${data.items.map(card).join("")}</div>
      <div class="pager">
        ${page > 1 ? `<a class="btn" href="${pageLink(page - 1)}">← Poprzednia</a>` : "<span></span>"}
        <span>${data.page} / ${data.pages.toLocaleString("pl-PL")}</span>
        ${page < data.pages && page < 1000 ? `<a class="btn" href="${pageLink(page + 1)}">Następna →</a>` : "<span></span>"}
      </div>`
      : `<div class="empty">${data.error ? `CBOSA zwróciła: ${esc(data.error)}` : "Nie znaleziono orzeczeń spełniających warunki. Spróbuj poluzować filtry."}</div>`;
    if (page > 1) out.scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    out.innerHTML = `<div class="empty">Nie udało się połączyć z CBOSA przez pośrednika (${esc(String(err.message).slice(0, 120))}).</div>`;
  }
}

function viewSaved() {
  const list = saved.all();
  view.innerHTML = `
    <h1 class="title">Zapisane</h1>
    <p class="lead">Orzeczenia zapisane na tym urządzeniu. Treść zapisanych orzeczeń jest dostępna także offline.</p>
    ${list.length ? `<div class="list">${list.map(card).join("")}</div>`
      : '<div class="empty">Nic jeszcze nie zapisano. Otwórz orzeczenie i wybierz „Zapisz”.</div>'}`;
}

function paras(text) {
  return text.split(/\n\n+/).map((p) => `<p>${esc(p)}</p>`).join("");
}

async function viewDoc(id) {
  let r = state.byId.get(id) || saved.all().find((x) => x.id === id) || state.remote.get(id);
  let d = null;
  if (r?.d && !r.remote) {
    view.innerHTML = '<div class="loading">Wczytywanie treści…</div>';
    try { d = await getJSON(`data/doc/${id}.json`); } catch { d = null; }
    if (location.hash !== `#/orzeczenie/${id}`) return;
  }
  if (!d && apiBase() && /^[0-9A-Fa-f]{6,20}$/.test(id)) {
    view.innerHTML = '<div class="loading">Pobieranie orzeczenia z CBOSA…</div>';
    try {
      const res = await fetch(`${apiBase()}/doc/${id}`);
      if (res.ok) {
        const parsed = parseDoc(await res.text(), id);
        d = parsed.detail;
        r = { ...parsed.ruling, ...(r || {}), d: 1, remote: 1 };
        if (!r.sig) r = { ...r, ...parsed.ruling };
        r._ch = chamberOf(r);
        state.remote.set(id, r);
      }
    } catch { /* offline albo błąd pośrednika – pokaż to, co mamy */ }
    if (location.hash !== `#/orzeczenie/${id}`) return;
  }
  if (!r) return viewNotFound();
  const isSaved = saved.has(id);
  const symbols = d?.symbolText?.length ? d.symbolText.map((t) => (t.match(/^(6\d{2,3})/) || [])[1]).filter(Boolean) : r.symbols;
  const facts = [
    ["Sąd", d ? r.court.replace(/^WSA/, "Wojewódzki Sąd Administracyjny").replace(/^NSA$/, "Naczelny Sąd Administracyjny") : r.court],
    ["Data orzeczenia", `${fmtDate(r.date)}${d ? (d.final ? " · prawomocne" : " · nieprawomocne") : ""}`],
    ["Data wpływu", d?.received && fmtDate(d.received)],
    ["Sędziowie", d?.judges?.join("\n")],
    ["Skarżony organ", d?.organ || r.organ],
    ["Treść wyniku", d?.outcome || r.outcome],
    ["Sygn. powiązane", d?.related?.join("\n")],
    ["Powołane przepisy", d?.provisions],
  ].filter(([, v]) => v);

  view.innerHTML = `
    <div class="crumbs"><a href="javascript:history.back()">← Wróć</a></div>
    <section class="doc-head">
      <div class="meta"><span class="kind k-${esc(r.kind)}">${esc(r.kind)}</span><span>${esc(r.court)}</span>${chamberOf(r) ? `<span>${chamberName(chamberOf(r))}</span>` : ""}<span>${fmtDate(r.date)}</span></div>
      <div class="sig">${esc(r.sig)}</div>
      <div class="tags" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
        ${symbols.map(symbolChip).join("")}
        ${(d?.keywords || r.kw || []).map((k) => `<a class="chip" href="#/szukaj?q=${encodeURIComponent(k)}">${esc(k)}</a>`).join("")}
      </div>
      <div class="actions">
        <button class="btn" id="save" aria-pressed="${isSaved}">${icon.star}<span>${isSaved ? "Zapisane" : "Zapisz"}</span></button>
        <button class="btn" id="copy">${icon.copy}Kopiuj sygnaturę</button>
        ${navigator.share ? `<button class="btn" id="share">${icon.share}Udostępnij</button>` : ""}
        <a class="btn btn-primary" href="${CBOSA}/doc/${id}" target="_blank" rel="noopener">${icon.ext}Otwórz w CBOSA</a>
      </div>
    </section>

    ${d?.thesis ? `<section class="block"><h3>Teza</h3><div class="prose thesis">${paras(d.thesis)}</div></section>` : ""}
    ${d?.sentence ? `<section class="block"><h3>Sentencja</h3><div class="prose">${paras(d.sentence)}</div></section>` : ""}
    ${d?.reasons ? `<section class="block"><h3>Uzasadnienie</h3><div class="prose ${d.reasons.length > 2500 ? "clamp" : ""}" id="reasons">${paras(d.reasons)}</div>
      ${d.reasons.length > 2500 ? '<div class="more"><button class="btn" id="expand">Pokaż całe uzasadnienie</button></div>' : ""}</section>` : ""}
    ${d?.dissent ? `<section class="block"><h3>Zdanie odrębne</h3><div class="prose">${paras(d.dissent)}</div></section>` : ""}
    ${!d ? `<div class="notice">Pełna treść tego orzeczenia nie została jeszcze pobrana do aplikacji. Przeczytasz ją w CBOSA (przycisk „Otwórz w CBOSA”).</div>` : ""}

    <section class="block"><h3>Informacje</h3><dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl></section>`;

  view.querySelector("#expand")?.addEventListener("click", (e) => {
    view.querySelector("#reasons").classList.remove("clamp");
    e.target.closest(".more").remove();
  });
  view.querySelector("#save").addEventListener("click", (e) => {
    const { _text, ...plain } = r;
    const on = saved.toggle(plain);
    const b = e.currentTarget;
    b.setAttribute("aria-pressed", on);
    b.querySelector("span").textContent = on ? "Zapisane" : "Zapisz";
    if (on && r.d && !r.remote) caches?.open("cbosa-docs").then((c) => c.add(`data/doc/${id}.json`)).catch(() => {});
    toast(on ? "Zapisano na tym urządzeniu" : "Usunięto z zapisanych");
  });
  view.querySelector("#copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(r.sig); toast("Skopiowano sygnaturę"); } catch { toast(r.sig); }
  });
  view.querySelector("#share")?.addEventListener("click", () =>
    navigator.share({ title: `${r.sig} – ${r.kind} ${r.court}`, url: `${CBOSA}/doc/${id}` }).catch(() => {}));
}

function viewNotFound() {
  view.innerHTML = '<div class="empty">Nie znaleziono. <a href="#/">Wróć do najnowszych</a>.</div>';
}

// ---------- router ----------
function route() {
  const [path, query = ""] = location.hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  const params = new URLSearchParams(query);
  const tab = { tezy: "theses", katalogi: "catalog", katalog: "catalog", szukaj: "search", zapisane: "saved", orzeczenie: "" }[parts[0]] ?? "latest";
  document.querySelectorAll("[data-tab]").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));

  switch (parts[0]) {
    case undefined: viewLatest(); break;
    case "tezy": viewTheses(); break;
    case "katalogi": viewCatalogs(params); break;
    case "katalog": viewGroup(parts[1], parts[2]); break;
    case "szukaj": parts[1] === "cbosa" ? viewCbosa(params) : viewSearch(params); break;
    case "zapisane": viewSaved(); break;
    case "orzeczenie": viewDoc(parts[1]); break;
    default: viewNotFound();
  }
  if (parts[0] !== "szukaj") window.scrollTo(0, 0);
}

// ---------- PWA ----------
let deferredInstall;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  document.getElementById("install").hidden = false;
});
document.getElementById("install").addEventListener("click", async () => {
  if (!deferredInstall) return;
  deferredInstall.prompt();
  await deferredInstall.userChoice;
  deferredInstall = null;
  document.getElementById("install").hidden = true;
});

const setOnline = () => { document.getElementById("offline").hidden = navigator.onLine; };
window.addEventListener("online", setOnline);
window.addEventListener("offline", setOnline);
setOnline();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// ---------- start ----------
try {
  await loadData();
  window.addEventListener("hashchange", route);
  route();
} catch (err) {
  view.innerHTML = `<div class="empty">Nie udało się wczytać danych (${esc(err.message)}). Sprawdź połączenie i odśwież stronę.</div>`;
}
