var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var BASE = "https://orzeczenia.nsa.gov.pl";
var UA = "Mozilla/5.0 (compatible; CBOSA-PWA/2.0)";
var ID_RE = /^[A-Za-z0-9]{6,20}$/;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var MAX_PAGE = 1e3;
var TEXT_FIELDS = {
  q: "wszystkieSlowa",
  sig: "sygnatura",
  sym: "symbole",
  judge: "sedziowie",
  organ: "rodzaj_organu",
  kw: "hasla",
  act: "akty",
  prov: "przepisy",
  pubtxt: "publikacje",
  glostxt: "glosy"
};
var SELECT_FIELDS = {
  scope: ["wystepowanie", "gdziekolwiek", ["gdziekolwiek", "w sentencji", "w tezach", "w uzasadnieniu"]],
  kind: ["rodzaj", "dowolny", ["dowolny", "Wyrok", "Postanowienie", "Uchwa\u0142a"]],
  role: ["funkcja", "dowolna", ["dowolna", "przewodnicz\u0105cy", "sprawozdawca", "autor uzasadnienia"]]
};
var TRISTATE = {
  final: ["takPrawomocne", "niePrawomocne"],
  ending: ["takKonczace", "nieKonczace"],
  thesis: ["takTezy", "nieTezy"],
  reasons: ["takUzasadnienie", "nieUzasadnienie"],
  dissent: ["takOdrebne", "nieOdrebne"]
};
var FLAGS = { odm: "odmiana", pub: "opublikowane", glos: "glosowane" };
var src_default = {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request.headers.get("Origin") || "", env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return text("Metoda niedozwolona", 405, cors);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    try {
      if (path === "/health") return text("ok", 200, cors);
      if (path === "/search") return await search(url, cors, ctx);
      const m = path.match(/^\/doc\/([^/]+)$/);
      if (m) return await cachedGet(`${BASE}/doc/${checkId(m[1])}`, cors, ctx, 86400);
      return text("Nie znaleziono", 404, cors);
    } catch (err) {
      return text(err.message || "B\u0142\u0105d po\u015Brednika", err.status || 502, cors);
    }
  }
};
function fail(msg, status = 400) {
  const e = new Error(msg);
  e.status = status;
  throw e;
}
__name(fail, "fail");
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
    Vary: "Origin"
  };
  if (allow) h["Access-Control-Allow-Origin"] = allow;
  return h;
}
__name(corsHeaders, "corsHeaders");
function checkId(id) {
  if (!ID_RE.test(id)) fail("Nieprawid\u0142owy identyfikator dokumentu");
  return id;
}
__name(checkId, "checkId");
function text(body, status, cors) {
  return new Response(body, { status, headers: { ...cors, "Content-Type": "text/plain; charset=utf-8" } });
}
__name(text, "text");
function html(body, cors, ttl) {
  return new Response(body, {
    headers: { ...cors, "Content-Type": "text/html; charset=utf-8", "Cache-Control": `public, max-age=${ttl}` }
  });
}
__name(html, "html");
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
__name(cachedGet, "cachedGet");
function buildForm(params) {
  const form = new URLSearchParams();
  for (const [p, field] of Object.entries(TEXT_FIELDS)) form.set(field, (params.get(p) || "").slice(0, 300));
  for (const [p, [field, def, allowed]] of Object.entries(SELECT_FIELDS)) {
    const v = params.get(p) || def;
    if (!allowed.includes(v)) fail(`Nieprawid\u0142owa warto\u015B\u0107: ${p}`);
    form.set(field, v);
  }
  const court = (params.get("court") || "dowolny").slice(0, 120);
  form.set("sad", court);
  for (const [p, field] of [["from", "odDaty"], ["to", "doDaty"]]) {
    const v = params.get(p) || "";
    if (v && !DATE_RE.test(v)) fail("Daty podawaj w formacie RRRR-MM-DD");
    form.set(field, v);
  }
  if (form.get("odDaty") && !form.get("doDaty")) form.set("doDaty", (/* @__PURE__ */ new Date()).toISOString().slice(0, 10));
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
__name(buildForm, "buildForm");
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
  const headers = { "User-Agent": UA, Referer: `${BASE}/cbo/query`, ...cookie ? { Cookie: cookie } : {} };
  const res = await fetch(`${BASE}/cbo/search`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString()
  });
  let body = await res.text();
  if (page > 1 && /Znaleziono/.test(body)) {
    const next = await fetch(`${BASE}/cbo/find?p=${page}`, { headers });
    body = await next.text();
  }
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { "Cache-Control": "public, max-age=1800" } })));
  return html(body, cors, 1800);
}
__name(search, "search");
function sessionCookie(headers) {
  const all = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [headers.get("Set-Cookie") || ""];
  return all.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
}
__name(sessionCookie, "sessionCookie");

// ../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-Ystl3i/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-Ystl3i/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
