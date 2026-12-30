// TeamStats.Pro: statistics of the matches against our bot (Bembe 2026-12-29). teamstats/trainer-analysis.cjs counts them
// from the replay right after a match; teamstats/trainer.cjs answers at /api/tsp/trainer/stats.
//   <tsp-trainer-stats gameID player>  one match: land and troops of both sides, numbers, attacks on tribes, soothxng tool
//   <tsp-trainer-stats .given section>    the average match of the player's panel (TspTrainerPanel.ts), one part of it
import { renderNumber, renderTroops } from "@openfront/engine-lib/Format";
import { html, LitElement, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { translateText } from "./Utils";

/** Attacks on tribes: [needed for twice the tribe's troops, sent, attacks, ...] in whole percent, and what they add up to. */
export interface TribeChart {
  n: number;
  k: number;
  x: number;
  m: number;
  l: number;
  mul: number | null;
  use: [number, number] | null;
  c: number[];
}
export interface Side {
  peak: number;
  curve: number;
  killed: number;
  lost: number;
  gold: number;
  tribes: number;
  city: number | null;
  silo: number | null;
  atoms: number;
  hydros: number;
  chart: TribeChart;
}
export interface MatchStats {
  state: "ready";
  land: number;
  length: number;
  /** [second, player's land, troops, the bot's land, troops, ...] */
  line: number[];
  /** [second, 0 = the player's or 1 = the bot's, atom or hydrogen] */
  bombs: [number, 0 | 1, "A" | "H"][];
  sides: [Side, Side];
}
export const PARTS = ["land", "pace", "fight", "result"] as const;
export type Points = Record<(typeof PARTS)[number], number>;
/** One piece of advice (teamstats/trainer-score.cjs tips): its key and the numbers in its text. */
interface Tip {
  k: string;
  x?: number;
  n?: number;
  p?: number;
  t?: number | null;
  a?: number;
  b?: number;
}
interface Judged extends MatchStats {
  score?: (Points & { max: Points }) | null;
  tips?: Tip[];
}
type Answer = Judged | { state: "waiting" | "old" | "short" | "failed" };

export const ME = "#57a5ff";
export const BOT = "#ff8a4c";
const MORE = "#5b9dff";
const SAME = "#46d07d";
const LESS = "#ff8a4c";
const MAX_DOTS = 3000;
const SOOTHXNG_TOOL = "https://teamstats.pro/soothxng-tool?bot=";
const POLL_MS = 5000;

const text = (key: string, v?: Record<string, string | number>) =>
  translateText(`tsp_trainer.stats_${key}`, v);
const clock = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
const share = (part: number, all: number) =>
  all > 0 ? Math.round((100 * part) / all) : 0;

/** The points of one match or the average of many, part by part. */
export function pointBars(points: Points, max: Points) {
  return html`<div class="tss-parts">
    ${PARTS.map(
      (k) =>
        html`<div>
          <span>${translateText(`tsp_bot.part_${k}`)}</span
          ><b>${Math.round(points[k])}/${max[k]}</b
          ><em aria-hidden="true"
            ><i style="width:${share(points[k], max[k])}%"></i
          ></em>
        </div>`,
    )}
  </div>`;
}

function tipText(tip: Tip) {
  const { k, t, a, b, ...numbers } = tip;
  return translateText(`tsp_bot.tip_${k}${t === null ? "_none" : ""}`, {
    ...numbers,
    ...(t && { t: clock(t) }),
    ...(a !== undefined && { a: renderTroops(a * 10) }),
    ...(b !== undefined && { b: renderTroops(b * 10) }),
  });
}

export const STYLE = `
.tss-parts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px 18px}
.tss-parts>div{display:grid;grid-template-columns:1fr auto;gap:0 8px;align-items:baseline;color:#b9c4d6;font-size:13px}
.tss-parts b{color:#fff;font-variant-numeric:tabular-nums}
.tss-parts em{grid-column:1/-1;height:6px;margin-top:5px;overflow:hidden;border-radius:3px;background:#26334c}
.tss-parts i{display:block;height:100%;border-radius:3px;background:#57e6ff}
.tss-tips{margin:0;padding:0;list-style:none}
.tss-tips li{padding:9px 0 9px 14px;border-left:3px solid #f6cf6b;color:#cfd8e6}
.tss-tips li+li{margin-top:8px}
.tss-tips b{display:block;color:#fff}
@media(max-width:640px){.tss-parts{grid-template-columns:repeat(2,minmax(0,1fr))}}
.tss{margin-top:12px;color:#edf2f7;font:400 14px/1.45 "Inter",sans-serif}
.tss *{box-sizing:border-box}
.tss-tabs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.tss-tabs button{min-height:40px;padding:0 13px;border:1px solid #2b3852;border-radius:4px;background:#141d30;color:#cfd8e6;font:700 13px/1.2 "Inter",sans-serif;cursor:pointer}
.tss-tabs button[aria-pressed="true"]{border-color:#57e6ff;color:#fff;background:#12303c}
.tss-tabs button:focus-visible,.tss a:focus-visible{outline:2px solid #57e6ff;outline-offset:2px}
.tss-plot{position:relative;overflow:hidden;border:1px solid #1f2a3e;border-radius:6px;background:#0a101d;direction:ltr}
.tss-plot canvas{display:block;width:100%;touch-action:pan-y}
.tss-tip{position:absolute;z-index:1;padding:6px 9px;border:1px solid #2b3852;border-radius:4px;background:#0d1524f2;color:#cfd8e6;font-size:12.5px;line-height:1.45;white-space:nowrap;pointer-events:none}
.tss-tip[hidden]{display:none}
.tss-tip b{color:#fff}
.tss-key{display:flex;flex-wrap:wrap;gap:4px 18px;margin:8px 0 0;color:#cfd8e6;font-size:13px}
.tss-key i{display:inline-block;width:10px;height:10px;margin-inline-end:7px;border-radius:50%}
.tss-key b{color:#fff}
.tss table{width:100%;max-width:560px;margin-top:16px;border-collapse:collapse;font-variant-numeric:tabular-nums}
.tss :is(th,td){padding:8px 6px;border-bottom:1px solid #1f2a3e;text-align:right}
.tss :is(th,td):first-child{padding-left:0;color:#b9c4d6;font-weight:400;text-align:left}
.tss thead th{overflow-wrap:anywhere;color:#fff}
.tss h4{margin:22px 0 8px;font:700 18px/1.1 "Rajdhani",sans-serif}
.tss-facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}
.tss-facts div{padding:9px 11px;border-radius:6px;background:#141d30;color:#b9c4d6;font-size:12.5px;line-height:1.35}
.tss-facts b{display:block;color:#fff;font:700 24px/1.1 "Rajdhani",sans-serif}
.tss .tss-axis{margin:0 0 5px;color:#b9c4d6;font-size:12.5px}
.tss .tss-plot+.tss-axis{margin:6px 0 0}
.tss-bar{display:flex;gap:3px;height:9px;margin-top:12px}
.tss-bar i{min-width:3px;border-radius:4px}
.tss .tss-note{margin-top:8px;color:#b9c4d6;font-size:13px}
.tss-open{display:inline-block;margin-top:18px}
`;

/** A canvas as wide as its box and sharp on any screen, or null while it is hidden. */
export function paint(
  canvas: HTMLCanvasElement,
  height: (w: number) => number,
) {
  const w = canvas.parentElement?.clientWidth ?? 0;
  const g = canvas.getContext("2d");
  if (w === 0 || g === null) return null;
  const h = Math.round(height(w));
  const r = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * r);
  canvas.height = Math.round(h * r);
  canvas.style.height = `${h}px`;
  g.scale(r, r);
  g.font = '500 11.5px "Inter",sans-serif';
  g.lineWidth = 1;
  return { g, w, h };
}

