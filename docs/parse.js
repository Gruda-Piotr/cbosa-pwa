// Copyright (c) 2026 Gruda-Piotr. Wszelkie prawa zastrzeżone. Licencja testowa – zob. LICENSE.
// Parsowanie stron CBOSA w przeglądarce (te same reguły co scraper/update_data.py).

const TITLE_RE = /^(.+?)\s+-\s+(Wyrok|Postanowienie|Uchwała|Zarządzenie)\s+(.+?)\s+z\s+(\d{4}-\d{2}-\d{2})$/;
const SYMBOL_RE = /\b(6\d{3})\b/g;
const PROVISION_RE = /Dz\.U|art\.|poz\.|Ustawa/;
const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
const doc = (html) => new DOMParser().parseFromString(html, "text/html");

export function parseTitle(title) {
  const m = clean(title).match(TITLE_RE);
  return m ? { sig: m[1], kind: m[2], court: m[3], date: m[4] } : null;
}

export function parseList(html) {
  const d = doc(html);
  const body = clean(d.body?.textContent);
  const total = Number((body.match(/Znaleziono\s+(\d+)/) || [])[1] || 0);
  const pm = body.match(/Str\.\s*(\d+)\s*z\s*(\d+)/);
  const items = [];
  for (const table of d.querySelectorAll("table.info-list")) {
    const a = table.querySelector('a[href*="/doc/"]');
    if (!a) continue;
    const head = parseTitle(a.textContent);
    if (!head) continue;
    const cells = table.querySelectorAll("td.info-list-value");
    const snippet = cells.length > 1 ? clean(cells[cells.length - 1].textContent) : "";
    const parts = snippet.split("...").map((p) => p.trim().replace(/^,|,$/g, "").trim());
    const id = a.getAttribute("href").match(/\/doc\/([0-9A-Fa-f]+)/)[1];
    // bez kodu symbolu to fragment treści (wyszukiwanie po słowach), a nie metadane
    const meta = /\b6\d{2,3}\b/.test(snippet) && !/^[a-ząćęłńóśźż]/.test(snippet);
    items.push(meta ? {
      id, ...head,
      symbols: [...new Set(snippet.match(SYMBOL_RE) || [])].sort(),
      outcome: parts.length > 1 ? parts[0] : "",
      organ: parts.length > 2 ? [...parts.slice(1)].reverse().find((p) => p && !/^6\d{3}\b/.test(p) && !PROVISION_RE.test(p)) || "" : "",
      remote: 1,
    } : { id, ...head, symbols: [], outcome: "", organ: "", excerpt: snippet.slice(0, 400), remote: 1 });
  }
  return {
    total,
    page: pm ? Number(pm[1]) : 1,
    pages: pm ? Number(pm[2]) : (items.length ? 1 : 0),
    items,
    error: !items.length && !/Nie znaleziono/.test(body) && !total ? clean(body).slice(0, 200) : "",
  };
}

function cellText(td) {
  td.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return td.textContent.split("\n").map((x) => x.replace(/[ \t\r\f\v]+/g, " ").trim()).filter(Boolean).join("\n");
}

function longText(span) {
  span.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  span.querySelectorAll("p").forEach((p) => p.before("\n\n"));
  return span.textContent.split(/\n\s*\n/).map(clean).filter(Boolean).join("\n\n");
}

export function parseDoc(html, id) {
  const d = doc(html);
  const fields = {};
  for (const tr of d.querySelectorAll("table.info-list tr")) {
    const label = tr.querySelector("td.info-list-label .lista-label");
    const value = tr.querySelector("td.info-list-value");
    if (label && value) fields[clean(label.textContent)] = cellText(value);
  }
  const texts = {};
  for (const td of d.querySelectorAll("td.info-list-label-uzasadnienie")) {
    const label = td.querySelector(".lista-label");
    const span = td.querySelector(".info-list-value-uzasadnienie");
    if (label && span) texts[clean(label.textContent)] = longText(span);
  }
  const header = parseTitle((d.title || "").split(",")[0]) || {};
  const heading = clean(d.querySelector("#warunek .war_header")?.textContent);
  const hm = heading.match(/^(.+?)\s+-\s+(\S+)\s+(.+)$/);
  const dateLine = fields["Data orzeczenia"] || "";
  const lines = (k) => (fields[k] || "").split("\n").filter(Boolean);
  const symbolText = lines("Symbol z opisem");
  const detail = {
    final: /prawomocne/.test(dateLine) && !/nieprawomocne/.test(dateLine),
    received: fields["Data wpływu"] || "",
    judges: lines("Sędziowie"),
    symbolText,
    keywords: lines("Hasła tematyczne"),
    related: lines("Sygn. powiązane"),
    organ: fields["Skarżony organ"] || "",
    outcome: fields["Treść wyniku"] || "",
    provisions: fields["Powołane przepisy"] || "",
    thesis: texts["Tezy"] || texts["Teza"] || "",
    sentence: texts["Sentencja"] || "",
    reasons: texts["Uzasadnienie"] || "",
    dissent: texts["Zdanie odrębne"] || "",
  };
  const court = header.court || (fields["Sąd"] || "")
    .replace("Naczelny Sąd Administracyjny", "NSA").replace(/^Wojewódzki Sąd Administracyjny/, "WSA");
  const ruling = {
    id,
    sig: header.sig || hm?.[1] || "",
    kind: header.kind || hm?.[2] || "",
    court,
    date: header.date || (dateLine.match(/\d{4}-\d{2}-\d{2}/) || [""])[0],
    symbols: symbolText.map((t) => (t.match(/^(6\d{2,3})/) || [])[1]).filter(Boolean),
    outcome: detail.outcome,
    organ: detail.organ,
    final: detail.final,
    kw: detail.keywords,
    d: 1,
    remote: 1,
  };
  return { ruling, detail };
}
