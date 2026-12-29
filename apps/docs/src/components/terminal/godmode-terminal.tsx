import { ElectricLogo } from "@godmode-cli/ui";
import type { Terminal } from "ghostty-web";
import { type ReactNode, useEffect, useRef } from "react";
import { onLitLightColor, registerLit } from "@/components/lit/registry";
import type { Shell } from "./shell";

// The /v2 terminal: a real ghostty-web terminal on a just-bash shell (./shell)
// whose one program is `godmode`, the real CLI. It's a recess pushed into the nebula, pitch
// black. The DOM stays in place (focus, typing, selection) but is invisible:
// the cloud shader draws it, lit, from the registry and from the terminal's
// own canvas (with the godmode logo composited over the command's name).

const BG = "#060608";
const FG = "#c4ffd6";
const PLACEHOLDER = "godmode --help";
// ghostty-web blinks every 530 ms; the cursor here blinks slowly.
const BLINK_MS = 800;
// The font size sets everything's size (the tube fits the text, the
// electricity the tube). Its cells are whole px wide (half the font size), so
// the tube grows in steps: about 70.3 x 83.9 px (h x w) per px of cell width.
// Golden: the step nearest the tube at 1/phi of the window's height (within
// 90% of its width).
const TUBE_PER_CELL_PX = { h: 492 / 7, w: 587 / 7 };
const PHI = (1 + Math.sqrt(5)) / 2;
const fontSizeFor = (vw: number, vh: number) => {
  const cell = Math.round(
    Math.min(vh / PHI / TUBE_PER_CELL_PX.h, (vw * 0.9) / TUBE_PER_CELL_PX.w),
  );
  return 2 * Math.max(1, Math.min(14, cell));
};
// Iosevka (regular), from cdnjs; loaded before the terminal measures its cells.
const IOSEVKA =
  "https://cdnjs.cloudflare.com/ajax/libs/Iosevka/11.1.1/iosevka/woff2/iosevka-regular.woff2";
const FONT =
  'Iosevka, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';
// The logo's width in its own pixels (/godmode-nav.svg: 29 x 7).
const LOGO_W = 29;

