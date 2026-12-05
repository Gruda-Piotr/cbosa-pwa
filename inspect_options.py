import httpx
from bs4 import BeautifulSoup

url = "https://orzeczenia.nsa.gov.pl/cbo/query"

r = httpx.get(url, timeout=30, follow_redirects=True)
soup = BeautifulSoup(r.text, "html.parser")

for form in soup.find_all("form"):
    print("\nFORM ACTION:", form.get("action"))

    for select in form.find_all("select"):
        print("\n---", select.get("name"), "---")
        for option in select.find_all("option"):
            print(
                "value =", repr(option.get("value")),
                "| text =", option.get_text(" ", strip=True)
            )
