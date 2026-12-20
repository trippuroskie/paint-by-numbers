import { useMemo, useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  ShoppingBag,
  Image,
  PaintBucket,
  ScanLine,
  Upload,
  Download,
  Minus,
  Plus,
  Maximize,
  RotateCcw,
  ChevronDown,
  Palette,
  Shapes,
  File,
  SlidersHorizontal,
  X,
  Check,
  Expand,
  Shrink,
  LoaderCircle,
} from "lucide-react";
import "@fontsource-variable/dm-sans/index.css";
import "@fontsource/fraunces/latin-600.css";
import "./style.css";
import { AmazonPalette } from "./AmazonPalette";

type Layout = {
  width: number;
  height: number;
  x: number;
  y: number;
  w: number;
  h: number;
  legend: number[][];
};
type Result = {
  id: string;
  original: string;
  filled: string;
  paths: string;
  labels: number[][];
  palette: string[];
  used: number[];
  layouts: Record<string, Layout>;
  width: number;
  height: number;
};
const defaults = {
  count: 8,
  detail: "Simple",
  minimum: 30,
  palette: null as string[] | null,
};
const printDefaults = { paper: "Letter", line: 32, number: 54 };
const views = ["Original", "Filled", "Numbered Outline"];
const icons = [Image, PaintBucket, ScanLine];
const gray = (v: number) =>
  "rgb(" +
  Array(3)
    .fill(Math.round((255 * (100 - v)) / 100))
    .join(",") +
  ")";

function Slider({
  name,
  value,
  set,
  min = 0,
  max = 100,
  unit = "",
}: {
  name: string;
  value: number;
  set: (v: number) => void;
  min?: number;
  max?: number;
  unit?: string;
}) {
  return (
    <label className="slider">
      <span>
        {name}
        <output>
          {value}
          {unit}
        </output>
      </span>
      <input
        aria-label={name}
        type="range"
        min={min}
        max={max}
        value={value}
        style={{
          background:
            "linear-gradient(to right,var(--green) " +
            ((value - min) * 100) / (max - min) +
            "%, #e1e5e3 0)",
        }}
        onChange={(e) => set(+e.target.value)}
      />
    </label>
  );
}

