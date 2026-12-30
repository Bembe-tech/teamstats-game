// TeamStats.Pro home page (Bembe 2026-12-20): a game title screen instead of OpenFront's centred
// column of cards. Big text menu on the left, one panel on the right, player name and legal line in
// the bar at the bottom. The whole page fits one screen: the document never scrolls here, only a
// long list inside the panel does. On phones a panel opens over the menu, with a Back button.
//
// The name field (username-input), the profile button and the footer keep their own components;
// the CSS below only moves them while the home page shows (no inline page open, no game).
import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { backStack, type BackLayer } from "../BackStack";
import { HIDDEN_MODES } from "../HiddenModes";
import { OWN_LANGUAGES, type OwnLanguage } from "../LanguageChoice";
import "../ReturnToGame";
import { clanWaiting } from "../TspClans";
import "../TspLastGames";
import "../TspPublicLobbies";
import { trainerInfo, type TrainerInfo } from "../TspTrainer";
import "../TspTrainerPanel";
import { getCurrentLanguage, translateText } from "../Utils";
import "./TspGraphics";
import "./TspHomeLook";

type Panel =
  | "create"
  | "lobbies"
  | "clans"
  | "look"
  | "games"
  | "graphics"
  | "trainer";

// Asked at every render: the language arrives after the first one.
const modes = () => [
  translateText("tsp_modes.fog"),
  translateText("tsp_modes.commanders"),
  translateText("tsp_modes.buffs"),
  translateText("tsp_modes.koth"),
  ...(HIDDEN_MODES.kingOfTheHill2 ? [] : [translateText("tsp_modes.koth2")]),
  ...(HIDDEN_MODES.timeWarp ? [] : [translateText("tsp_modes.time_warp")]),
  ...(HIDDEN_MODES.selectSilo ? [] : [translateText("tsp_modes.silo")]),
  translateText("tsp_modes.airports"),
  translateText("tsp_modes.self_economy"),
  translateText("tsp_modes.troops_workers"),
  translateText("tsp_modes.boss"),
  translateText("tsp_modes.manual_teams"),
];

const PAGE = "body.page-open:not(.in-game)";
const HOME = "body:not(.page-open):not(.in-game)";

