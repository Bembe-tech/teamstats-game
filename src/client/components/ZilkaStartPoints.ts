// TeamStats.Pro "Commanders & Buffs" (Zilka 12-16): numbered start points in
// the lobby, like Command & Conquer / Age of Empires. The map preview shows the
// points (ZilkaMode.zilkaSpawnSlots, the same ones the engine uses); every
// player picks a number, "?" (a random free one) or nothing (pick on the map
// in the spawn phase as usual). Sent to the game server as a
// "zilka_spawn_slot" intent through Main (event "tsp-zilka-slot").
import { GameMapSize, GameMapType } from "@openfront/engine-api/game/GameTypes";
import {
  ZILKA_RANDOM_SLOT,
  ZilkaSpawnSlot,
  zilkaSpawnSlots,
} from "@openfront/engine-lib/game/ZilkaMode";
import { ClientInfo } from "@openfront/shared/WireSchemas";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  loadCachedTerrainMap,
  terrainMapFileLoader,
} from "../TerrainMapFileLoader";

export type ZilkaSlotPick = { clientID: string; slot: number };

const COLORS = [
  "#ef4444",
  "#3b82f6",
  "#eab308",
  "#22c55e",
  "#a855f7",
  "#f97316",
  "#14b8a6",
  "#ec4899",
];

@customElement("zilka-start-points")
export class ZilkaStartPoints extends LitElement {
  @property({ attribute: false }) gameMap: GameMapType | string | null = null;
  @property({ attribute: false }) mapSize: GameMapSize = GameMapSize.Normal;
  @property({ attribute: false }) picks: ZilkaSlotPick[] = [];
  @property({ attribute: false }) clients: ClientInfo[] = [];
  @property({ attribute: false }) myClientID = "";

  @state() private slots: ZilkaSpawnSlot[] = [];
  @state() private mapW = 1;
  @state() private mapH = 1;
  @state() private error = "";
  private loadedFor = "";

  createRenderRoot() {
    return this;
  }

  protected willUpdate(): void {
    const key = `${this.gameMap}:${this.mapSize}`;
    if (this.gameMap === null || key === this.loadedFor) return;
    this.loadedFor = key;
    this.slots = [];
    loadCachedTerrainMap(this.gameMap as GameMapType, this.mapSize)
      .then((t) => {
        if (this.loadedFor !== key) return;
        this.mapW = t.gameMap.width();
        this.mapH = t.gameMap.height();
        this.slots = zilkaSpawnSlots(t.gameMap);
      })
      .catch(() => {
        if (this.loadedFor === key) this.slots = [];
      });
  }

  private name(clientID: string): string {
    const c = this.clients.find((x) => x.clientID === clientID);
    if (c === undefined) return "?";
    return c.clanTag ? `[${c.clanTag}] ${c.username}` : c.username;
  }

  /** Picks of players still in the lobby. */
  private livePicks(): ZilkaSlotPick[] {
    const here = new Set(this.clients.map((c) => c.clientID));
    return this.picks.filter((p) => here.has(p.clientID));
  }

  private pick(slot: number | null): void {
    this.error = "";
    const detail: { slot: number | null; ok?: boolean } = { slot };
    document.dispatchEvent(new CustomEvent("tsp-zilka-slot", { detail }));
    if (detail.ok === false) this.error = "Could not send, try again";
  }

