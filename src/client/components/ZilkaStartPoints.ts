// TeamStats.Pro "Commanders & Buffs" (Zilka 12-16): the lobby set-up table,
// like a Command & Conquer / Age of Empires lobby. One row per player with
// their commander (the "army": 1-6, "?" random, or pick in the game) and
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
  withZilkaSpawnAreas,
  zilkaSpawnSlots,
} from "@openfront/engine-lib/game/ZilkaMode";
import { ClientInfo } from "@openfront/shared/WireSchemas";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  loadCachedTerrainMap,
  terrainMapFileLoader,
} from "../TerrainMapFileLoader";
import { translateText } from "../Utils";
import { commanderBanner, commanderInfo } from "../ZilkaInfo";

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
  /** The Commanders mode is on (with Buffs alone there is nothing to pick). */
  @property({ attribute: false }) withCommanders = true;
  /** False with Random Spawn: nobody has a start point to pick. */
  @property({ attribute: false }) withPoints = true;
  /** Team games: show the team column (the server's preview teams). */
  @property({ attribute: false }) teams = false;
  /** Team games with a number of teams: each team gets its own points. */
  @property({ attribute: false }) numTeams: number | null = null;

  @state() private slots: ZilkaSpawnSlot[] = [];
  @state() private mapW = 2;
  @state() private mapH = 1;
  @state() private error = "";
  /** The commander whose description is open (null: your own pick). */
  @state() private shown: number | null = null;
  private loadedFor = "";

  createRenderRoot() {
    return this;
  }

  protected willUpdate(): void {
    const key = `${this.gameMap}:${this.mapSize}:${this.numTeams}`;
    if (!this.withPoints || this.gameMap === null || key === this.loadedFor) {
      return;
    }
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
    if (detail.ok === false)
      this.error = translateText("tsp_zilka.send_failed");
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
          this.shown = null;
          this.send({ commander: v === "" ? null : Number(v) });
        }}
      >
        <option value="" ?selected=${c === null}>
          ${translateText("tsp_zilka.pick_in_game")}
        </option>
        <option value="0" ?selected=${c === 0}>
          ${translateText("tsp_zilka.random")}
        </option>
        ${COMMANDER_IDS.map(
          (id) =>
            html`<option value=${id} ?selected=${c === id}>
              ${commanderInfo(id)?.name}
            </option>`,
        )}
      </select>`;
    }
    if (c === null)
      return html`<span class="text-white/40"
        >${translateText("tsp_zilka.pick_in_game")}</span
      >`;
    if (c === 0)
      return html`<span class="text-white/80"
        >${translateText("tsp_zilka.random")}</span
      >`;
    return html`<span
      class="inline-flex items-center gap-1 font-semibold"
      style="color:${commanderInfo(c)?.text ?? "#fff"}"
    >
      <img
        src=${commanderBanner(c as Commander)}
        class="h-5 w-4 object-contain"
        alt=""
      />${commanderInfo(c)?.name ?? "?"}
    </span>`;
  }

  /**
   * What each commander does (Zilka 12-19: players want to know before they
   * pick). A tab per commander, the description of the open one under it; the
   * button takes that commander.
   */
  private renderCommanderInfo() {
    const mine = this.commanderOf(this.myClientID);
    const open = this.shown ?? (mine !== null && mine > 0 ? mine : null);
    const info = open === null ? null : commanderInfo(open);
    const inLobby = this.players().some((c) => c.clientID === this.myClientID);
    return html`<div class="mb-3 rounded-lg bg-black/25 p-2">
      <div class="flex flex-wrap gap-1.5">
        ${COMMANDER_IDS.map((id) => {
          const i = commanderInfo(id)!;
          return html`<button
            type="button"
            data-commander=${id}
            class="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-sm font-bold ${
              open === id ? "" : "opacity-70 hover:opacity-100"
            }"
            style="color:${i.text};background:${i.dark};border-color:${
              open === id ? i.color : "transparent"
            }"
            @click=${() => (this.shown = id)}
          >
            <img
              src=${commanderBanner(id)}
              class="h-5 w-4 object-contain"
              alt=""
            />${i.name}${mine === id ? " ✓" : ""}
          </button>`;
        })}
      </div>
      ${
        info === null || open === null
          ? html`<div class="mt-2 text-sm text-white/70">
              ${
                mine === 0
                  ? translateText("zilka.random_info")
                  : translateText("zilka.lobby_hint")
              }
            </div>`
          : html`<div class="mt-2 text-sm leading-snug text-white/90">
              <div>${info.about}</div>
              <ul class="mt-1 list-disc pl-5">
                ${info.perks.map(
                  (p) => html`<li><b>${p.title}:</b> ${p.text}</li>`,
                )}
              </ul>
              <div class="mt-1 text-amber-200">
                <b>${translateText("zilka.ultimate")}:</b> ${info.ultimate}
              </div>
              <div class="text-white/60">
                ${translateText("zilka.unlock", { condition: info.unlock })}
              </div>
              ${
                inLobby && mine !== open
                  ? html`<button
                      type="button"
                      class="mt-2 rounded-md bg-amber-500 px-3 py-1 text-sm font-bold text-black hover:bg-amber-400"
                      @click=${() => this.send({ commander: open })}
                    >
                      ${translateText("zilka.choose", { name: info.name })}
                    </button>`
                  : nothing
              }
            </div>`
      }
    </div>`;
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
          <option value="" ?selected=${slot === null}>
            ${translateText("tsp_zilka.map")}
          </option>
          <option value="0" ?selected=${slot === ZILKA_RANDOM_SLOT}>
            ${translateText("tsp_zilka.random")}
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
                      ? translateText("tsp_zilka.other_team")
                      : ""
                }
              </option>`,
          )}
        </select>
        ${
          slot !== null && slot > 0 && !this.onSide(this.myClientID, slot)
            ? html`<div class="mt-0.5 text-[10px] text-red-300">
                ${translateText("tsp_zilka.wrong_side")}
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
      >${slot === null ? translateText("tsp_zilka.map") : translateText("tsp_zilka.random")}</span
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
                  ? translateText("tsp_zilka.point_free", { n: s.n })
                  : translateText("tsp_zilka.point_other", { n: s.n })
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
    if (this.gameMap === null || (!this.withPoints && !this.withCommanders)) {
      return nothing;
    }
    const rows = this.players();
    return html`<div
      class="rounded-xl border border-amber-400/30 bg-slate-900/60 p-3 text-white"
    >
      <div class="mb-1 flex items-baseline justify-between gap-2">
        <div class="text-sm font-bold uppercase tracking-wider text-amber-300">
          ${
            !this.withPoints
              ? translateText("tsp_modes.commanders")
              : this.withCommanders
                ? translateText("tsp_zilka.commanders_points")
                : translateText("tsp_zilka.points")
          }
        </div>
        <div class="text-[11px] text-white/50">
          ${translateText("tsp_zilka.created")}
        </div>
      </div>
      <div class="mb-2 text-xs text-white/70">
        ${
          !this.withPoints
            ? translateText("tsp_zilka.pick_only")
            : html`${
                this.withCommanders
                  ? translateText("tsp_zilka.set_row")
                  : translateText("tsp_zilka.set_point")
              }
              ${translateText("tsp_zilka.points_help")}`
        }
        ${this.withCommanders ? translateText("tsp_zilka.can_change") : nothing}
      </div>
      ${this.withCommanders ? this.renderCommanderInfo() : nothing}
      <div class="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div class="overflow-x-auto">
          <table class="w-full border-separate border-spacing-y-1 text-sm">
            <thead>
              <tr
                class="text-left text-[10px] uppercase tracking-widest text-white/50"
              >
                <th class="px-2">${translateText("tsp_zilka.player")}</th>
                ${
                  this.withCommanders
                    ? html`<th class="px-2">
                        ${translateText("tsp_zilka.commander")}
                      </th>`
                    : nothing
                }
                ${this.withPoints ? html`<th class="px-2">${translateText("tsp_zilka.start")}</th>` : nothing}
                ${this.teams ? html`<th class="px-2">${translateText("tsp_zilka.team")}</th>` : nothing}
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
                            >${translateText("tsp_zilka.you")}</span
                          >`
                        : nothing
                    }
                  </td>
                  ${
                    this.withCommanders
                      ? html`<td class="px-2 py-1">
                          ${this.renderCommander(
                            this.commanderOf(c.clientID),
                            mine,
                          )}
                        </td>`
                      : nothing
                  }
                  ${
                    this.withPoints
                      ? html`<td
                          class="${this.teams ? "" : "rounded-r-md"} px-2 py-1"
                        >
                          ${this.renderSlot(this.slotOf(c.clientID), mine)}
                        </td>`
                      : nothing
                  }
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
        ${this.withPoints ? this.renderMap() : nothing}
      </div>
      ${
        this.error
          ? html`<div class="mt-1 text-xs text-red-300">${this.error}</div>`
          : nothing
      }
    </div>`;
  }
}
