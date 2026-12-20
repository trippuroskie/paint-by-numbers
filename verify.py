"""Run after npm run build. Requires playwright, PyMuPDF, and Chromium."""

import io
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from unittest.mock import patch

import fitz
import numpy as np
from PIL import Image
from playwright.sync_api import expect, sync_playwright

import server
from test_amazon import IMAGE, LINK, PAGE


def verify_pdf(page, dest, paper, line, number):
    before = len(calls)
    with page.expect_download() as export:
        page.get_by_text("Download PDF").click()
    export.value.save_as(dest)
    with fitz.open(dest) as doc:
        assert len(doc) == 2
        assert tuple(doc[0].rect)[2:] == paper
        # All label baselines, numbers, line coordinates and darkness values.
        svg = page.locator(".page")
        ox, oy, w, h = svg.locator("svg").evaluate(
            "s=>['x','y','width','height'].map(k=>+s.getAttribute(k))"
        )
        assert ox >= 54
        sx, sy = svg.locator("svg").evaluate(
            "s=>[s.width.baseVal.value/s.viewBox.baseVal.width,s.height.baseVal.value/s.viewBox.baseVal.height]"
        )
        page.get_by_text("Numbered Outline").click()
        tags = svg.locator("text").evaluate_all(
            "els=>els.map(t=>[t.textContent,+t.getAttribute('x'),+t.getAttribute('y')])"
        )
        spans = [
            s
            for b in doc[0].get_text("dict")["blocks"]
            for l in b["lines"]
            for s in l["spans"]
        ]
        assert len(spans) == len(tags), (len(spans), len(tags))
        for (n, x, y), span in zip(tags, spans):
            box = span["bbox"]
            assert n == span["text"]
            assert abs(ox + x * sx - (box[0] + box[2]) / 2) < 0.1
            assert abs(oy + y * sy - span["origin"][1]) < 0.1
            assert abs((span["color"] & 255) - round(255 * (100 - number) / 100)) <= 1
        outline = doc[0].get_drawings()[0]
        assert abs(outline["color"][0] - round(255 * (100 - line) / 100) / 255) < 0.01
        paths = svg.locator("path").get_attribute("d")
        points = np.array(
            [
                [float(x), float(y)]
                for chain in paths.split("M")[1:]
                for x, y in [pair.split(",") for pair in chain.split()[1:]]
            ]
        )
        segments = np.array([tuple(s[2]) for s in outline["items"] if s[0] == "l"])
        if outline["items"][0][0] == "qu":
            assert np.allclose(
                tuple(outline["items"][0][1].rect), [ox, oy, ox + w, oy + h]
            )
            points = points[4:]
        assert np.allclose(points * [sx, sy] + [ox, oy], segments, atol=0.01)
        page.get_by_text("Filled", exact=True).click()
        src = svg.locator("image").get_attribute("href")
        import base64

        preview = Image.open(io.BytesIO(base64.b64decode(src.split(",")[1])))
        image_info = doc[1].get_image_info()[0]
        assert np.allclose(image_info["bbox"], [ox, oy, ox + w, oy + h], atol=0.01)
        pdf_image = Image.open(
            io.BytesIO(doc.extract_image(doc[1].get_images()[0][0])["image"])
        )
        assert np.array_equal(preview, pdf_image)
        swatches = svg.locator("rect").evaluate_all(
            "els=>els.map(e=>e.getAttribute('fill'))"
        )
        assert swatches == [
            "#" + bytes(round(c * 255) for c in d["fill"]).hex()
            for d in doc[1].get_drawings()
        ]
        assert doc[1].get_text().split() == [str(n + 1) for n in range(len(swatches))]
        print(
            dest.name,
            len(tags),
            "labels,",
            len(segments),
            "edges and filled pixels match",
        )
    assert len(calls) == before


