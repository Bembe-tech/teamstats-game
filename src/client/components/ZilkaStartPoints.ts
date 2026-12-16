// TeamStats.Pro "Commanders & Buffs" (Zilka 12-16): the lobby set-up table,
// like a Command & Conquer / Age of Empires lobby. One row per player with
// their commander (the "army": 1-5, "?" random, or pick in the game) and
// start point (1-16, "?" a random free one, or "Map" = pick on the map in the
// spawn phase as before), and a map preview with the numbered start points
// (ZilkaMode.zilkaSpawnSlots, the same ones the engine uses). Your own row is
// editable; it goes to the game server as a "zilka_lobby" intent through Main
// (event "tsp-zilka-lobby").
import { GameMapSize, GameMapType } from "@openfront/engine-api/game/GameTypes";
import { SCENARIO_TEAMS } from "@openfront/engine-api/Schemas";
import {
  COMMANDER_IDS,
  Commander,
  ZILKA_RANDOM_SLOT,
  ZilkaSpawnSlot,
  commanderKey,
  withZilkaSpawnAreas,
  zilkaSpawnSlots,
} from "@openfront/engine-lib/game/ZilkaMode";
import { assetUrl } from "@openfront/shared/AssetUrls";
import { ClientInfo } from "@openfront/shared/WireSchemas";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  loadCachedTerrainMap,
  terrainMapFileLoader,
} from "../TerrainMapFileLoader";

export type ZilkaSlotPick = { clientID: string; slot: number };
export type ZilkaCommanderPick = { clientID: string; commander: number };

const SLOT_COLORS = [
  "#ef4444",
  "#3b82f6",
  "#eab308",
  "#22c55e",
  "#a855f7",
  "#f97316",
  "#14b8a6",
  "#ec4899",
];

const COMMANDERS: Record<number, { name: string; color: string }> = {
  [Commander.Warlord]: { name: "Warlord", color: "#f87171" },
  [Commander.Banker]: { name: "Banker", color: "#facc15" },
  [Commander.Scientist]: { name: "Scientist", color: "#84cc16" },
  [Commander.Tank]: { name: "Tank", color: "#60a5fa" },
  [Commander.Pirate]: { name: "Pirate", color: "#e5e7eb" },
};

const TEAM_COLORS: Record<string, string> = {
  Red: "#ef4444",
  Blue: "#3b82f6",
  Yellow: "#eab308",
  Green: "#22c55e",
  Purple: "#a855f7",
  Orange: "#f97316",
  Teal: "#14b8a6",
};

@customElement("zilka-start-points")
export class ZilkaStartPoints extends LitElement {
  @property({ attribute: false }) gameMap: GameMapType | string | null = null;
  @property({ attribute: false }) mapSize: GameMapSize = GameMapSize.Normal;
  @property({ attribute: false }) picks: ZilkaSlotPick[] = [];
  @property({ attribute: false }) commanders: ZilkaCommanderPick[] = [];
  @property({ attribute: false }) clients: ClientInfo[] = [];
  @property({ attribute: false }) myClientID = "";
  @property({ attribute: false }) lobbyCreatorClientID = "";
  /** Team games: show the team column (the server's preview teams). */
  @property({ attribute: false }) teams = false;
  /** Team games with a number of teams: each team gets its own points. */
  @property({ attribute: false }) numTeams: number | null = null;

  @state() private slots: ZilkaSpawnSlot[] = [];
  @state() private mapW = 2;
  @state() private mapH = 1;
  @state() private error = "";
  private loadedFor = "";

  createRenderRoot() {
    return this;
  }

  protected willUpdate(): void {
    const key = `${this.gameMap}:${this.mapSize}:${this.numTeams}`;
    if (this.gameMap === null || key === this.loadedFor) return;
    this.loadedFor = key;
    this.slots = [];
    loadCachedTerrainMap(this.gameMap as GameMapType, this.mapSize)
      .then((t) => {
        if (this.loadedFor !== key) return;
        this.mapW = t.gameMap.width();
        this.mapH = t.gameMap.height();
        const n = this.numTeams;
        const areas =
          n !== null && n >= 2
            ? withZilkaSpawnAreas(
                t.teamGameSpawnAreas,
                this.mapW,
                this.mapH,
                n,
              )?.[String(n)]
            : undefined;
        this.slots = zilkaSpawnSlots(
          t.gameMap,
          n !== null && areas !== undefined && areas.length >= n
            ? areas.slice(0, n)
            : undefined,
        );
      })
      .catch(() => {
        if (this.loadedFor === key) this.slots = [];
      });
  }

  private players(): ClientInfo[] {
    return this.clients.filter((c) => !c.spectator);
  }

  private name(clientID: string): string {
    const c = this.clients.find((x) => x.clientID === clientID);
    if (c === undefined) return "?";
    return c.clanTag ? `[${c.clanTag}] ${c.username}` : c.username;
  }

