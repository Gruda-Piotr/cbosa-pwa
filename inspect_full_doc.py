import httpx
from bs4 import BeautifulSoup

url = "https://orzeczenia.nsa.gov.pl/doc/4B670CFB7D"

with httpx.Client(
    follow_redirects=True,
    timeout=40,
    headers={"User-Agent": "Mozilla/5.0"}
) as client:
    response = client.get(url)

soup = BeautifulSoup(response.text, "html.parser")

# Usuwamy elementy techniczne strony
for tag in soup(["script", "style", "nav", "footer"]):
    tag.decompose()

text = soup.get_text("\n", strip=True)

print("STATUS:", response.status_code)
print("DŁUGOŚĆ TEKSTU:", len(text))

print("\n=== POCZĄTEK DOKUMENTU ===")
print(text[:1500])

print("\n=== KONIEC DOKUMENTU ===")
print(text[-4000:])

with open("pelne_orzeczenie.txt", "w", encoding="utf-8") as f:
    f.write(text)

print("\nZapisano: pelne_orzeczenie.txt")