// Input highlighting (fish-like), 24-bit SGR.
const sgr = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `\x1b[38;2;${n >> 16};${(n >> 8) & 255};${n & 255}m`;
};
const RESET = "\x1b[0m";
const C = {
  prompt: sgr("#8f7fbf"),
  // The text's own colour: the scene light's, once it's found (see below).
  text: sgr(FG),
  unknown: sgr("#e06c75"),
  option: sgr("#b8a6e6"),
  string: sgr("#e5c07b"),
  placeholder: sgr("#4a4d55"),
};
// Output's escape sequences, and those back to the default colour.
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal output
const ESCAPES = /\x1b(?:\[[0-9;?]*[@-~]|[78])/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal output
const DEFAULT_COLOR = /\x1b\[(?:0|39)?m/g;
// The logo replaces the command's name: written concealed (SGR 8), drawn over.
const CONCEAL = "\x1b[8m";
const KNOWN = new Set([
  "godmode",
  "ls",
  "pwd",
  "cat",
  "tree",
  "find",
  "echo",
  "clear",
  "whoami",
  "cd",
  "export",
  "reset",
]);

function highlight(line: string, logoPad: number) {
  let out = "";
  let command = true;
  for (const token of line.split(/(\s+|&&|\|\||[;|])/)) {
    if (!token) continue;
    if (/^\s+$/.test(token)) {
      out += token;
    } else if (/^(&&|\|\||[;|])$/.test(token)) {
      out += C.text + token;
      command = true;
    } else if (command) {
      out +=
        token === "godmode"
          ? CONCEAL + token + " ".repeat(logoPad) + RESET
          : (KNOWN.has(token) ? C.text : C.unknown) + token;
      command = false;
    } else if (token.startsWith("-")) {
      out += C.option + token;
    } else if (/^['"]/.test(token)) {
      out += C.string + token;
    } else {
      out += C.text + token;
    }
  }
  return out + RESET;
}

// Sized to fit the root --help and nothing more: the command, a blank line
// above its output, the output and the next prompt. Its size is written down
// (scripts/verify-terminal.mjs checks it): the tube is laid out before the CLI
// loads.
const HELP = { rows: 18, columns: 62 };
const ROWS = HELP.rows + 3;
const COLS = HELP.columns + 2;

// The CRT (public/crt-monitor.png, cut out of the reference art): its size,
// and its curved glass within it, in its own pixels.
const MONITOR = { src: "/crt-monitor.png", w: 1176, h: 986, radius: 8 };
// The glass runs out to the bezel's inner edge (over the tube's recess).
// Its face: public/crt-glass.png, a smooth squircle whose sides bow out
// toward their middles (as the tube's do), fitted to its outline drawn in by
// its frame (|u|^30 + |v|^30 = 1, u = (x - 603.7) / 465.6 / (1 + 0.050 (1 - v^2)),
// v = (y - 491.5) / 386.0 / (1 + 0.072 (1 - u^2)), in the tube image's px);
// GLASS is its bounds.
const GLASS = { x: 114, y: 77, w: 979, h: 829, radius: 0 };
const GLASS_MASK = "/crt-glass.png";
// How much of what's behind shows through the screen's dark glass.
const GLASS_CLEAR = 0.07;
// The landing page's electricity, on the tube's outline drawn in a little
// (public/crt-outline.png: the cutout's silhouette, eroded), behind the tube;
// its strikes more often, further and bigger than the landing page's.
const OUTLINE = { src: "/crt-outline.png", w: 1133, h: 942, room: 2.2 };
// The least room around the text inside the glass.
const PAD = { x: 27.5, y: 14 }; // at 14px text
// The monitor floats over the nebula (it casts the light's shadow on it).
const RAISE = 0.3;

async function loadImage(src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

async function loadMonitor() {
  const img = new Image();
  img.src = MONITOR.src;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext("2d")?.drawImage(img, 0, 0);
  return c;
}

async function loadFont() {
  try {
    const face = new FontFace("Iosevka", `url(${IOSEVKA})`);
    document.fonts.add(await face.load());
  } catch {
    // The fallback monospace stack.
  }
}

/** The logo's pixels (its 9-unit grid) from /godmode-nav.svg. */
async function loadLogo() {
  const svg = await (await fetch("/godmode-nav.svg")).text();
  const cells: [number, number][] = [];
  for (const m of svg.matchAll(/<rect x="(\d+)" y="(\d+)"/g))
    cells.push([Number(m[1]) / 9, Number(m[2]) / 9]);
  return cells;
}

export function GodmodeTerminal({
  className,
  active = true,
  children,
}: {
  className?: string;
  active?: boolean;
  children?: ReactNode;
}) {
  const monitorRef = useRef<HTMLElement>(null);
  const electricRef = useRef<HTMLDivElement>(null);
  const glassRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  const terminalRef = useRef<Terminal | null>(null);

  useEffect(() => {
    activeRef.current = active;
    if (active) terminalRef.current?.focus();
  }, [active]);

  useEffect(() => {
    const container = containerRef.current;
    const monitorEl = monitorRef.current;
    const glassEl = glassRef.current;
    if (!container || !monitorEl || !glassEl) return;
    const unregisters: (() => void)[] = [];
    let disposed = false;
    let term: Terminal | null = null;
    let shell: Shell | undefined;
    let blink: number | undefined;
    let offLight: (() => void) | undefined;

    void Promise.all([
      import("ghostty-web"),
      import("./shell").then(async ({ createShell }) => {
        shell = await createShell(COLS, ROWS);
        if (disposed) shell.dispose();
        return shell;
      }),
      loadLogo(),
      loadFont(),
      loadMonitor(),
      loadImage(GLASS_MASK),
    ]).then(async ([{ init, Terminal }, shell, logo, , monitor, glassMask]) => {
      await init();
      if (disposed) return;
      const fontSize = fontSizeFor(window.innerWidth, window.innerHeight);
      const t = new Terminal({
        cols: COLS,
        rows: ROWS,
        fontSize,
        fontFamily: FONT,
        cursorBlink: true,
        cursorStyle: "block",
        theme: {
          background: BG,
          foreground: FG,
          cursor: FG,
          cursorAccent: BG,
        },
      });
      term = t;
      terminalRef.current = t;
      t.open(container);
      const canvas = container.querySelector("canvas");

      // Scale the monitor so its glass just holds the terminal's text (the
      // last two columns are the cursor's and under ghostty's scrollbar).
      const tw = ((canvas?.clientWidth ?? 0) * (COLS - 2)) / COLS;
      const th = canvas?.clientHeight ?? 0;
      // The padding grows with the text (PAD is for 14px).
      const em = fontSize / 14;
      const k = Math.max(
        (tw + 2 * PAD.x * em) / GLASS.w,
        (th + 2 * PAD.y * em) / GLASS.h,
      );
      const px = (v: number) => `${v * k}px`;
      // The electricity's canvas: the outline's size with room for its arcs,
      // all but the tube's own silhouette (it's behind it).
      if (electricRef.current)
        Object.assign(electricRef.current.style, {
          width: px(OUTLINE.w * OUTLINE.room),
          height: px(OUTLINE.h * OUTLINE.room),
          maskSize: `100% 100%, ${px(MONITOR.w)} ${px(MONITOR.h)}`,
          webkitMaskSize: `100% 100%, ${px(MONITOR.w)} ${px(MONITOR.h)}`,
        });
      Object.assign(monitorEl.style, {
        width: px(MONITOR.w),
        height: px(MONITOR.h),
        borderRadius: px(MONITOR.radius),
      });
      const padX = (GLASS.w * k - tw) / 2;
      const padY = (GLASS.h * k - th) / 2;
      Object.assign(glassEl.style, {
        left: px(GLASS.x),
        top: px(GLASS.y),
        width: px(GLASS.w),
        height: px(GLASS.h),
        borderRadius: px(GLASS.radius),
        padding: `${padY}px ${padX}px`,
      });
      unregisters.push(
        registerLit(monitorEl, {
          level: 1,
          raise: RAISE,
          textGlow: false,
          texture: "image",
          textureSource: () => monitor,
        }),
      );

      // The terminal's pixels with the logo over every concealed "godmode"
      // (the command's name): what the shader shows.
      const composite = document.createElement("canvas");
      const ctx = composite.getContext("2d");
      let logos: { col: number; row: number }[] = [];
      const scan = () => {
        logos = [];
        const buffer = t.buffer.active;
        const scroll = Math.floor(
          (t as unknown as { viewportY?: number }).viewportY ?? 0,
        );
        const first = buffer.length - t.rows - scroll;
        for (let row = 0; row < t.rows; row++) {
          const line = buffer.getLine(first + row);
          if (!line) continue;
          let start = -1;
          for (let col = 0; col <= line.length; col++) {
            const invisible =
              col < line.length && !!line.getCell(col)?.isInvisible();
            if (invisible && start < 0) start = col;
            if (!invisible && start >= 0) {
              if (
                line.translateToString(false, start, col).trimEnd() ===
                "godmode"
              )
                logos.push({ col: start, row });
              start = -1;
            }
          }
        }
      };
      // Re-scan once a write is parsed, and when the view scrolls.
      // ghostty-web throws on an empty write.
      const write = (data: string) => {
        if (data) t.write(data, scan);
      };
      t.onScroll(scan);
      // The logo's letters (rows 2-4 of its 7) span the text's x-height, its
      // baseline on the text's; each logo pixel is a whole number of device
      // pixels. It's wider than "godmode" in the terminal font: the command
      // gets that many concealed cells more (logoPad).
      const dpr = canvas ? canvas.width / canvas.clientWidth : 1;
      const measure = document.createElement("canvas").getContext("2d");
      let xHeight = fontSize * 0.53;
      if (measure) {
        measure.font = `${fontSize}px ${FONT}`;
        xHeight = measure.measureText("x").actualBoundingBoxAscent || xHeight;
      }
      const unit = Math.max(1, Math.round((xHeight * dpr) / 3));
      const metrics = (
        t as unknown as { renderer?: { metrics?: { baseline: number } } }
      ).renderer?.metrics;
      const baseline =
        (metrics?.baseline ?? Math.ceil(fontSize * 0.8) + 1) * dpr;
      const cellW = canvas ? canvas.width / t.cols : 1;
      const logoPad = Math.max(0, Math.ceil((LOGO_W * unit) / cellW) - 7);
      let textColor = FG;
      // The glass's pixels: the terminal inside its padding.
      const ox = Math.round(padX * dpr);
      const oy = Math.round(padY * dpr);
      const source = () => {
        if (!canvas || !ctx) return canvas;
        const gw = Math.round(glassEl.clientWidth * dpr);
        const gh = Math.round(glassEl.clientHeight * dpr);
        if (composite.width !== gw) composite.width = gw;
        if (composite.height !== gh) composite.height = gh;
        // Its near-black background is see-through glass (the shader).
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, gw, gh);
        if (activeRef.current) {
          ctx.drawImage(canvas, ox, oy);
          const cw = canvas.width / t.cols;
          const ch = canvas.height / t.rows;
          const end = ox + canvas.width;
          // Right to left within a row: each logo closes the gap its padding
          // cells leave, moving the rest of the row left, so exactly one space
          // follows it.
          const order = [...logos].sort(
            (a, b) => a.row - b.row || b.col - a.col,
          );
          for (const { col, row } of order) {
            const x = ox + Math.round(col * cw);
            const top = oy + Math.round(row * ch);
            const bottom = oy + Math.round((row + 1) * ch);
            const rest = ox + Math.round((col + 7 + logoPad) * cw);
            const to = x + LOGO_W * unit;
            ctx.drawImage(
              composite,
              rest,
              top,
              end - rest,
              bottom - top,
              to,
              top,
              end - rest,
              bottom - top,
            );
            ctx.fillStyle = BG;
            ctx.fillRect(x, top, to - x, bottom - top);
            ctx.fillRect(to + end - rest, top, rest - to, bottom - top);
            ctx.fillStyle = textColor;
            const y = oy + Math.round(row * ch + baseline) - 5 * unit;
            for (const [lx, ly] of logo)
              ctx.fillRect(x + lx * unit, y + ly * unit, unit, unit);
          }
        }
        // Cut to the face's shape (its alpha: the shader keeps only that).
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(
          glassMask,
          GLASS.x,
          GLASS.y,
          GLASS.w,
          GLASS.h,
          0,
          0,
          gw,
          gh,
        );
        ctx.globalCompositeOperation = "source-over";
        return composite;
      };
      unregisters.push(
        registerLit(glassEl, {
          level: 1,
          raise: RAISE,
          texture: "screen",
          textureSource: source,
          clear: GLASS_CLEAR,
        }),
      );

      // The renderer is internal; slow its blink when it's there, and no
      // scrollbar (not part of a CRT; it would blank the last column).
      const renderer = (
        t as unknown as {
          renderer?: {
            stopCursorBlink?: () => void;
            renderScrollbar?: () => void;
            cursorVisible: boolean;
          };
        }
      ).renderer;
      if (renderer?.renderScrollbar) renderer.renderScrollbar = () => {};
      if (renderer?.stopCursorBlink) {
        renderer.stopCursorBlink();
        blink = window.setInterval(() => {
          renderer.cursorVisible = !renderer.cursorVisible;
        }, BLINK_MS);
      }

      let line = "";
      // Where the cursor is in the line (← → move it; typing inserts there).
      let cursor = 0;
      let placeholder = true;
      let busy = false;
      // A command runs: keys go to it.
      let running = false;
      // Up / down walk the commands run so far, like a shell's history.
      const history: string[] = [];
      let back = 0;
      let draft = "";
      const promptText = () => `${C.prompt}${shell.cwd()} ${C.text}$${RESET} `;
      // Terminal columns the line's first n characters take: a godmode in
      // a command's place is followed by logoPad cells (the logo's room,
      // closed up again by the composite).
      const cellsBefore = (n: number) => {
        let cells = n;
        let at = 0;
        let command = true;
        for (const token of line.split(/(\s+|&&|\|\||[;|])/)) {
          if (!token) continue;
          at += token.length;
          if (/^\s+$/.test(token)) continue;
          if (/^(&&|\|\||[;|])$/.test(token)) {
            command = true;
            continue;
          }
          if (command && token === "godmode" && at <= n) cells += logoPad;
          command = false;
        }
        return cells;
      };
      const redraw = () => {
        write(`\r${promptText()}${highlight(line, logoPad)}\x1b[K`);
        if (placeholder && line === "") {
          write(
            `${C.placeholder}${PLACEHOLDER}${RESET}\x1b[${PLACEHOLDER.length}D`,
          );
          return;
        }
        const back = cellsBefore(line.length) - cellsBefore(cursor);
        if (back > 0) write(`\x1b[${back}D`);
      };
      const edit = (next: string, at: number) => {
        line = next;
        cursor = Math.max(0, Math.min(at, next.length));
        placeholder = false;
        redraw();
      };
      // A word's start before the cursor, or its end after it.
      const wordLeft = () =>
        line.slice(0, cursor).replace(/\S+\s*$|\s+$/, "").length;
      const wordRight = () =>
        cursor + (/^\s*\S+/.exec(line.slice(cursor))?.[0].length ?? 0);
      // The text takes the scene light's colour (the nebula's brightest spot).
      offLight = onLitLightColor((c) => {
        const hex = `#${c
          .map((v) =>
            Math.round(Math.min(Math.max(v, 0), 1) * 255)
              .toString(16)
              .padStart(2, "0"),
          )
          .join("")}`;
        textColor = hex;
        // Theme changes after open() aren't supported; the renderer's own
        // setTheme recolours what it draws from the theme (the cursor).
        (
          t as unknown as {
            renderer?: { setTheme?: (theme: object) => void };
          }
        ).renderer?.setTheme?.({
          background: BG,
          foreground: hex,
          cursor: hex,
          cursorAccent: BG,
        });
        C.text = sgr(hex);
        redraw();
      });

      const submit = async () => {
        placeholder = false;
        redraw();
        write("\r\n");
        busy = true;
        const command = line;
        line = "";
        cursor = 0;
        if (command.trim() && history.at(-1) !== command) history.push(command);
        back = 0;
        // The output as it's produced: a blank line of padding above it, in
        // the text's colour wherever the program asks for the default one.
        let last = "\n";
        let started = false;
        const show = (data: string) => {
          if (!data) return;
          if (!started) write(`\r\n${C.text}`);
          started = true;
          const text = data.replace(ESCAPES, "");
          if (text) last = text.slice(-1);
          write(
            data
              .replace(DEFAULT_COLOR, (m) => m + C.text)
              .replaceAll("\n", "\r\n"),
          );
        };
        try {
          if (command.trim() === "clear") t.clear();
          else if (command.trim()) {
            running = true;
            await shell.run(command, show);
          }
        } catch (error) {
          write(`${C.unknown}${String(error)}${RESET}\r\n`);
        } finally {
          // What it left unfinished: its last line, a hidden cursor.
          if (started) write(`${last === "\n" ? "" : "\r\n"}${RESET}\x1b[?25h`);
          running = false;
          busy = false;
          redraw();
        }
      };
      redraw();

      // Tab: the word before the cursor, completed (godmode's commands,
      // extensions, files); several: their common start, or them listed.
      const complete = async () => {
        busy = true;
        try {
          const { start, options } = await shell.complete(line, cursor);
          if (!options.length) return;
          const word = line.slice(start, cursor);
          const common = options.reduce((a, b) => {
            let i = 0;
            while (i < a.length && a[i] === b[i]) i++;
            return a.slice(0, i);
          });
          const insert =
            options.length === 1
              ? options[0] + (options[0].endsWith("/") ? "" : " ")
              : common;
          if (insert.length > word.length) {
            edit(
              line.slice(0, start) + insert + line.slice(cursor),
              start + insert.length,
            );
          } else if (options.length > 1) {
            write(`\r\n${C.text}${options.join("  ")}${RESET}\r\n`);
            redraw();
          }
        } finally {
          busy = false;
        }
      };
      const KEYS: Record<string, () => void> = {
        "\x7f": () =>
          cursor > 0 &&
          edit(line.slice(0, cursor - 1) + line.slice(cursor), cursor - 1),
        "\x1b[3~": () =>
          edit(line.slice(0, cursor) + line.slice(cursor + 1), cursor),
        "\x1b[D": () => edit(line, cursor - 1),
        "\x1b[C": () => edit(line, cursor + 1),
        "\x1b[H": () => edit(line, 0),
        "\x1bOH": () => edit(line, 0),
        "\x1b[1~": () => edit(line, 0),
        "\x01": () => edit(line, 0),
        "\x1b[F": () => edit(line, line.length),
        "\x1bOF": () => edit(line, line.length),
        "\x1b[4~": () => edit(line, line.length),
        "\x05": () => edit(line, line.length),
        "\x1bb": () => edit(line, wordLeft()),
        "\x1b[1;3D": () => edit(line, wordLeft()),
        "\x1b[1;5D": () => edit(line, wordLeft()),
        "\x1bf": () => edit(line, wordRight()),
        "\x1b[1;3C": () => edit(line, wordRight()),
        "\x1b[1;5C": () => edit(line, wordRight()),
        "\x15": () => edit(line.slice(cursor), 0),
        "\x0b": () => edit(line.slice(0, cursor), cursor),
        "\x17": () =>
          edit(line.slice(0, wordLeft()) + line.slice(cursor), wordLeft()),
        "\t": () => void complete(),
      };

      t.onData((data) => {
        if (running) return shell.input(data);
        if (busy) return;
        if (data === "\r") return void submit();
        if (data === "\x03") {
          placeholder = false;
          line = "";
          cursor = 0;
          write("^C\r\n");
          return redraw();
        }
        // Tab or right arrow takes the placeholder.
        if (placeholder && line === "" && (data === "\t" || data === "\x1b[C"))
          return edit(PLACEHOLDER, PLACEHOLDER.length);
        if (data === "\x1b[A" || data === "\x1b[B") {
          if (back === 0) draft = line;
          back = Math.min(
            Math.max(back + (data === "\x1b[A" ? 1 : -1), 0),
            history.length,
          );
          const next = back === 0 ? draft : history[history.length - back];
          return edit(next, next.length);
        }
        const key = KEYS[data];
        if (key) return void key();
        if (data.startsWith("\x1b")) return;
        const printable = [...data].filter((c) => c >= " ").join("");
        if (!printable) return;
        edit(
          line.slice(0, cursor) + printable + line.slice(cursor),
          cursor + printable.length,
        );
      });
      if (activeRef.current) t.focus();
    });

    return () => {
      disposed = true;
      window.clearInterval(blink);
      offLight?.();
      for (const u of unregisters) u();
      shell?.dispose();
      term?.dispose();
      terminalRef.current = null;
    };
  }, []);

  // Sized once the terminal knows its cells (see above). Invisible while the
  // shader draws it (it sets --lit-dom-opacity to 0); without it, the DOM
  // shows the monitor picture and the terminal as they are.
  const mask = `linear-gradient(#000 0 0), url(${MONITOR.src})`;
  return (
    <>
      <div
        ref={electricRef}
        aria-hidden
        className="pointer-events-none fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{
          maskImage: mask,
          WebkitMaskImage: mask,
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
          maskComposite: "exclude",
          WebkitMaskComposite: "xor",
        }}
      >
        <ElectricLogo
          src={OUTLINE.src}
          color="#ede9fe"
          glowColor="#a78bfa"
          scale={1 / OUTLINE.room}
          intensity={1.6}
          glow={0.1}
          thickness={0.9}
          strands={3}
          bend={0.1}
          crackle={3}
          arcs={2}
          arcCount={5}
          arcReach={1.4}
          arcDuration={0.7}
          arcBend={1}
          arcIntensity={1.8}
          arcThickness={0.8}
          flicker={0.55}
          fill={0}
          speed={1.5}
          interactive={false}
        />
      </div>
      <section
        ref={monitorRef}
        aria-label="Godmode display"
        className={className}
        style={{
          width: "min(90vw, 74vh)",
          aspectRatio: `${MONITOR.w} / ${MONITOR.h}`,
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: `url(${MONITOR.src})`,
            backgroundSize: "100% 100%",
            opacity: "var(--lit-dom-opacity, 1)",
          }}
        />
        <div
          ref={glassRef}
          className="absolute"
          style={{
            left: `${(GLASS.x / MONITOR.w) * 100}%`,
            top: `${(GLASS.y / MONITOR.h) * 100}%`,
            width: `${(GLASS.w / MONITOR.w) * 100}%`,
            height: `${(GLASS.h / MONITOR.h) * 100}%`,
            fontFamily: FONT,
          }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ background: BG, opacity: "var(--lit-dom-opacity, 1)" }}
          />
          <div
            ref={containerRef}
            inert={!active}
            style={{
              visibility: active ? "visible" : "hidden",
              opacity: "var(--lit-dom-opacity, 1)",
            }}
          />
          {children}
        </div>
      </section>
    </>
  );
}