  /** Picks of players still in the lobby. */
  private livePicks(): ZilkaSlotPick[] {
    const here = new Set(this.players().map((c) => c.clientID));
    return this.picks.filter((p) => here.has(p.clientID));
  }

  private send(pick: { slot?: number | null; commander?: number | null }) {
    this.error = "";
    const detail: typeof pick & { ok?: boolean } = { ...pick };
    document.dispatchEvent(new CustomEvent("tsp-zilka-lobby", { detail }));
    if (detail.ok === false) this.error = "Could not send, try again";
  }

  private teamIndexOf(clientID: string): number | null {
    return this.clients.find((c) => c.clientID === clientID)?.teamIndex ?? null;
  }

  /** Team games: the point is on this player's side (or no sides). */
  private onSide(clientID: string, n: number): boolean {
    const area = this.slots[n - 1]?.area ?? -1;
    if (area < 0) return true;
    const t = this.teamIndexOf(clientID);
    return t === null || t === area;
  }

  private slotColor(n: number): string {
    const area = this.slots[n - 1]?.area ?? -1;
    if (area >= 0) return TEAM_COLORS[SCENARIO_TEAMS[area]] ?? "#94a3b8";
    return SLOT_COLORS[(n - 1) % SLOT_COLORS.length];
  }

  private slotOf(clientID: string): number | null {
    return this.livePicks().find((p) => p.clientID === clientID)?.slot ?? null;
  }

  private commanderOf(clientID: string): number | null {
    return (
      this.commanders.find((p) => p.clientID === clientID)?.commander ?? null
    );
  }

  private renderCommander(c: number | null, mine: boolean) {
    if (mine) {
      return html`<select
        class="w-full rounded-md border border-white/20 bg-slate-800 px-2 py-1 text-sm text-white"
        @change=${(e: Event) => {
          const v = (e.target as HTMLSelectElement).value;
          this.send({ commander: v === "" ? null : Number(v) });
        }}
      >
        <option value="" ?selected=${c === null}>Pick in game</option>
        <option value="0" ?selected=${c === 0}>? Random</option>
        ${COMMANDER_IDS.map(
          (id) =>
            html`<option value=${id} ?selected=${c === id}>
              ${COMMANDERS[id].name}
            </option>`,
        )}
      </select>`;
    }
    if (c === null)
      return html`<span class="text-white/40">Pick in game</span>`;
    if (c === 0) return html`<span class="text-white/80">? Random</span>`;
    return html`<span
      class="inline-flex items-center gap-1 font-semibold"
      style="color:${COMMANDERS[c]?.color ?? "#fff"}"
    >
      <img
        src=${assetUrl(
          `images/zilka/banner-${commanderKey(c as Commander)}.png`,
        )}
        class="h-5 w-4 object-contain"
        alt=""
      />${COMMANDERS[c]?.name ?? "?"}
    </span>`;
  }

  private renderSlot(slot: number | null, mine: boolean) {
    if (mine) {
      const taken = new Map(
        this.livePicks()
          .filter((p) => p.clientID !== this.myClientID && p.slot > 0)
          .map((p) => [p.slot, p.clientID]),
      );
      return html`<select
          class="w-full rounded-md border border-white/20 bg-slate-800 px-2 py-1 text-sm text-white"
          @change=${(e: Event) => {
            const v = (e.target as HTMLSelectElement).value;
            this.send({ slot: v === "" ? null : Number(v) });
          }}
        >
          <option value="" ?selected=${slot === null}>Map</option>
          <option value="0" ?selected=${slot === ZILKA_RANDOM_SLOT}>
            ? Random
          </option>
          ${this.slots.map(
            (s) =>
              html`<option
                value=${s.n}
                ?selected=${slot === s.n}
                ?disabled=${
                  taken.has(s.n) || !this.onSide(this.myClientID, s.n)
                }
              >
                ${s.n}${
                  taken.has(s.n)
                    ? ` (${this.name(taken.get(s.n)!)})`
                    : !this.onSide(this.myClientID, s.n)
                      ? " (other team)"
                      : ""
                }
              </option>`,
          )}
        </select>
        ${
          slot !== null && slot > 0 && !this.onSide(this.myClientID, slot)
            ? html`<div class="mt-0.5 text-[10px] text-red-300">
                Not on your team's side: pick another
              </div>`
            : nothing
        }`;
    }
    if (slot !== null && slot > 0) {
      const color = this.slotColor(slot);
      return html`<span
        class="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs font-black"
        style="border-color:${color};background:${color}"
        >${slot}</span
      >`;
    }
    return html`<span class="text-white/60"
      >${slot === null ? "Map" : "? Random"}</span
    >`;
  }