def run(page, folder):
    page.set_default_timeout(15000)
    page.on(
        "request",
        lambda req: calls.append(req.url) if "/api/convert" in req.url else None,
    )
    page.on("pageerror", lambda err: errors.append(err))
    page.goto(f"http://127.0.0.1:{httpd.server_port}")
    download = page.get_by_text("Download PDF")

    def wait():
        expect(download).to_be_enabled()
        page.wait_for_timeout(180)

    def count():
        return int(page.locator(".stats b").last.inner_text())

    def slider(name, value):
        page.get_by_role("slider", name=name).fill(str(value))

    def custom(paints):
        page.locator(".pots button").first.click()
        page.get_by_label("Hex colors").fill(paints)
        page.get_by_text("Apply", exact=True).click()
        wait()

    wait()
    page.screenshot(path=folder / "defaults.png")
    before = count()
    slider("Minimum region size", 60)
    expect(download).to_be_disabled()
    assert count() == before and page.locator(".page image").is_visible()
    wait()
    print("Default", before, "to", count())
    assert count() < before
    # Exercise a custom palette on the detailed sample.
    page.get_by_text("Standard", exact=True).click()
    slider("Minimum region size", 32)
    custom("#19343e #717136 #ee683e #188ca0 #4e79a1 #ffb767 #9bc4ed #fff1d5")
    slider("Outline darkness", 39)
    slider("Number darkness", 67)
    expect(page.locator(".page path")).to_be_visible()
    page.mouse.move(10, 10)
    page.screenshot(path=folder / "outline.png")
    page.get_by_text("Filled", exact=True).click()
    page.mouse.move(10, 10)
    page.wait_for_timeout(200)
    page.screenshot(path=folder / "studio.png")
    verify_pdf(page, folder / "coast.pdf", (792, 612), 39, 67)
    page.get_by_text("100%", exact=True).click()
    page.mouse.move(350, 400)
    page.mouse.down()
    page.mouse.move(410, 435)
    page.mouse.up()
    transform = page.locator(".page").get_attribute("style")
    assert "60px" in transform
    for name in ["Original", "Numbered Outline", "Filled"]:
        page.get_by_text(name, exact=True).click()
        assert transform == page.locator(".page").get_attribute("style")
    page.get_by_text("Fit to Page").click()
    page.get_by_text("Reset", exact=True).click()
    wait()
    assert count() == before
    if os.getenv("PHOTO"):
        photo = Path(os.environ["PHOTO"])
        page.locator("input[type=file]").set_input_files(photo)
        wait()
        initial = count()
        slider("Minimum region size", 70)
        wait()
        print(photo.name, initial, "to", count())
        assert count() < initial
        page.get_by_text("Fine", exact=True).click()
        wait()
        assert count() > 0
        page.get_by_text("Reset", exact=True).click()
        wait()
    # A real drop event on a sharp two-color fixture.
    fixture = Image.new("RGB", (300, 200), "red")
    fixture.paste("blue", (150, 0, 300, 200))
    fixture.save(folder / "two.png")
    transfer = page.evaluate_handle(
        """bytes=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'two.png',{type:'image/png'}));return dt}""",
        list((folder / "two.png").read_bytes()),
    )
    page.locator("main").dispatch_event("drop", {"dataTransfer": transfer})
    wait()
    # Simulate only the external gallery and image content. Exercise the real
    # server, browser sampler, conversion and PDF with a known pot sequence.
    chart = Image.new("RGB", (450, 150), "red")
    chart.paste("#00ff00", (150, 0, 300, 150))
    chart.paste("blue", (300, 0, 450, 150))
    chart.save(folder / "chart.png")
    png = (folder / "chart.png").read_bytes()
    page.route(
        "https://m.media-amazon.com/**",
        lambda route: route.fulfill(body=png, content_type="image/png"),
    )
    n = len(calls)
    page.get_by_text("Import Amazon paint set").click()
    page.get_by_label("Amazon product link").fill(LINK)
    with patch("amazon.read_page", return_value="<html>Unavailable</html>"):
        page.get_by_text("Load listing").click()
        expect(page.get_by_role("alert")).to_contain_text("public gallery")
    page.get_by_label("Paint chart file").set_input_files(folder / "chart.png")
    expect(page.locator(".samples input")).to_have_count(3)
    with (
        patch("amazon.read_page", return_value=PAGE),
        patch(
            "server.download_image", return_value=(png, "image/png")
        ) as download_chart,
    ):
        page.get_by_text("Load listing").click()
        expect(page.get_by_text("Studio Paints & Brushes")).to_be_visible()
        expect(page.locator(".samples input")).to_have_count(3)
        page.get_by_label("Listing image 2").click()
        expect(page.locator(".samples input")).to_have_count(3)
        download_chart.assert_called_with(IMAGE)
        expect(page.get_by_label("Edit pot 2")).to_have_value("#00ff00")
        page.screenshot(path=folder / "amazon.png")
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.locator("dialog").evaluate("d=>d.scrollWidth<=d.clientWidth")
        page.screenshot(path=folder / "amazon-mobile.png")
        page.get_by_text("Clear", exact=True).click()
        expect(page.get_by_text("Use palette")).to_be_disabled()
        canvas = page.locator("canvas")
        box = canvas.bounding_box()
        for x in [1 / 6, 1 / 2, 5 / 6]:
            canvas.click(position={"x": box["width"] * x, "y": box["height"] / 2})
        expect(page.get_by_label("Edit pot 3")).to_have_value("#0000ff")
        assert len(calls) == n
        page.get_by_text("Use palette").click()
        expect(download).to_be_disabled()
        page.set_viewport_size({"width": 1440, "height": 960})
        wait()
        assert len(calls) == n + 1
    print("Passed listing, chart fallback, manual swatches and mobile tests.")
    assert count() == 2
    expect(page.locator(".stats b").first).to_have_text("2")
    expect(page.locator(".unused")).to_have_text("2")
    page.get_by_text("Numbered Outline").click()
    expect(page.locator(".page text")).to_have_text(["1", "3"])
    n = len(calls)
    slider("Outline darkness", 18)
    slider("Number darkness", 82)
    page.get_by_label("Paper size").select_option("Tabloid")
    page.wait_for_timeout(450)
    assert n == len(calls)
    verify_pdf(page, folder / "unused.pdf", (1224, 792), 18, 82)
    # EXIF orientation 6 rotates landscape into portrait.
    exif = Image.Exif()
    exif[274] = 6
    fixture.save(folder / "oriented.jpg", exif=exif)
    page.locator("input[type=file]").set_input_files(folder / "oriented.jpg")
    wait()
    assert page.locator(".page").get_attribute("viewBox") == "0 0 792 1224"
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate(
        "document.body.scrollWidth===390 && document.querySelector('aside').getBoundingClientRect().top>=document.querySelector('.workspace').getBoundingClientRect().bottom"
    )
    page.screenshot(path=folder / "mobile.png", full_page=True)
    # Simulate slow earlier conversion, even when transport ignores abort.
    page.evaluate(
        """()=>{const fetch0=window.fetch;window.fetch=async (url,opts)=>{if(!url.includes('convert'))return fetch0(url,opts);const r=await fetch0(url,{...opts,signal:undefined});if(decodeURIComponent(url).includes('Standard')){await new Promise(resolve=>setTimeout(resolve,2500));window.delayed=true;const d=await r.json();d.paths="M0 0";return new Response(JSON.stringify(d))}return r}}"""
    )
    n = len(calls)
    page.get_by_text("Standard", exact=True).click()
    page.wait_for_timeout(480)
    slider("Color count", 5)
    slider("Color count", 6)
    page.get_by_text("Fine", exact=True).click()
    wait()
    page.get_by_text("Numbered Outline").click()
    paths = page.locator(".page path").get_attribute("d")
    page.wait_for_function("window.delayed===true")
    page.wait_for_timeout(550)
    assert page.locator(".page path").get_attribute("d") == paths
    assert len(calls) == n + 2
    assert not errors, errors
    book = folder / "book.pdf"
    subprocess.run(
        [
            sys.executable,
            "pbn.py",
            str(folder / "two.png"),
            str(folder / "oriented.jpg"),
            "-o",
            str(book),
        ],
        check=True,
    )
    with fitz.open(book) as doc:
        assert len(doc) == 4
        assert doc[0].rect.width == 792 and doc[2].rect.width == 612
    print("Passed browser, race, and CLI tests.")


if __name__ == "__main__":
    calls, errors = [], []
    httpd = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        run(
            browser.new_page(viewport={"width": 1440, "height": 960}),
            Path(os.getenv("OUTPUT", tmp)).resolve(),
        )
        browser.close()
    httpd.shutdown()
