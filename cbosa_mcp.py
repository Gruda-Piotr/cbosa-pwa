import httpx
from bs4 import BeautifulSoup
from urllib.parse import urljoin
from mcp.server.fastmcp import FastMCP

BASE = "https://orzeczenia.nsa.gov.pl"

mcp = FastMCP("CBOSA")

client = httpx.Client(
    follow_redirects=True,
    timeout=40,
    headers={"User-Agent": "Mozilla/5.0"}
)


def get_soup(url):
    response = client.get(url)
    response.raise_for_status()
    return BeautifulSoup(response.text, "html.parser")


def clean_text(soup):
    for tag in soup(["script", "style", "nav", "footer"]):
        tag.decompose()
    return soup.get_text("\n", strip=True)


@mcp.tool()
def search_judgments(
    phrase: str = "",
    signature: str = "",
    court: str = "dowolny",
    kind: str = "dowolny",
    scope: str = "gdziekolwiek",
    from_date: str = "",
    to_date: str = "",
    max_results: int = 10
) -> str:
    """
    Wyszukuje orzeczenia w Centralnej Bazie Orzeczeń Sądów Administracyjnych.
    Daty podawaj w formacie DD.MM.RRRR.
    """

    page = get_soup(BASE + "/cbo/query")
    form = page.find("form")

    if not form:
        return "Nie znaleziono formularza wyszukiwania CBOSA."

    action = urljoin(BASE, form.get("action", "/cbo/search"))

    data = {
        "wszystkieSlowa": phrase,
        "wystepowanie": scope,
        "sygnatura": signature,
        "sad": court,
        "rodzaj": kind,
        "odDaty": from_date,
        "doDaty": to_date,
        "submit": "Szukaj"
    }

    response = client.post(action, data=data)
    response.raise_for_status()

    soup = BeautifulSoup(response.text, "html.parser")
    text = soup.get_text(" ", strip=True)

    results = []
    seen = set()

    for link in soup.find_all("a", href=True):
        href = urljoin(str(response.url), link["href"])

        if "/doc/" not in href:
            continue

        if href in seen:
            continue

        seen.add(href)

        title = link.get_text(" ", strip=True)
        if not title:
            continue

        parent = link.parent
        snippet = parent.get_text(" ", strip=True) if parent else ""

        results.append(
            f"{len(results) + 1}. {title}\n"
            f"URL: {href}\n"
            f"Fragment: {snippet[:1200]}"
        )

        if len(results) >= max(1, min(max_results, 20)):
            break

    if not results:
        return "Nie znaleziono wyników lub nie udało się odczytać ich struktury.\n" + text[:3000]

    return (
        f"CBOSA – wyniki wyszukiwania\n"
        f"Parametry: fraza={phrase}, sygnatura={signature}, sąd={court}, rodzaj={kind}\n\n"
        + "\n\n".join(results)
    )


@mcp.tool()
def get_judgment(url_or_id: str) -> str:
    """
    Pobiera pełną treść orzeczenia wraz z uzasadnieniem.
    Można podać pełny URL albo identyfikator dokumentu CBOSA.
    """

    value = url_or_id.strip()

    if value.startswith("http"):
        url = value
    else:
        document_id = value.split("/")[-1]
        url = BASE + "/doc/" + document_id

    if not url.startswith(BASE + "/doc/"):
        return "Nieprawidłowy adres orzeczenia CBOSA."

    soup = get_soup(url)
    text = clean_text(soup)

    return f"Źródło: {url}\n\n{text}"


@mcp.tool()
def get_related_judgments(document_id: str) -> str:
    """
    Pobiera orzeczenia powiązane z podanym dokumentem.
    document_id to identyfikator z adresu /doc/IDENTYFIKATOR.
    """

    document_id = document_id.strip().split("/")[-1]

    if not document_id or "/" in document_id:
        return "Nieprawidłowy identyfikator dokumentu."

    output = []

    for relation, path in [
        ("Powiązane", "pow"),
        ("Współwystępujące", "wsp")
    ]:
        url = f"{BASE}/cbo/{path}/{document_id}"

        try:
            soup = get_soup(url)
            links = []

            for link in soup.find_all("a", href=True):
                href = urljoin(url, link["href"])

                if "/doc/" in href:
                    title = link.get_text(" ", strip=True)
                    if title:
                        links.append(f"- {title}: {href}")

            output.append(
                f"{relation}:\n" + ("\n".join(links) if links else "Brak wyników.")
            )

        except Exception as exc:
            output.append(f"{relation}: błąd pobierania: {exc}")

    return "\n\n".join(output)


if __name__ == "__main__":
    mcp.run()
