"""Check a gift book PDF exported from browser/: python verify_book.py book.pdf [more.pdf]

Requires PyMuPDF and NumPy. For every page it checks the size, margins and embedded fonts.
For every painting page it also checks that only gray ink is used, that numbers are large enough to
read, and that each number matches the color printed at that spot on its reference sheet.
"""

import re
import sys

import numpy as np
import pymupdf

PAGE = (792, 612)  # US Letter, landscape, in points
MARGIN = {"left": 36, "top": 54, "right": 36, "bottom": 36}  # 0.75 in on the bound edge, 0.5 in elsewhere
MIN_NUMBER = 5.99  # points
DPI = 200


def pixels(page, dpi=DPI):
    p = page.get_pixmap(dpi=dpi, alpha=False)
    return np.frombuffer(p.samples, np.uint8).reshape(p.h, p.w, p.n)[..., :3].astype(int)


def spans(page):
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            for s in line["spans"]:
                if s["text"].strip():
                    yield s, line["dir"]


def digits(page):
    """Numbers inside painting areas as (number, x, y, size), from exact character positions."""
    out = []
    for t in page.get_texttrace():
        if "digits" in t["font"].lower():
            first, last, size = t["chars"][0], t["chars"][-1], t["size"]
            text = "".join(chr(c[0]) for c in t["chars"])
            ox, oy = first[2]
            rise = 0.355 * size  # from the baseline to the middle of a digit
            if abs(t["dir"][0]) > 0.5:
                x, y = (first[3][0] + last[3][2]) / 2, oy - rise
            else:  # turned a quarter to the right
                x, y = ox + rise, (first[3][1] + last[3][3]) / 2
            out.append((int(text), x, y, size))
    return out


def swatches(page):
    """Colors on a reference sheet, by the number printed beside each square."""
    nums = [(s["text"].strip(), s["bbox"]) for s, _ in spans(page) if re.fullmatch(r"(\d+-)?\d+", s["text"].strip())]
    out = {}
    for d in page.get_drawings():
        r = d["rect"]
        if d.get("fill") and 10 < r.width < 48 and abs(r.width - r.height) < 1:
            near = [(b[0] - r.x1, t) for t, b in nums if 0 < b[0] - r.x1 < 14 and b[1] < r.y1 and b[3] > r.y0]
            if near:
                out[int(min(near)[1].split("-")[-1])] = np.round(np.array(d["fill"]) * 255).astype(int)
    return out


def picture(page):
    """The painted picture on a reference sheet: the largest outlined box."""
    boxes = [d["rect"] for d in page.get_drawings() if d["type"] == "s" and d["rect"].width > 200 and d["rect"].height > 60]
    return max(boxes, key=lambda r: r.width * r.height, default=None)


def same_colors(ref, page, nums):
    """How many numbers sit on their own color when the painting is laid over the reference picture."""
    k, sw, box, frame, shot, good = DPI / 72, swatches(ref), picture(ref), picture(page), pixels(ref), 0
    turned = (box.width > box.height) != (frame.width > frame.height)
    for n, x, y, _ in nums:
        u, v = (x - frame.x0) / frame.width, (y - frame.y0) / frame.height
        if turned:
            u, v = v, 1 - u
        r, c = int((box.y0 + v * box.height) * k), int((box.x0 + u * box.width) * k)
        spot = shot[r - 1 : r + 2, c - 1 : c + 2].reshape(-1, 3)  # the reference is smaller than the painting
        good += n in sw and np.abs(spot - sw[n]).max(axis=1).min() <= 3
    return good


def check(path):
    doc, bad, sizes, color = pymupdf.open(path), [], [], []
    paintings, refs = [], []
    for i, page in enumerate(doc):
        name = f"page {i + 1}"
        if tuple(round(v, 2) for v in page.rect) != (0, 0, *PAGE) or page.rotation:
            bad.append(f"{name}: size {tuple(page.rect)}")
        a = pixels(page)
        ink = np.argwhere(a.min(axis=2) < 250)
        k = DPI / 72
        if len(ink):
            (y0, x0), (y1, x1) = ink.min(0), ink.max(0) + 1
            gap = {"left": x0 / k, "top": y0 / k, "right": PAGE[0] - x1 / k, "bottom": PAGE[1] - y1 / k}
            for side, need in MARGIN.items():
                if gap[side] < need - 0.4:  # one pixel at this resolution
                    bad.append(f"{name}: {side} margin is {gap[side] / 72:.3f} in")
        else:
            bad.append(f"{name}: blank")
        for f in doc.get_page_fonts(i, full=True):
            if f[1] == "n/a":
                bad.append(f"{name}: font {f[3]} is not embedded")
        gray = not (a.max(axis=2) - a.min(axis=2) > 2).any()
        nums = digits(page)
        body = sum(s["size"] > 0 for s, _ in spans(page) if "digits" not in s["font"].lower())
        if nums and not body:  # a painting page
            if not gray or re.search(rb"\b(rg|RG|k|K)\b\s", page.read_contents()):
                bad.append(f"{name}: uses color ink")
            small = [n for n in nums if n[3] < MIN_NUMBER]
            sizes += [n[3] for n in nums]
            if small:
                bad.append(f"{name}: {len(small)} numbers under {MIN_NUMBER:.1f} pt")
            paintings.append((page, nums))
        if not gray:
            color.append(i + 1)
        if not nums and swatches(page) and picture(page):  # the cover has numbers too
            refs.append(page)
    matched = total = 0
    if len(refs) == len(paintings):  # both are in book order, wherever the reference sheets are placed
        for ref, (page, nums) in zip(refs, paintings):
            matched, total = matched + same_colors(ref, page, nums), total + len(nums)
    print(f"{path}: {len(doc)} pages, color pages {color or 'none'}")
    if sizes:
        print(f"  {len(sizes)} numbers, {min(sizes):.1f} to {max(sizes):.1f} pt, half are {np.median(sizes):.1f} pt or larger")
    if total:
        print(f"  {matched} of {total} numbers match the reference color")
        if matched != total:
            bad.append(f"{total - matched} numbers do not match their reference color")
    for b in bad:
        print("  FAIL", b)
    return not bad


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    results = [check(p) for p in sys.argv[1:]]
    print("ok" if all(results) else "failed")
    sys.exit(not all(results))
