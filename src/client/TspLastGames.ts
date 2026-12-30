// TeamStats.Pro: "Last games" on the home page (Bembe 2026-11-18). teamstats/front.cjs keeps every
// finished game on disk (/api/tsp/last-games, /api/tsp/game/<id>); "Watch replay" opens /game/<id>,
// which replays the archived game in this client (JoinLobbyModal.checkArchivedGame). A replay plays
// only on the build it was recorded on, so older games after an update show no button.
import { isTspMap, tspMapName } from "@openfront/engine-api/game/TspMaps";
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { publishedScenarioName } from "./scenario/ScenarioName";
import { loadTspMaps } from "./TspMapsClient";
import { dateLocale, translateText } from "./Utils";

interface LastGame {
  gameID: string;
  map: string;
  /** Gallery id of the scenario it is played on. */
  scenario?: string | null;
  mode: string;
  teams: string | null;
  fog: boolean;
  start: number;
  end: number;
  duration: number;
  winnerTeam: string | null;
  winners: string[];
  players: string[];
  replay: boolean;
}

const nice = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2");
const mapLabel = (map: string) => (isTspMap(map) ? tspMapName(map) : nice(map));
const PAGE = 10;

function ago(t: number): string {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return translateText("tsp_home.just_now");
  if (s < 3600)
    return translateText("tsp_home.min_ago", { n: Math.floor(s / 60) });
  if (s < 86400)
    return translateText("tsp_home.h_ago", { n: Math.floor(s / 3600) });
  return new Date(t).toLocaleDateString(dateLocale());
}
function length(sec: number): string {
  const m = Math.floor(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m + " min";
}

@customElement("tsp-last-games")
export class TspLastGames extends LitElement {
  @state() private games: LastGame[] = [];
  @state() private loaded = false;
  @state() private shown = PAGE;
  private timer: ReturnType<typeof setInterval> | undefined;

  createRenderRoot() {
    return this;
  }
  connectedCallback() {
    super.connectedCallback();
    void this.load();
    this.timer = setInterval(() => {
      if (document.visibilityState === "visible" && this.offsetParent !== null)
        void this.load();
    }, 60000);
  }
  disconnectedCallback() {
    clearInterval(this.timer);
    super.disconnectedCallback();
  }
  private async load() {
    try {
      const r = await fetch("/api/tsp/last-games?limit=50");
      if (!r.ok) return;
      await loadTspMaps(); // the names of the gallery maps
      const d = (await r.json()) as { games?: LastGame[] };
      this.games = d.games ?? [];
    } catch {
      // keep the last list
    } finally {
      this.loaded = true;
    }
  }

  private winnerText(g: LastGame): string {
    if (g.winnerTeam)
      return translateText("tsp_home.won", {
        name:
          g.winnerTeam + (g.winners.length ? ` (${g.winners.join(", ")})` : ""),
      });
    if (g.winners.length)
      return translateText("tsp_home.won", { name: g.winners.join(", ") });
    return translateText("tsp_home.no_winner");
  }

  // A scenario's map is just "Custom"
  private placeLabel(g: LastGame): string {
    if (!g.scenario) return mapLabel(g.map);
    return (
      publishedScenarioName(g.scenario, () => this.requestUpdate()) ??
      translateText("scenario_picker.lobby_label")
    );
  }

  render() {
    if (!this.loaded) return nothing;
    const list = this.games.slice(0, this.shown);
    return html`<section
      style="margin-top:14px;border:1px solid rgba(110,168,255,.22);border-radius:16px;background:rgba(10,14,22,.72);padding:14px 16px"
    >
      <div
        style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px"
      >
        <span
          style="font:800 12px Inter,system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#8f9bab"
          >${translateText("tsp_home.last_games")}</span
        >
        <span style="font-size:12px;color:#8f9bab"
          >${this.games.length ? translateText("tsp_home.replays_work") : ""}</span
        >
      </div>
      ${
        list.length === 0
          ? html`<div style="color:#8f9bab;font-size:13px;padding:6px 0">
              ${translateText("tsp_home.no_games")}
            </div>`
          : list.map(
              (g) =>
                html`<div
                  style="display:flex;align-items:center;gap:10px;padding:9px 0;border-top:1px solid rgba(255,255,255,.06)"
                >
                  <div style="flex:1;min-width:0">
                    <div
                      style="font-weight:800;font-size:14px;color:#edf2f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                    >
                      ${this.placeLabel(g) || translateText("tsp_home.game")}
                      <span style="color:#8f9bab;font-weight:600"
                        >·
                        ${nice(g.mode)}${
                          g.teams && /team/i.test(g.mode) ? ` (${g.teams})` : ""
                        }${g.fog ? ` · ${translateText("tsp_modes.fog")}` : ""}</span
                      >
                    </div>
                    <div
                      style="font-size:12px;color:#57e6ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                    >
                      🏆 ${this.winnerText(g)}
                    </div>
                    <div
                      style="font-size:12px;color:#8f9bab;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                      title=${g.players.join(", ")}
                    >
                      ${ago(g.end)} · ${length(g.duration)} ·
                      ${translateText("tsp_home.n_players", { n: g.players.length })}:
                      ${g.players.slice(0, 8).join(", ")}${
                        g.players.length > 8 ? ", …" : ""
                      }
                    </div>
                  </div>
                  ${
                    g.replay
                      ? html`<a
                          href=${"/game/" + g.gameID + "?replay"}
                          style="padding:8px 14px;border-radius:10px;background:#3d7dff;color:#fff;font-weight:800;text-decoration:none;flex:none"
                          >${translateText("tsp_home.watch")}</a
                        >`
                      : html`<span
                          style="font-size:12px;color:#8f9bab;flex:none;max-width:110px;text-align:right"
                          title=${translateText("tsp_home.old_version_title")}
                          >${translateText("tsp_home.old_version")}</span
                        >`
                  }
                </div>`,
            )
      }
      ${
        this.games.length > this.shown
          ? html`<button
              type="button"
              @click=${() => (this.shown += PAGE)}
              style="margin-top:8px;width:100%;padding:9px;border-radius:10px;border:1px solid rgba(110,168,255,.25);background:transparent;color:#6ea8ff;font-weight:700;cursor:pointer"
            >
              ${translateText("tsp_common.show_more")}
            </button>`
          : nothing
      }
    </section>`;
  }
}
