// Copyright (c) 2026 Gruda-Piotr. Wszelkie prawa zastrzeżone. Licencja testowa – zob. LICENSE.
// Cloudflare Worker: wąski pośrednik do CBOSA (orzeczenia.nsa.gov.pl).
// Przepuszcza wyłącznie wyszukiwanie, stronę orzeczenia i słowniki CBOSA
// oraz dodaje nagłówki CORS, żeby PWA z GitHub Pages mogła czytać wyniki.
// Nie jest otwartym proxy: adresy docelowe są stałe, parametry sprawdzane.
//
// Endpointy (zwracają HTML z CBOSA; aplikacja parsuje go u siebie):
//   GET /search?<filtry>&page=N   – wyniki wyszukiwania (10 na stronę)
//   GET /doc/:id                  – strona orzeczenia
//   GET /dict?sl=symbole|hasla|rodzaj_organu – słowniki CBOSA
//   GET /health

const BASE = "https://orzeczenia.nsa.gov.pl";
const UA = "Mozilla/5.0 (compatible; CBOSA-PWA/2.0)";
const ID_RE = /^[A-Za-z0-9]{6,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAGE = 1000;

// parametr aplikacji → pole formularza CBOSA
const TEXT_FIELDS = {
  q: "wszystkieSlowa",
  sig: "sygnatura",
  sym: "symbole",
  judge: "sedziowie",
  organ: "rodzaj_organu",
  kw: "hasla",
  act: "akty",
  prov: "przepisy",
  pubtxt: "publikacje",
  glostxt: "glosy",
};
const SELECT_FIELDS = {
  scope: ["wystepowanie", "gdziekolwiek", ["gdziekolwiek", "w sentencji", "w tezach", "w uzasadnieniu"]],
  kind: ["rodzaj", "dowolny", ["dowolny", "Wyrok", "Postanowienie", "Uchwała"]],
  role: ["funkcja", "dowolna", ["dowolna", "przewodniczący", "sprawozdawca", "autor uzasadnienia"]],
};
// tak/nie: final=t → takPrawomocne, final=n → niePrawomocne
const TRISTATE = {
  final: ["takPrawomocne", "niePrawomocne"],
  ending: ["takKonczace", "nieKonczace"],
  thesis: ["takTezy", "nieTezy"],
  reasons: ["takUzasadnienie", "nieUzasadnienie"],
  dissent: ["takOdrebne", "nieOdrebne"],
};
const FLAGS = { odm: "odmiana", pub: "opublikowane", glos: "glosowane" };

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request.headers.get("Origin") || "", env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return text("Metoda niedozwolona", 405, cors);

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    try {
      if (path === "/health") return text("ok", 200, cors);
      if (path === "/search") return await search(url, cors, ctx);
      if (path === "/dict") {
        const sl = url.searchParams.get("sl");
        if (!["symbole", "hasla", "rodzaj_organu"].includes(sl)) fail("Nieznany słownik");
        return await cachedGet(`${BASE}/cbo/servlet/slownik?sl=${sl}&naz=*&sad=dowolny`, cors, ctx, 86400);
      }
      const m = path.match(/^\/doc\/([^/]+)$/);
      if (m) return await cachedGet(`${BASE}/doc/${checkId(m[1])}`, cors, ctx, 86400);
      return text("Nie znaleziono", 404, cors);
    } catch (err) {
      return text(err.message || "Błąd pośrednika", err.status || 502, cors);
    }
  },
};

function fail(msg, status = 400) {
  const e = new Error(msg);
  e.status = status;
  throw e;
}

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "*").split(",").map((s) => s.trim()).filter(Boolean);
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  let allow = "";
  if (allowed.includes("*")) allow = "*";
  else if (allowed.includes(origin) || isLocal) allow = origin;
  const h = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allow) h["Access-Control-Allow-Origin"] = allow;
  return h;
}

function checkId(id) {
  if (!ID_RE.test(id)) fail("Nieprawidłowy identyfikator dokumentu");
  return id;
}

function text(body, status, cors) {
  return new Response(body, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
}

function html(body, cors, ttl) {
  return new Response(body, {
    headers: { ...cors, "Content-Type": "text/html; charset=utf-8", "Cache-Control": `public, max-age=${ttl}` },
  });
}

async function cachedGet(target, cors, ctx, ttl) {
  const cache = caches.default;
  const key = new Request(target);
  const hit = await cache.match(key);
  if (hit) return html(await hit.text(), cors, ttl);
  const res = await fetch(target, { headers: { "User-Agent": UA } });
  if (!res.ok) fail(`CBOSA: ${res.status}`, 502);
  const body = await res.text();
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { "Cache-Control": `public, max-age=${ttl}` } })));
  return html(body, cors, ttl);
}

function buildForm(params) {
  const form = new URLSearchParams();
  for (const [p, field] of Object.entries(TEXT_FIELDS)) form.set(field, (params.get(p) || "").slice(0, 300));
  for (const [p, [field, def, allowed]] of Object.entries(SELECT_FIELDS)) {
    const v = params.get(p) || def;
    if (!allowed.includes(v)) fail(`Nieprawidłowa wartość: ${p}`);
    form.set(field, v);
  }
  const court = (params.get("court") || "dowolny").slice(0, 120);
  form.set("sad", court);
  for (const [p, field] of [["from", "odDaty"], ["to", "doDaty"]]) {
    const v = params.get(p) || "";
    if (v && !DATE_RE.test(v)) fail("Daty podawaj w formacie RRRR-MM-DD");
    form.set(field, v);
  }
  // CBOSA wymaga obu dat, gdy podano jedną
  if (form.get("odDaty") && !form.get("doDaty")) form.set("doDaty", new Date().toISOString().slice(0, 10));
  if (!form.get("odDaty") && form.get("doDaty")) form.set("odDaty", "1980-01-01");
  for (const [p, [yes, no]] of Object.entries(TRISTATE)) {
    const v = params.get(p);
    if (v === "t") form.set(yes, "on");
    else if (v === "n") form.set(no, "on");
  }
  for (const [p, field] of Object.entries(FLAGS)) if (params.get(p) === "1") form.set(field, "on");
  form.set("submit", "Szukaj");
  return form;
}

// CBOSA wymaga sesji: GET formularza (ciasteczko), POST wyszukiwania,
// a kolejne strony to GET /cbo/find?p=N w tej samej sesji.
async function search(url, cors, ctx) {
  const params = url.searchParams;
  const page = Math.max(1, Math.min(MAX_PAGE, parseInt(params.get("page") || "1", 10) || 1));
  const form = buildForm(params);

  const cache = caches.default;
  const key = new Request(`${BASE}/__search?${form.toString()}&p=${page}`);
  const hit = await cache.match(key);
  if (hit) return html(await hit.text(), cors, 1800);

  const formPage = await fetch(`${BASE}/cbo/query`, { headers: { "User-Agent": UA } });
  const cookie = sessionCookie(formPage.headers);
  await formPage.arrayBuffer();
  const headers = { "User-Agent": UA, Referer: `${BASE}/cbo/query`, ...(cookie ? { Cookie: cookie } : {}) };

  const res = await fetch(`${BASE}/cbo/search`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  let body = await res.text();
  if (page > 1 && /Znaleziono/.test(body)) {
    const next = await fetch(`${BASE}/cbo/find?p=${page}`, { headers });
    body = await next.text();
  }
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { "Cache-Control": "public, max-age=1800" } })));
  return html(body, cors, 1800);
}

function sessionCookie(headers) {
  const all = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("Set-Cookie") || ""];
  return all.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
}
