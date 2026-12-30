// TeamStats.Pro: our bot (Bembe 2026-12-28), 1v1 against it and how fast it is in speedruns. teamstats/trainer.cjs
// answers here; only players with the permission TRAINER on teamstats.pro see any of it.
//   <tsp-trainer>          the BOT window on the home page, 1v1 or Speedrun; with .full both and also the player's
//                          games (replay, comment) and, for an admin, everybody's games and the report
//   <tsp-trainer-comment>  "What did the bot do wrong?" for one game, here and on the end screen
import { GameMapType } from "@openfront/engine-api/game/Maps.gen";
import { assetUrl } from "@openfront/shared/AssetUrls";
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { tspMe } from "./TspProfile";
import "./TspTrainerStats";
import { serverText } from "./utilities/ServerText";
import { dateLocale, translateText } from "./Utils";

interface TrainerGame {
  gameID: string;
  player: string;
  map: string;
  compact: boolean;
  bot: string;
  end: number;
  duration: number;
  result: "win" | "loss" | "left";
  comment?: string;
  mine: boolean;
  replay: boolean;
}

/** The bot's recorded speedruns, all of the version named here. */
interface BotSpeedruns {
  map: string;
  version: string;
  made: string;
  runs: number;
  average: number;
  best: number;
  replay: string;
}

export interface TrainerInfo {
  trainer: boolean;
  admin?: boolean;
  bot?: string;
  maps?: string[];
  speedruns?: BotSpeedruns | null;
  games?: TrainerGame[];
  all?: number;
  fresh?: number;
}

const PATH = "/api/tsp/trainer";
// the bot's best speedrun in the Replay Player of the site (teamstats/speedrun-replay.cjs)
const REPLAY_PLAYER = "https://teamstats.pro/replay-player.html?play=1&bot=";
const CHOICE_KEY = "tsp.trainer.choice";
const MAX_COMMENT = 3000;
const PAGE = 20;

