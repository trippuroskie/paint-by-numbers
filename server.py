"""Serve the built UI and a bounded, in-memory conversion cache on loopback."""

import io
import json
import secrets
import threading
from collections import OrderedDict
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from PIL import Image
from reportlab.pdfgen import canvas

from amazon import ListingError, download_image, listing
from pbn import convert, render

ROOT = Path(__file__).resolve().parent / "dist"
cache = OrderedDict()
lock = threading.Lock()
workers = threading.Semaphore(2)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_request(self, *args):
        pass

    def reply(self, body, kind="text/plain", code=200):
        try:
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        port = self.server.server_port
        if (
            self.headers.get("Host") not in (f"localhost:{port}", f"127.0.0.1:{port}")
            or self.headers.get("X-Studio") != "1"
        ):
            return self.reply(b"Use the local studio address.", code=403)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size <= 32 * 1024 * 1024:
                return self.reply(b"Choose an image under 32 MB.", code=413)
            url = urlsplit(self.path)
            if url.path in ("/api/amazon", "/api/amazon-image"):
                if size > 4096:
                    return self.reply(b"Use a shorter Amazon link.", code=400)
                try:
                    link = self.rfile.read(size).decode("utf-8")
                    if url.path == "/api/amazon-image":
                        return self.reply(*download_image(link))
                    result = listing(link)
                except ListingError as exc:
                    return self.reply(str(exc).encode(), code=400)
                return self.reply(json.dumps(result).encode(), "application/json")
            with workers:
                raw = self.rfile.read(size)
                if url.path == "/api/convert":
                    options = json.loads(parse_qs(url.query)["settings"][0])
                    result = convert(io.BytesIO(raw), **options)
                    key = secrets.token_urlsafe(18)
                    payload = json.dumps(dict(id=key, **result.preview())).encode()
                    with lock:
                        cache[key] = result
                        if len(cache) > 4:
                            cache.popitem(last=False)
                    return self.reply(payload, "application/json")
                if url.path == "/api/pdf":
                    options = json.loads(raw)
                    with lock:
                        result = cache.get(options.pop("id"))
                    if result is None:
                        return self.reply(
                            b"Preview expired. Adjust a conversion setting to refresh.",
                            code=409,
                        )
                    output = io.BytesIO()
                    pdf = canvas.Canvas(output)
                    render(pdf, result, **options)
                    pdf.save()
                    return self.reply(output.getvalue(), "application/pdf")
                self.reply(b"Unknown request.", code=404)
        except (
            ValueError,
            TypeError,
            KeyError,
            IndexError,
            OSError,
            Image.DecompressionBombError,
        ):
            self.reply(
                b"Use a valid JPEG or PNG up to 50 megapixels and check your settings.",
                code=400,
            )


if __name__ == "__main__":
    if not (ROOT / "index.html").exists():
        raise SystemExit("Run npm ci and npm run build first.")
    server = ThreadingHTTPServer(("127.0.0.1", 3000), Handler)
    print("Open http://127.0.0.1:3000")
    server.serve_forever()
