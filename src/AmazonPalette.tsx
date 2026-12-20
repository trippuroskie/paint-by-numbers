import { useEffect, useRef, useState } from "react";
import {
  ShoppingBag,
  X,
  Upload,
  Undo2,
  Pipette,
  LoaderCircle,
} from "lucide-react";

type Gallery = { title: string; images: string[] };
type RGB = [number, number, number];
const hex = (rgb: RGB) =>
  "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

// Prefer frequent, distinct shades. Use the mean position of each bin for
// ordering, so a regular chart reads approximately left to right, top to bottom.
function suggest(canvas: HTMLCanvasElement, limit: number) {
  const { width, height } = canvas;
  const px = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
  const bins = new Map<number, { sum: RGB; n: number; position: number }>();
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 480));
  for (let y = 0; y < height; y += step)
    for (let x = 0; x < width; x += step) {
      const i = 4 * (y * width + x);
      const rgb: RGB = [px[i], px[i + 1], px[i + 2]];
      if (Math.min(...rgb) > 244) continue;
      const id = (rgb[0] >> 4) * 256 + (rgb[1] >> 4) * 16 + (rgb[2] >> 4);
      const bin = bins.get(id) ?? { sum: [0, 0, 0] as RGB, n: 0, position: 0 };
      for (let c = 0; c < 3; c++) bin.sum[c] += rgb[c];
      bin.n++;
      bin.position += Math.floor((12 * y) / height) * width + x;
      bins.set(id, bin);
    }
  const pool = Array.from(bins.values(), (b) => ({
    rgb: b.sum.map((x) => x / b.n) as RGB,
    weight: Math.sqrt(b.n),
    order: b.position / b.n,
    distance: 255,
  }));
  const picks: typeof pool = [];
  while (picks.length < limit && pool.length) {
    const pick = pool.reduce((best, c) =>
      c.weight * c.distance > best.weight * best.distance ? c : best,
    );
    if (pick.distance < 25) {
      pick.weight = 0;
      if (!pool.some((c) => c.distance >= 25 && c.weight > 0)) break;
      continue;
    }
    picks.push(pick);
    for (const c of pool)
      c.distance = Math.min(
        c.distance,
        Math.hypot(...c.rgb.map((v, i) => v - pick.rgb[i])),
      );
  }
  return picks.sort((a, b) => a.order - b.order).map((c) => hex(c.rgb));
}

async function amazon(endpoint: string, url: string, signal: AbortSignal) {
  const res = await fetch("/api/" + endpoint, {
    method: "POST",
    body: url,
    signal,
    headers: { "X-Studio": "1" },
  });
  if (!res.ok) throw Error(await res.text());
  return res;
}