  private renderMap() {
    let thumb: string | null = null;
    try {
      thumb = terrainMapFileLoader.getMapData(
        this.gameMap as GameMapType,
      ).webpPath;
    } catch {
      thumb = null;
    }
    const picks = this.livePicks();
    const holder = (n: number) => picks.find((p) => p.slot === n) ?? null;
    const left = (s: ZilkaSpawnSlot) => (100 * (s.x + 0.5)) / this.mapW;
    const top = (s: ZilkaSpawnSlot) => (100 * (s.y + 0.5)) / this.mapH;
    return html`<div
      class="relative w-full self-start overflow-hidden rounded-lg border border-white/10 bg-black/40"
    >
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
        const color = this.slotColor(s.n);
        const mySide = this.onSide(this.myClientID, s.n);
        return html`<button
            type="button"
            class="absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-xs font-black shadow-lg ${
              isMine ? "ring-2 ring-amber-300" : ""
            }"
            style="left:${left(s)}%;top:${top(s)}%;background:${
              h !== null ? color : "rgba(15,23,42,0.85)"
            };border-color:${color};color:#fff"
            title=${
              h !== null
                ? `${s.n}: ${this.name(h.clientID)}`
                : mySide
                  ? `Start point ${s.n} (free, click to take it)`
                  : `Start point ${s.n} (other team's side)`
            }
            ?disabled=${(h !== null && !isMine) || (!mySide && h === null)}
            @click=${() => this.send({ slot: s.n })}
          >
            ${s.n}
          </button>
          ${
            h !== null
              ? html`<div
                  class="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded bg-black/70 px-1 text-[10px] font-semibold"
                  style="left:${left(s)}%;top:calc(${top(s)}% + 14px)"
                >
                  ${this.name(h.clientID)}
                </div>`
              : nothing
          }`;
      })}
    </div>`;
  }

  render() {
    if (this.gameMap === null) return nothing;
    const rows = this.players();
    return html`<div
      class="rounded-xl border border-amber-400/30 bg-slate-900/60 p-3 text-white"
    >
      <div class="mb-1 flex items-baseline justify-between gap-2">
        <div class="text-sm font-bold uppercase tracking-wider text-amber-300">
          🎖️ Commanders &amp; start points
        </div>
        <div class="text-[11px] text-white/50">
          Commanders &amp; Buffs · by Zilka
        </div>
      </div>
      <div class="mb-2 text-xs text-white/70">
        Set your row: your <b>commander</b> and your <b>start point</b> (or
        click a number on the map). In team games each team has its own numbers
        on its side of the map. <b>?</b> = random. <b>Map</b> = you pick your
        spot in the spawn phase as usual. You can still change the commander in
        the spawn phase.
      </div>
      <div class="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div class="overflow-x-auto">
          <table class="w-full border-separate border-spacing-y-1 text-sm">
            <thead>
              <tr
                class="text-left text-[10px] uppercase tracking-widest text-white/50"
              >
                <th class="px-2">Player</th>
                <th class="px-2">Commander</th>
                <th class="px-2">Start</th>
                ${this.teams ? html`<th class="px-2">Team</th>` : nothing}
              </tr>
            </thead>
            <tbody>
              ${rows.map((c) => {
                const mine = c.clientID === this.myClientID;
                const team =
                  c.teamIndex !== undefined
                    ? (SCENARIO_TEAMS[c.teamIndex] ?? `${c.teamIndex + 1}`)
                    : null;
                return html`<tr
                  class=${mine ? "bg-amber-400/10" : "bg-white/5"}
                >
                  <td class="rounded-l-md px-2 py-1 font-semibold">
                    ${
                      c.clientID === this.lobbyCreatorClientID ? "👑 " : ""
                    }${this.name(c.clientID)}${
                      mine
                        ? html` <span class="text-[10px] text-amber-300"
                            >(you)</span
                          >`
                        : nothing
                    }
                  </td>
                  <td class="px-2 py-1">
                    ${this.renderCommander(this.commanderOf(c.clientID), mine)}
                  </td>
                  <td class="${this.teams ? "" : "rounded-r-md"} px-2 py-1">
                    ${this.renderSlot(this.slotOf(c.clientID), mine)}
                  </td>
                  ${
                    this.teams
                      ? html`<td class="rounded-r-md px-2 py-1">
                          ${
                            team !== null
                              ? html`<span
                                  style="color:${TEAM_COLORS[team] ?? "#fff"}"
                                  >${team}</span
                                >`
                              : html`<span class="text-white/40">?</span>`
                          }
                        </td>`
                      : nothing
                  }
                </tr>`;
              })}
            </tbody>
          </table>
        </div>
        ${this.renderMap()}
      </div>
      ${
        this.error
          ? html`<div class="mt-1 text-xs text-red-300">${this.error}</div>`
          : nothing
      }
    </div>`;
  }
}
