"""Read public paint-set galleries without sending photos, cookies or tracking parameters."""

import html
import json
import re
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MARKETS = {
    "com",
    "ca",
    "co.uk",
    "com.au",
    "de",
    "fr",
    "it",
    "es",
    "nl",
    "co.jp",
    "in",
    "com.mx",
    "com.br",
    "se",
    "pl",
    "sg",
    "ae",
    "sa",
    "com.tr",
    "ie",
    "be",
    "co.za",
}
STORES = {
    f"{sub}amazon.{market}": f"www.amazon.{market}"
    for sub in ("", "www.", "smile.", "m.")
    for market in MARKETS
}
SHORT = {"a.co", "amzn.to", "amzn.eu", "amzn.asia"}
CDNS = {
    "m.media-amazon.com",
    "images-na.ssl-images-amazon.com",
    "images-eu.ssl-images-amazon.com",
    "images-fe.ssl-images-amazon.com",
}
FALLBACK = "Amazon didn’t provide a public gallery. Copy the chart’s image address into the link field, or paste a screenshot below."


class ListingError(Exception):
    pass


def product_url(link):
    if not isinstance(link, str) or len(link) > 4096:
        raise ListingError("Paste an Amazon product link.")
    link = link.strip()
    if "://" not in link:
        link = "https://" + link
    try:
        parts = urlsplit(link)
        host = parts.netloc.lower()
    except ValueError:
        raise ListingError("Invalid product link.") from None
    if parts.scheme in ("http", "https"):
        if host in SHORT and re.fullmatch(
            r"/(?:d/|dp/|e/)?[a-zA-Z0-9_-]{3,64}/?", parts.path
        ):
            return "https://" + host + parts.path
        asin = re.search(
            r"/(?:dp|gp/product|gp/aw/d|exec/obidos/ASIN)/([A-Za-z0-9]{10})(?:/|$)",
            parts.path,
        )
        if host in STORES and asin:
            return f"https://{STORES[host]}/dp/{asin[1].upper()}"
    raise ListingError(
        "Paste a product page with /dp/ and its product ID, or use an Amazon share link."
    )


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def read_page(link):
    url = product_url(link)
    opener = build_opener(NoRedirect)
    for _ in range(4):
        try:
            with opener.open(
                Request(
                    url,
                    headers={
                        "Accept": "text/html",
                        "Accept-Language": "en-US,en;q=0.8",
                        "User-Agent": "PaintByNumbers/1.0",
                    },
                ),
                timeout=7,
            ) as response:
                if response.headers.get_content_type() != "text/html":
                    raise ListingError(FALLBACK)
                return response.read(6 * 1024 * 1024).decode("utf-8", "replace")
        except HTTPError as exc:
            with exc:
                if exc.code not in (301, 302, 303, 307, 308) or not exc.headers.get(
                    "Location"
                ):
                    raise ListingError(FALLBACK) from None
                # Validate every redirect before issuing another request.
                url = product_url(urljoin(url, exc.headers["Location"]))
    raise ListingError(FALLBACK)


def image_url(source):
    if not isinstance(source, str):
        return None
    try:
        parts = urlsplit(html.unescape(source))
    except ValueError:
        return None
    # Remove Amazon thumbnail sizing directives to get the full color chart.
    match = re.fullmatch(
        r"/images/I/([a-zA-Z0-9+%-]{4,110})(?:\._[\w.,+-]*_)?\.(jpg|jpeg|png|webp)",
        parts.path,
        re.I,
    )
    if parts.netloc.lower() in CDNS and parts.scheme == "https" and match:
        return f"https://{parts.netloc.lower()}/images/I/{match[1]}.{match[2]}"


class Gallery(HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""
        self.in_title = False
        self.images = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if a.get("id") == "productTitle":
            self.in_title = True
        if tag == "meta" and a.get("property") == "og:image":
            self.images.append(a.get("content"))
        if tag == "img" and (
            a.get("id") in ("landingImage", "imgBlkFront", "main-image")
            or re.match(r"^image\d+_thumb", a.get("id") or "")
        ):
            self.images.extend([a.get("data-old-hires"), a.get("src")])

    def handle_data(self, data):
        if self.in_title and data.strip():
            self.title = data.strip()[:160]
            self.in_title = False


def parse_gallery(page):
    gallery = Gallery()
    gallery.feed(page)
    sources = []
    # Read only the currently selected variant, not related products.
    for match in re.finditer(
        r"""['"]colorImages['"]\s*:\s*\{\s*['"]initial['"]\s*:\s*""", page
    ):
        try:
            entries, _ = json.JSONDecoder().raw_decode(page, match.end())
        except (ValueError, RecursionError):
            continue
        if isinstance(entries, list):
            for entry in entries[:16]:
                if isinstance(entry, dict):
                    sources.append(
                        entry.get("hiRes") or entry.get("large") or entry.get("thumb")
                    )
            if sources:
                break
    urls = list(
        dict.fromkeys(u for src in sources + gallery.images if (u := image_url(src)))
    )
    if not urls:
        raise ListingError(FALLBACK)
    return {"title": gallery.title or "Amazon paint set", "images": urls[:12]}


def listing(link):
    try:
        direct = image_url(link.strip())
        if direct:
            return {"title": "Amazon product image", "images": [direct]}
        return parse_gallery(read_page(link))
    except (OSError, HTTPException, ValueError, AssertionError) as exc:
        raise ListingError(FALLBACK) from exc


def download_image(link):
    url = image_url(link)
    if not url:
        raise ListingError("Choose an Amazon gallery image.")
    try:
        with build_opener(NoRedirect).open(url, timeout=10) as response:
            data = response.read(12 * 1024 * 1024 + 1)
            if len(data) <= 12 * 1024 * 1024:
                for signature, kind in (
                    (b"\xff\xd8", "jpeg"),
                    (b"\x89PNG", "png"),
                    (b"RIFF", "webp"),
                ):
                    if data.startswith(signature):
                        return data, "image/" + kind
    except (OSError, HTTPException):
        pass
    raise ListingError(
        "This image is unavailable. Choose another or paste a screenshot."
    )
