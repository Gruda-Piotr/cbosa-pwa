// CBOSA PWA – statyczne dane z data/*.json (aktualizowane przez GitHub Actions).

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

function viewSearch(params) {
  const q0 = params.get("q") || "";
  view.innerHTML = `
    <h1 class="title">Szukaj</h1>
    <p class="lead">Przeszukuje ${state.rulings.length} orzeczeń w archiwum aplikacji: sygnatury, sądy, organy, wyniki, hasła tematyczne i symbole.</p>
    <div class="toolbar">
      <label class="searchbox">${icon.search}<input id="q" type="search" placeholder="np. II GSK 923/23, gry losowe, SKO Kraków" value="${esc(q0)}" aria-label="Szukaj" autofocus></label>
    </div>
    <div id="results"></div>
    <div class="notice">Pełne archiwum (ponad milion orzeczeń) przeszukasz w <a href="${CBOSA}/cbo/query" target="_blank" rel="noopener">wyszukiwarce CBOSA ↗</a>.</div>`;

  const input = view.querySelector("#q");
  let shown = PAGE;
  const run = () => {
    const words = fold(input.value).split(/\s+/).filter(Boolean);
    const out = view.querySelector("#results");
    history.replaceState(null, "", `#/szukaj${input.value ? `?q=${encodeURIComponent(input.value)}` : ""}`);
    if (!words.length) { out.innerHTML = ""; return; }
    const all = state.rulings.filter((r) => words.every((w) => r._text.includes(w)));
    const items = applyFilter(all);
    out.innerHTML = `${filterBar(all)}<div class="toolbar"><span class="count" style="margin-left:0">${items.length} ${plural(items.length, "wynik", "wyniki", "wyników")}</span></div>${listWithMore(items, shown, "more")}`;
    out.querySelector("#more")?.addEventListener("click", () => { shown += PAGE; run(); });
    bindFilter(() => { shown = PAGE; run(); });
  };
  let t;
  input.addEventListener("input", () => { clearTimeout(t); shown = PAGE; t = setTimeout(run, 150); });
  run();
  input.focus();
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
  const r = state.byId.get(id) || saved.all().find((x) => x.id === id);
  if (!r) return viewNotFound();
  let d = null;
  if (r.d) {
    view.innerHTML = '<div class="loading">Wczytywanie treści…</div>';
    try { d = await getJSON(`data/doc/${id}.json`); } catch { d = null; }
    if (location.hash !== `#/orzeczenie/${id}`) return;
  }
  const isSaved = saved.has(id);
  const symbols = d?.symbolText?.length ? d.symbolText.map((t) => t.slice(0, 4)) : r.symbols;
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
    if (on && r.d) caches?.open("cbosa-docs").then((c) => c.add(`data/doc/${id}.json`)).catch(() => {});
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
    case "szukaj": viewSearch(params); break;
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