const STYLE = `
html:has(> ${HOME}){overflow:hidden}
${HOME} > div:has(> main-layout){height:100dvh;min-height:0;overflow:hidden}
${HOME} main{padding:0}
${HOME} main > div{max-width:none;padding:0;gap:0}
${HOME} #page-play{flex:1;gap:0;padding:0;min-height:0}
${HOME} game-mode-selector{display:block;flex:1;min-height:0}
${HOME} page-footer footer{background:none;border:0;backdrop-filter:none}
${PAGE} #page-host-lobby:not(.hidden){background:none}
${PAGE}:has(#page-host-lobby:not(.hidden)) :is(desktop-nav-bar,page-footer){visibility:hidden}
.ts-stream-note{display:none}
${HOME} .ts-stream-note{display:block;color:#f6cf6b;font-weight:600}

.tsm{height:100%;display:grid;grid-template-columns:minmax(0,1fr);min-height:0;color:#edf2f7}
.tsm-left{display:flex;flex-direction:column;justify-content:center;min-height:0;padding:8px 24px}
.tsm-brand{display:none;margin:0;font:800 clamp(30px,3.5vw,60px)/1 "Orbitron","Rajdhani",sans-serif;letter-spacing:-.01em}
.tsm-brand span{color:#57e6ff}
.tsm-sub{margin:0 0 clamp(8px,2.5dvh,20px);font-size:16px;color:#b9c4d6}
.tsm-top{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:20px}
.tsm-lang{display:flex;gap:4px}
.tsm-lang button{padding:6px 8px;border:0;border-bottom:2px solid transparent;background:none;color:#a3afc2;font:700 15px/1 "Inter",sans-serif;cursor:pointer}
.tsm-lang button:hover{color:#fff}
.tsm-lang button[aria-pressed="true"]{color:#fff;border-color:#57e6ff}
.tsm-lang button:focus-visible{outline:2px solid #57e6ff;outline-offset:2px}
.tsm-menu{display:flex;flex-direction:column;align-items:flex-start}
.tsm-item{position:relative;padding:clamp(3px,1.15dvh,12px) 0;border:0;background:none;text-align:left;cursor:pointer;
  font:700 clamp(22px,4.5dvh,44px)/1.05 "Rajdhani","Inter",sans-serif;color:#a3afc2}
.tsm-item:hover,.tsm-item[aria-pressed="true"]{color:#fff}
.tsm-item:focus-visible,.tsm-go:focus-visible,.tsm-back:focus-visible{outline:2px solid #57e6ff;outline-offset:4px}
.tsm-item.main{padding-left:30px;font-size:clamp(32px,6.6dvh,64px);color:#fff}
.tsm-item.main::before{content:"";position:absolute;left:0;top:22%;bottom:22%;width:13px;background:#57e6ff}
.tsm-item.main:hover{color:#57e6ff}
.tsm-item small{display:block;margin-top:4px;font:400 clamp(13px,1.9dvh,17px)/1.35 "Inter",sans-serif;letter-spacing:0;color:#cfd8e6}
.tsm-count{display:inline-block;margin-left:10px;min-width:1.5em;padding:3px 7px;border-radius:99px;background:#f6cf6b;color:#2a1d00;font:700 14px/1.2 "Inter",sans-serif;text-align:center;vertical-align:middle}
.tsm-panel{display:none;flex-direction:column;min-height:0;background:#0b101c}
.tsm-scroll{overflow-y:auto;min-height:0;overscroll-behavior:contain}
.tsm-panel h2{margin:0 0 6px;font:700 26px/1.1 "Rajdhani",sans-serif;letter-spacing:0}
.tsm-panel p{margin:0;color:#b9c4d6;font-size:15px;line-height:1.5}
.tsm-modes{display:grid;grid-template-columns:1fr 1fr;column-gap:20px;margin:16px 0 20px;padding:0;list-style:none}
.tsm-modes li{padding:8px 0;border-top:1px solid #1f2a3e;font-weight:600;font-size:14px}
.tsm-go{width:100%;padding:15px;border:0;border-radius:4px;background:#57e6ff;color:#05222a;font:700 16px/1 "Inter",sans-serif;cursor:pointer}
.tsm-go:hover{background:#8cefff}
.tsm-right{display:contents}
.tsm-gfx{display:none}
.tsm-back{align-self:flex-start;margin-bottom:12px;padding:8px 0;border:0;background:none;color:#57e6ff;font:700 16px/1 "Inter",sans-serif;cursor:pointer}
.tsm-panel tsp-public-lobbies > section,.tsm-panel tsp-last-games > section{margin:0!important;padding:0!important;border:0!important;background:none!important}
.tsm-panel .tsl{padding:0;background:none;box-shadow:none;clip-path:none}
.tsm-panel .tsl::before{display:none}
.tsm-panel .tsl-grid{grid-template-columns:1fr}

${HOME}:has(tsp-trainer-panel) :is(page-footer,desktop-nav-bar,mobile-nav-bar,#page-play > .group\\/strip){display:none!important}

@media (max-width:1023px){
  .tsm-top{column-gap:12px;align-items:center;margin-bottom:clamp(6px,2dvh,16px)}
  .tsm-top .tsm-sub{margin:0;font-size:15px}
  .tsm-lang{gap:0}
  .tsm-item{padding:.75dvh 0;font-size:clamp(20px,4.1dvh,44px)}
  .tsm-menu.more .tsm-item:not(.main){padding:.35dvh 0}
  .tsm-item.main{font-size:clamp(30px,6dvh,64px)}
  ${HOME} page-footer footer{padding:2px 0 max(6px,env(safe-area-inset-bottom))}
  ${HOME} page-footer footer *{font-size:10px;line-height:1.35}
  ${HOME} .ts-stream-note{padding:0 16px;text-align:center}
  ${HOME} #page-play > .group\\/strip{flex:none;margin:0;width:100%;padding-bottom:0}
  ${HOME}:has(.tsm-panel.open) page-footer{display:none}
  .tsm-panel.open{display:flex;position:fixed;z-index:30;inset:calc(56px + env(safe-area-inset-top)) 0 0;padding:12px 20px max(16px,env(safe-area-inset-bottom))}
}
@media (max-width:1023px) and (max-height:660px){
  .tsm-item{font-size:22px;padding:3px 0}.tsm-item.main{font-size:30px}
  .tsm-sub{margin-bottom:4px}
}
@media (max-width:1023px) and (max-height:520px){
  .tsm-sub{display:none}
  .tsm-menu{display:grid;grid-template-columns:1fr 1fr;column-gap:32px}
  .tsm-item,.tsm-item.main{font-size:22px;padding-top:2px;padding-bottom:2px}
  .tsm-item small{display:none}
}
@media (min-width:1024px){
  ${PAGE} #page-host-lobby:not(.hidden){padding:max(18px,3.5dvh) max(24px,3vw)}
  ${PAGE} main > div{max-width:1400px}
  ${PAGE} main > div:has(> #page-settings:not(.hidden)){max-width:1200px}
  ${PAGE} desktop-nav-bar nav{justify-content:space-between;padding:16px 40px;background:none;backdrop-filter:none}
  ${PAGE} desktop-nav-bar nav > button,${PAGE} desktop-nav-bar nav > .no-game-portal{display:none}
  ${PAGE} desktop-nav-bar nav > :last-child{padding:6px 8px;margin:0;border:0;border-radius:6px;background:#0b101c}
  ${PAGE} page-footer footer{border:0;background:none;backdrop-filter:none}
  ${HOME} desktop-nav-bar{position:fixed;top:0;right:0;left:auto;z-index:60}
  ${HOME} desktop-nav-bar nav{width:auto;padding:28px 40px 0 0;background:none;backdrop-filter:none}
  ${HOME} desktop-nav-bar nav > :not(:last-child){display:none}
  ${HOME} desktop-nav-bar nav > :last-child{padding:6px 8px;margin:0;border:0;border-radius:6px;background:#0b101c}
  ${HOME} #page-play > .group\\/strip{order:2;flex:none;height:88px;margin:0;width:100%;padding:0 0 0 5vw;background:#0b101c;display:flex;flex-direction:row;align-items:center}
  ${HOME} #page-play > .group\\/strip > div{width:min(380px,30vw)}
  ${HOME} username-input > .absolute{top:auto;bottom:calc(100% + 8px);width:max-content}
  ${HOME} div:has(> page-footer){position:absolute;right:0;bottom:0;height:88px;width:62%;margin:0;justify-content:center;pointer-events:none}
  ${HOME} page-footer footer{display:block;padding:0 40px 0 0}
  ${HOME} page-footer footer > div{align-items:flex-end;gap:3px;width:100%}
  ${HOME} page-footer footer > div > div{margin:0;padding:0;justify-content:flex-end;text-align:right;pointer-events:auto}
  .tsm{grid-template-columns:minmax(0,1fr) minmax(0,auto)}
  .tsm-left{padding:24px 24px 16px 5vw}
  .tsm-brand{display:block}
  .tsm-sub{margin:10px 0 clamp(10px,4.5dvh,56px);font-size:18px}
  .tsm-item.phone{display:none}
  .tsm-right{display:flex;flex-direction:column;align-items:flex-end;justify-content:center;gap:12px;min-height:0;padding:92px 40px 20px 0}
  .tsm-panel{display:flex;flex:0 1 auto;width:400px;padding:24px;border-radius:6px}
  .tsm:has(.tsm-panel.wide){grid-template-columns:minmax(0,max-content) minmax(0,1fr)}
  .tsm:has(.tsm-panel.wide) .tsm-brand{font-size:clamp(26px,2.5vw,44px)}
  .tsm-panel.wide{flex:1;width:100%;max-width:1500px;padding:32px 36px;background:rgba(7,10,20,.8)}
  .tsm-panel.wide .tsl-grid{grid-template-columns:1fr 1.25fr}
  .tsm-gfx{display:flex;flex:none;align-items:center;gap:16px;width:400px;padding:10px 24px 10px 10px;border:0;border-radius:6px;background:#0b101c;color:#edf2f7;text-align:left;cursor:pointer;font:400 14px/1.4 "Inter",sans-serif}
  .tsm-gfx:hover{background:#141d30}
  .tsm-gfx:focus-visible{outline:2px solid #57e6ff;outline-offset:3px}
  .tsm-gfx tsp-graphics{flex:1;display:flex;align-items:center;gap:14px;color:#b9c4d6}
  .tsm-gfx :is(canvas,img){object-fit:cover;width:83px;height:52px;border-radius:4px}
  .tsm-gfx b{display:block;color:#fff;font:700 20px/1.15 "Rajdhani",sans-serif}
  .tsm-gfx i{color:#57e6ff;font-style:normal;font-weight:700}
  .tsm-back{display:none}
}
@media (min-width:1024px) and (max-height:760px){
  .tsm-right{padding-top:80px;padding-bottom:10px;gap:8px}.tsm-panel{padding:16px 22px}
  .tsm-modes{margin:10px 0 14px}.tsm-modes li{padding:5px 0}
}
`;

