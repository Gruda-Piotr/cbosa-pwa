# Copyright (c) 2026 Gruda-Piotr. Wszelkie prawa zastrzeżone. Licencja testowa – zob. LICENSE.
"""Pobiera dane z CBOSA i zapisuje je jako statyczne pliki JSON dla PWA.

Uruchamiany codziennie przez GitHub Actions (.github/workflows/update-data.yml).
CBOSA wymaga sesji i nie pozwala na zapytania z przeglądarki (CORS), dlatego
PWA czyta wyłącznie pliki z docs/data/, które przygotowuje ten skrypt.

Wynik:
  docs/data/meta.json      – data aktualizacji, liczby, lista najnowszych
  docs/data/catalog.json   – drzewo katalogów: grupy 3-cyfrowe → symbole 4-cyfrowe
  docs/data/rulings.json   – indeks orzeczeń (bez treści)
  docs/data/doc/<ID>.json  – szczegóły orzeczenia (teza, sentencja, uzasadnienie)
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import httpx
from bs4 import BeautifulSoup

BASE = "https://orzeczenia.nsa.gov.pl"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "docs" / "data"
DOC_DIR = DATA / "doc"

TITLE_RE = re.compile(
    r"^(?P<sig>.+?)\s+-\s+(?P<kind>Wyrok|Postanowienie|Uchwała|Zarządzenie)\s+"
    r"(?P<court>.+?)\s+z\s+(?P<date>\d{4}-\d{2}-\d{2})$"
)
SYMBOL_RE = re.compile(r"\b(6\d{3})\b")
DOC_ID_RE = re.compile(r"/doc/([0-9A-F]+)")

MAX_PER_GROUP = 120  # ile orzeczeń trzymać w archiwum na grupę
MAX_THESES = 150  # ile orzeczeń z tezą trzymać
PARSER_VERSION = 2  # zmiana wymusza ponowne pobranie szczegółów
THESIS_PREVIEW = 320


def log(msg: str) -> None:
    print(msg, flush=True)


# pole formularza CBOSA → parametr pośrednika (worker/src/index.js)
VIA_PARAMS = {
    "wszystkieSlowa": "q", "symbole": "sym", "sad": "court", "rodzaj": "kind",
    "odDaty": "from", "doDaty": "to", "hasla": "kw", "sygnatura": "sig",
}
VIA_FLAGS = {"takTezy": ("thesis", "t"), "takPrawomocne": ("final", "t")}


class Cbosa:
    def __init__(self, delay: float, via: str = "") -> None:
        self.delay = delay
        # via = adres pośrednika Cloudflare; CBOSA blokuje serwery GitHuba (USA)
        self.via = via.rstrip("/")
        self.client = httpx.Client(
            follow_redirects=True,
            timeout=60,
            headers={"User-Agent": "CBOSA-PWA data updater (+GitHub Actions)"},
        )

    def _get(self, url: str, **kw) -> httpx.Response:
        for attempt in range(3):
            try:
                time.sleep(self.delay)
                r = self.client.get(url, **kw)
                r.raise_for_status()
                return r
            except httpx.HTTPError as exc:
                status = getattr(getattr(exc, "response", None), "status_code", "-")
                log(f"  ! GET {url} – {type(exc).__name__}: {exc} (HTTP {status}), próba {attempt + 1}")
                time.sleep(3 * (attempt + 1))
        raise RuntimeError(f"Nie udało się pobrać {url}")

    def _dict_html(self, name: str) -> str:
        if self.via:
            return self._get(f"{self.via}/dict", params={"sl": name}).text
        return self._get(BASE + "/cbo/servlet/slownik", params={"sl": name, "naz": "*", "sad": "dowolny"}).text

    def symbols(self) -> list[dict]:
        r = self._dict_html("symbole")
        soup = BeautifulSoup(r, "html.parser")
        groups: list[dict] = []
        for tr in soup.find_all("tr"):
            tds = tr.find_all("td")
            if len(tds) < 2:
                continue
            code = tds[0].get_text(strip=True)
            name = re.sub(r"\s+", " ", tds[1].get_text(" ", strip=True)).strip(" ,")
            if re.fullmatch(r"\d{3}", code):
                groups.append({"code": code, "name": name, "subs": []})
            elif re.fullmatch(r"\d{4}", code) and groups and code.startswith(groups[-1]["code"]):
                groups[-1]["subs"].append({"code": code, "name": name})
        return [g for g in groups if g["name"]]

    def dictionary(self, name: str) -> list[str]:
        r = self._dict_html(name)
        return sorted({m.strip() for m in re.findall(r"a\(\"([^\"]+)\"\)", r) if m.strip() and not m.startswith("...")}, key=str.lower)

    def search(self, pages: int, **fields: str) -> list[dict]:
        """Wysyła formularz wyszukiwania i czyta `pages` pierwszych stron wyników."""
        if self.via:
            params = {VIA_PARAMS[k]: v for k, v in fields.items() if k in VIA_PARAMS and v}
            params.update(dict(VIA_FLAGS[k] for k, v in fields.items() if k in VIA_FLAGS and v))
            first = self._get(f"{self.via}/search", params=params).text
            items = parse_list(first)
            for p in range(2, min(pages, parse_total_pages(first)) + 1):
                items += parse_list(self._get(f"{self.via}/search", params={**params, "page": p}).text)
            return items
        self._get(BASE + "/cbo/query")  # sesja
        data = {
            "wszystkieSlowa": "", "wystepowanie": "gdziekolwiek", "sygnatura": "",
            "sad": "dowolny", "rodzaj": "dowolny", "symbole": "", "odDaty": "",
            "doDaty": "", "sedziowie": "", "funkcja": "dowolna", "rodzaj_organu": "",
            "hasla": "", "akty": "", "przepisy": "", "publikacje": "", "glosy": "",
            "submit": "Szukaj",
        }
        data.update(fields)
        time.sleep(self.delay)
        r = self.client.post(BASE + "/cbo/search", data=data)
        r.raise_for_status()
        items = parse_list(r.text)
        total_pages = parse_total_pages(r.text)
        for p in range(2, min(pages, total_pages) + 1):
            items += parse_list(self._get(BASE + f"/cbo/find?p={p}").text)
        return items

    def document(self, doc_id: str) -> dict:
        url = f"{self.via}/doc/{doc_id}" if self.via else f"{BASE}/doc/{doc_id}"
        return parse_document(self._get(url).text)


def parse_total_pages(html: str) -> int:
    m = re.search(r"Str\.\s*\d+\s*z\s*(\d+)", html)
    return int(m.group(1)) if m else 1


def parse_list(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for table in soup.select("table.info-list"):
        a = table.find("a", href=DOC_ID_RE)
        if not a:
            continue
        title = re.sub(r"\s+", " ", a.get_text(" ", strip=True))
        m = TITLE_RE.match(title)
        if not m:
            continue
        cells = table.select("td.info-list-value")
        snippet = re.sub(r"\s+", " ", cells[-1].get_text(" ", strip=True)) if len(cells) > 1 else ""
        parts = [p.strip(" ,") for p in snippet.split("...")]
        outcome = parts[0] if len(parts) > 1 else ""
        organ = next(
            (p for p in reversed(parts[1:]) if p and not SYMBOL_RE.match(p) and not re.search(r"Dz\.U|art\.|poz\.|Ustawa", p)),
            "",
        ) if len(parts) > 2 else ""
        out.append({
            "id": DOC_ID_RE.search(a["href"]).group(1),
            "sig": m["sig"],
            "kind": m["kind"],
            "court": m["court"],
            "date": m["date"],
            "symbols": sorted(set(SYMBOL_RE.findall(snippet))),
            "outcome": outcome,
            "organ": organ,
        })
    return out


def _cell_text(td) -> str:
    for br in td.find_all("br"):
        br.replace_with("\n")
    lines = [re.sub(r"[ \t\r\f\v]+", " ", x).strip() for x in td.get_text().split("\n")]
    return "\n".join(x for x in lines if x)


def _long_text(span) -> str:
    for br in span.find_all("br"):
        br.replace_with("\n")
    for p in span.find_all("p"):
        p.insert_before("\n\n")
    text = span.get_text()
    paras = [re.sub(r"\s+", " ", x).strip() for x in re.split(r"\n\s*\n", text)]
    return "\n\n".join(x for x in paras if x)


def parse_document(html: str) -> dict:
    soup = BeautifulSoup(html, "html.parser")
    fields: dict[str, str] = {}
    for tr in soup.select("table.info-list tr"):
        label = tr.select_one("td.info-list-label .lista-label")
        value = tr.select_one("td.info-list-value")
        if label and value:
            fields[label.get_text(" ", strip=True)] = _cell_text(value)
    texts: dict[str, str] = {}
    for td in soup.select("td.info-list-label-uzasadnienie"):
        label = td.select_one(".lista-label")
        span = td.select_one(".info-list-value-uzasadnienie")
        if label and span:
            texts[label.get_text(" ", strip=True)] = _long_text(span)

    date_line = fields.get("Data orzeczenia", "")
    final = "prawomocne" in date_line and "nieprawomocne" not in date_line
    return {
        "final": final,
        "received": fields.get("Data wpływu", ""),
        "judges": [j for j in fields.get("Sędziowie", "").split("\n") if j],
        "symbolText": [s for s in fields.get("Symbol z opisem", "").split("\n") if s],
        "keywords": [h for h in fields.get("Hasła tematyczne", "").split("\n") if h],
        "related": [s for s in fields.get("Sygn. powiązane", "").split("\n") if s],
        "organ": fields.get("Skarżony organ", ""),
        "outcome": fields.get("Treść wyniku", ""),
        "provisions": fields.get("Powołane przepisy", ""),
        "thesis": texts.get("Tezy") or texts.get("Teza", ""),
        "sentence": texts.get("Sentencja", ""),
        "reasons": texts.get("Uzasadnienie", ""),
        "dissent": texts.get("Zdanie odrębne", ""),
    }


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--latest-pages", type=int, default=6, help="strony najnowszych (10/str.)")
    ap.add_argument("--nsa-pages", type=int, default=6, help="strony najnowszych NSA (10/str.)")
    ap.add_argument("--thesis-pages", type=int, default=4, help="strony orzeczeń z tezą (10/str.)")
    ap.add_argument("--group-pages", type=int, default=2, help="strony na grupę tematyczną")
    ap.add_argument("--group-days", type=int, default=365, help="okno dat dla katalogów")
    ap.add_argument("--details", type=int, default=200, help="maks. nowych szczegółów na przebieg")
    ap.add_argument("--groups", default="", help="tylko te grupy, np. 604,611 (test)")
    ap.add_argument("--delay", type=float, default=0.6)
    ap.add_argument("--via", default=os.environ.get("CBOSA_VIA", ""),
                    help="adres pośrednika Cloudflare (domyślnie zmienna CBOSA_VIA)")
    args = ap.parse_args()

    api = Cbosa(args.delay, args.via)
    if args.via:
        log(f"Połączenie z CBOSA przez pośrednika: {args.via}")
    today = date.today()

    log("Słownik symboli…")
    catalog = api.symbols()
    names = {s["code"]: s["name"] for g in catalog for s in g["subs"]}
    log(f"  {len(catalog)} grup, {len(names)} symboli")

    write_json(DATA / "dicts.json", {"organy": api.dictionary("rodzaj_organu"), "hasla": api.dictionary("hasla")})

    index: dict[str, dict] = {r["id"]: r for r in load_json(DATA / "rulings.json", [])}

    def merge(items: list[dict]) -> None:
        for it in items:
            old = index.get(it["id"], {})
            index[it["id"]] = {**old, **it, "symbols": it["symbols"] or old.get("symbols", [])}

    log("Najnowsze orzeczenia…")
    latest = api.search(
        args.latest_pages,
        odDaty=(today - timedelta(days=21)).isoformat(),
        doDaty=today.isoformat(),
    )
    merge(latest)
    latest_ids = [r["id"] for r in sorted(latest, key=lambda r: r["date"], reverse=True)]
    log(f"  {len(latest)} pozycji")

    log("Najnowsze NSA…")
    nsa = api.search(
        args.nsa_pages,
        sad="Naczelny Sąd Administracyjny",
        odDaty=(today - timedelta(days=60)).isoformat(),
        doDaty=today.isoformat(),
    )
    merge(nsa)
    latest_ids += [r["id"] for r in nsa if r["id"] not in set(latest_ids)]
    log(f"  {len(nsa)} pozycji")

    log("Orzeczenia z tezą…")
    theses = api.search(
        args.thesis_pages,
        takTezy="on",
        odDaty=(today - timedelta(days=args.group_days)).isoformat(),
        doDaty=today.isoformat(),
    )
    merge(theses)
    for it in theses:
        index[it["id"]]["t"] = 1
    log(f"  {len(theses)} pozycji")

    wanted = {g.strip() for g in args.groups.split(",") if g.strip()}
    for g in catalog:
        if wanted and g["code"] not in wanted:
            continue
        items = api.search(
            args.group_pages,
            symbole=g["code"] + "*",
            odDaty=(today - timedelta(days=args.group_days)).isoformat(),
            doDaty=today.isoformat(),
        )
        merge(items)
        log(f"  grupa {g['code']}: {len(items)}")

    # przycięcie archiwum: najnowsze MAX_PER_GROUP na grupę + lista najnowszych
    keep: set[str] = set(latest_ids)
    with_thesis = sorted((r for r in index.values() if r.get("t")), key=lambda r: r["date"], reverse=True)
    keep.update(r["id"] for r in with_thesis[:MAX_THESES])
    by_group: dict[str, list[dict]] = {}
    for r in index.values():
        for grp in {s[:3] for s in r["symbols"]}:
            by_group.setdefault(grp, []).append(r)
    for grp, rows in by_group.items():
        rows.sort(key=lambda r: r["date"], reverse=True)
        keep.update(r["id"] for r in rows[:MAX_PER_GROUP])
    index = {k: v for k, v in index.items() if k in keep}

    # szczegóły: najpierw najnowsze, potem reszta od najświeższych
    order = latest_ids + [r["id"] for r in with_thesis] + [r["id"] for r in sorted(index.values(), key=lambda r: r["date"], reverse=True)]
    fetched = 0
    for doc_id in dict.fromkeys(order):
        if fetched >= args.details:
            break
        if doc_id not in index:
            continue
        cached = load_json(DOC_DIR / f"{doc_id}.json", None)
        if cached and cached.get("v") == PARSER_VERSION:
            index[doc_id]["d"] = 1
            continue
        try:
            detail = api.document(doc_id)
        except Exception as exc:  # noqa: BLE001 – jeden błędny dokument nie przerywa całości
            log(f"  ! {doc_id}: {exc}")
            continue
        detail["v"] = PARSER_VERSION
        write_json(DOC_DIR / f"{doc_id}.json", detail)
        r = index[doc_id]
        r["d"] = 1
        if detail["thesis"]:
            r["t"] = 1
            th = re.sub(r"\s+", " ", detail["thesis"]).strip(' "„”')
            r["th"] = th if len(th) <= THESIS_PREVIEW else th[:THESIS_PREVIEW].rsplit(" ", 1)[0] + "…"
        if detail["keywords"]:
            r["kw"] = detail["keywords"]
        if detail["organ"]:
            r["organ"] = detail["organ"]
        if detail["outcome"]:
            r["outcome"] = detail["outcome"]
        r["final"] = detail["final"]
        fetched += 1
    log(f"Szczegóły: {fetched} nowych")

    for f in DOC_DIR.glob("*.json"):  # usuń szczegóły spoza archiwum
        if f.stem not in index:
            f.unlink()

    # liczby w katalogu
    counts: dict[str, int] = {}
    for r in index.values():
        for code in set(r["symbols"]) | {s[:3] for s in r["symbols"]}:
            counts[code] = counts.get(code, 0) + 1
    for g in catalog:
        g["count"] = counts.get(g["code"], 0)
        for s in g["subs"]:
            s["count"] = counts.get(s["code"], 0)

    rulings = sorted(index.values(), key=lambda r: (r["date"], r["sig"]), reverse=True)
    write_json(DATA / "rulings.json", rulings)
    write_json(DATA / "catalog.json", catalog)
    write_json(DATA / "meta.json", {
        "updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "total": len(rulings),
        "withDetails": sum(1 for r in rulings if r.get("d")),
        "latest": latest_ids,
        "groupDays": args.group_days,
        "theses": sum(1 for r in rulings if r.get("t")),
    })
    log(f"Zapisano {len(rulings)} orzeczeń.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