function Preview({
  result: r,
  print,
  view,
  reset,
}: {
  result: Result;
  print: typeof printDefaults;
  view: number;
  reset: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState([1, 1]);
  const [zoom, setZoom] = useState<number | null>(null);
  const [pan, setPan] = useState([0, 0]);
  const drag = useRef<number[]>([]);
  const p = r.layouts[print.paper];
  const native = r.width / p.w;
  const fit = Math.min(size[0] / p.width, size[1] / p.height);
  const scale = zoom === null ? fit : zoom * native;
  const percent = Math.round((scale / native) * 100) || 1;
  // Dragging and zooming change only the outer page transform.
  const artwork = useMemo(
    () => (
      <>
        <svg
          overflow="visible"
          x={p.x}
          y={p.y}
          width={p.w}
          height={p.h}
          viewBox={`0 0 ${r.width} ${r.height}`}
          preserveAspectRatio="none"
        >
          {view !== 2 ? (
            <image
              href={view ? r.filled : r.original}
              width={r.width}
              height={r.height}
              preserveAspectRatio="none"
            />
          ) : (
            <>
              <path
                d={r.paths}
                fill="none"
                stroke={gray(print.line)}
                strokeWidth={native * 0.55}
                strokeLinecap="round"
              />
              <g
                fill={gray(print.number)}
                fontFamily="Arial,sans-serif"
                textAnchor="middle"
              >
                {r.labels.map(([x, y, n, s], i) => {
                  const fs = Math.min(10 * native, s);
                  return (
                    <text key={i} x={x} y={y + 0.35 * fs} fontSize={fs}>
                      {n}
                    </text>
                  );
                })}
              </g>
            </>
          )}
        </svg>
        {view === 1 &&
          p.legend.map(([x, y], i) => (
            <g key={i}>
              <rect
                x={x - 17}
                y={y - 7}
                width={19}
                height={14}
                rx={3}
                stroke="#bfbfbf"
                strokeWidth={0.55}
                fill={r.palette[i]}
              />
              <text
                x={x + 6}
                y={y + 3.5}
                fontSize={10}
                fontFamily="Arial,sans-serif"
                fill="#212121"
              >
                {i + 1}
              </text>
            </g>
          ))}
      </>
    ),
    [r, view, p, native, print.line, print.number],
  );
  function home() {
    setZoom(null);
    setPan([0, 0]);
  }
  function change(z: number) {
    const next = Math.min(6, Math.max(0.05, z));
    setZoom(next);
    setPan(pan.map((v) => (v * next * native) / scale));
  }
  useEffect(home, [reset]);
  useEffect(() => {
    const obs = new ResizeObserver(([{ contentRect: b }]) =>
      setSize([b.width, b.height]),
    );
    obs.observe(box.current!);
    return () => obs.disconnect();
  }, []);
  return (
    <>
      <div
        className="viewport"
        ref={box}
        onPointerDown={(e) => {
          drag.current = [e.clientX - pan[0], e.clientY - pan[1]];
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (
            e.currentTarget.hasPointerCapture(e.pointerId) &&
            drag.current.length
          )
            setPan([e.clientX - drag.current[0], e.clientY - drag.current[1]]);
        }}
      >
        <svg
          className="page"
          style={{
            width: p.width * scale,
            height: p.height * scale,
            transform: "translate(" + pan[0] + "px," + pan[1] + "px)",
          }}
          viewBox={`0 0 ${p.width} ${p.height}`}
        >
          {artwork}
        </svg>
      </div>
      <div className="zoom floating">
        <button title="Zoom out" onClick={() => change(percent / 100 / 1.25)}>
          <Minus />
        </button>
        <span>{percent}%</span>
        <button title="Zoom in" onClick={() => change((percent / 100) * 1.25)}>
          <Plus />
        </button>
        <i />
        <button onClick={home}>
          <Maximize />
          Fit to Page
        </button>
        <i />
        <button onClick={() => change(1)}>100%</button>
      </div>
    </>
  );
}

async function request(url: string, body: BodyInit, signal?: AbortSignal) {
  const response = await fetch("/api/" + url, {
    method: "POST",
    body,
    signal,
    headers: { "X-Studio": "1" },
  });
  if (!response.ok) throw Error(await response.text());
  return response;
}
function App() {
  const [importing, setImporting] = useState(false);
  const [photo, setPhoto] = useState<File>();
  const [settings, setSettings] = useState(defaults);
  const [print, setPrint] = useState(printDefaults);
  const [result, setResult] = useState<Result>();
  const [view, setView] = useState(1);
  const [edit, setEdit] = useState(-1);
  const [hex, setHex] = useState("");
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [wide, setWide] = useState(false);
  const [drag, setDrag] = useState(false);
  const [reset, setReset] = useState(0);
  const version = useRef(0),
    exportVersion = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const palette = settings.palette ?? result?.palette ?? [];
  function tune(patch: Partial<typeof settings>) {
    version.current++;
    exportVersion.current++;
    setPending(true);
    setError("");
    setSettings((s) => ({ ...s, ...patch }));
  }
  function appearance(patch: Partial<typeof print>) {
    exportVersion.current++;
    setPrint((p) => ({ ...p, ...patch }));
  }
  function load(file?: File) {
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setError("Choose a JPEG or PNG image.");
      return;
    }
    setPhoto(file);
    tune({});
    setEdit(-1);
    setReset((x) => x + 1);
  }
  useEffect(() => {
    const controller = new AbortController(),
      current = version.current;
    const timer = setTimeout(async () => {
      try {
        const body = photo ?? (await (await fetch("/Manarola.png")).blob());
        const data = await request(
          "convert?settings=" + encodeURIComponent(JSON.stringify(settings)),
          body,
          controller.signal,
        );
        const next = await data.json();
        if (current === version.current) {
          setResult(next);
          setPending(false);
        }
      } catch (e) {
        if (current === version.current && !controller.signal.aborted)
          setError((e as Error).message);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [settings, photo]);
  async function download() {
    if (!result || pending) return;
    const current = exportVersion.current;
    setSaving(true);
    setError("");
    try {
      const pdf = await request(
        "pdf",
        JSON.stringify({ id: result.id, ...print }),
      ).then((r) => r.blob());
      if (current !== exportVersion.current) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(pdf);
      link.download =
        (photo?.name ?? "Manarola").replace(/\.[^.]*$/, "") + "-painting.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (e) {
      if (current === exportVersion.current) setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  function open(i: number) {
    setEdit(i);
    setHex(palette[i]);
  }
  function custom(colors: string[]) {
    const all = colors.length === 1 ? [...colors, "#ffffff"] : colors;
    tune({ count: all.length, palette: all });
  }
  function apply() {
    const colors =
      hex.match(/#?[a-f0-9]{6}/gi)?.map((s) => "#" + s.replace("#", "")) ?? [];
    if (colors.length > 1) tune({ palette: colors, count: colors.length });
    else custom(palette.map((v, i) => (i === edit ? colors[0] : v)));
    setEdit(-1);
  }
  return (
    <main
      className={wide ? "wide" : ""}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        load(e.dataTransfer.files[0]);
      }}
    >
      <header>
        <div className="brand">
          <svg viewBox="0 0 40 40">
            {["#12695f", "#69ac96", "#edb351", "#ee805e", "#234f61"].map(
              (c, i) => (
                <ellipse
                  key={c}
                  cx="20"
                  cy="10"
                  rx="6.4"
                  ry="10"
                  transform={`rotate(${72 * i - 20} 20 20)`}
                  fill={c}
                />
              ),
            )}
            <circle cx="20" cy="20" r="4.5" fill="white" />
          </svg>
          Paint by Numbers
        </div>
        <input
          hidden
          ref={input}
          type="file"
          accept="image/jpeg,image/png"
          onChange={(e) => {
            load(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          className="action"
          title="Choose or drop a JPEG or PNG anywhere"
          onClick={() => input.current?.click()}
        >
          <Upload />
          Upload photo
        </button>
        <button
          className="action primary"
          disabled={pending || saving}
          onClick={download}
        >
          <Download />
          {saving ? "Preparing…" : "Download PDF"}
        </button>
      </header>
      <section className="workspace">
        <nav className="floating">
          {views.map((v, i) => {
            const Icon = icons[i];
            return (
              <button
                aria-pressed={view === i}
                key={v}
                onClick={() => setView(i)}
              >
                <Icon />
                {v}
              </button>
            );
          })}
        </nav>
        <button
          className="expand floating"
          title={wide ? "Show controls" : "Expand preview"}
          onClick={() => setWide(!wide)}
        >
          {wide ? <Shrink /> : <Expand />}
        </button>
        {result && (
          <Preview result={result} print={print} view={view} reset={reset} />
        )}
        {pending && !error && (
          <div className="status floating" role="status">
            <LoaderCircle />
            Updating…
          </div>
        )}
        {error && (
          <div className="status floating" role="alert">
            {error}
            <button
              onClick={() => {
                if (pending) {
                  setPhoto(undefined);
                  tune({});
                } else setError("");
              }}
            >
              {pending ? "Load sample" : "Dismiss"}
            </button>
          </div>
        )}
      </section>
      <aside>
        <div className="row heading">
          <h1>
            <SlidersHorizontal />
            Adjustments
          </h1>
          <button
            title="Reset to defaults"
            onClick={() => {
              tune(defaults);
              appearance(printDefaults);
              setEdit(-1);
              setView(1);
              setReset((v) => v + 1);
            }}
          >
            <RotateCcw />
            Reset
          </button>
        </div>
        <div className="stats" aria-live="polite">
          <span>
            <Palette />
            <b>{result?.used.length ?? "–"}</b> colors
          </span>
          <span>
            <Shapes />
            <b>{result?.labels.length ?? "–"}</b> regions
          </span>
        </div>
        <Slider
          name="Color count"
          min={2}
          max={24}
          value={settings.count}
          set={(count) => {
            setEdit(-1);
            tune({
              count,
              palette: settings.palette
                ? Array.from(
                    { length: count },
                    (_, i) => palette[i] ?? "#ffffff",
                  )
                : null,
            });
          }}
        />
        <h3>Detail</h3>
        <div className="segments">
          {["Simple", "Standard", "Fine"].map((detail) => (
            <button
              key={detail}
              aria-pressed={settings.detail === detail}
              onClick={() => tune({ detail })}
            >
              {detail}
            </button>
          ))}
        </div>
        <Slider
          name="Minimum region size"
          value={settings.minimum}
          min={1}
          set={(minimum) => tune({ minimum })}
        />
        <small>Larger areas are easier to paint.</small>
        <hr />
        <div className="row">
          <h2>Palette</h2>
          <div className="select mode">
            <select
              aria-label="Palette mode"
              value={settings.palette ? "Custom" : "Automatic"}
              onChange={(e) => {
                setEdit(-1);
                if (e.target.value === "Custom") custom(palette);
                else tune({ palette: null });
              }}
              disabled={!palette.length}
            >
              <option>Automatic</option>
              <option>Custom</option>
            </select>
            <ChevronDown />
          </div>
        </div>
        <div className="pots">
          {palette.map((v, i) => {
            const [r, g, b] = [1, 3, 5].map((j) =>
              parseInt(v.slice(j, j + 2), 16),
            );
            const used = result?.used.includes(i + 1);
            return (
              <button
                key={i}
                title={"Pot " + (i + 1) + " " + v + (used ? "" : " (unused)")}
                className={used ? "" : "unused"}
                style={{
                  background: v,
                  color:
                    r * 0.3 + g * 0.59 + b * 0.11 > 147 ? "#202724" : "white",
                }}
                onClick={() => open(i)}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        {edit >= 0 ? (
          <div className="editor">
            <div className="row">
              <b>Pot {edit + 1}</b>
              <button onClick={() => setEdit(-1)} title="Close">
                <X />
              </button>
            </div>
            <div className="row">
              <input
                type="color"
                aria-label="Paint color"
                value={/^#[\da-f]{6}$/i.test(hex) ? hex : "#ffffff"}
                onChange={(e) => setHex(e.target.value)}
              />
              <input
                aria-label="Hex colors"
                value={hex}
                onChange={(e) => setHex(e.target.value)}
              />
              <button
                className="primary"
                disabled={
                  !/^\s*#?[\da-f]{6}([,\s]+#?[\da-f]{6}){0,23}\s*$/i.test(hex)
                }
                onClick={apply}
              >
                <Check />
                Apply
              </button>
            </div>
            <small>Paste multiple hex codes to replace the palette.</small>
          </div>
        ) : (
          <small>Click a color to edit or paste hex codes.</small>
        )}
        {settings.palette &&
          palette.some((_, i) => !result?.used.includes(i + 1)) && (
            <small>Dashed rings indicate unused paints.</small>
          )}
        <button
          className="import-set"
          onClick={() => {
            setEdit(-1);
            setImporting(true);
          }}
        >
          <ShoppingBag />
          Import Amazon paint set
        </button>
        {importing && (
          <AmazonPalette
            initial={settings.count}
            close={() => setImporting(false)}
            apply={(colors) => {
              setImporting(false);
              custom(colors);
              setView(1);
            }}
          />
        )}
        <hr />
        <h2>Print appearance</h2>
        <Slider
          name="Outline darkness"
          unit="%"
          value={print.line}
          set={(line) => {
            setView(2);
            appearance({ line });
          }}
        />
        <Slider
          name="Number darkness"
          unit="%"
          value={print.number}
          set={(number) => {
            setView(2);
            appearance({ number });
          }}
        />
        <h3>Paper size</h3>
        <div className="select paper">
          <File />
          <select
            aria-label="Paper size"
            value={print.paper}
            onChange={(e) => appearance({ paper: e.target.value })}
          >
            <option value="Letter">US Letter (8.5 × 11 in)</option>
            <option value="Tabloid">Tabloid (11 × 17 in)</option>
          </select>
          <ChevronDown />
        </div>
        <small>Includes a ¾-inch binding margin.</small>
      </aside>
      {drag && (
        <div className="drop">
          <Upload />
          Drop a JPEG or PNG here
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
