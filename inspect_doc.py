import httpx
from bs4 import BeautifulSoup

url = "https://orzeczenia.nsa.gov.pl/doc/4B670CFB7D"

r = httpx.get(
    url,
    timeout=40,
    follow_redirects=True,
    headers={"User-Agent": "Mozilla/5.0"}
)

print("STATUS:", r.status_code)
print("URL:", r.url)
print("HTML:", len(r.text))

soup = BeautifulSoup(r.text, "html.parser")

print("\n=== TYTUŁ ===")
print(soup.title.get_text(strip=True) if soup.title else "Brak")

print("\n=== NAGŁÓWKI ===")
for h in soup.find_all(["h1", "h2", "h3", "h4"]):
    print(h.get_text(" ", strip=True))

print("\n=== TREŚĆ DOKUMENTU ===")
text = soup.get_text(" ", strip=True)
print(text[:10000])

print("\n=== LINKI ===")
for a in soup.find_all("a", href=True):
    label = a.get_text(" ", strip=True)
    if label:
        print(label[:100], "->", a["href"])
