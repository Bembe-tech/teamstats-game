// TeamStats.Pro: the player's panel against our bot, over the whole screen (Bembe 2026-12-30): skill rating, statistics,
// own replays, the ranking of players and the bot's speedrun. Opened by BOT in the home menu (TspHomeMenu.ts), only for
// the permission TRAINER. teamstats/trainer-stats.cjs counts everything here, from the matches played since it exists.
// An admin can open the page of any player as that player sees it, to read only (Bembe 2027-01-01): `of`. The server
// gives it to nobody else. Everybody's matches in one list are in the admin panel of teamstats.pro.
import { renderNumber, renderTroops } from "@openfront/engine-lib/Format";
import { html, LitElement, nothing, svg, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import {
  api,
  clock,
  picture,
  STYLE as TRAINER_STYLE,
  trainerInfo,
  type TrainerGame,
  type TrainerInfo,
} from "./TspTrainer";
import {
  BOT,
  hover,
  ME,
  niceStep,
  paint,
  pointBars,
  STYLE as STATS_STYLE,
  type MatchStats,
  type Points,
  type Side,
} from "./TspTrainerStats";
import { dateLocale, translateText } from "./Utils";

type Tier =
  | "iron"
  | "bronze"
  | "silver"
  | "gold"
  | "platinum"
  | "diamond"
  | "master"
  | "grandmaster";
type Result = "win" | "loss" | "left";
interface RatedMatch {
  gameID: string;
  end: number;
  result: Result;
  map: string;
  compact: boolean;
  /** of 100, for this match alone */
  points: number;
  /** added to them for the bot version and the map */
  shift: number;
  rating: number;
  change: number | null;
}
interface Group {
  map: string;
  compact: boolean;
  bot: string;
  games: number;
  wins: number;
  losses: number;
  fastest: number | null;
}
interface RankedPlayer {
  player: string;
  rating: number;
  tier: Tier;
  games: number;
  wins: number;
  losses: number;
  fastest: number | null;
  form: Result[];
  last: number;
  me: boolean;
  /** Only for an admin. */
  user?: string;
}
type Best = { gameID: string; value: number } | null;
interface Profile {
  since: number;
  /** The oldest bot version that counts. */
  firstBot: string;
  rating: {
    now: number;
    best: number;
    parts: Points | null;
    placement: number;
    of: number;
    tier: Tier;
    from: number;
    next: Tier | null;
    to: number | null;
    place: number | null;
    history: RatedMatch[];
  };
  games: number;
  wins: number;
  losses: number;
  left: number;
  streak: number;
  bestStreak: number;
  time: number;
  waiting: number;
  maps: Group[];
  bots: Group[];
  records: { win: Best; land: Best; killed: Best; gold: Best };
  advice: { of: number; tips: { k: string; n: number; of: number }[] };
  measured: number;
  average: MatchStats | null;
  won: Side | null;
  lost: Side | null;
  ranking: RankedPlayer[];
}

const TABS = [
  "overview",
  "stats",
  "replays",
  "ranking",
  "duo",
  "speedrun",
] as const;
type Tab = (typeof TABS)[number];
const FILTERS = ["all", "win", "lost"] as const;
const TIER_COLOR: Record<Tier, string> = {
  iron: "#a4afbf",
  bronze: "#d8935f",
  silver: "#d3dcea",
  gold: "#f6cf6b",
  platinum: "#6fe0c8",
  diamond: "#7cc4ff",
  master: "#c79bff",
  grandmaster: "#ff8494",
};
// where the tiers start, as in trainer-stats.cjs
const TIER_LINES: [Tier, number][] = [
  ["bronze", 30],
  ["silver", 40],
  ["gold", 50],
  ["platinum", 60],
  ["diamond", 70],
  ["master", 80],
  ["grandmaster", 90],
];
// the parts of the points, as in trainer-score.cjs
const MAX_POINTS: Points = { land: 40, pace: 25, fight: 20, result: 15 };
const WIN = "#46d07d";
const LOSS = "#ff7b6b";
const PAGE = 20;
const POLL_MS = 5000;
const ADMIN_PANEL = "https://teamstats.pro/admin.html#gucio";

const text = (key: string, v?: Record<string, string | number>) =>
  translateText(`tsp_bot.${key}`, v);
const stat = (key: string) => translateText(`tsp_trainer.stats_${key}`);
const percent = (part: number, all: number) =>
  all > 0 ? Math.round((100 * part) / all) : 0;
const mapName = (g: { map: string; compact: boolean }) =>
  g.map + (g.compact ? " Compact" : "");
const when = (ms: number) =>
  new Date(ms).toLocaleString(dateLocale(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
const signed = (n: number) => (n > 0 ? `+${n}` : String(n).replace("-", "−"));

const STYLE = `
.tsb{position:fixed;inset:0;z-index:45;display:flex;flex-direction:column;background:rgba(6,9,17,.93);color:#edf2f7;font:400 15px/1.45 "Inter",sans-serif}
.tsb *{box-sizing:border-box}
.tsb p{margin:0}
.tsb-top{flex:none;display:flex;align-items:center;gap:28px;padding:max(14px,env(safe-area-inset-top)) 40px 0;border-bottom:1px solid #1f2a3e;background:#0b101c}
.tsb-back{flex:none;margin-bottom:12px;padding:10px 16px;border:1px solid #2b3852;border-radius:4px;background:#141d30;color:#fff;font:700 14px/1.2 "Inter",sans-serif;cursor:pointer}
.tsb-back:hover{border-color:#57e6ff}
.tsb-name{display:flex;align-items:baseline;gap:10px;margin:0 0 10px;color:#fff;font:700 40px/1 "Rajdhani",sans-serif;letter-spacing:.04em}
.tsb-name small{color:#57e6ff;font:700 14px/1 "Inter",sans-serif;letter-spacing:0}
.tsb-tabs{display:flex;align-self:stretch;align-items:flex-end;gap:4px;min-width:0;overflow-x:auto;scrollbar-width:none}
.tsb-tabs button{flex:none;padding:14px 16px 15px;border:0;border-bottom:3px solid transparent;background:none;color:#b9c4d6;font:700 16px/1.2 "Inter",sans-serif;cursor:pointer}
.tsb-tabs button:hover{color:#fff}
.tsb-tabs button[aria-selected="true"]{border-color:#57e6ff;color:#fff}
.tsb-admin{margin:0 0 12px auto;color:#57e6ff;font-weight:700;font-size:14px;text-align:right}
.tsb-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:24px 40px max(32px,env(safe-area-inset-bottom))}
.tsb-in{max-width:1720px;margin:0 auto}
.tsb :is(button,a,select):focus-visible{outline:2px solid #57e6ff;outline-offset:2px}
.tsb-over{display:grid;grid-template-columns:360px minmax(0,1fr) 340px;gap:20px;align-items:start}
.tsb-col{display:grid;gap:20px;min-width:0}
.tsb-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;align-items:start}
.tsb-card{min-width:0;padding:20px 22px;border-radius:8px;background:#0f1626}
.tsb .tsb-card>h3{margin:0 0 12px;color:#fff;font:700 22px/1.1 "Rajdhani",sans-serif}
.tsb .tsb-card>h3+p.tsb-dim{margin:-6px 0 14px}
.tsb-dim{color:#b9c4d6;font-size:14px}
.tsb-hero{display:grid;grid-template-columns:auto minmax(0,1fr);gap:22px 30px;align-items:center}
.tsb-ring{position:relative;width:196px;height:196px}
.tsb-ring svg{display:block;width:100%;height:100%}
.tsb-ring div{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.tsb-ring b{color:#fff;font:700 62px/.9 "Rajdhani",sans-serif}
.tsb-ring span{margin-top:6px;font:700 17px/1.1 "Rajdhani",sans-serif;letter-spacing:.06em;text-transform:uppercase}
.tsb-say h2{margin:0 0 4px;color:#fff;font:700 30px/1.1 "Rajdhani",sans-serif}
.tsb-say p+p{margin-top:4px}
.tsb-say b{color:#fff}
.tsb-dots{display:flex;gap:6px;margin-top:12px}
.tsb-dots i{width:34px;height:6px;border-radius:3px;background:#26334c}
.tsb-dots i.on{background:#57e6ff}
.tsb-chart{grid-column:1/-1}
.tsb-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:12px}
.tsb-kpis>*{padding:14px 16px;border:0;border-radius:8px;background:#0f1626;color:#b9c4d6;font-size:13.5px;line-height:1.35;text-align:left;text-decoration:none}
.tsb-kpis b{display:block;white-space:nowrap;margin-bottom:2px;color:#fff;font:700 31px/1.05 "Rajdhani",sans-serif;font-variant-numeric:tabular-nums}
.tsb-kpis small{display:block;font-size:12.5px}
.tsb-duel{display:grid;gap:14px}
.tsb-duel>div{display:grid;grid-template-columns:1fr auto 1fr;gap:3px 12px;align-items:baseline}
.tsb-duel span{color:#b9c4d6;font-size:14px;text-align:center}
.tsb-duel b{color:#fff;font:700 21px/1.1 "Rajdhani",sans-serif;font-variant-numeric:tabular-nums}
.tsb-duel b:last-of-type{text-align:right}
.tsb-duel em{grid-column:1/-1;display:flex;gap:2px;height:9px}
.tsb-duel i{min-width:4px;border-radius:4px}
.tsb-legend{display:flex;justify-content:space-between;margin-bottom:12px;color:#fff;font-weight:700;font-size:14px}
.tsb-legend i{display:inline-block;width:10px;height:10px;margin-inline-end:7px;border-radius:50%}
.tsb-list{display:grid}
.tsb-list>*{display:grid;align-items:center;gap:0 10px;padding:9px 0;border-top:1px solid #1f2a3e;font-size:14px}
.tsb-list>*:first-child{border-top:0}
.tsb-mini-rank>*{grid-template-columns:30px minmax(0,1fr) auto}
.tsb-tiers>*{grid-template-columns:1fr auto}
.tsb-last>*{grid-template-columns:26px minmax(0,1fr) auto}
.tsb-last small{display:block;color:#b9c4d6;font-size:12.5px}
.tsb-new{margin-left:6px;padding:1px 7px;border:1px solid #46e0ff66;border-radius:9px;color:#8fe9ff;font-size:12px;font-weight:600;white-space:nowrap}
.tsb-nick{display:flex;align-items:center;min-width:0}
.tsb-nick .tsb-new{flex:none}
@media(max-width:640px){.tsb-table td.l{white-space:normal;overflow-wrap:anywhere}.tsb-table .tsb-new{display:block;width:fit-content;margin:3px 0 0}}
.tsb-cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsb-list .me,.tsb tr.me td{color:#57e6ff;font-weight:700}
.tsb-num{font-variant-numeric:tabular-nums;font-weight:700;color:#fff}
.tsb-res{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:4px;font:700 13px/1 "Inter",sans-serif}
.tsb-res{background:#2b3852;color:#d5deeb}.tsb-res.w{background:#1c4a34;color:#a9f3c8}.tsb-res.l{background:#50282a;color:#ffc4bc}
.tsb-up{color:#7ee2a8}.tsb-down{color:#ffb4a8}
.tsb-form{display:inline-flex;gap:4px}
.tsb-link{margin-top:12px;padding:0;border:0;background:none;color:#57e6ff;font:700 14px/1.3 "Inter",sans-serif;cursor:pointer}
.tsb-link:hover{text-decoration:underline}
.tsb-scroll{overflow-x:auto}
.tsb table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.tsb-table :is(th,td){padding:10px 8px;border-bottom:1px solid #1f2a3e;text-align:right;white-space:nowrap}
.tsb-table :is(th,td):first-child{padding-left:0;text-align:left}
.tsb-table th{color:#b9c4d6;font-weight:600;font-size:13px}
.tsb-table .l{text-align:left}
.tsb-tier{display:inline-flex;vertical-align:middle;align-items:center;gap:7px}
.tsb-tier svg{flex:none;width:16px;height:18px}
.tsb-rate{display:inline-block;vertical-align:middle;width:70px;height:7px;margin-inline-end:9px;overflow:hidden;border-radius:4px;background:#26334c}
.tsb-rate i{display:block;height:100%;border-radius:4px;background:${WIN}}
.tsb-filter{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}
.tsb-filter button{padding:9px 14px;border:1px solid #2b3852;border-radius:4px;background:#141d30;color:#cfd8e6;font:700 14px/1.2 "Inter",sans-serif;cursor:pointer}
.tsb-filter button[aria-pressed="true"]{border-color:#57e6ff;color:#fff;background:#12303c}
.tsb-game{display:grid;grid-template-columns:104px minmax(0,1fr) auto;gap:6px 18px;align-items:center;margin-bottom:10px;padding:12px 16px 12px 12px;border-radius:8px;background:#0f1626}
.tsb-game>img{width:104px;height:62px;border-radius:5px;object-fit:cover}
.tsb-game h4{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;margin:0 0 3px;color:#fff;font:700 19px/1.15 "Rajdhani",sans-serif}
.tsb-game h4 span{font:700 14px/1.2 "Inter",sans-serif}
.tsb-act{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:8px}
.tsb-act .tst-btn:first-child:not(button){border-color:#57e6ff;color:#fff}
.tsb-more{grid-column:1/-1}
.tsb-narrow{max-width:1100px;margin:0 auto}
.tsb-how{margin-top:20px;color:#b9c4d6;font-size:14px}
.tsb-how p+p{margin-top:6px}
.tsb-view{margin:0 0 12px auto;color:#b9c4d6;font-size:14px}
.tsb-view+.tsb-admin{margin-left:0}
.tsb-view select{max-width:220px;margin-inline-start:8px;padding:9px 10px;border:1px solid #2b3852;border-radius:4px;background:#141d30;color:#fff;font:700 14px/1.2 "Inter",sans-serif}
.tsb-of{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;padding:11px 40px;background:#ffd166;color:#1d1603;font-size:15px}
.tsb-of button{margin-left:auto;padding:9px 16px;border:0;border-radius:4px;background:#1d1603;color:#fff;font:700 14px/1.2 "Inter",sans-serif;cursor:pointer}
.tsb-of button:hover{background:#43350c}
.tsb-who{padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;text-decoration:underline;text-decoration-color:#57e6ff88;text-underline-offset:4px;cursor:pointer}
.tsb-who:hover{color:#57e6ff}
@media (max-width:1439px){
  .tsb-over{grid-template-columns:320px minmax(0,1fr)}
  .tsb-over>.tsb-col:last-child{grid-column:1/-1;grid-template-columns:1fr 1fr;align-items:start}
}
@media (max-width:1023px){
  .tsb-top{flex-wrap:wrap;gap:0 14px;padding:max(10px,env(safe-area-inset-top)) 16px 0}
  .tsb-back,.tsb-name{margin-bottom:0}.tsb-name{font-size:32px}
  .tsb-tabs{order:3;width:calc(100% + 32px);margin:4px -16px 0;padding:0 8px}
  .tsb-tabs button{padding:12px 10px;font-size:15px}
  .tsb-admin,.tsb-view{margin-bottom:0;font-size:13px}
  .tsb-of{padding:10px 16px}
  .tsb-body{padding:14px 12px max(24px,env(safe-area-inset-bottom))}
  .tsb-over,.tsb-two,.tsb-over>.tsb-col:last-child{grid-template-columns:minmax(0,1fr);gap:14px}
  .tsb-over>.tsb-col:nth-child(2){order:-1}
  .tsb-col{gap:14px}
}
@media (max-width:639px){
  .tsb-card{padding:16px 14px}
  .tsb-hero{grid-template-columns:auto minmax(0,1fr);gap:16px}
  .tsb-ring{width:128px;height:128px}.tsb-ring b{font-size:42px}.tsb-ring span{margin-top:3px;font-size:12px;letter-spacing:.02em}
  .tsb-say h2{font-size:23px}
  .tsb-dots i{width:auto;flex:1}
  .tsb-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .tsb-kpis>*{padding:11px 13px}
  .tsb-game{grid-template-columns:72px minmax(0,1fr);padding:10px}
  .tsb-game>img{width:72px;height:52px;align-self:start}
  .tsb-act{grid-column:1/-1;justify-content:flex-start}
  .tsb-wide{display:none}
}
`;

@customElement("tsp-trainer-panel")
export class TspTrainerPanel extends LitElement {
  @property({ attribute: false }) info: TrainerInfo = { trainer: false };
  @property({ attribute: false }) onClose: () => void = () => {};
  @state() private tab: Tab = "overview";
  @state() private me: Profile | null = null;
  @state() private failed = false;
  @state() private filter: (typeof FILTERS)[number] = "all";
  @state() private shown = PAGE;
  /** The match whose statistics are open, and the one whose comment is being written. */
  @state() private open = "";
  @state() private writing = "";
  /** Whose page an admin looks at; empty for the own one. */
  @state() private of = "";
  /** That player's matches. Not in `info`: the home menu sets it again with the admin's own. */
  @state() private theirs: TrainerGame[] = [];
  private timer = 0;
  private resize: ResizeObserver | null = null;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    void this.load();
    let width = 0;
    this.resize = new ResizeObserver(([e]) => {
      if (e.contentRect.width === width) return;
      width = e.contentRect.width;
      this.drawRating();
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.clearTimeout(this.timer);
    this.resize?.disconnect();
  }

  protected firstUpdated() {
    this.resize?.observe(this.querySelector(".tsb")!);
  }

  protected updated(_: PropertyValues) {
    this.drawRating();
  }

  private get games(): TrainerGame[] {
    return this.of ? this.theirs : (this.info.games ?? []);
  }

  private async load() {
    window.clearTimeout(this.timer);
    const of = this.of;
    const query = of && `?of=${encodeURIComponent(of)}`;
    try {
      const [info, me] = await Promise.all([
        trainerInfo(query),
        api<Profile>("/stats" + query),
      ]);
      if (of !== this.of) return; // another page was opened meanwhile
      if (of) {
        if (!info.trainer) throw new Error("no matches");
        this.theirs = info.games ?? [];
      } else if (info.trainer) this.info = info;
      this.me = me;
      this.failed = false;
    } catch {
      if (of !== this.of) return;
      this.failed = this.me === null;
    }
    // the numbers of a match come a moment after it
    if ((this.me?.waiting ?? 0) > 0 && this.isConnected)
      this.timer = window.setTimeout(() => void this.load(), POLL_MS);
  }

  /** Another player's page for an admin, or back to the own one. Nothing of the last one stays on the screen. */
  private view(user: string) {
    if (user === this.info.user) user = "";
    if (user === this.of) return;
    this.of = user;
    this.me = null;
    this.failed = false;
    this.theirs = [];
    this.filter = "all";
    this.shown = PAGE;
    this.open = this.writing = "";
    this.go(
      this.tab === "stats" || this.tab === "replays" ? this.tab : "overview",
    );
    void this.load();
  }

  /** A name in the ranking; for an admin it opens that player's page. */
  private nick(p: RankedPlayer) {
    const { user } = p;
    return user === undefined || p.me
      ? p.player
      : html`<button
          type="button"
          class="tsb-who"
          title=${text("view_open", { name: p.player })}
          @click=${() => this.view(user)}
        >
          ${p.player}
        </button>`;
  }

  /** The admin's choice of a player; also of those without a counted match, who are not in the ranking. */
  private chooser() {
    const players = this.info.players ?? [];
    if (!this.info.admin || players.length === 0) return nothing;
    return html`<label class="tsb-view"
      >${text("view_as")}<select
        .value=${this.of}
        @change=${(e: Event) => this.view((e.target as HTMLSelectElement).value)}
      >
        <option value="" ?selected=${this.of === ""}>${text("view_me")}</option>
        ${players.map(
          (p) =>
            html`<option value=${p.user} ?selected=${this.of === p.user}>
              ${p.player}
            </option>`,
        )}
      </select></label
    >`;
  }

  private go(tab: Tab) {
    this.tab = tab;
    this.querySelector(".tsb-body")?.scrollTo(0, 0);
  }

  private showMatch(gameID: string) {
    const { games } = this;
    this.filter = "all";
    this.shown = Math.max(
      PAGE,
      games.findIndex((g) => g.gameID === gameID) + 1,
    );
    this.open = gameID;
    this.tab = "replays";
    void this.updateComplete.then(() =>
      this.querySelector(`[data-game="${gameID}"]`)?.scrollIntoView({
        block: "start",
      }),
    );
  }

  // ---- small pieces ----

  private badge(tier: Tier) {
    return html`<span class="tsb-tier"
      ><svg viewBox="0 0 16 18" aria-hidden="true">
        <path
          d="M8 .8 15 4.6v8.8L8 17.2 1 13.4V4.6Z"
          fill=${TIER_COLOR[tier]}
        ></path>
        <path d="M8 4.5 11.5 9 8 13.5 4.5 9Z" fill="#0f1626"></path></svg
      >${text(`tier_${tier}`)}</span
    >`;
  }

  private result(r: Result) {
    if (r === "left")
      return html`<span class="tsb-res" title=${text("undecided")}>–</span>`;
    const won = r === "win";
    return html`<span
      class="tsb-res ${won ? "w" : "l"}"
      title=${text(won ? "won" : "lost")}
      >${text(won ? "w" : "l")}</span
    >`;
  }

  private points(m: RatedMatch) {
    return html`<span class="tsb-num">${text("pts", { n: m.points })}</span>`;
  }

  private winRate(g: { wins: number; losses: number }) {
    const p = percent(g.wins, g.wins + g.losses);
    return html`<span class="tsb-rate" aria-hidden="true"
        ><i style="width:${p}%"></i></span
      >${p}%`;
  }

  // ---- the rating ----

  private hero(me: Profile) {
    const r = me.rating;
    const color = TIER_COLOR[r.tier];
    const part =
      r.to === null
        ? 1
        : Math.min(1, Math.max(0, (r.now - r.from) / (r.to - r.from)));
    const R = 90;
    const around = 2 * Math.PI * R;
    return html`<section class="tsb-card tsb-hero">
      <div class="tsb-ring">
        <svg viewBox="0 0 196 196" aria-hidden="true">
          ${svg`<circle cx="98" cy="98" r=${R} fill="none" stroke="#26334c" stroke-width="10"></circle>
            <circle cx="98" cy="98" r=${R} fill="none" stroke=${r.history.length === 0 ? "none" : color} stroke-width="10" stroke-linecap="round"
              stroke-dasharray="${Math.max(0.1, part * around)} ${around}" transform="rotate(-90 98 98)"></circle>`}
        </svg>
        <div>
          <b>${r.history.length === 0 ? "–" : r.now}</b>
          <span style="color:${color}"
            >${r.history.length === 0 ? "" : text(`tier_${r.tier}`)}</span
          >
        </div>
      </div>
      <div class="tsb-say">
        <h2>${text("rating")}</h2>
        ${
          r.history.length === 0
            ? html`<p class="tsb-dim">${text("no_rating")}</p>`
            : html`${
                  r.place === null
                    ? nothing
                    : html`<p>
                        ${text("place", {
                          n: r.place,
                          all: me.ranking.length,
                        })}
                      </p>`
                }
                ${
                  r.placement > 0
                    ? html`<p class="tsb-dim">
                        ${text("placement", { n: r.placement })}
                      </p>`
                    : nothing
                }
                <p class="tsb-dim">
                  ${
                    r.next === null || r.to === null
                      ? text("top_tier")
                      : text("to_next", {
                          n: Math.max(
                            0.1,
                            Math.round((r.to - r.now) * 10) / 10,
                          ),
                          tier: text(`tier_${r.next}`),
                        })
                  }
                  ${text("best_rating", { n: r.best })}
                </p>`
        }
        ${
          r.placement > 0
            ? html`<div class="tsb-dots" aria-hidden="true">
                ${Array.from(
                  { length: r.of },
                  (_, i) =>
                    html`<i class=${i < r.of - r.placement ? "on" : ""}></i>`,
                )}
              </div>`
            : nothing
        }
      </div>
      ${
        r.parts
          ? html`<div class="tsb-chart">${pointBars(r.parts, MAX_POINTS)}</div>`
          : nothing
      }
      ${
        r.history.length > 1
          ? html`<div class="tsb-chart tss">
              <div class="tss-plot tsb-rating">
                <canvas role="img" aria-label=${text("rating_chart")}></canvas>
                <div class="tss-tip" hidden></div>
              </div>
              <div class="tss-key">
                <span><i style="background:${WIN}"></i>${text("won")}</span>
                <span><i style="background:${LOSS}"></i>${text("lost")}</span>
                <span>${text("rating_line")}</span>
              </div>
            </div>`
          : nothing
      }
    </section>`;
  }

  private drawRating() {
    const canvas = this.querySelector<HTMLCanvasElement>(".tsb-rating canvas");
    const r = this.me?.rating;
    if (!canvas || !r) return;
    const c = paint(canvas, (w) => Math.min(280, Math.max(190, w * 0.3)));
    if (c === null) return;
    const { g, w, h } = c;
    const all = r.history;
    const values = all.map((m) => m.rating);
    const low = Math.max(0, Math.min(...values) - 5);
    const high = Math.min(100, Math.max(...values) + 5);
    const step = niceStep(high - low, 4);
    const min = Math.floor(low / step) * step;
    const max = Math.ceil(high / step) * step;
    const left = 48;
    const right = 16;
    const top = 14;
    const bottom = 14;
    const X = (i: number) =>
      left + ((w - left - right) * i) / Math.max(1, all.length - 1);
    const Y = (v: number) =>
      h - bottom - ((h - top - bottom) * (v - min)) / (max - min);
    // the tiers as quiet bands
    for (let i = 0; i < TIER_LINES.length; i++) {
      const [tier, from] = TIER_LINES[i];
      const to = TIER_LINES[i + 1]?.[1] ?? Infinity;
      const a = Y(Math.min(max, to));
      const b = Y(Math.max(min, from));
      if (b - a < 1) continue;
      g.fillStyle = TIER_COLOR[tier];
      g.globalAlpha = 0.07;
      g.fillRect(left, a, w - left - right, b - a);
      g.globalAlpha = 1;
    }
    for (let v = min; v <= max; v += step) {
      g.strokeStyle = "#ffffff12";
      g.beginPath();
      g.moveTo(left, Y(v));
      g.lineTo(w - right, Y(v));
      g.stroke();
      g.fillStyle = "#b9c4d6";
      g.textAlign = "right";
      g.fillText(String(v), left - 8, Y(v) + 4);
    }
    g.strokeStyle = ME;
    g.lineWidth = 2;
    g.lineJoin = "round";
    g.beginPath();
    all.forEach((m, i) => g.lineTo(X(i), Y(m.rating)));
    g.stroke();
    // a dot for every match, as long as there is room for them
    const gap = X(1) - X(0);
    if (gap >= 6)
      all.forEach((m, i) => {
        g.beginPath();
        g.arc(X(i), Y(m.rating), gap >= 16 ? 5 : 3, 0, 7);
        g.fillStyle =
          m.result === "win" ? WIN : m.result === "loss" ? LOSS : "#b9c4d6";
        g.fill();
        if (gap < 16) return;
        g.strokeStyle = "#0a101d";
        g.stroke();
      });
    hover(canvas, (x) => {
      const i = Math.min(
        all.length - 1,
        Math.max(
          0,
          Math.round(((x - left) / (w - left - right)) * (all.length - 1)),
        ),
      );
      const m = all[i];
      return {
        x: X(i),
        y: Y(m.rating),
        lines: [
          m.change === null
            ? `${m.rating}`
            : `${m.rating} (${signed(m.change)})`,
          text("points", { n: m.points }),
          `${text(m.result === "win" ? "won" : m.result === "loss" ? "lost" : "undecided")}, ${mapName(m)}`,
          when(m.end),
        ],
      };
    });
  }

  /** The mistakes that keep coming back, and what to do instead. */
  private advice(me: Profile) {
    const { tips, of } = me.advice;
    if (of === 0) return nothing;
    return html`<section class="tsb-card tss" style="margin:0">
      <h3>${text("advice")}</h3>
      ${
        tips.length === 0
          ? html`<p class="tsb-dim">${text("advice_none", { n: of })}</p>`
          : html`<ul class="tss-tips">
                ${tips.slice(0, 3).map(
                  (tip) =>
                    html`<li>
                      <b>${text(`do_${tip.k}`)}</b>${text(`why_${tip.k}`)}
                      <span class="tsb-dim"
                        >${text("advice_times", { n: tip.n, of: tip.of })}</span
                      >
                    </li>`,
                )}
              </ul>
              <p class="tsb-dim" style="margin-top:12px">
                ${text("advice_more")}
              </p>`
      }
    </section>`;
  }

  // ---- numbers ----

  private kpis(me: Profile) {
    const tile = (value: string | number, name: string, more = "") =>
      html`<div>
        <b>${value}</b>${name}${more ? html`<small>${more}</small>` : nothing}
      </div>`;
    const quick = me.records.win;
    const h = Math.floor(me.time / 3600);
    const m = Math.floor((me.time % 3600) / 60);
    return html`<div class="tsb-kpis">
      ${tile(me.games, text("matches"))}
      ${tile(me.wins + me.losses ? `${percent(me.wins, me.wins + me.losses)}%` : "–", text("win_rate"))}
      ${tile(`${me.wins} : ${me.losses}`, text("won_lost"), me.left > 0 ? text("with_left", { n: me.left }) : "")}
      ${tile(
        Math.abs(me.streak),
        text(me.streak < 0 ? "losing_streak" : "win_streak"),
        text("longest", { n: me.bestStreak }),
      )}
      ${tile(quick ? clock(quick.value) : "–", text("fastest_win"))}
      ${tile(h > 0 ? `${h}h ${m}m` : `${m} min`, text("time_played"))}
    </div>`;
  }

  private duel(me: Profile) {
    const [a, b] = me.average?.sides ?? [];
    if (a === undefined || b === undefined) return this.notYet(me);
    const row = (
      name: string,
      x: number,
      y: number,
      show: (v: number) => string,
    ) =>
      html`<div>
        <b>${show(x)}</b><span>${stat(name)}</span><b>${show(y)}</b>
        <em aria-hidden="true"
          ><i style="flex:${Math.max(x, 0.001)};background:${ME}"></i
          ><i style="flex:${Math.max(y, 0.001)};background:${BOT}"></i
        ></em>
      </div>`;
    const troops = (v: number) => renderTroops(v * 10);
    return html`<div class="tsb-legend">
        <span><i style="background:${ME}"></i>${stat("you")}</span
        ><span><i style="background:${BOT}"></i>${stat("bot")}</span>
      </div>
      <div class="tsb-duel">
        ${row("peak", a.peak, b.peak, (v) => `${Math.round(v / 10) / 10}%`)}
        ${row("tribes", a.tribes, b.tribes, String)}
        ${row("killed", a.killed, b.killed, troops)}
        ${row("gold", a.gold, b.gold, (v) => renderNumber(v))}
        ${row("curve", a.curve, b.curve, (v) => `${Math.round(v * 100)}%`)}
      </div>`;
  }

  /** Why there are no numbers from inside the matches. */
  private notYet(me: Profile) {
    return html`<p class="tsb-dim" role="status">
      ${me.waiting > 0 ? stat("state_waiting") : text("after_match")}
    </p>`;
  }

  /** All tiers from the top, with the player's own marked. */
  private tiers(me: Profile) {
    const own = me.games > 0 ? me.rating.tier : null;
    const all: [Tier, number | null][] = [["iron", null], ...TIER_LINES];
    return html`<section class="tsb-card">
      <h3>${text("tiers")}</h3>
      <div class="tsb-list tsb-tiers">
        ${all
          .reverse()
          .map(
            ([tier, from]) =>
              html`<div class=${tier === own ? "me" : ""}>
                ${this.badge(tier)}<span class="tsb-num"
                  >${from === null ? text("below", { n: TIER_LINES[0][1] }) : text("from", { n: from })}</span
                >
              </div>`,
          )}
      </div>
    </section>`;
  }

  // ---- the tabs ----

  private overview(me: Profile) {
    const last = me.rating.history.slice(-6).reverse();
    return html`<div class="tsb-over">
      <div class="tsb-col">
        ${
          this.of
            ? nothing
            : html`<section class="tsb-card">
                <h3>${translateText("tsp_trainer.title")}</h3>
                <tsp-trainer only="duel" .info=${this.info}></tsp-trainer>
              </section>`
        }
        <section class="tsb-card">
          <h3>${text("last_matches")}</h3>
          ${
            last.length === 0
              ? html`<p class="tsb-dim">${text("after_match")}</p>`
              : html`<div class="tsb-list tsb-last">
                    ${last.map(
                      (m) =>
                        html`<div>
                          ${this.result(m.result)}<span class="tsb-cut"
                            >${mapName(m)}<small>${when(m.end)}</small></span
                          >${this.points(m)}
                        </div>`,
                    )}
                  </div>
                  <button
                    type="button"
                    class="tsb-link"
                    @click=${() => this.go("replays")}
                  >
                    ${text("all_replays")}
                  </button>`
          }
        </section>
      </div>
      <div class="tsb-col">
        ${this.hero(me)} ${this.kpis(me)} ${this.advice(me)}
        <section class="tsb-card">
          <h3>${text("average_match")}</h3>
          ${this.duel(me)}
          ${
            me.average
              ? html`<button
                  type="button"
                  class="tsb-link"
                  @click=${() => this.go("stats")}
                >
                  ${text("all_stats")}
                </button>`
              : nothing
          }
        </section>
      </div>
      <div class="tsb-col">
        <section class="tsb-card">
          <h3>${text("ranking")}</h3>
          ${
            me.ranking.length === 0
              ? html`<p class="tsb-dim">${text("ranking_empty")}</p>`
              : html`<div class="tsb-list tsb-mini-rank">
                    ${me.ranking.slice(0, 10).map(
                      (p, i) =>
                        html`<div class=${p.me ? "me" : ""}>
                          <span class="tsb-num">${i + 1}</span
                          ><span class="tsb-nick"
                            ><span class="tsb-cut">${this.nick(p)}</span
                            >${this.fresh(p, me)}</span
                          ><span class="tsb-num">${p.rating}</span>
                        </div>`,
                    )}
                  </div>
                  <button
                    type="button"
                    class="tsb-link"
                    @click=${() => this.go("ranking")}
                  >
                    ${text("full_ranking")}
                  </button>`
          }
        </section>
        ${this.tiers(me)}
      </div>
    </div>`;
  }

  private stats(me: Profile) {
    const group = (title: string, name: (g: Group) => string, list: Group[]) =>
      html`<section class="tsb-card">
        <h3>${title}</h3>
        <div class="tsb-scroll">
          <table class="tsb-table">
            <thead>
              <tr>
                <th></th>
                <th>${text("matches")}</th>
                <th>${text("win_rate")}</th>
                <th>${text("fastest_win")}</th>
              </tr>
            </thead>
            <tbody>
              ${list.map(
                (g) =>
                  html`<tr>
                    <td>${name(g)}</td>
                    <td>${g.games}</td>
                    <td>${this.winRate(g)}</td>
                    <td>${g.fastest === null ? "–" : clock(g.fastest)}</td>
                  </tr>`,
              )}
            </tbody>
          </table>
        </div>
      </section>`;
    const best = (b: Best, name: string, show: (v: number) => string) =>
      b === null
        ? nothing
        : html`<button
            type="button"
            style="cursor:pointer"
            @click=${() => this.showMatch(b.gameID)}
          >
            <b>${show(b.value)}</b>${name}<small style="color:#57e6ff"
              >${text("show_match")}</small
            >
          </button>`;
    const troops = (v: number) => renderTroops(v * 10);
    const r = me.records;
    return html`${this.kpis(me)}
      <div style="height:20px"></div>
      ${
        me.average === null
          ? html`<section class="tsb-card">${this.notYet(me)}</section>`
          : html`<div class="tsb-two">
              <section class="tsb-card">
                <h3>${text("average_match")}</h3>
                <p class="tsb-dim">
                  ${text("measured", { n: me.measured })}
                  ${me.waiting > 0 ? translateText("tsp_trainer.stats_still_counting", { n: me.waiting }) : nothing}
                </p>
                <tsp-trainer-stats
                  section="lines"
                  .given=${me.average}
                ></tsp-trainer-stats>
              </section>
              <section class="tsb-card">
                <h3>${text("compare")}</h3>
                ${this.compare(me)}
              </section>
              <section class="tsb-card">
                <h3>${stat("tribes_title")}</h3>
                <tsp-trainer-stats
                  section="tribes"
                  .given=${me.average}
                ></tsp-trainer-stats>
              </section>
              <div class="tsb-col">
                <section class="tsb-card">
                  <h3>${text("records")}</h3>
                  <div class="tsb-kpis" style="margin:0 -14px">
                    ${best(r.win, text("fastest_win"), clock)}
                    ${best(r.land, stat("peak"), (v) => `${v}%`)}
                    ${best(r.killed, stat("killed"), troops)}
                    ${best(r.gold, stat("gold"), (v) => renderNumber(v))}
                  </div>
                </section>
                ${group(text("by_map"), mapName, me.maps)}
                ${group(text("by_bot"), (g) => translateText("tsp_trainer.version", { v: g.bot }), me.bots)}
              </div>
            </div>`
      }`;
  }

  /** You, the bot, and you in the matches won and lost. */
  private compare(me: Profile) {
    const [a, b] = me.average!.sides;
    const sides = [a, b, me.won, me.lost];
    const row = (name: string, show: (s: Side) => string | number | null) =>
      html`<tr>
        <td>${stat(name)}</td>
        ${sides.map((s) => html`<td>${(s && show(s)) ?? "–"}</td>`)}
      </tr>`;
    const time = (v: number | null) => (v === null ? null : clock(v));
    return html`<div class="tsb-scroll">
      <table class="tsb-table">
        <thead>
          <tr>
            <th></th>
            <th>${stat("you")}</th>
            <th>${stat("bot")}</th>
            <th>${text("you_won")}</th>
            <th>${text("you_lost")}</th>
          </tr>
        </thead>
        <tbody>
          ${row("peak", (s) => `${Math.round(s.peak / 10) / 10}%`)}
          ${row("curve", (s) => `${Math.round(s.curve * 100)}%`)}
          ${row("tribes", (s) => s.tribes)}
          ${row("killed", (s) => renderTroops(s.killed * 10))}
          ${row("lost", (s) => renderTroops(s.lost * 10))}
          ${row("gold", (s) => renderNumber(s.gold))}
          ${row("city", (s) => time(s.city))}
          ${row("silo", (s) => time(s.silo))}
          ${row("bombs", (s) => `${s.atoms} / ${s.hydros}`)}
        </tbody>
      </table>
    </div>`;
  }

  private game(g: TrainerGame, rated: RatedMatch | undefined) {
    const open = this.open === g.gameID;
    return html`<article class="tsb-game" data-game=${g.gameID}>
      <img src=${picture(g.map)} alt="" loading="lazy" />
      <div>
        <h4>
          ${mapName(g)}
          <span class=${g.result === "win" ? "tsb-up" : "tsb-down"}
            >${g.result === "left" ? translateText("tsp_trainer.left") : text(g.result === "win" ? "won" : "lost")}</span
          >
          ${rated ? html`<span>${this.points(rated)}</span>` : nothing}
        </h4>
        <p class="tsb-dim">
          ${clock(g.duration)} · ${when(g.end)} ·
          ${translateText("tsp_trainer.version", { v: g.bot })}
          ${g.leftEarly && g.result !== "left" ? html` · ${text("by_land")}` : nothing}
          ${rated ? nothing : html` · ${text("not_counted")}`}
        </p>
      </div>
      <div class="tsb-act">
        ${
          g.replay
            ? html`<a
                class="tst-btn"
                href=${"/game/" + g.gameID + "?replay"}
                target=${this.of ? "_blank" : "_self"}
                >${translateText("tsp_home.watch")}</a
              >`
            : html`<span
                class="tsb-dim"
                title=${translateText("tsp_home.old_version_title")}
                >${translateText("tsp_home.old_version")}</span
              >`
        }
        <button
          type="button"
          class="tst-btn"
          aria-expanded=${open ? "true" : "false"}
          @click=${() => (this.open = open ? "" : g.gameID)}
        >
          ${translateText(open ? "tsp_trainer.stats_hide" : "tsp_trainer.stats_button")}
        </button>
        ${
          this.of || this.writing === g.gameID
            ? nothing
            : html`<button
                type="button"
                class="tst-btn"
                @click=${() => (this.writing = g.gameID)}
              >
                ${translateText(g.comment ? "tsp_trainer.edit" : "tsp_trainer.write")}
              </button>`
        }
      </div>
      ${
        this.writing === g.gameID
          ? html`<tsp-trainer-comment
              class="tsb-more"
              .gameID=${g.gameID}
              .text=${g.comment ?? ""}
              @trainer-comment=${(e: CustomEvent<string>) => {
                g.comment = e.detail;
                this.writing = "";
              }}
            ></tsp-trainer-comment>`
          : g.comment
            ? html`<p class="tst-said tsb-more">${g.comment}</p>`
            : nothing
      }
      ${
        open
          ? html`<tsp-trainer-stats
              class="tsb-more"
              .gameID=${g.gameID}
            ></tsp-trainer-stats>`
          : nothing
      }
    </article>`;
  }

  private replays(me: Profile) {
    const rated = new Map(me.rating.history.map((m) => [m.gameID, m]));
    const all = this.games;
    const games = all.filter(
      (g) =>
        this.filter === "all" ||
        g.result === (this.filter === "win" ? "win" : "loss"),
    );
    return html`<div class="tsb-narrow">
      <div class="tsb-filter" role="group">
        ${FILTERS.map(
          (f) =>
            html`<button
              type="button"
              aria-pressed=${this.filter === f ? "true" : "false"}
              @click=${() => {
                this.filter = f;
                this.shown = PAGE;
              }}
            >
              ${text(`filter_${f}`)}
            </button>`,
        )}
      </div>
      ${
        games.length === 0
          ? html`<p class="tsb-dim">
              ${translateText("tsp_trainer.no_games")}
            </p>`
          : games
              .slice(0, this.shown)
              .map((g) => this.game(g, rated.get(g.gameID)))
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
      }
    </div>`;
  }

  /** The mark of a player whose rating still moves a lot. */
  private fresh(p: RankedPlayer, me: Profile) {
    return p.games < me.rating.of
      ? html` <span class="tsb-new">${text("new", { n: p.games })}</span>`
      : nothing;
  }

  private ranking(me: Profile) {
    const r = me.rating;
    return html`<div class="tsb-narrow">
      <section class="tsb-card">
        <h3>${text("ranking")}</h3>
        <p class="tsb-dim">${text("ranking_desc", { n: r.of })}</p>
        ${
          me.ranking.length === 0
            ? nothing
            : html`<div class="tsb-scroll">
                <table class="tsb-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th class="l">${text("player")}</th>
                      <th>${text("rating_short")}</th>
                      <th class="l tsb-wide">${text("tier")}</th>
                      <th>${text("matches")}</th>
                      <th>${text("win_rate")}</th>
                      <th class="tsb-wide">${text("fastest_win")}</th>
                      <th class="tsb-wide">${text("form")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${me.ranking.map(
                      (p, i) =>
                        html`<tr class=${p.me ? "me" : ""}>
                          <td>${i + 1}</td>
                          <td class="l">${this.nick(p)}${this.fresh(p, me)}</td>
                          <td class="tsb-num">${p.rating}</td>
                          <td class="l tsb-wide">${this.badge(p.tier)}</td>
                          <td>${p.games}</td>
                          <td>${percent(p.wins, p.wins + p.losses)}%</td>
                          <td class="tsb-wide">
                            ${p.fastest === null ? "–" : clock(p.fastest)}
                          </td>
                          <td class="tsb-wide">
                            <span class="tsb-form"
                              >${p.form.map((f) => this.result(f))}</span
                            >
                          </td>
                        </tr>`,
                    )}
                  </tbody>
                </table>
              </div>`
        }
      </section>
      <section class="tsb-card tsb-how">
        <h3>${text("how")}</h3>
        <p>${text("how_1")}</p>
        <p>${text("how_2")}</p>
        <p>${text("how_5")}</p>
        <p>${text("how_3")}</p>
        <p>
          ${text("how_4", {
            v: me.firstBot,
            date: new Date(me.since).toLocaleDateString(dateLocale(), {
              day: "numeric",
              month: "long",
              year: "numeric",
            }),
          })}
        </p>
      </section>
    </div>`;
  }

  private content() {
    if (this.tab === "duo")
      return html`<section
        class="tsb-card"
        style="max-width:760px;margin:0 auto"
      >
        <h3>${translateText("tsp_trainer.duo_title")}</h3>
        <tsp-trainer only="duo" .info=${this.info}></tsp-trainer>
      </section>`;
    if (this.tab === "speedrun")
      return html`<section
        class="tsb-card"
        style="max-width:640px;margin:0 auto"
      >
        <h3>${translateText("tsp_trainer.speedrun_title")}</h3>
        <tsp-trainer only="speedrun" .info=${this.info}></tsp-trainer>
      </section>`;
    const me = this.me;
    if (me === null)
      return html`<p class="tsb-dim" role="status">
          ${this.failed ? text("no_answer") : translateText("tsp_common.loading")}
        </p>
        ${
          this.failed
            ? html`<button
                type="button"
                class="tsb-link"
                @click=${() => void this.load()}
              >
                ${text("try_again")}
              </button>`
            : nothing
        }`;
    switch (this.tab) {
      case "overview":
        return this.overview(me);
      case "stats":
        return this.stats(me);
      case "replays":
        return this.replays(me);
      case "ranking":
        return this.ranking(me);
    }
  }

  render() {
    return html`<style>
        ${TRAINER_STYLE}${STATS_STYLE}${STYLE}
      </style>
      <div class="tsb">
        <header class="tsb-top">
          <button type="button" class="tsb-back" @click=${this.onClose}>
            ${translateText("tsp_home.back")}
          </button>
          <h2 class="tsb-name">
            ${translateText("tsp_trainer.menu")}
            <small
              >${
                this.info.bot
                  ? translateText("tsp_trainer.bot_version", {
                      v: this.info.bot,
                    })
                  : ""
              }</small
            >
          </h2>
          <nav class="tsb-tabs" role="tablist">
            ${TABS.map(
              (t) =>
                html`<button
                  type="button"
                  role="tab"
                  aria-selected=${this.tab === t ? "true" : "false"}
                  @click=${() => this.go(t)}
                >
                  ${text(`tab_${t}`)}
                </button>`,
            )}
          </nav>
          ${this.chooser()}
          ${
            this.info.admin
              ? html`<a
                  class="tsb-admin"
                  href=${ADMIN_PANEL}
                  target="_blank"
                  rel="noopener"
                  >${text("admin")}</a
                >`
              : nothing
          }
        </header>
        ${
          this.of
            ? html`<div class="tsb-of" role="status">
                <span
                  ><b
                    >${text("view_now", {
                      name:
                        this.info.players?.find((p) => p.user === this.of)
                          ?.player ?? "?",
                    })}</b
                  >
                  ${text("view_hint")}</span
                >
                <button type="button" @click=${() => this.view("")}>
                  ${text("view_back")}
                </button>
              </div>`
            : nothing
        }
        <div class="tsb-body">
          <div class="tsb-in tst">${this.content()}</div>
        </div>
      </div>`;
  }
}
