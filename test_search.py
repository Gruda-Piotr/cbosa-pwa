import httpx
from bs4 import BeautifulSoup
from urllib.parse import urljoin

base = "https://orzeczenia.nsa.gov.pl"

with httpx.Client(
    follow_redirects=True,
    timeout=40,
    headers={"User-Agent": "Mozilla/5.0"}
) as client:

    page = client.get(base + "/cbo/query")
    soup = BeautifulSoup(page.text, "html.parser")
    form = soup.find("form")

    action = urljoin(str(page.url), form.get("action"))

    data = {
        "wszystkieSlowa": "odpowiedzialność członka zarządu",
        "wystepowanie": "gdziekolwiek",
        "sad": "Naczelny Sąd Administracyjny",
        "rodzaj": "dowolny",
        "submit": "Szukaj"
    }

    response = client.post(action, data=data)

    print("STATUS:", response.status_code)
    print("URL:", response.url)
    print("ROZMIAR:", len(response.text))

    result = BeautifulSoup(response.text, "html.parser")

    print("\n=== TYTUŁ STRONY ===")
    print(result.title.get_text(strip=True) if result.title else "Brak")

    print("\n=== FRAGMENT WYNIKÓW ===")
    print(result.get_text(" ", strip=True)[:5000])

    print("\n=== LINKI ===")
    for a in result.find_all("a", href=True):
        href = urljoin(str(response.url), a["href"])
        text = a.get_text(" ", strip=True)
        if text or "cbo" in href.lower():
            print(text[:120], "->", href)
