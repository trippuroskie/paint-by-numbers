"""Self-contained tests for public listing parsing. No outbound HTTP requests."""

import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import amazon

LINK = "https://www.amazon.com/paint-set/dp/B000000012/ref=abc?tag=test"
IMAGE = "https://m.media-amazon.com/images/I/paint-chart.png"
COVER = "https://m.media-amazon.com/images/I/paint-cover.jpg"
PAGE = f"""<span id="productTitle">Studio Paints &amp; Brushes</span>
<img id="landingImage" src="{COVER}">
<script>var data = {{ 'colorImages': {{'initial': [
{{"hiRes":"{COVER}"}},{{"hiRes":null,"large":"{IMAGE}"}}
]}} }};</script>"""


class AmazonTest(unittest.TestCase):
    def test_urls(self):
        self.assertEqual(
            amazon.product_url(LINK), "https://www.amazon.com/dp/B000000012"
        )
        self.assertEqual(
            amazon.product_url("https://amazon.co.uk/gp/product/B000000012"),
            "https://www.amazon.co.uk/dp/B000000012",
        )
        self.assertEqual(
            amazon.product_url("https://a.co/d/123abc?tag=example"),
            "https://a.co/d/123abc",
        )
        for url in [
            "https://example.com",
            "https://amazon.com.example.com/dp/B000000012",
            "http://localhost/dp/B000000012",
            "https://amazon.com@other.com/dp/B000000012",
        ]:
            with self.assertRaises(amazon.ListingError):
                amazon.product_url(url)
        self.assertIsNone(
            amazon.image_url("https://example.com/images/I/paint-chart.png")
        )
        self.assertEqual(
            amazon.listing(IMAGE.replace(".png", "._AC_SX522_.png"))["images"], [IMAGE]
        )

    def test_redirect(self):
        with patch("amazon.build_opener") as opener:
            request = opener.return_value.open
            request.side_effect = HTTPError(
                LINK, 302, "redirect", {"Location": "https://example.com"}, None
            )
            with self.assertRaises(amazon.ListingError):
                amazon.listing(LINK)
            self.assertEqual(request.call_count, 1)

    def test_gallery(self):
        self.assertEqual(
            amazon.parse_gallery(PAGE),
            {"title": "Studio Paints & Brushes", "images": [COVER, IMAGE]},
        )
        with self.assertRaises(amazon.ListingError):
            amazon.parse_gallery("<html>Unavailable</html>")


if __name__ == "__main__":
    unittest.main()
