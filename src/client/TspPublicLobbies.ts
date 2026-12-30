// TeamStats.Pro: public lobbies on the home page (Bembe 2026-11-16). A host flips "Public game" in
// the lobby (HostLobbyModal.ts); teamstats/front.cjs keeps the list (/api/tsp/public-lobbies) and
// drops a lobby once it starts or closes. Anyone can join, guests too. Polled every 8 seconds while
// the home page is visible.
import { isTspMap, tspMapName } from "@openfront/engine-api/game/TspMaps";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { publishedScenarioName } from "./scenario/ScenarioName";
import { loadTspMaps } from "./TspMapsClient";
import { translateText } from "./Utils";

interface PublicLobby {
  gameID: string;
  host: string;
  avatar: string;
  map: string;
  /** Gallery id of the scenario it is played on. */
  scenario?: string | null;
  mode: string;
  teams: string | null;
  fog: boolean;
  players: number;
  maxPlayers: number | null;
  since: number;
}

const nice = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2");
const mapLabel = (map: string) => (isTspMap(map) ? tspMapName(map) : nice(map));

@customElement("tsp-public-lobbies")
export class TspPublicLobbies extends LitElement {
  /** Only the rows, for a window with its own heading (Join Lobby). */
  @property({ type: Boolean }) bare = false;
  @state() private lobbies: PublicLobby[] = [];
  @state() private loaded = false;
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
    }, 8000);
  }
  disconnectedCallback() {
    clearInterval(this.timer);
    super.disconnectedCallback();
  }
  private async load() {
    try {
      const r = await fetch("/api/tsp/public-lobbies");
      if (!r.ok) return;
      await loadTspMaps(); // the names of the gallery maps
      const d = (await r.json()) as { lobbies?: PublicLobby[] };
      this.lobbies = d.lobbies ?? [];
    } catch {
      // keep the last list
    } finally {
      this.loaded = true;
    }
  }

  // A scenario's map is just "Custom"
  private placeLabel(l: PublicLobby): string {
    if (!l.scenario) return mapLabel(l.map);
    return (
      publishedScenarioName(l.scenario, () => this.requestUpdate()) ??
      translateText("scenario_picker.lobby_label")
    );
  }

  render() {
    if (!this.loaded) return nothing;
    return html`<section
      style=${
        this.bare
          ? ""
          : "margin-top:14px;border:1px solid rgba(110,168,255,.22);border-radius:16px;background:rgba(10,14,22,.72);padding:14px 16px"
      }
    >
      <div
        ?hidden=${this.bare}
        style="${this.bare ? "display:none" : "display:flex"};align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px"
      >
        <span
          style="font:800 12px Inter,system-ui,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#8f9bab"
          >${translateText("tsp_home.public_lobbies")}</span
        >
        <span style="font-size:12px;color:#8f9bab"
          >${
            this.lobbies.length
              ? translateText("tsp_home.n_open", { n: this.lobbies.length })
              : translateText("tsp_home.host_one")
          }</span
        >
      </div>
      ${
        this.lobbies.length === 0
          ? html`<div style="color:#8f9bab;font-size:13px;padding:6px 0">
              ${translateText("tsp_home.no_lobbies")}
            </div>`
          : this.lobbies.map(
              (l) =>
                html`<div
                  style="display:flex;align-items:center;gap:10px;padding:9px 0;border-top:1px solid rgba(255,255,255,.06)"
                >
                  ${
                    l.avatar
                      ? html`<img
                          src=${l.avatar}
                          alt=""
                          referrerpolicy="no-referrer"
                          style="width:30px;height:30px;border-radius:50%;flex:none"
                        />`
                      : html`<span
                          style="width:30px;height:30px;border-radius:50%;flex:none;background:#1a2230"
                        ></span>`
                  }
                  <div style="flex:1;min-width:0">
                    <div
                      style="font-weight:800;font-size:14px;color:#edf2f7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                    >
                      ${this.placeLabel(l) || translateText("tsp_home.lobby")}
                      <span style="color:#8f9bab;font-weight:600"
                        >·
                        ${nice(l.mode)}${l.teams ? ` (${l.teams})` : ""}${
                          l.fog ? ` · ${translateText("tsp_modes.fog")}` : ""
                        }</span
                      >
                    </div>
                    <div style="font-size:12px;color:#8f9bab">
                      Host ${l.host} ·
                      ${translateText("tsp_clans.players_in", { n: l.players + (l.maxPlayers ? "/" + l.maxPlayers : "") })}
                    </div>
                  </div>
                  <a
                    href=${"/game/" + l.gameID}
                    style="padding:8px 16px;border-radius:10px;background:#3d7dff;color:#fff;font-weight:800;text-decoration:none;flex:none"
                    >${translateText("tsp_common.join")}</a
                  >
                </div>`,
            )
      }
    </section>`;
  }
}
