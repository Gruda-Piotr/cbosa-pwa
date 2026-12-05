import httpx
from bs4 import BeautifulSoup

url = "https://orzeczenia.nsa.gov.pl/cbo/query"

r = httpx.get(url, timeout=30, follow_redirects=True)
soup = BeautifulSoup(r.text, "html.parser")

print("\n=== FORMULARZE ===")

for form in soup.find_all("form"):
    print("ACTION:", form.get("action"))
    print("METHOD:", form.get("method"))

    for field in form.find_all(["input", "select", "textarea"]):
        print(
            field.name,
            "name=", field.get("name"),
            "type=", field.get("type"),
            "value=", field.get("value")
        )

print("\n=== LINKI DO ORZECZEŃ ===")

for a in soup.find_all("a", href=True):
    if "cbo" in a["href"].lower() or "content" in a["href"].lower():
        print(a.get_text(" ", strip=True), "->", a["href"])