async function api<T>(path: string, body?: object): Promise<T> {
  let r: Response;
  try {
    r = await fetch(PATH + path, {
      credentials: "same-origin",
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new Error(translateText("tsp_clans.no_connection"));
  }
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok)
    throw new Error(
      d.error ? serverText(d.error) : translateText("tsp_clans.no_answer"),
    );
  return d;
}

/** What this player may see of the training; nothing for guests and on any error. */
export async function trainerInfo(): Promise<TrainerInfo> {
  try {
    if (!(await tspMe()).loggedIn) return { trainer: false };
    return await api<TrainerInfo>("");
  } catch {
    return { trainer: false };
  }
}

const picture = (map: string) => {
  const key = Object.entries(GameMapType).find(([, v]) => v === map)?.[0];
  return assetUrl(`maps/${(key ?? map).toLowerCase()}/thumbnail.webp`);
};
const clock = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
/** 4:42.8, as on Speedruns Solo */
const runClock = (sec: number) => {
  const tenths = Math.round(sec * 10);
  const s = Math.floor(tenths / 10) % 60;
  return `${Math.floor(tenths / 600)}:${String(s).padStart(2, "0")}.${tenths % 10}`;
};

const STYLE = `
.tst{color:#edf2f7;font:400 15px/1.45 "Inter",sans-serif}
.tst h2{margin:0 0 6px;font:700 26px/1.1 "Rajdhani",sans-serif}
.tst-bot{display:flex;align-items:baseline;gap:12px;margin-bottom:14px}
.tst-bot h2{margin:0;font-size:58px;line-height:.85;letter-spacing:.04em;color:#fff}
.tst-bot span{color:#57e6ff;font:700 16px/1 "Inter",sans-serif}
.tst-tabs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}
.tst-tabs button{padding:11px 14px;border:0;border-bottom:3px solid #2b3852;background:none;color:#b9c4d6;font:700 17px/1.2 "Inter",sans-serif;cursor:pointer}
.tst-tabs button:hover{color:#fff}
.tst-tabs button[aria-selected="true"]{border-color:#57e6ff;color:#fff}
.tst-run{position:relative;margin:14px 0 12px;overflow:hidden;border-radius:6px;background:#141d30}
.tst-run img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.32}
.tst-run dl{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:14px 18px;margin:0;padding:18px 16px}
.tst-run dl>div:first-child{grid-column:1/-1}
.tst-run dt{color:#d5deeb;font-size:14px}
.tst-run dd{margin:2px 0 0;color:#fff;font:700 28px/1.05 "Rajdhani",sans-serif;font-variant-numeric:tabular-nums}
.tst-run dl>div:first-child dd{font-size:60px;line-height:.95}
a.tst-go{display:block;box-sizing:border-box;text-align:center;text-decoration:none}
.tst-gap{height:30px}
.tst p{margin:0;color:#b9c4d6}
.tst-maps{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:14px 0 10px}
.tst.full .tst-maps{grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
.tst-map{position:relative;height:84px;padding:0;overflow:hidden;border:2px solid #1f2a3e;border-radius:6px;background:#141d30;cursor:pointer}
.tst-map img{display:block;width:100%;height:100%;object-fit:cover;opacity:.6}
.tst-map span{position:absolute;left:0;right:0;bottom:0;padding:14px 8px 5px;background:linear-gradient(transparent,rgba(5,8,16,.92));color:#fff;font:700 14px/1.2 "Inter",sans-serif;text-align:left}
.tst-map:hover img,.tst-map[aria-pressed="true"] img{opacity:1}
.tst-map[aria-pressed="true"]{border-color:#57e6ff}
.tst-size{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
.tst-size button,.tst-btn{padding:10px 14px;border:1px solid #2b3852;border-radius:4px;background:#141d30;color:#cfd8e6;font:700 14px/1.2 "Inter",sans-serif;text-decoration:none;cursor:pointer}
.tst-size button[aria-pressed="true"]{border-color:#57e6ff;color:#fff;background:#12303c}
.tst-size small{display:block;margin-top:3px;font-weight:400;font-size:12px;color:#b9c4d6}
.tst-btn:hover{color:#fff;border-color:#57e6ff}
.tst-go{width:100%;padding:15px;border:0;border-radius:4px;background:#57e6ff;color:#05222a;font:700 16px/1 "Inter",sans-serif;cursor:pointer}
.tst-go:hover{background:#8cefff}
.tst :is(button,a,textarea):focus-visible{outline:2px solid #57e6ff;outline-offset:2px}
.tst button:disabled{opacity:.6;cursor:default}
.tst-more{display:block;width:100%;margin-top:8px}
.tst-err{margin-top:8px!important;color:#ffb4a8!important}
.tst.full .tst-box{max-width:760px}
.tst h3{margin:26px 0 6px;font:700 21px/1.1 "Rajdhani",sans-serif}
.tst-report{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.tst-game{padding:12px 0;border-top:1px solid #1f2a3e}
.tst-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
.tst-row b{font-size:15px}
.tst-row .tst-btn{padding:7px 12px;margin-left:auto}
.tst-row .old{margin-left:auto}
.tst-row span{color:#b9c4d6;font-size:13px}
.tst-row .win{color:#7ee2a8;font-weight:700}.tst-row .loss{color:#ffb4a8;font-weight:700}
.tst-said{margin-top:6px!important;white-space:pre-wrap;overflow-wrap:anywhere;color:#edf2f7!important}
.tst-c{display:block}
.tst-c label{display:block;margin-bottom:6px;font:700 15px/1.3 "Inter",sans-serif;color:#fff}
.tst-c textarea{display:block;width:100%;min-height:76px;padding:9px 11px;resize:vertical;border:1px solid #2b3852;border-radius:4px;background:#0a101d;color:#edf2f7;font:400 14px/1.45 "Inter",sans-serif;user-select:text}
.tst-c textarea::placeholder{color:#8f9bb0}
.tst-c div{display:flex;align-items:center;gap:12px;margin-top:8px;color:#b9c4d6;font-size:13px}
`;

@customElement("tsp-trainer-comment")
export class TspTrainerComment extends LitElement {
  @property() gameID = "";
  @property() text = "";
  @state() private busy = false;
  @state() private saved = false;
  @state() private error = "";

  createRenderRoot() {
    return this;
  }

  private async send() {
    this.busy = true;
    this.error = "";
    try {
      const text = this.text;
      await api("/comment", { gameID: this.gameID, text });
      this.saved = true;
      this.dispatchEvent(
        new CustomEvent("trainer-comment", { detail: text.trim() }),
      );
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.busy = false;
    }
  }

  render() {
    const id = `tst-c-${this.gameID}`;
    return html`<style>
        ${STYLE}
      </style>
      <div class="tst tst-c">
        <label for=${id}>${translateText("tsp_trainer.comment_label")}</label>
        <textarea
          id=${id}
          maxlength=${MAX_COMMENT}
          placeholder=${translateText("tsp_trainer.comment_hint")}
          .value=${this.text}
          @input=${(e: Event) => {
            this.text = (e.target as HTMLTextAreaElement).value;
            this.saved = false;
          }}
        ></textarea>
        <div role="status">
          <button
            type="button"
            class="tst-btn"
            ?disabled=${this.busy}
            @click=${() => void this.send()}
          >
            ${translateText("tsp_trainer.comment_send")}
          </button>
          ${
            this.error
              ? html`<span class="tst-err">${this.error}</span>`
              : this.saved
                ? translateText("tsp_trainer.comment_saved")
                : nothing
          }
        </div>
      </div>`;
  }
}

@customElement("tsp-trainer")
export class TspTrainer extends LitElement {
  /** With the games and the report, not only the start of a new one. */
  @property({ type: Boolean }) full = false;
  @property({ attribute: false }) info: TrainerInfo = { trainer: false };
  @property({ attribute: false }) onMore: () => void = () => {};
  @state() private tab: "duel" | "speedrun" = "duel";
  @state() private map = "Australia";
  @state() private compact = false;
  @state() private busy = false;
  @state() private error = "";
  @state() private writing = "";
  @state() private stats = "";
  @state() private shown = PAGE;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    try {
      const c = JSON.parse(localStorage.getItem(CHOICE_KEY) ?? "{}");
      if (typeof c.map === "string") this.map = c.map;
      this.compact = c.compact === true;
    } catch {
      // the first map
    }
    if (this.full) void this.reload();
  }

  private async reload() {
    const info = await trainerInfo();
    if (info.trainer) this.info = info;
  }

  private async play() {
    this.busy = true;
    this.error = "";
    const choice = { map: this.map, compact: this.compact };
    try {
      localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
    } catch {
      // not remembered
    }
    try {
      const { gameID } = await api<{ gameID: string }>("/start", choice);
      // the lobby starts by itself once this player is in
      window.location.assign("/game/" + gameID);
    } catch (e) {
      this.error = (e as Error).message;
      this.busy = false;
    }
  }

  private start() {
    const maps = this.info.maps ?? [];
    const map = maps.includes(this.map) ? this.map : maps[0];
    if (map !== this.map && map !== undefined) this.map = map;
    const size = (compact: boolean, name: string, text: string) =>
      html`<button
        type="button"
        aria-pressed=${this.compact === compact ? "true" : "false"}
        @click=${() => (this.compact = compact)}
      >
        ${translateText(name)}<small>${translateText(text)}</small>
      </button>`;
    return html`<div class="tst-box">
      ${this.full ? html`<h3>${translateText("tsp_trainer.title")}</h3>` : nothing}
      <p>${translateText("tsp_trainer.desc")}</p>
      <div class="tst-maps" role="group">
        ${maps.map(
          (m) =>
            html`<button
              type="button"
              class="tst-map"
              aria-pressed=${m === map ? "true" : "false"}
              @click=${() => (this.map = m)}
            >
              <img src=${picture(m)} alt="" draggable="false" />
              <span>${m}</span>
            </button>`,
        )}
      </div>
      <div class="tst-size" role="group">
        ${size(false, "tsp_trainer.normal", "tsp_trainer.normal_desc")}
        ${size(true, "tsp_trainer.compact", "tsp_trainer.compact_desc")}
      </div>
      <button
        type="button"
        class="tst-go"
        ?disabled=${this.busy}
        @click=${() => void this.play()}
      >
        ${translateText(this.busy ? "tsp_common.loading" : "tsp_trainer.play")}
      </button>
      ${
        this.error
          ? html`<p class="tst-err" role="alert">${this.error}</p>`
          : nothing
      }
    </div>`;
  }

  /** BOT, which version, and what it plays. */
  private head() {
    const tab = (name: "duel" | "speedrun", text: string) =>
      html`<button
        type="button"
        role="tab"
        aria-selected=${this.tab === name ? "true" : "false"}
        @click=${() => (this.tab = name)}
      >
        ${translateText(text)}
      </button>`;
    return html`<div class="tst-bot">
        <h2>${translateText("tsp_trainer.menu")}</h2>
        ${
          this.info.bot
            ? html`<span
                >${translateText("tsp_trainer.bot_version", {
                  v: this.info.bot,
                })}</span
              >`
            : nothing
        }
      </div>
      ${
        this.full
          ? nothing
          : html`<div class="tst-tabs" role="tablist">
              ${tab("duel", "tsp_trainer.tab_duel")}
              ${tab("speedrun", "tsp_trainer.tab_speedrun")}
            </div>`
      }`;
  }

  private speedruns() {
    const r = this.info.speedruns;
    const fact = (name: string, value: string | number) =>
      html`<div>
        <dt>${translateText(name)}</dt>
        <dd>${value}</dd>
      </div>`;
    return html`<div class="tst-box">
      ${
        this.full
          ? html`<h3>${translateText("tsp_trainer.speedrun_title")}</h3>`
          : nothing
      }
      <p>${translateText("tsp_trainer.speedrun_desc")}</p>
      ${
        r
          ? html`<div class="tst-run">
                <img src=${picture(r.map)} alt="" draggable="false" />
                <dl>
                  ${fact("tsp_trainer.best_time", runClock(r.best))}
                  ${fact("tsp_trainer.average_time", runClock(r.average))}
                  ${fact("tsp_trainer.runs", r.runs)}
                </dl>
              </div>
              <a
                class="tst-go"
                href=${REPLAY_PLAYER + encodeURIComponent(r.replay)}
                target="_blank"
                rel="noopener"
                >${translateText("tsp_trainer.watch_best")}</a
              >`
          : html`<p style="margin-top:14px">
              ${translateText("tsp_trainer.no_runs")}
            </p>`
      }
    </div>`;
  }

  private report() {
    const link = (what: string, text: string, n: number) =>
      html`<a
        class="tst-btn"
        href=${`${PATH}/report?what=${what}`}
        download
        @click=${() => setTimeout(() => void this.reload(), 3000)}
        >${translateText(text, { n })}</a
      >`;
    return html`<h3>${translateText("tsp_trainer.report")}</h3>
      <p>${translateText("tsp_trainer.report_desc")}</p>
      <div class="tst-report">
        ${link("new", "tsp_trainer.report_new", this.info.fresh ?? 0)}
        ${link("all", "tsp_trainer.report_all", this.info.all ?? 0)}
      </div>`;
  }

  private game(g: TrainerGame) {
    return html`<div class="tst-game">
      <div class="tst-row">
        <b>${g.map}${g.compact ? " Compact" : ""}</b>
        <span class=${g.result}
          >${translateText(`tsp_trainer.${g.result}`)}</span
        >
        <span>
          ${this.info.admin ? g.player + " · " : ""}${clock(g.duration)} ·
          ${new Date(g.end).toLocaleString(dateLocale(), {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
          · ${translateText("tsp_trainer.version", { v: g.bot })}
        </span>
        ${
          g.replay
            ? html`<a class="tst-btn" href=${"/game/" + g.gameID + "?replay"}
                >${translateText("tsp_home.watch")}</a
              >`
            : html`<span
                class="old"
                title=${translateText("tsp_home.old_version_title")}
                >${translateText("tsp_home.old_version")}</span
              >`
        }
        <button
          type="button"
          class="tst-btn"
          style="margin-left:0"
          aria-expanded=${this.stats === g.gameID ? "true" : "false"}
          @click=${() => (this.stats = this.stats === g.gameID ? "" : g.gameID)}
        >
          ${translateText(
            this.stats === g.gameID
              ? "tsp_trainer.stats_hide"
              : "tsp_trainer.stats_button",
          )}
        </button>
        ${
          g.mine && this.writing !== g.gameID
            ? html`<button
                type="button"
                class="tst-btn"
                style="margin-left:0"
                @click=${() => (this.writing = g.gameID)}
              >
                ${translateText(
                  g.comment ? "tsp_trainer.edit" : "tsp_trainer.write",
                )}
              </button>`
            : nothing
        }
      </div>
      ${
        this.writing === g.gameID
          ? html`<tsp-trainer-comment
              style="display:block;margin-top:10px"
              .gameID=${g.gameID}
              .text=${g.comment ?? ""}
              @trainer-comment=${(e: CustomEvent<string>) => {
                g.comment = e.detail;
                this.writing = "";
              }}
            ></tsp-trainer-comment>`
          : g.comment
            ? html`<p class="tst-said">${g.comment}</p>`
            : nothing
      }
      ${
        this.stats === g.gameID
          ? html`<tsp-trainer-stats
              style="display:block"
              .gameID=${g.gameID}
              .player=${g.mine ? "" : g.player}
            ></tsp-trainer-stats>`
          : nothing
      }
    </div>`;
  }

  render() {
    const games = this.info.games ?? [];
    return html`<style>
        ${STYLE}
      </style>
      <div class="tst ${this.full ? "full" : ""}">
        ${this.head()}
        ${
          this.full
            ? html`${this.start()}
                <div class="tst-gap"></div>
                ${this.speedruns()}`
            : this.tab === "duel"
              ? this.start()
              : this.speedruns()
        }
        ${
          this.full
            ? html`${this.info.admin ? this.report() : nothing}
                ${
                  games.some((g) => g.mine)
                    ? html`<h3>${translateText("tsp_trainer.stats_title")}</h3>
                        <tsp-trainer-stats
                          style="display:block;max-width:760px"
                        ></tsp-trainer-stats>`
                    : nothing
                }
                <h3>
                  ${translateText(
                    this.info.admin
                      ? "tsp_trainer.all_games"
                      : "tsp_trainer.my_games",
                  )}
                </h3>
                ${
                  games.length === 0
                    ? html`<p>${translateText("tsp_trainer.no_games")}</p>`
                    : games.slice(0, this.shown).map((g) => this.game(g))
                }
                ${
                  games.length > this.shown
                    ? html`<button
                        type="button"
                        class="tst-btn tst-more"
                        @click=${() => (this.shown += PAGE)}
                      >
                        ${translateText("tsp_common.show_more")}
                      </button>`
                    : nothing
                }`
            : html`<button
                type="button"
                class="tst-btn tst-more"
                @click=${this.onMore}
              >
                ${translateText("tsp_trainer.games_and_comments")}
              </button>`
        }
      </div>`;
  }
}