@customElement("tsp-home-menu")
export class TspHomeMenu extends LitElement {
  /** False: the lobby creator needs a teamstats.pro login first. */
  @property({ type: Boolean }) canHost = true;
  @property({ attribute: false }) onCreate: () => void = () => {};
  @property({ attribute: false }) onJoin: () => void = () => {};
  @property({ attribute: false }) onTestLimit: () => void = () => {};
  @state() private panel: Panel = "create";
  /** Applications to the player's clan that wait for their answer. */
  @state() private waiting = 0;
  /** The 1v1 bot training, for players with the permission TRAINER. */
  @state() private trainer: TrainerInfo = { trainer: false };
  private waitingTimer: ReturnType<typeof setInterval> | undefined;

  createRenderRoot() {
    return this;
  }

  private readonly backLayer: BackLayer = {
    close: () => this.show("create"),
    visible: () => this.offsetParent !== null,
    escape: true,
  };

  private show(panel: Panel) {
    this.panel = panel;
    this.querySelector(".tsm-scroll")?.scrollTo(0, 0);
    if (panel === "create") backStack.remove(this.backLayer);
    else backStack.open(this.backLayer);
  }

  private readonly onPanel = (e: Event) => {
    const panel = (e as CustomEvent<Panel>).detail;
    window.showPage?.("page-play");
    this.show(panel);
  };
  private readonly askWaiting = () => {
    if (document.visibilityState === "visible" && this.offsetParent !== null)
      void clanWaiting().then((n) => (this.waiting = n));
  };

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("tsp-home-panel", this.onPanel);
    window.addEventListener("tsp-clan-changed", this.askWaiting);
    void clanWaiting().then((n) => (this.waiting = n));
    void trainerInfo().then((t) => (this.trainer = t));
    this.waitingTimer = setInterval(this.askWaiting, 60_000);
  }

  disconnectedCallback() {
    window.removeEventListener("tsp-home-panel", this.onPanel);
    window.removeEventListener("tsp-clan-changed", this.askWaiting);
    clearInterval(this.waitingTimer);
    backStack.remove(this.backLayer);
    super.disconnectedCallback();
  }

  private panelItem(panel: Panel, label: string, cls = "", count = 0) {
    return html`<button
      type="button"
      class="tsm-item ${cls}"
      aria-pressed=${this.panel === panel ? "true" : "false"}
      @click=${() => this.show(this.panel === panel ? "create" : panel)}
    >
      ${label}${
        count > 0
          ? html`<span
              class="tsm-count"
              title=${translateText("tsp_home.applications")}
              aria-label=${translateText("tsp_home.waiting", { n: count })}
              >${count}</span
            >`
          : nothing
      }
    </button>`;
  }

  private actionItem(label: string, onClick: () => void) {
    return html`<button type="button" class="tsm-item" @click=${onClick}>
      ${label}
    </button>`;
  }

  /** EN | PL. The page reloads, so every text on it is asked again. */
  private languages() {
    const now = getCurrentLanguage();
    const names: Record<OwnLanguage, string> = { en: "English", pl: "Polski" };
    return html`<div class="tsm-lang" role="group" aria-label="Language">
      ${OWN_LANGUAGES.map(
        (l) =>
          html`<button
            type="button"
            lang=${l}
            title=${names[l]}
            aria-label=${names[l]}
            aria-pressed=${l === now ? "true" : "false"}
            @click=${() => {
              if (l === now) return;
              localStorage.setItem("lang", l);
              window.location.reload();
            }}
          >
            ${l.toUpperCase()}
          </button>`,
      )}
    </div>`;
  }

  private panelContent() {
    switch (this.panel) {
      case "lobbies":
        return html`<tsp-public-lobbies></tsp-public-lobbies>`;
      case "clans":
        return html`<tsp-clans></tsp-clans>`;
      case "look":
        return html`<tsp-home-look></tsp-home-look>`;
      case "games":
        return html`<tsp-last-games></tsp-last-games>`;
      case "graphics":
        return html`<tsp-graphics></tsp-graphics>`;
      case "trainer": // over the whole screen, see render()
        return nothing;
      case "create":
        // their window instead of the list of modes; Create Lobby stays in the menu
        if (this.trainer.trainer)
          return html`<tsp-trainer
            .info=${this.trainer}
            .onMore=${() => this.show("trainer")}
          ></tsp-trainer>`;
        return html`<h2>${translateText("tsp_home.modes")}</h2>
          <p>${translateText("tsp_home.modes_desc")}</p>
          <ul class="tsm-modes">
            ${modes().map((m) => html`<li>${m}</li>`)}
          </ul>
          <button type="button" class="tsm-go" @click=${this.onCreate}>
            ${this.canHost ? translateText("main.create") : translateText("tsp_home.log_in_host")}
          </button>`;
    }
  }

  render() {
    if (this.panel === "trainer")
      return html`<style>
          ${STYLE}
        </style>
        <tsp-trainer-panel
          .info=${this.trainer}
          .onClose=${() => this.show("create")}
        ></tsp-trainer-panel>`;
    const open = this.panel !== "create";
    return html`<style>
        ${STYLE}
      </style>
      <tsp-clan-calls></tsp-clan-calls>
      <tsp-return-to-game></tsp-return-to-game>
      <div class="tsm">
        <div class="tsm-left">
          <h1 class="tsm-brand">TEAMSTATS<span>.PRO</span></h1>
          <div class="tsm-top">
            <p class="tsm-sub">${translateText("tsp_home.slogan")}</p>
            ${this.languages()}
          </div>
          <nav
            class="tsm-menu ${this.trainer.trainer ? "more" : ""}"
            aria-label=${translateText("tsp_home.main_menu")}
          >
            <button type="button" class="tsm-item main" @click=${this.onCreate}>
              ${this.canHost ? translateText("main.create") : translateText("tsp_home.host")}
              <small
                >${
                  this.canHost
                    ? translateText("tsp_home.create_desc")
                    : translateText("tsp_home.log_in_desc")
                }</small
              >
            </button>
            ${this.actionItem(translateText("main.join"), this.onJoin)}
            ${
              this.trainer.trainer
                ? this.panelItem("trainer", translateText("tsp_trainer.menu"))
                : nothing
            }
            ${this.panelItem("lobbies", translateText("tsp_home.public_lobbies"))}
            ${this.panelItem("clans", translateText("tsp_home.clans"), "", this.waiting)}
            ${this.panelItem("look", translateText("tsp_look.skin_effects"))}
            ${this.panelItem("games", translateText("tsp_home.last_games"))}
            ${this.panelItem("graphics", translateText("tsp_home.graphics"), "phone")}
            ${this.actionItem(translateText("tsp_home.test_limit"), this.onTestLimit)}
            ${this.actionItem(translateText("tsp_home.settings"), () =>
              window.showPage?.("page-settings"),
            )}
          </nav>
        </div>
        <div class="tsm-right">
          <aside
            class="tsm-panel ${open ? "open" : ""} ${open && this.panel !== "graphics" ? "wide" : ""}"
          >
            ${
              open
                ? html`<button
                    type="button"
                    class="tsm-back"
                    @click=${() => this.show("create")}
                  >
                    ${translateText("tsp_home.back")}
                  </button>`
                : nothing
            }
            <div class="tsm-scroll">${this.panelContent()}</div>
          </aside>
          <button
            type="button"
            class="tsm-gfx"
            aria-pressed=${this.panel === "graphics" ? "true" : "false"}
            @click=${() =>
              this.show(this.panel === "graphics" ? "create" : "graphics")}
          >
            <tsp-graphics view="bar"></tsp-graphics>
            <i
              >${this.panel === "graphics" ? translateText("tsp_common.close") : translateText("tsp_common.change")}</i
            >
          </button>
        </div>
      </div>`;
  }
}