/** 1, 2, 2.5 or 5 times a power of ten, at least v / steps */
export function niceStep(v: number, steps: number) {
  const raw = Math.max(v, 1e-9) / steps;
  const p = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((x) => x * p >= raw) ?? 10) * p;
}

/** A box beside the pointer that says what is under it; `say` gives its lines and its place. */
export function hover(
  canvas: HTMLCanvasElement,
  say: (
    x: number,
    y: number,
  ) => { x: number; y: number; lines: string[] } | null,
) {
  const tip = canvas.nextElementSibling as HTMLElement;
  canvas.onpointerleave = () => (tip.hidden = true);
  canvas.onpointermove = canvas.onpointerdown = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const at = say(e.clientX - box.left, e.clientY - box.top);
    tip.hidden = at === null;
    if (at === null) return;
    tip.replaceChildren(
      ...at.lines.map((l, i) => {
        const line = document.createElement(i === 0 ? "b" : "div");
        line.textContent = l;
        return line;
      }),
    );
    const left = Math.min(
      box.width - tip.offsetWidth - 4,
      at.x - tip.offsetWidth / 2,
    );
    const above = at.y - tip.offsetHeight - 12;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${above < 4 ? at.y + 14 : above}px`;
  };
}

// The smallest scale that shows at least 90% of the attacks, and how many it leaves out.
export function chartScale(chart: TribeChart): [number, number] {
  const shown = (max: number) => {
    let n = 0;
    for (let i = 0; i < chart.c.length; i += 3)
      if (chart.c[i] <= max && chart.c[i + 1] <= max) n += chart.c[i + 2];
    return n;
  };
  const max =
    [16, 20, 30, 40, 50, 75].find((s) => shown(s) >= chart.k * 0.9) ?? 100;
  return [max, chart.k - shown(max)];
}

// The same place for the same dot on every redraw.
function noise(n: number) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

@customElement("tsp-trainer-stats")
export class TspTrainerStats extends LitElement {
  @property() gameID = "";
  @property() player = "";
  /** Already counted: nothing is asked from the server. */
  @property({ attribute: false }) given: MatchStats | null = null;
  @property() section: "all" | "lines" | "tribes" = "all";
  @state() private stats: Answer | null = null;
  @state() private failed = false;
  @state() private show: "land" | "troops" = "land";
  @state() private whose: 0 | 1 = 0;
  private timer = 0;
  private resize: ResizeObserver | null = null;
  private width = 0;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.given === null) void this.load();
    this.resize = new ResizeObserver(() => {
      if (this.clientWidth === this.width) return;
      this.width = this.clientWidth;
      this.draw();
    });
    this.resize.observe(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.clearTimeout(this.timer);
    this.resize?.disconnect();
  }

  private async load() {
    window.clearTimeout(this.timer);
    let waiting = false;
    try {
      const r = await fetch(
        "/api/tsp/trainer/stats" +
          (this.gameID && `?game=${encodeURIComponent(this.gameID)}`),
        { credentials: "same-origin" },
      );
      if (!r.ok) throw new Error(String(r.status));
      const stats = (await r.json()) as Answer;
      this.stats = stats;
      this.failed = false;
      waiting = stats.state === "waiting";
    } catch {
      // what is on the screen stays there
      this.failed = this.stats === null;
      waiting = this.stats?.state === "waiting";
    }
    if (waiting && this.isConnected)
      this.timer = window.setTimeout(() => void this.load(), POLL_MS);
  }

  protected willUpdate(changed: PropertyValues) {
    if (changed.has("given") && this.given !== null) this.stats = this.given;
  }

  protected updated(_: PropertyValues) {
    this.draw();
  }

  private draw() {
    const s = this.stats;
    if (s === null) return;
    const lines = this.querySelector<HTMLCanvasElement>(".tss-lines canvas");
    if (lines && s.state === "ready") this.drawLines(lines, s);
    const dots = this.querySelector<HTMLCanvasElement>(".tss-dots canvas");
    const chart = this.chart();
    if (dots && chart) this.drawDots(dots, chart);
  }

  private chart(): TribeChart | null {
    const s = this.stats;
    return s?.state === "ready" ? s.sides[this.whose].chart : null;
  }

  private drawLines(canvas: HTMLCanvasElement, s: MatchStats) {
    const c = paint(canvas, (w) => Math.min(260, Math.max(190, w * 0.42)));
    if (c === null) return;
    const { g, w, h } = c;
    const troops = this.show === "troops";
    const left = 48;
    const right = 12;
    const top = 12;
    const bottom = 24;
    const value = (i: number, side: 0 | 1) => {
      const v = s.line[i + 1 + side * 2 + (troops ? 1 : 0)];
      return troops ? v : (100 * v) / s.land;
    };
    // renderTroops divides by ten itself, the numbers here are divided already
    const name = (v: number) =>
      troops ? renderTroops(v * 10) : `${Math.round(v * 10) / 10}%`;
    let most = 0;
    for (let i = 0; i < s.line.length; i += 5)
      most = Math.max(most, value(i, 0), value(i, 1));
    const step = niceStep(most, 4);
    const max = Math.max(step, Math.ceil(most / step) * step);
    const X = (sec: number) =>
      left + ((w - left - right) * sec) / Math.max(1, s.length);
    const Y = (v: number) => h - bottom - ((h - bottom - top) * v) / max;
    g.fillStyle = "#b9c4d6";
    for (let v = 0; v <= max + step / 2; v += step) {
      g.strokeStyle = v === 0 ? "#ffffff30" : "#ffffff12";
      g.beginPath();
      g.moveTo(left, Y(v));
      g.lineTo(w - right, Y(v));
      g.stroke();
      g.textAlign = "right";
      g.fillText(name(v), left - 7, Y(v) + 4);
    }
    g.textAlign = "center";
    const every = s.length > 480 ? 120 : s.length > 90 ? 60 : 30;
    for (let sec = 0; sec <= s.length; sec += every)
      if (X(sec) < w - 14) g.fillText(clock(sec), X(sec), h - 7);
    for (const side of [1, 0] as const) {
      g.strokeStyle = side === 0 ? ME : BOT;
      g.lineWidth = 2;
      g.lineJoin = "round";
      g.beginPath();
      for (let i = 0; i < s.line.length; i += 5)
        g.lineTo(X(s.line[i]), Y(value(i, side)));
      g.stroke();
    }
    // bombs stand on the line of the side they hit
    const row = (sec: number) => {
      let best = 0;
      for (let i = 0; i < s.line.length; i += 5)
        if (Math.abs(s.line[i] - sec) < Math.abs(s.line[best] - sec)) best = i;
      return best;
    };
    for (const [sec, by, kind] of s.bombs) {
      g.fillStyle = by === 0 ? ME : BOT;
      g.strokeStyle = "#0a101d";
      g.beginPath();
      g.arc(
        X(sec),
        Y(value(row(sec), by === 0 ? 1 : 0)),
        kind === "H" ? 6 : 4,
        0,
        7,
      );
      g.fill();
      g.stroke();
    }
    hover(canvas, (x) => {
      if (s.line.length === 0) return null;
      const i = row(((x - left) / (w - left - right)) * s.length);
      return {
        x: X(s.line[i]),
        y: Math.min(Y(value(i, 0)), Y(value(i, 1))),
        lines: [
          clock(s.line[i]),
          `${this.name(0)}: ${name(value(i, 0))}`,
          `${this.name(1)}: ${name(value(i, 1))}`,
        ],
      };
    });
  }

  // The chart of "Taking over bots" on teamstats.pro (public/js/bot-takeover.js there).
  private drawDots(canvas: HTMLCanvasElement, chart: TribeChart) {
    const c = paint(canvas, (w) => Math.min(w * 0.72, 420));
    if (c === null) return;
    const { g, w, h } = c;
    const [max] = chartScale(chart);
    const left = 40;
    const bottom = 26;
    const edge = 14;
    const end = max + 0.6;
    const X = (v: number) => left + ((w - left - edge) * v) / end;
    const Y = (v: number) => h - bottom - ((h - bottom - edge) * v) / end;
    const step = max <= 20 ? 4 : max <= 50 ? 10 : 25;
    for (let v = 0; v <= max; v += step) {
      g.strokeStyle = v === 0 ? "#ffffff30" : "#ffffff12";
      g.beginPath();
      g.moveTo(X(v), edge);
      g.lineTo(X(v), Y(0));
      g.moveTo(X(0), Y(v));
      g.lineTo(w - edge, Y(v));
      g.stroke();
      g.fillStyle = "#b9c4d6";
      g.textAlign = "center";
      g.fillText(`${v}%`, X(v), h - 9);
      g.textAlign = "right";
      if (v > 0) g.fillText(`${v}%`, left - 7, Y(v) + 4);
    }
    // the line of exactly twice the tribe's troops
    g.save();
    g.strokeStyle = SAME;
    g.globalAlpha = 0.13;
    g.lineWidth = Math.max(6, Math.min(X(1) - X(0), Y(0) - Y(1)));
    g.beginPath();
    g.moveTo(X(0), Y(0));
    g.lineTo(X(end), Y(end));
    g.stroke();
    g.globalAlpha = 0.8;
    g.lineWidth = 1.5;
    g.setLineDash([6, 5]);
    g.stroke();
    g.restore();
    const part = Math.min(1, MAX_DOTS / chart.k);
    const radius = chart.k > 700 ? 2 : chart.k > 200 ? 2.5 : 3.2;
    const spread = max <= 20 ? 0.56 : 0.8;
    g.globalAlpha = chart.k > 700 ? 0.5 : 0.7;
    for (let i = 0; i < chart.c.length; i += 3) {
      const [need, sent, n] = chart.c.slice(i, i + 3);
      if (need > max || sent > max) continue;
      g.fillStyle = sent === need ? SAME : sent > need ? MORE : LESS;
      // more attacks than MAX_DOTS: an even share of them
      const dots =
        part < 1 ? Math.floor(n * part + noise(need * 524287 + sent)) : n;
      for (let d = 0; d < dots; d++) {
        const seed = need * 131071 + sent * 8191 + d * 2;
        g.beginPath();
        g.arc(
          X(Math.max(0, need + (noise(seed) - 0.5) * spread)),
          Y(Math.max(0, sent + (noise(seed + 1) - 0.5) * spread)),
          radius,
          0,
          7,
        );
        g.fill();
      }
    }
    g.globalAlpha = 1;
    hover(canvas, (x, y) => {
      let best = -1;
      let near = 15 * 15;
      for (let i = 0; i < chart.c.length; i += 3) {
        if (chart.c[i] > max || chart.c[i + 1] > max) continue;
        const d = (X(chart.c[i]) - x) ** 2 + (Y(chart.c[i + 1]) - y) ** 2;
        if (d < near) {
          near = d;
          best = i;
        }
      }
      if (best < 0) return null;
      const [need, sent, n] = chart.c.slice(best, best + 3);
      return {
        x: X(need),
        y: Y(sent),
        lines: [
          text("tip_sent", { p: sent }),
          text("tip_need", { p: need }),
          text("tip_attacks", { n }),
        ],
      };
    });
  }

  private name(side: 0 | 1) {
    return side === 1
      ? text("bot")
      : this.player === ""
        ? text("you")
        : this.player;
  }

  private choice<T>(now: T, options: [T, string][], pick: (v: T) => void) {
    return html`<div class="tss-tabs" role="group">
      ${options.map(
        ([v, name]) =>
          html`<button
            type="button"
            aria-pressed=${v === now ? "true" : "false"}
            @click=${() => pick(v)}
          >
            ${name}
          </button>`,
      )}
    </div>`;
  }

  private plot(name: string, label: string) {
    return html`<div class="tss-plot ${name}">
      <canvas role="img" aria-label=${label}></canvas>
      <div class="tss-tip" hidden></div>
    </div>`;
  }

  /** How well the match was played and what to do better next time. */
  private verdict(s: Judged) {
    if (s.tips === undefined) return nothing;
    const { score } = s;
    return html`${
        score
          ? html`<h4 style="margin-top:4px">
                ${translateText("tsp_bot.points", {
                  n: Math.round(PARTS.reduce((sum, k) => sum + score[k], 0)),
                })}
              </h4>
              ${pointBars(score, score.max)}`
          : nothing
      }
      <h4>${translateText("tsp_bot.tips")}</h4>
      ${
        s.tips.length === 0
          ? html`<p>${translateText("tsp_bot.tips_none")}</p>`
          : html`<ul class="tss-tips">
              ${s.tips
                .slice(0, 4)
                .map(
                  (tip) =>
                    html`<li>
                      <b>${translateText(`tsp_bot.do_${tip.k}`)}</b>${tipText(
                        tip,
                      )}
                    </li>`,
                )}
            </ul>`
      }
      <h4>${translateText("tsp_bot.course")}</h4>`;
  }

  private match(s: Judged) {
    const [me, bot] = s.sides;
    const row = (name: string, value: (p: Side) => string | number) =>
      html`<tr>
        <td>${text(name)}</td>
        <td>${value(me)}</td>
        <td>${value(bot)}</td>
      </tr>`;
    const when = (sec: number | null) => (sec === null ? "–" : clock(sec));
    const tribes = html`${this.choice<0 | 1>(
      this.whose,
      [
        [0, this.name(0)],
        [1, this.name(1)],
      ],
      (v) => (this.whose = v),
    )}
    ${this.tribes(s.sides[this.whose].chart, this.given === null)}`;
    if (this.section === "tribes") return tribes;
    const lines = html`${this.choice<"land" | "troops">(
        this.show,
        [
          ["land", text("land")],
          ["troops", text("troops")],
        ],
        (v) => (this.show = v),
      )}
      ${this.plot("tss-lines", text(this.show))}
      <div class="tss-key">
        <span><i style="background:${ME}"></i>${this.name(0)}</span>
        <span><i style="background:${BOT}"></i>${this.name(1)}</span>
        ${s.bombs.length > 0 ? html`<span>${text("bombs_key")}</span>` : nothing}
      </div>`;
    if (this.section === "lines") return lines;
    return html`${this.verdict(s)} ${lines}
      <table>
        <thead>
          <tr>
            <th></th>
            <th scope="col">${this.name(0)}</th>
            <th scope="col">${this.name(1)}</th>
          </tr>
        </thead>
        <tbody>
          ${row("peak", (p) => `${share(p.peak * 10, s.land) / 10}%`)}
          ${row("curve", (p) => `${Math.round(p.curve * 100)}%`)}
          ${row("tribes", (p) => p.tribes)}
          ${row("killed", (p) => renderTroops(p.killed * 10))}
          ${row("gold", (p) => renderNumber(p.gold))}
          ${row("city", (p) => when(p.city))}
          ${row("silo", (p) => when(p.silo))}
          ${row("bombs", (p) => `${p.atoms} / ${p.hydros}`)}
        </tbody>
      </table>
      <h4>${text("tribes_title")}</h4>
      ${tribes}
      <a
        class="tst-btn tss-open"
        href=${SOOTHXNG_TOOL + encodeURIComponent(this.gameID)}
        target="_blank"
        rel="noopener"
        >${text("open_tool")}</a
      >`;
  }

  private tribes(c: TribeChart, one: boolean) {
    if (c.k === 0 || c.use === null) return html`<p>${text("no_attacks")}</p>`;
    const more = share(c.m, c.k);
    const same = share(c.x, c.k);
    const key = (color: string, part: number, name: string) =>
      html`<span
        ><i style="background:${color}"></i><b>${part}%</b> ${text(name)}</span
      >`;
    const left = chartScale(c)[1];
    return html`<div class="tss-facts">
        <div>
          <b>${c.mul === null ? "–" : `×${c.mul.toFixed(1)}`}</b>${text(
            "usual",
          )}
        </div>
        <div>
          <b>${c.use[0]}%</b>${text("most_often", { p: share(c.use[1], c.k) })}
        </div>
        <div>
          <b>${one ? c.k : Math.round(c.k / c.n)}</b>${text(
            one ? "attacks" : "attacks_per_game",
          )}
        </div>
      </div>
      <p class="tss-axis">↑ ${text("axis_sent")}</p>
      ${this.plot("tss-dots", text("tribes_title"))}
      <p class="tss-axis">→ ${text("axis_need")}</p>
      <div class="tss-bar" aria-hidden="true">
        ${(
          [
            [MORE, c.m],
            [SAME, c.x],
            [LESS, c.l],
          ] as const
        ).map(([color, n]) =>
          n > 0 ? html`<i style="background:${color};flex:${n}"></i>` : nothing,
        )}
      </div>
      <div class="tss-key">
        ${key(MORE, more, "more")} ${key(SAME, same, "same")}
        ${key(LESS, Math.max(0, 100 - more - same), "less")}
      </div>
      <p class="tss-note">
        ${text("dots_note")}
        ${left > 0 ? text("outside", { n: left }) : nothing}
      </p>`;
  }

  render() {
    const s = this.stats;
    return html`<style>
        ${STYLE}
      </style>
      <div class="tst tss">
        ${
          s === null
            ? html`<p role="status">
                ${this.failed ? text("no_answer") : translateText("tsp_common.loading")}
              </p>`
            : s.state === "ready"
              ? this.match(s)
              : html`<p role="status">${text(`state_${s.state}`)}</p>`
        }
      </div>`;
  }
}
