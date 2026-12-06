# CBOSA – PWA z orzeczeniami sądów administracyjnych

> **Licencja: wszelkie prawa zastrzeżone.** Kod jest udostępniony do wglądu i testowania.
> Rozpowszechnianie i wykorzystanie komercyjne są zabronione bez pisemnej zgody autora.
> Szczegóły w pliku [LICENSE](LICENSE).

Prosta aplikacja (PWA) do przeglądania orzeczeń z [Centralnej Bazy Orzeczeń Sądów Administracyjnych](https://orzeczenia.nsa.gov.pl/cbo/query):

- **Najnowsze** – ostatnio opublikowane orzeczenia NSA i WSA, filtry: sąd i rodzaj orzeczenia,
- **Katalogi** – 57 katalogów tematycznych (symbole 601–660) i ok. 290 podkatalogów (symbole 4-cyfrowe),
- **Szukaj** – wyszukiwanie w archiwum aplikacji (sygnatura, sąd, organ, wynik, hasła, symbole),
- **Zapisane** – zakładki na urządzeniu, czytelne także offline,
- widok orzeczenia: teza, sentencja, uzasadnienie, sędziowie, przepisy, link do CBOSA.

Aplikację można zainstalować na telefonie i komputerze („Dodaj do ekranu głównego” / „Zainstaluj”).

## Jak to działa

CBOSA nie udostępnia API i nie pozwala na zapytania z przeglądarki, dlatego:

1. **GitHub Actions** ([.github/workflows/update-data.yml](.github/workflows/update-data.yml)) codziennie uruchamia
   [scraper/update_data.py](scraper/update_data.py), który pobiera słownik symboli, najnowsze orzeczenia
   i najnowsze orzeczenia z każdego katalogu, a potem zapisuje je jako JSON w `docs/data/`.
2. **GitHub Pages** serwuje folder `docs/` – statyczną aplikację, która czyta te pliki.

```
docs/                 aplikacja PWA (GitHub Pages)
  data/meta.json      data aktualizacji, lista najnowszych
  data/catalog.json   katalogi i podkatalogi z liczbami
  data/rulings.json   indeks orzeczeń
  data/doc/<ID>.json  pełna treść orzeczenia
scraper/              skrypty Pythona (dane, ikony)
cbosa_mcp.py          serwer MCP do CBOSA (osobne narzędzie)
```

## Wdrożenie na GitHub Pages

1. Utwórz puste repozytorium na GitHubie (np. `cbosa-pwa`) i wypchnij kod:
   ```
   git remote add origin https://github.com/<login>/cbosa-pwa.git
   git push -u origin main
   ```
2. W repozytorium: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   gałąź `main`, folder `/docs`.
3. **Settings → Actions → General → Workflow permissions: Read and write permissions**
   (workflow zapisuje nowe dane do repozytorium).
4. **Actions → Aktualizacja danych CBOSA → Run workflow** – pierwsze pobranie danych od razu.

Aplikacja będzie pod adresem `https://<login>.github.io/cbosa-pwa/`.

## Lokalnie

```
python -m venv .venv
.venv\Scripts\pip install -r scraper/requirements.txt
.venv\Scripts\python scraper/update_data.py --details 50     # dane
.venv\Scripts\python -m http.server 8765 -d docs              # http://localhost:8765
```

Opcje skryptu: `--latest-pages`, `--group-pages`, `--group-days`, `--details`, `--groups 604,611` (test), `--delay`.

## Uwagi

Aplikacja jest nieoficjalna, niezwiązana z Naczelnym Sądem Administracyjnym i nie stanowi porady prawnej.
Wiążąca jest treść orzeczenia w CBOSA. Skrypt odpytuje CBOSA z opóźnieniem między żądaniami
(domyślnie 0,6 s), dwa razy dziennie.

## Wyszukiwarka całego CBOSA (pośrednik Cloudflare Worker)

Zakładka **Szukaj → Całe CBOSA** przeszukuje całą bazę (ponad milion orzeczeń) ze wszystkimi filtrami CBOSA.
CBOSA nie odpowiada na zapytania z przeglądarki, więc potrzebny jest mały pośrednik – [worker/](worker/)
(darmowy plan Cloudflare wystarcza: 100 000 zapytań dziennie). Przepuszcza tylko wyszukiwanie i strony
orzeczeń CBOSA, tylko dla domeny z `ALLOWED_ORIGINS` w [worker/wrangler.toml](worker/wrangler.toml).

1. Załóż darmowe konto na https://dash.cloudflare.com/sign-up
2. W folderze projektu:
   ```
   cd worker
   npx wrangler login
   npx wrangler deploy
   ```
3. Skopiuj adres z wyniku (np. `https://cbosa-proxy.<nazwa>.workers.dev`) do `docs/config.js` (`apiBase`)
   albo wklej go w aplikacji: **Szukaj → Całe CBOSA → Adres pośrednika**.

Test lokalny: `npx wrangler dev --port 8787` i w aplikacji adres `http://127.0.0.1:8787`.

## Licencja

Copyright (c) 2026 [Gruda-Piotr](https://github.com/Gruda-Piotr). **Wszelkie prawa zastrzeżone.**
To nie jest projekt open source. Pełna treść: [LICENSE](LICENSE).

| Wolno | Nie wolno (bez pisemnej zgody) |
|---|---|
| korzystać z opublikowanej aplikacji | rozpowszechniać kodu ani jego części |
| przeglądać kod źródłowy | publikować zmienionych wersji |
| uruchamiać projekt lokalnie w celu testowania | wykorzystywać komercyjnie (sprzedaż, usługa, wdrożenia dla klientów) |
| zmieniać kod na własny użytek testowy | usuwać informacji o autorze i licencji |
| zgłaszać błędy i propozycje | |

Orzeczenia z CBOSA nie są objęte licencją. Jako dokumenty urzędowe nie podlegają prawu autorskiemu
(art. 4 ustawy o prawie autorskim). Zgoda na inne zastosowania: kontakt przez https://github.com/Gruda-Piotr.
