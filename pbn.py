"""Local paint by numbers converter, shared by the CLI and web app."""

import argparse
import base64
import heapq
import io
import re
from collections import Counter
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageFilter, ImageOps
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from scipy import ndimage as ndi
from scipy.cluster.vq import vq

PAPER = {"Letter": (612, 792), "Tabloid": (792, 1224)}
# Gaussian radius at 1024 px and relative minimum component area
DETAIL = {"Simple": (2.4, 1), "Standard": (1.7, 0.50), "Fine": (0.65, 0.22)}


def read_image(source):
    with Image.open(source, formats=["JPEG", "PNG"]) as photo:
        if photo.width * photo.height > 50_000_000:
            raise ValueError("Use a photo under 50 megapixels.")
        photo = ImageOps.exif_transpose(photo)
        photo.thumbnail((2400, 2400))
        if "A" in photo.getbands() or "transparency" in photo.info:
            rgba = photo.convert("RGBA")
            photo = Image.new("RGB", rgba.size, "white")
            photo.paste(rgba, mask=rgba.getchannel("A"))
        return photo.convert("RGB")


def choose_colors(image, count):
    # Frequency-weighted farthest-point seeds preserve less common hues.
    # Refine on a binned sample to bound time independently of upload size.
    small = image.copy()
    small.thumbnail((320, 320))
    pixels = np.array(small, dtype=float).reshape(-1, 3)
    _, inverse, sizes = np.unique(
        (pixels // 20).astype(int), axis=0, return_counts=True, return_inverse=True
    )
    inverse = inverse.ravel()
    samples = np.stack(
        [np.bincount(inverse, weights=c) / sizes for c in pixels.T], axis=1
    )
    centers = [samples[sizes.argmax()]]
    for _ in range(min(count, len(samples)) - 1):
        dist = vq(samples, np.array(centers))[1]
        centers.append(samples[np.argmax(dist * sizes**0.15)])
    colors = np.array(centers)
    for _ in range(12):
        indices = vq(samples, colors)[0]
        for i in range(len(colors)):
            mask = indices == i
            if mask.any():
                colors[i] = np.average(samples[mask], axis=0, weights=sizes[mask])
    colors = colors[colors.mean(1).argsort()]
    # Restore some saturation and highlight contrast lost to averaging.
    mean = colors.mean(1, keepdims=True)
    highlights = np.clip((mean - 180) * 0.85, 0, 35)
    return (
        np.clip(colors + (colors - mean) * 0.12 + highlights, 0, 255)
        .round()
        .astype(np.uint8)
    )


def components(pots):
    ids = np.zeros(pots.shape, np.int32)
    values = [0]
    for color in np.unique(pots):
        connected, n = ndi.label(pots == color)
        np.add(connected, len(values) - 1, out=ids, where=connected != 0)
        values.extend([color] * n)
    return ids, np.array(values)


def merge_islands(pots, minimum, colors):
    ids, values = components(pots)
    areas = np.bincount(ids.ravel())
    parent = np.arange(len(values))
    neighbors = [Counter() for _ in values]
    # Shared boundary lengths on the 4-connected region graph.
    for a, b in ((ids[:-1], ids[1:]), (ids[:, :-1], ids[:, 1:])):
        diff = a != b
        for (u, v), length in Counter(zip(a[diff].tolist(), b[diff].tolist())).items():
            neighbors[u][v] += length
            neighbors[v][u] += length

    def join(u, v):
        parent[u] = v
        areas[v] += areas[u]
        del neighbors[v][u]
        for k, length in neighbors[u].items():
            if k != v:
                del neighbors[k][u]
                neighbors[k][v] += length
                neighbors[v][k] += length
        neighbors[u].clear()

    distances = np.linalg.norm(colors.astype(float)[:, None] - colors, axis=2)
    queue = [(a, i) for i, a in enumerate(areas) if i and a < minimum]
    heapq.heapify(queue)
    while queue:
        size, u = heapq.heappop(queue)
        if size != areas[u] or not neighbors[u]:
            continue
        v = max(
            neighbors[u],
            key=lambda k: neighbors[u][k] / (60 + distances[values[u], values[k]]),
        )
        # Only neighbors of u can become newly connected to v.
        bridges = [k for k in neighbors[u] if k != v and values[k] == values[v]]
        join(u, v)
        for k in bridges:
            join(k, v)
        if areas[v] < minimum:
            heapq.heappush(queue, (areas[v], v))
    while np.any(parent != parent[parent]):
        parent = parent[parent]
    return values[parent[ids]]


def labels_for(pots):
    ids, values = components(pots)
    for i, (ys, xs) in enumerate(ndi.find_objects(ids), 1):
        region = np.pad(ids[ys, xs] == i, 1)
        distances = ndi.distance_transform_edt(region)
        # Prefer the center when several points have the same clearance.
        y, x = np.where(distances == distances.max())
        cy, cx = ndi.center_of_mass(region)
        j = np.argmin((y - cy) ** 2 + (x - cx) ** 2)
        n = int(values[i]) + 1
        size = max(1, (distances.max() - 0.5) * (1.25 if n > 9 else 1.7))
        yield (
            float(xs.start + x[j] - 0.5),
            float(ys.start + y[j] - 0.5),
            n,
            round(float(size), 2),
        )


def boundaries(pots):
    # Trace each edge once. Split at junctions so neighboring paths meet.
    graph = {}
    for axis in (0, 1):
        for y, x in zip(*np.nonzero(np.diff(pots, axis=axis))):
            a = (int(x) + axis, int(y) + 1 - axis)
            b = (int(x) + 1, int(y) + 1)
            graph.setdefault(a, []).append(b)
            graph.setdefault(b, []).append(a)
    stops = {p for p, links in graph.items() if len(links) != 2}
    h, w = pots.shape
    yield [(0, 0), (w, 0), (w, h), (0, h), (0, 0)]
    for start in [*stops, *graph]:
        while graph[start]:
            points = [start]
            a = start
            while graph[a]:
                b = graph[a].pop()
                graph[b].remove(a)
                points.append(b)
                a = b
                if a in stops:
                    break
            # Average pixel steps, retaining exact corners at junctions.
            yield (
                [start]
                + [
                    ((x * 2 + u + s) / 4, (y * 2 + v + t) / 4)
                    for (u, v), (x, y), (s, t) in zip(points, points[1:], points[2:])
                ]
                + [a]
            )


def data_uri(image, fmt="PNG"):
    buf = io.BytesIO()
    image.save(buf, fmt, quality=95)
    return (
        "data:image/"
        + fmt.lower()
        + ";base64,"
        + base64.b64encode(buf.getvalue()).decode()
    )


@dataclass
class Result:
    original: Image.Image
    regions: np.ndarray
    paths: list
    labels: list
    palette: list
    filled: Image.Image

    def layout(self, paper):
        width, height = PAPER[paper]
        if self.original.width > self.original.height:
            width, height = height, width
        rows = (len(self.palette) + 7) // 8
        available_x, available_y = width - 54 - 24, height - 24 - 20 - rows * 26
        scale = min(
            available_x / self.original.width, available_y / self.original.height
        )
        w, h = self.original.width * scale, self.original.height * scale
        y = 24 + (available_y - h) / 2
        legend = []
        for i in range(len(self.palette)):
            row, col = divmod(i, 8)
            cx = (
                54
                + available_x / 2
                + (col - (min(8, len(self.palette) - 8 * row) - 1) / 2) * 56
            )
            legend.append((cx, y + h + 22 + 26 * row))
        return dict(
            width=width,
            height=height,
            x=54 + (available_x - w) / 2,
            y=y,
            w=w,
            h=h,
            legend=legend,
        )

    def preview(self):
        return dict(
            original=data_uri(self.original),
            filled=data_uri(self.filled),
            paths="".join(
                "M" + " ".join(f"{x:g},{y:g}" for x, y in path) for path in self.paths
            ),
            width=self.filled.width,
            height=self.filled.height,
            labels=self.labels,
            palette=self.palette,
            used=sorted({n for _, _, n, _ in self.labels}),
            layouts={p: self.layout(p) for p in PAPER},
        )


def convert(source, count=8, detail="Simple", minimum=30, palette=None):
    if not (2 <= count <= 24 and 1 <= minimum <= 100 and detail in DETAIL):
        raise ValueError("Invalid conversion settings.")
    original = read_image(source)
    scale = 1024 / max(original.size)
    image = original.resize(
        tuple(max(1, round(v * scale)) for v in original.size), Image.Resampling.LANCZOS
    )
    blur, factor = DETAIL[detail]
    if palette is None:
        exact = original.getcolors(count)
        colors = (
            np.array(sorted(c for _, c in exact), np.uint8)
            if exact
            else choose_colors(image, count)
        )
    else:
        if not 2 <= len(palette) <= 24 or not all(
            re.fullmatch("#[0-9a-fA-F]{6}", s) for s in palette
        ):
            raise ValueError("Use 2–24 hex colors.")
        colors = np.array([list(bytes.fromhex(s[1:])) for s in palette], np.uint8)
    pixels = np.asarray(image.filter(ImageFilter.GaussianBlur(blur)), dtype=float)
    pots = vq(pixels.reshape(-1, 3), colors.astype(float))[0].reshape(pixels.shape[:2])
    minimum_px = max(12, round(pots.size * factor * (minimum / 100) ** 2 * 0.007))
    pots = merge_islands(pots, minimum_px, colors)
    if palette is None:
        used, pots = np.unique(pots, return_inverse=True)
        pots = pots.reshape(pixels.shape[:2])
        colors = colors[used]
    palette = ["#" + bytes(row).hex() for row in colors]
    return Result(
        original,
        pots,
        list(boundaries(pots)),
        list(labels_for(pots)),
        palette,
        Image.fromarray(colors[pots]),
    )


def gray(darkness):
    # Round halves up as in Math.round in the SVG preview.
    return ((255 * (100 - darkness) + 50) // 100) / 255


def render(pdf, result, paper="Letter", line=32, number=54):
    p = result.layout(paper)
    pdf.setPageSize((p["width"], p["height"]))
    x, y, w, h = p["x"], p["height"] - p["y"] - p["h"], p["w"], p["h"]
    sx, sy = w / result.filled.width, h / result.filled.height
    pdf.setStrokeGray(gray(line))
    pdf.setLineWidth(0.55)
    pdf.setLineCap(1)
    path = pdf.beginPath()
    for chain in result.paths:
        path.moveTo(x + chain[0][0] * sx, y + h - chain[0][1] * sy)
        for u, v in chain[1:]:
            path.lineTo(x + u * sx, y + h - v * sy)
    pdf.drawPath(path)
    pdf.setFillGray(gray(number))
    for u, v, n, size in result.labels:
        fs = min(10, size * sx)
        pdf.setFont("Helvetica", fs)
        pdf.drawCentredString(x + u * sx, y + h - v * sy - 0.35 * fs, str(n))
    pdf.showPage()
    pdf.setLineWidth(0.55)
    pdf.drawImage(ImageReader(result.filled), x, y, w, h)
    for i, color in enumerate(result.palette):
        cx, top = p["legend"][i]
        cy = p["height"] - top
        pdf.setFillColor(HexColor(color))
        pdf.setStrokeGray(0.75)
        pdf.roundRect(cx - 17, cy - 7, 19, 14, 3, fill=1)
        pdf.setFillGray(0.13)
        pdf.setFont("Helvetica", 10)
        pdf.drawString(cx + 6, cy - 3.5, str(i + 1))
    pdf.showPage()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photos", nargs="+")
    parser.add_argument("-o", "--output", default="paintings.pdf")
    parser.add_argument("--colors", type=int, default=8)
    parser.add_argument("--detail", type=str.title, choices=DETAIL, default="Simple")
    parser.add_argument("--minimum", type=int, default=30)
    parser.add_argument("--palette", help="Comma-separated hex colors in pot order")
    parser.add_argument("--paper", type=str.title, choices=PAPER, default="Letter")
    for key, default in [("line", 32), ("number", 54)]:
        parser.add_argument("--" + key, type=int, default=default)
    args = parser.parse_args()
    if not all(0 <= x <= 100 for x in (args.line, args.number)):
        parser.error("Darkness must be between 0 and 100.")
    palette = (
        ["#" + v.strip().lstrip("#") for v in args.palette.split(",")]
        if args.palette
        else None
    )
    pdf = canvas.Canvas(args.output)
    for photo in args.photos:
        result = convert(photo, args.colors, args.detail, args.minimum, palette)
        print(
            photo,
            len({v[2] for v in result.labels}),
            "colors,",
            len(result.labels),
            "regions",
        )
        render(pdf, result, args.paper, args.line, args.number)
    pdf.save()


if __name__ == "__main__":
    main()