  render() {
    if (this.gameMap === null) return nothing;
    let thumb: string | null = null;
    try {
      thumb = terrainMapFileLoader.getMapData(
        this.gameMap as GameMapType,
      ).webpPath;
    } catch {
      thumb = null;
    }
    const picks = this.livePicks();
    const mine = picks.find((p) => p.clientID === this.myClientID) ?? null;
    const holder = (n: number) => picks.find((p) => p.slot === n) ?? null;
    const btn = (
      label: string,
      value: number | null,
      active: boolean,
      takenBy: string | null,
      color?: string,
    ) =>
      html`<button
        type="button"
        class="min-w-9 rounded-md border px-2 py-1 text-sm font-bold transition ${
          active
            ? "border-amber-300 bg-amber-400/25 text-amber-100"
            : takenBy !== null
              ? "cursor-not-allowed border-white/10 bg-white/5 text-white/30"
              : "border-white/20 bg-white/10 text-white hover:bg-white/20"
        }"
        style=${
          color && !active && takenBy === null ? `border-color:${color}` : ""
        }
        title=${takenBy !== null ? `Taken by ${takenBy}` : label}
        ?disabled=${takenBy !== null && !active}
        @click=${() => this.pick(value)}
      >
        ${label}
      </button>`;
    return html`<div
      class="rounded-xl border border-amber-400/30 bg-slate-900/60 p-3 text-white"
    >
      <div class="mb-1 flex items-baseline justify-between gap-2">
        <div class="text-sm font-bold uppercase tracking-wider text-amber-300">
          🎖️ Start points
        </div>
        <div class="text-[11px] text-white/50">Commanders &amp; Buffs</div>
      </div>
      <div class="mb-2 text-xs text-white/70">
        Pick your start number, or <b>?</b> for a random free one. With
        <b>Map</b> you choose your spot on the map in the spawn phase as usual.
      </div>
      <div class="relative mb-2 w-full overflow-hidden rounded-lg bg-black/40">
        ${
          thumb
            ? html`<img
                src=${thumb}
                class="block w-full"
                style="aspect-ratio:${this.mapW}/${this.mapH};object-fit:fill"
                alt=""
              />`
            : html`<div
                class="w-full"
                style="aspect-ratio:${this.mapW}/${this.mapH}"
              ></div>`
        }
        ${this.slots.map((s) => {
          const h = holder(s.n);
          const isMine = h !== null && h.clientID === this.myClientID;
          const color = COLORS[(s.n - 1) % COLORS.length];
          return html`<button
              type="button"
              class="absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-sm font-black shadow-lg ${
                isMine ? "ring-2 ring-amber-300" : ""
              }"
              style="left:${(100 * (s.x + 0.5)) / this.mapW}%;top:${
                (100 * (s.y + 0.5)) / this.mapH
              }%;background:${
                h !== null ? color : "rgba(15,23,42,0.85)"
              };border-color:${color};color:#fff"
              title=${
                h !== null
                  ? `${s.n}: ${this.name(h.clientID)}`
                  : `Start point ${s.n} (free)`
              }
              ?disabled=${h !== null && !isMine}
              @click=${() => this.pick(s.n)}
            >
              ${s.n}
            </button>
            ${
              h !== null
                ? html`<div
                    class="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded bg-black/70 px-1 text-[10px] font-semibold"
                    style="left:${(100 * (s.x + 0.5)) / this.mapW}%;top:calc(${
                      (100 * (s.y + 0.5)) / this.mapH
                    }% + 16px)"
                  >
                    ${this.name(h.clientID)}
                  </div>`
                : nothing
            }`;
        })}
      </div>
      <div class="flex flex-wrap items-center gap-1">
        ${btn("Map", null, mine === null, null)}
        ${btn("?", ZILKA_RANDOM_SLOT, mine?.slot === ZILKA_RANDOM_SLOT, null)}
        ${this.slots.map((s) => {
          const h = holder(s.n);
          return btn(
            String(s.n),
            s.n,
            mine?.slot === s.n,
            h !== null && h.clientID !== this.myClientID
              ? this.name(h.clientID)
              : null,
            COLORS[(s.n - 1) % COLORS.length],
          );
        })}
      </div>
      ${
        picks.some((p) => p.slot === ZILKA_RANDOM_SLOT)
          ? html`<div class="mt-2 text-[11px] text-white/60">
              Random (?):
              ${picks
                .filter((p) => p.slot === ZILKA_RANDOM_SLOT)
                .map((p) => this.name(p.clientID))
                .join(", ")}
            </div>`
          : nothing
      }
      ${
        this.error
          ? html`<div class="mt-1 text-xs text-red-300">${this.error}</div>`
          : nothing
      }
    </div>`;
  }
}