export function AmazonPalette({
  apply,
  close,
  initial,
}: {
  apply: (colors: string[]) => void;
  close: () => void;
  initial: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [url, setUrl] = useState("");
  const [gallery, setGallery] = useState<Gallery>();
  const [index, setIndex] = useState(-1);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [colors, setColors] = useState<string[]>([]);
  const [count, setCount] = useState(initial);
  const countRef = useRef(initial);
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
    function paste(e: ClipboardEvent) {
      const image = e.clipboardData?.files[0];
      if (image?.type.startsWith("image/")) {
        e.preventDefault();
        load(image);
      }
    }
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("paste", paste);
      active.current?.abort();
    };
  }, []);
  async function load(source: string | File | number) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    setError("");
    setLoading(true);
    setReady(false);
    setColors([]);
    try {
      let blob: Blob;
      if (typeof source === "object") {
        setGallery(undefined);
        setIndex(-1);
        if (
          !["image/png", "image/jpeg", "image/webp"].includes(source.type) ||
          source.size > 16 * 1024 * 1024
        )
          throw Error("Use a PNG, JPEG or WebP under 16 MB.");
        blob = source;
      } else {
        let data = gallery;
        if (typeof source === "string") {
          setGallery(undefined);
          data = (await (
            await amazon("amazon", source.trim(), signal)
          ).json()) as Gallery;
          if (signal.aborted) return;
          setGallery(data);
        }
        const next = typeof source === "number" ? source : 0;
        setIndex(next);
        blob = await (
          await amazon("amazon-image", data!.images[next], signal)
        ).blob();
      }
      if (signal.aborted) return;
      const bitmap = await createImageBitmap(blob);
      try {
        if (signal.aborted) return;
        const target = canvas.current!;
        const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        target.width = Math.max(1, Math.round(bitmap.width * ratio));
        target.height = Math.max(1, Math.round(bitmap.height * ratio));
        const ctx = target.getContext("2d", { willReadFrequently: true })!;
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, target.width, target.height);
        ctx.drawImage(bitmap, 0, 0, target.width, target.height);
        setReady(true);
        setColors(suggest(target, countRef.current));
      } finally {
        bitmap.close();
      }
    } catch (e) {
      if (!signal.aborted)
        setError(e instanceof Error ? e.message : "Could not load this image.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }
  function pick(e: React.MouseEvent<HTMLCanvasElement>) {
    if (colors.length >= 24) return;
    const c = e.currentTarget;
    const r = c.getBoundingClientRect();
    const x = Math.min(
      c.width - 1,
      Math.max(0, Math.floor(((e.clientX - r.left) * c.width) / r.width)),
    );
    const y = Math.min(
      c.height - 1,
      Math.max(0, Math.floor(((e.clientY - r.top) * c.height) / r.height)),
    );
    const data = c.getContext("2d")!.getImageData(x, y, 1, 1).data;
    setColors([...colors, hex([data[0], data[1], data[2]])]);
  }
  return (
    <dialog
      ref={dialog}
      className="amazon"
      aria-labelledby="amazon-title"
      onCancel={close}
      onDragOver={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]);
      }}
    >
      <div className="row">
        <h1 id="amazon-title">
          <ShoppingBag />
          Amazon paint set
        </h1>
        <button aria-label="Close import" onClick={close}>
          <X />
        </button>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          load(url);
        }}
      >
        <input
          aria-label="Amazon product link"
          placeholder="Paste an Amazon product or image link"
          value={url}
          onChange={(e) => {
            active.current?.abort();
            setLoading(false);
            setGallery(undefined);
            setReady(false);
            setColors([]);
            setError("");
            setUrl(e.target.value);
          }}
        />
        <button className="primary action" disabled={!url.trim() || loading}>
          Load listing
        </button>
      </form>
      <small>
        Only the listing and its images are requested from Amazon. Your photo
        stays on this device.
      </small>
      {error && <p role="alert">{error}</p>}
      {gallery && (
        <>
          <h3>{gallery.title}</h3>
          <div className="gallery">
            {gallery.images.map((src, i) => (
              <button
                key={src}
                aria-label={"Listing image " + (i + 1)}
                aria-pressed={index === i}
                onClick={() => {
                  if (i !== index || !ready) load(i);
                }}
              >
                <img alt="" referrerPolicy="no-referrer" src={src} />
                <span>{i + 1}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className={"chart-area" + (ready ? " loaded" : "")}>
        <div className="chart">
          <canvas
            hidden={!ready}
            ref={canvas}
            onClick={pick}
            aria-label="Paint chart"
          />
          {loading ? (
            <div className="row">
              <LoaderCircle />
              Loading…
            </div>
          ) : (
            !ready && (
              <>
                <Pipette />
                <b>Choose a listing with a color chart</b>
                <span>Or drop or paste a screenshot here</span>
              </>
            )
          )}
        </div>
        {ready && (
          <section>
            <div className="row">
              <h2>Paint pots</h2>
              <b>{colors.length} / 24</b>
            </div>
            <small>
              Suggestions may include packaging or shadows. Clear them and tap
              paints in pot order for a closer match.
            </small>
            <div className="row suggestions">
              <select
                aria-label="Suggested color count"
                value={count}
                onChange={(e) => {
                  countRef.current = +e.target.value;
                  setCount(+e.target.value);
                }}
              >
                {Array.from({ length: 23 }, (_, i) => (
                  <option key={i} value={i + 2}>
                    {i + 2} colors
                  </option>
                ))}
              </select>
              <button
                onClick={() => setColors(suggest(canvas.current!, count))}
              >
                Suggest colors
              </button>
            </div>
            <div className="samples">
              {colors.map((v, i) => (
                <label key={i} title={v}>
                  <input
                    type="color"
                    value={v}
                    aria-label={"Edit pot " + (i + 1)}
                    onChange={(e) =>
                      setColors(
                        colors.map((old, j) =>
                          i === j ? e.target.value : old,
                        ),
                      )
                    }
                  />
                  {i + 1}
                </label>
              ))}
            </div>
            <div className="row">
              <button disabled={!colors.length} onClick={() => setColors([])}>
                Clear
              </button>
              <button
                disabled={!colors.length}
                onClick={() => setColors(colors.slice(0, -1))}
              >
                <Undo2 />
                Undo
              </button>
            </div>
            <small>
              Tap a pot to adjust its color. Screen colors are estimates of real
              paint.
            </small>
          </section>
        )}
      </div>
      <div className="row">
        <input
          ref={file}
          aria-label="Paint chart file"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const image = e.target.files?.[0];
            if (image) load(image);
            e.target.value = "";
          }}
        />
        <button onClick={() => file.current?.click()}>
          <Upload />
          Upload chart
        </button>
        <button
          className="action primary"
          disabled={!ready || colors.length < 2}
          onClick={() => apply(colors)}
        >
          Use palette
        </button>
      </div>
    </dialog>
  );
}
