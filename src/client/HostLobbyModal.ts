import { html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ClientEnv } from "src/client/ClientEnv";
import {
  calculateServerTimeOffset,
  copyToClipboard,
  getSecondsUntilServerTimestamp,
  renderDuration,
  showToast,
  translateText,
} from "../client/Utils";
import { GameEnv } from "../core/configuration/Config";
import { EventBus } from "../core/EventBus";
import { DoomsdayClockSpeed } from "../core/game/DoomsdayClock";
import {
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  HumansVsNations,
  UnitType,
} from "../core/game/Game";
import { UserSettings } from "../core/game/UserSettings";
import {
  ClientInfo,
  GameConfig,
  isValidGameID,
  LOBBY_QUEUE_CUTOFF_MS,
  LobbyInfoEvent,
  MAX_NATIONS,
  MAX_TRIBES,
  TeamCountConfig,
} from "../core/Schemas";
import { createLobby, getUserMe, queueLobby, setLobbyListed } from "./Api";
import "./components/baseComponents/Modal";
import { BaseModal } from "./components/BaseModal";
import "./components/ConfirmDialog";
import { CopyButton } from "./components/CopyButton";
import "./components/GameConfigSettings";
import "./components/InputCard";
import "./components/InsufficientCurrencyDialog";
import "./components/ListLobbyDialog";
import { ListLobbyOptions } from "./components/ListLobbyDialog";
import "./components/LobbyPlayerView";
import "./components/PlutoniumIcon";
import "./components/ToggleInputCard";
import "./components/TspLobbyProfile";
import { modalHeader } from "./components/ui/ModalHeader";
import { fetchCosmetics, InsufficientCurrency } from "./Cosmetics";
import { crazyGamesSDK } from "./CrazyGamesSDK";
import { HIDDEN_MODES } from "./HiddenModes";
import { JoinLobbyEvent } from "./Main";
import { terrainMapFileLoader } from "./TerrainMapFileLoader";
import {
  getBotsForCompactMap,
  getNationsForCompactMap,
  getRandomMapType,
  getUpdatedDisabledUnits,
  parseBoundedFloatFromInput,
  parseBoundedIntegerFromInput,
  preventDisallowedKeys,
  sliderToNationsConfig,
  toOptionalNumber,
} from "./utilities/GameConfigHelpers";
import { notableLobbySettings } from "./utilities/LobbySettingsSummary";
import { getMapName } from "./Utils";

@customElement("host-lobby-modal")
export class HostLobbyModal extends BaseModal {
  @state() private selectedMap: GameMapType = GameMapType.World;
  @state() private selectedDifficulty: Difficulty = Difficulty.Easy;
  @state() private nations: number = 0;
  @state() private defaultNationCount: number = 0;
  @state() private gameMode: GameMode = GameMode.FFA;
  @state() private teamCount: TeamCountConfig = 2;

  constructor() {
    super();
    this.id = "page-host-lobby";
  }
  @state() private bots: number = 400;
  @state() private spawnImmunity: boolean = false;
  @state() private spawnImmunityDurationMinutes: number | undefined = undefined;
  @state() private infiniteGold: boolean = false;
  @state() private donateGold: boolean = false;
  @state() private infiniteTroops: boolean = false;
  @state() private donateTroops: boolean = false;
  @state() private maxTimer: boolean = false;
  @state() private maxTimerValue: number | undefined = undefined;
  @state() private startDelayValue: number | undefined = 3;
  @state() private instantBuild: boolean = false;
  @state() private randomSpawn: boolean = false;
  @state() private compactMap: boolean = false;
  @state() private goldMultiplier: boolean = false;
  @state() private goldMultiplierValue: number | undefined = undefined;
  @state() private startingGold: boolean = false;
  @state() private startingGoldValue: number | undefined = undefined;
  @state() private customAlliances: boolean = false;
  @state() private customAllianceMinutes: number | undefined = undefined;
  @state() private doomsdayClock: boolean = false;
  @state() private doomsdayClockSpeed: DoomsdayClockSpeed = "normal";
  @state() private overtime: boolean = false;
  @state() private overtimeStartMinutes: number | undefined = undefined;
  @state() private anonymizeNames: boolean = false;
  @state() private nameReveals: string[] = [];
  @state() private whitelistEnabled: boolean = false;
  @state() private allowedPublicIds: string = "";
  @state() private waterNukes: boolean = false;
  @state() private fogOfWar: boolean = false;
  @state() private timeWarp: boolean = false;
  @state() private selectSilo: boolean = false;
  @state() private airports: boolean = false;
  @state() private homeEconomy: boolean = false;
  @state() private troopsAndWorkers: boolean = false;
  @state() private bossMode: boolean = false;
  @state() private zilkaMode: boolean = false;
  @state() private strongNations: boolean = false;
  @state() private improvedTeams: boolean = false;
  @state() private improvedTeamsSides: "red_left" | "red_right" | "random" =
    "red_left";
  @state() private kingOfTheHill: boolean = false;
  @state() private kingOfTheHill2: boolean = false;
  @state() private kingOfTheHill2Minutes: number = 5;
  @state() private kingOfTheHill2ArmyShare: number = 30;
  // TeamStats.Pro: players the host moved to a team
  @state() private teamPins: { clientID: string; team: number }[] = [];
  // TeamStats.Pro: why creating the lobby failed (shown in the side panel)
  @state() private createError: string | null = null;
  private createTimer: ReturnType<typeof setTimeout> | null = null;
  // TeamStats.Pro: tab of the create-lobby window
  @state() private tab:
    | "map"
    | "gamemodes"
    | "mode"
    | "options"
    | "units"
    | "players"
    | "profile" = "map";
  @state() private lobbyId = "";
  @state() private lobbyUrlSuffix = "";
  @state() private clients: ClientInfo[] = [];
  @state() private useRandomMap: boolean = false;
  @state() private disabledUnits: UnitType[] = [];
  @state() private hostCheatsEnabled: boolean = false;
  @state() private hostCheatInfiniteGold: boolean = false;
  @state() private hostCheatInfiniteTroops: boolean = false;
  @state() private hostCheatGoldMultiplier: boolean = false;
  @state() private hostCheatGoldMultiplierValue: number | undefined = undefined;
  @state() private hostCheatStartingGold: boolean = false;
  @state() private hostCheatStartingGoldValue: number | undefined = undefined;
  @state() private lobbyCreatorClientID: string = "";
  @state() private lobbyStartAt: number | null = null;
  @state() private serverTimeOffset: number = 0;
  // Whether this user may actually make the lobby public (the API's
  // canCreatePublicLobbies entitlement, or anyone in dev). The toggle itself
  // is always shown.
  @state() private canListPublicly: boolean = false;
  @state() private publiclyListed: boolean = false;
  // TeamStats.Pro "Public game": listed on the game's home page (teamstats/front.cjs /api/tsp/public)
  @state() private tspPublic = false;
  @state() private tspPublicBusy = false;
  @state() private showSubscriptionRequired: boolean = false;
  @state() private showListLobbyDialog: boolean = false;
  // Server timestamp when the listed lobby auto-starts (from lobby info).
  @state() private autoStartAt: number | null = null;
  // The host paid to put the listed lobby in the public Special queue.
  @state() private queued: boolean = false;
  // Queue price from cosmetics.json; the Queue button hides without it.
  @state() private queuePriceHard: number | null = null;
  @state() private queueRequestInFlight: boolean = false;
  @state() private showQueueConfirm: boolean = false;
  @state() private insufficientInfo: InsufficientCurrency | null = null;
  private hardBalance = 0;

  @property({ attribute: false }) eventBus: EventBus | null = null;
  // Timers for debouncing slider changes
  private botsUpdateTimer: number | null = null;
  private nationsUpdateTimer: number | null = null;
  private mapLoader = terrainMapFileLoader;
  private userSettings = new UserSettings();

  private leaveLobbyOnClose = true;

  // Guards against overlapping listing requests: rapid Public/Private clicks
  // could otherwise be applied out of order by the server, leaving the UI
  // showing the opposite of the real listed state.
  private listingRequestInFlight = false;

  private readonly handleLobbyInfo = (event: LobbyInfoEvent) => {
    const lobby = event.lobby;
    if (!this.lobbyId || lobby.gameID !== this.lobbyId) {
      return;
    }
    if ("serverTime" in lobby && typeof lobby.serverTime === "number") {
      this.serverTimeOffset = calculateServerTimeOffset(lobby.serverTime);
    }
    this.lobbyStartAt = lobby.startsAt ?? null;
    this.lobbyCreatorClientID = lobby.lobbyCreatorClientID ?? "";
    if (lobby.clients) {
      this.clients = lobby.clients;
    }
    // The server can delist on its own (duplicate creator / cap overflow
    // resolved by the master); follow its state unless our own toggle
    // request is mid-flight.
    if (!this.listingRequestInFlight && lobby.listed !== undefined) {
      this.publiclyListed = lobby.listed;
    }
    this.autoStartAt = lobby.autoStartAt ?? null;
    this.queued = lobby.queued ?? false;
  };

  private getRandomString(): string {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from(
      { length: 5 },
      () => chars[Math.floor(Math.random() * chars.length)],
    ).join("");
  }

  private async buildLobbyUrl(): Promise<string> {
    if (crazyGamesSDK.isOnCrazyGames()) {
      const link = crazyGamesSDK.createInviteLink(this.lobbyId);
      if (link !== null) {
        return link;
      }
    }
    // window.location.origin is deliberate here, NOT ClientEnv.shareOrigin():
    // this URL only ever reaches history.replaceState (updateLobbyHistory), and
    // replaceState to a different origin throws a SecurityError. The link the
    // host actually shares is built separately by copy-button, which does use
    // shareOrigin.
    return `${window.location.origin}${ClientEnv.gamePath(this.lobbyId)}?lobby&s=${encodeURIComponent(this.lobbyUrlSuffix)}`;
  }

  private async constructUrl(): Promise<string> {
    this.lobbyUrlSuffix = this.getRandomString();
    return await this.buildLobbyUrl();
  }

  private updateHistory(url: string): void {
    if (crazyGamesSDK.isOnCrazyGames()) {
      return;
    }
    history.replaceState(null, "", url);
  }

  private updateLobbyHistory(lobbyUrl: string): void {
    if (crazyGamesSDK.isOnCrazyGames()) {
      return;
    }
    const lobbyIdHidden = !this.userSettings.lobbyIdVisibility();
    history.replaceState(null, "", lobbyIdHidden ? "/streamer-mode" : lobbyUrl);
  }

  private startLobbyUpdates() {
    this.stopLobbyUpdates();
    if (!this.eventBus) {
      console.warn(
        "HostLobbyModal: eventBus not set, cannot subscribe to lobby updates",
      );
      return;
    }
    this.eventBus.on(LobbyInfoEvent, this.handleLobbyInfo);
  }

  private stopLobbyUpdates() {
    this.eventBus?.off(LobbyInfoEvent, this.handleLobbyInfo);
  }

  protected renderHeaderSlot() {
    return modalHeader({
      titleContent: html`
        <span
          class="text-white text-xl lg:text-2xl font-bold uppercase tracking-widest break-words hyphens-auto"
        >
          ${translateText("host_modal.title")}
        </span>
      `,
      onBack: () => {
        this.leaveLobbyOnClose = true;
        this.close();
      },
      ariaLabel: translateText("common.back"),
      // Both answer "get my friends into this lobby", so they sit together —
      // the host is the player holding the code and deciding who joins, and
      // was the one surface the invite button originally missed. Paired behind
      // a wrapper only when the invite is present, so a browser renders exactly
      // the markup it did before.
      // TeamStats.Pro: no lobby-code box here; the side panel's
      // "Copy invite link" is the one way to share the lobby.
      rightContent: undefined,
    });
  }

  // Private/Public segmented toggle in the header. Shown to everyone;
  // non-subscribers get a subscription-required dialog instead of a listing
  // request (the server re-checks the subscription regardless). Listing is
  // one-way (the server rejects unlisting), so the Private segment goes away
  // once the lobby is listed.
  private renderVisibilityToggle() {
    const segment = (labelKey: string, isPublic: boolean) => html`
      <button
        class="px-3 py-1 text-[10px] font-bold uppercase tracking-widest rounded-full transition-all ${this
          .publiclyListed === isPublic
          ? "bg-malibu-blue text-white"
          : "text-white/50 hover:text-white"}"
        @click=${() => this.handleVisibilitySelect(isPublic)}
      >
        ${translateText(labelKey)}
      </button>
    `;
    return html`
      <div
        class="flex items-center rounded-full border border-white/10 bg-white/5 p-0.5 shrink-0"
      >
        ${this.publiclyListed
          ? nothing
          : segment("host_modal.visibility_private", false)}
        ${segment("host_modal.visibility_public", true)}
      </div>
      ${this.renderAutoStartTimer()} ${this.renderQueueButton()}
    `;
  }

  // Listed lobbies only: pay plutonium to put the lobby in the public
  // Special queue, right behind the lobby that's counting down.
  private renderQueueButton() {
    if (!this.publiclyListed) return nothing;
    if (this.queued) {
      return html`<span
        class="px-3 py-1 text-[10px] font-bold uppercase tracking-widest rounded-full bg-green-500/15 text-green-400 border border-green-500/30 shrink-0"
        >${translateText("host_modal.queued")}</span
      >`;
    }
    // Gone once the lobby is starting or about to auto-start, so the host
    // can't pay for a spot it starts before reaching (the server refuses
    // too).
    if (
      this.queuePriceHard === null ||
      this.lobbyStartAt !== null ||
      (this.autoStartAt !== null &&
        getSecondsUntilServerTimestamp(
          this.autoStartAt,
          this.serverTimeOffset,
        ) *
          1000 <
          LOBBY_QUEUE_CUTOFF_MS)
    ) {
      return nothing;
    }
    return html`<button
      class="flex items-center gap-1.5 px-3 py-1 text-[10px] font-bold uppercase tracking-widest rounded-full bg-green-500/15 text-green-400 border border-green-500/30 hover:bg-green-500/25 transition-all shrink-0 disabled:opacity-50"
      title=${translateText("host_modal.queue_tooltip")}
      ?disabled=${this.queueRequestInFlight}
      @click=${() => (this.showQueueConfirm = true)}
    >
      ${translateText("host_modal.queue")}
      <plutonium-icon .size=${12}></plutonium-icon>
      <span class="tabular-nums">${this.queuePriceHard}</span>
    </button>`;
  }

  private async handleQueue() {
    const price = this.queuePriceHard;
    if (this.queueRequestInFlight || price === null || !this.lobbyId) return;
    this.queueRequestInFlight = true;
    const result = await queueLobby(this.lobbyId);
    this.queueRequestInFlight = false;
    if (result.ok) {
      this.queued = true;
      return;
    }
    if (result.error === "insufficient_balance") {
      this.insufficientInfo = {
        currency: translateText("cosmetics.hard"),
        shortfall: Math.max(1, price - this.hardBalance),
        item: translateText("host_modal.queue_item"),
        canTopUp: true,
      };
      return;
    }
    showToast(translateText("host_modal.queue_failed"), "red", 3000);
  }

  // Countdown until the listed lobby starts automatically (hosts can't sit
  // on a public listing). Hidden once the real start countdown is running —
  // the Start button shows that one.
  private renderAutoStartTimer() {
    if (
      !this.publiclyListed ||
      this.autoStartAt === null ||
      this.lobbyStartAt !== null
    ) {
      return nothing;
    }
    const seconds = getSecondsUntilServerTimestamp(
      this.autoStartAt,
      this.serverTimeOffset,
    );
    return html`<span
      class="text-amber-300 text-xs font-bold tabular-nums shrink-0"
      title=${translateText("host_modal.auto_start_timer")}
      >${renderDuration(seconds)}</span
    >`;
  }

  private handleVisibilitySelect(isPublic: boolean) {
    if (
      this.listingRequestInFlight ||
      isPublic === this.publiclyListed ||
      !this.lobbyId
    ) {
      return;
    }
    if (isPublic && !this.canListPublicly) {
      this.showSubscriptionRequired = true;
      return;
    }
    if (isPublic) {
      // Listing needs the host's start time and player cap first.
      this.showListLobbyDialog = true;
      return;
    }
    void this.handlePublicListingToggle(isPublic);
  }

  // TeamStats.Pro: "Public game" switch. On = the lobby shows on the home page of the game, where
  // anyone (guests too) can join it; it drops off when the game starts or the lobby closes.
  private renderTspPublicToggle() {
    if (!this.lobbyId) return nothing;
    return html`<button
      type="button"
      style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:8px 12px;border-radius:12px;border:1px solid ${this
        .tspPublic
        ? "rgba(87,230,255,.45)"
        : "rgba(255,255,255,.1)"};background:${this.tspPublic
        ? "rgba(87,230,255,.08)"
        : "rgba(255,255,255,.03)"};color:#edf2f7;cursor:pointer;text-align:left;flex:none"
      ?disabled=${this.tspPublicBusy}
      @click=${() => void this.tspSetPublic(!this.tspPublic)}
      title=${this.tspPublic
        ? "Listed on the home page, anyone can join. Click to make it private."
        : "Only people with the invite link can join. Click to list it on the home page."}
    >
      <span
        style="font:800 11px Inter,system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase"
        >${this.tspPublic ? "Public game" : "Private game"}</span
      >
      <span
        class="ts-switch ${this.tspPublic ? "on" : ""}"
        aria-hidden="true"
      ></span>
    </button>`;
  }

  private async tspSetPublic(on: boolean) {
    if (!this.lobbyId || this.tspPublicBusy) return;
    this.tspPublicBusy = true;
    try {
      const r = await fetch("/api/tsp/public", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameID: this.lobbyId, public: on }),
      });
      const d = (await r.json().catch(() => ({}))) as {
        public?: boolean;
        error?: string;
      };
      if (!r.ok) throw new Error(d.error ?? "Could not change it");
      this.tspPublic = d.public === true;
      showToast(
        this.tspPublic
          ? "Your lobby is public on the home page"
          : "Your lobby is private again",
        "green",
        1800,
      );
    } catch (e) {
      showToast(String((e as Error).message || e), "red", 2500);
    } finally {
      this.tspPublicBusy = false;
    }
  }

  // TeamStats.Pro: our own game modes, each with a short explanation
  private renderGamemodes() {
    const card = (
      on: boolean,
      icon: string,
      title: string,
      text: string,
      toggle: () => void,
      extra: unknown = nothing,
    ) =>
      html`<div class="ts-mode ${on ? "ts-mode-on" : ""}">
        <button type="button" class="ts-mode-head" @click=${toggle}>
          <span class="ts-mode-ico">${icon}</span>
          <span class="ts-mode-title">${title}</span>
          <span class="ts-switch ${on ? "on" : ""}" aria-hidden="true"></span>
        </button>
        <p class="ts-mode-text">${text}</p>
        ${extra}
      </div>`;
    return html`<section class="ts-modes-tab">
      <div class="ts-modes-intro">
        <h3 class="ts-h">TeamStats Gamemodes</h3>
        <p>Our own rules on top of the normal game. Mix them as you like.</p>
      </div>
      <div class="ts-mode-grid">
        ${card(
          this.fogOfWar,
          "🌫",
          "Fog of War",
          "You only see around your land and units. Warships, SAMs and ports see further, so scout. Spawns are hidden while players pick a spot. Your own nuke lights up its flight and the blast for a few seconds.",
          () => {
            this.fogOfWar = !this.fogOfWar;
            this.putGameConfig();
          },
        )}
        ${card(
          this.kingOfTheHill,
          "👑",
          "King of the Hill",
          "The biggest player wears the crown and collects crown time. If the game has a Game length, whoever held the crown longest when the time runs out wins (in teams: the team's total). Without one the game ends as usual and crown time is just for glory.",
          () => {
            this.kingOfTheHill = !this.kingOfTheHill;
            if (this.kingOfTheHill) this.kingOfTheHill2 = false;
            this.putGameConfig();
          },
          this.kingOfTheHill
            ? html`<span class="ts-mode-hint"
                >⏱ Time limit is optional: turn on <b>Game length</b> in Options
                (recommended: 30 min). Without it the game ends as usual.</span
              >`
            : nothing,
        )}
        ${HIDDEN_MODES.selectSilo // hidden, see HiddenModes.ts
          ? nothing
          : card(
              this.selectSilo,
              "🚀",
              "Select Silo mode",
              "Number your missile silos 1-9 (click a silo, pick a number). With a nuke selected, the mouse wheel switches the launch silo in number order, so you can fire from a farther silo and fly around SAMs. Without picking one, the nearest ready silo fires as usual.",
              () => {
                this.selectSilo = !this.selectSilo;
                this.putGameConfig();
              },
            )}
        ${card(
          this.homeEconomy,
          "🏝",
          "Self Economy",
          "No trade with anyone else, allies included. Trade ships sail between your own ports, and every train stop pays a flat 35k gold.",
          () => {
            this.homeEconomy = !this.homeEconomy;
            this.putGameConfig();
          },
        )}
      </div>
      <div class="ts-modes-wip">
        <div class="ts-modes-wip-head">
          <h4>🚧 Work in progress</h4>
          <p>
            Still being built and tested. They work, but rules and balance can
            change.
          </p>
        </div>
        <div class="ts-mode-grid">
          ${card(
            this.improvedTeams,
            "🏹",
            "Improved Teams",
            "Teams that see what their mates do. Arrows on the map show every attack (who hits whom, with the troops sent), and your team's troop and gold gifts of the last minute (green = troops, gold = gold) plus where your team's boats are going. Attacks on your team glow red. Everyone starts with a city already built and 50% more troops. Sent troops travel by train or ship (no rail or port link = no sending). Submarines: hidden, sonar, torpedoes, atom bomb. Warships repair at allied ports and, like submarines, sail out of a falling nuke's blast. Always 2 teams, each on its own side of the map (players are never mixed; pick below which side Red starts on). The map's nations are pirates: each holds its whole island from the start, has 2 warships, never attacks first, fights back, and keeps a treasury (1M gold, growing) for whoever conquers it. Turns on Teams (2) and troop/gold donations.",
            () => {
              this.improvedTeams = !this.improvedTeams;
              if (this.improvedTeams) {
                if (this.gameMode !== GameMode.Team) {
                  this.gameMode = GameMode.Team;
                }
                this.teamCount = 2;
                this.donateGold = true;
                this.donateTroops = true;
              }
              this.putGameConfig();
            },
            this.improvedTeams
              ? html`<div class="ts-mode-field ts-mode-sides">
                  Red team spawns:
                  ${(
                    [
                      ["red_left", "Left"],
                      ["red_right", "Right"],
                      ["random", "Random"],
                    ] as const
                  ).map(
                    ([value, label]) =>
                      html`<button
                        type="button"
                        class=${this.improvedTeamsSides === value ? "on" : ""}
                        @click=${() => {
                          this.improvedTeamsSides = value;
                          this.putGameConfig();
                        }}
                      >
                        ${label}
                      </button>`,
                  )}
                </div>`
              : nothing,
          )}
          ${card(
            this.zilkaMode,
            "🎖️",
            "Commanders & Buffs",
            "Pick a commander before you spawn: Warlord (cities hold 40k troops instead of 25k, faster growth and attacks), Banker (half price buildings, more trade, train and conquest gold), Scientist (2x faster, 40% cheaper, 25% bigger nukes, half price silos), Tank (2x stronger, cheaper, wider defense posts, +10k troops each) or Pirate (ships 100k, cheap ports, more gold from captured trade ships). Each has an ultimate with a 5 min cooldown, unlocked for good by a level 5 city / level 5 port or factory / level 3 silo / 6 defense posts; the Pirate's level 3 warship turns all its warships into SAMs. From minute 5 neutral buildings appear on the map: hold the tile for 10 s to capture an Oil Refinery (3x gold income) or Mercenary Barracks (+0.5% growth, +100k max troops). Nukes can't destroy them; they move after 3 min. From minute 20 THE STATE appears between the two biggest players: $10M and 5 min of 2x attacks, 2x nukes, 2x vision and +250k troops. With Fog of War the fog stays for dead players and spectators.",
            () => {
              this.zilkaMode = !this.zilkaMode;
              this.putGameConfig();
            },
            html`<span class="ts-mode-hint">✍️ Created by <b>Zilka</b></span>`,
          )}
          ${card(
            this.strongNations,
            "🤖",
            "Humans vs Strong Nations",
            "All humans are one team against a team of strong AI nations. The nations play together like a good squad: they pick one target and hit it together, keep their troops near the fastest growth, send troops and gold to the teammates on the front and hit back when attacked. They always use the best (Impossible) tactics but have the same troops as you; pick difficulty Impossible to also give them +25% troops. Nations count: same as humans unless you set it in Options. Turns on Humans vs Nations.",
            () => {
              this.strongNations = !this.strongNations;
              if (this.strongNations) {
                this.bossMode = false;
                this.gameMode = GameMode.Team;
                this.teamCount = HumansVsNations;
                this.donateGold = true;
                this.donateTroops = true;
              }
              this.putGameConfig();
            },
          )}
          ${card(
            this.bossMode,
            "👹",
            "Boss Mode",
            "You (the host) are the boss, everyone else is one team against you and can send each other troops and gold. You pick your spawn first (it is locked), then the challengers pick theirs. The boss starts on a bigger region, has Self Economy (own ports trade with each other, every train stop pays 35k, no trade with anyone) and about 70% of the whole team's troop growth. Challengers start with 5M gold and earn double gold. No nations, no MIRVs, 90 s PVP protection at the start. Kill the boss to win; the boss wins by wiping out the team. Turns on Teams (2).",
            () => {
              this.bossMode = !this.bossMode;
              if (this.bossMode) {
                this.strongNations = false;
                this.gameMode = GameMode.Team;
                this.teamCount = 2;
                this.donateGold = true;
                this.donateTroops = true;
              }
              this.putGameConfig();
            },
          )}
          ${card(
            this.troopsAndWorkers,
            "⚒️",
            "Troops and Workers",
            "The old OpenFront slider is back. Your population is split into troops and workers: troops attack and defend, workers make the gold (there is no flat income). A slider under your troop bar sets the split (start 70% troops). More workers = much more gold but a smaller army, so you can build an economy and switch back to troops before a war (troops come back slowly, about 1% of your cap per second). Nukes kill workers too.",
            () => {
              this.troopsAndWorkers = !this.troopsAndWorkers;
              this.putGameConfig();
            },
          )}
          ${card(
            this.airports,
            "✈️",
            "Airports and Planes",
            "Ports become airports, built anywhere on your land (also on maps without water). Trade ships become cargo planes flying straight between airports, longer flights pay more. Boats become troop planes: pick any land tile, troops take off from your nearest land and land right there (free and no cooldown, like a boat, max 3 in the air). Warships become fighters that take off from an airport, patrol and shoot planes down. Only fighters can hit planes: SAMs and nukes cannot.",
            () => {
              this.airports = !this.airports;
              this.putGameConfig();
            },
          )}
          ${HIDDEN_MODES.timeWarp // hidden, see HiddenModes.ts
            ? nothing
            : card(
                this.timeWarp,
                "⏳",
                "OpenFront 4D",
                "Time is the fourth dimension. Look back up to 15 s to see how the map changed, and a forecast shows where boats land and how far attacks get in the next 10 s. Twice per game a Time Echo gives back the land you lost in the last 10 s and freezes attacks on you for 5 s (costs 30% of your gold, at least 100K).",
                () => {
                  this.timeWarp = !this.timeWarp;
                  this.putGameConfig();
                },
              )}
          ${HIDDEN_MODES.kingOfTheHill2 // hidden, see HiddenModes.ts
            ? nothing
            : card(
                this.kingOfTheHill2,
                "🏰",
                "King of the Hill 2",
                "A throne stands on the land nearest the map center (the middle island on Surrounded-like maps). Own a tile in the throne zone and station troops there: the side with the biggest garrison reigns. The reign clock only runs while the garrison is a big part of your whole army and you pay gold every second, and the longer you reign the more gold and troops each second costs. A bigger garrison takes the throne over. First to reach the reign time wins (teams share garrison and reign). Land size does not win.",
                () => {
                  this.kingOfTheHill2 = !this.kingOfTheHill2;
                  if (this.kingOfTheHill2) this.kingOfTheHill = false;
                  this.putGameConfig();
                },
                this.kingOfTheHill2
                  ? html`<label class="ts-mode-field"
                        >Reign to win
                        <input
                          type="number"
                          min="1"
                          max="60"
                          .value=${String(this.kingOfTheHill2Minutes)}
                          @input=${this.handleKoth2MinutesInput}
                          @keydown=${this.handleOvertimeMinutesKeyDown}
                        />
                        min</label
                      ><label class="ts-mode-field"
                        >Garrison at least
                        <input
                          type="number"
                          min="5"
                          max="90"
                          .value=${String(this.kingOfTheHill2ArmyShare)}
                          @input=${this.handleKoth2ShareInput}
                          @keydown=${this.handleOvertimeMinutesKeyDown}
                        />
                        % of army</label
                      >`
                  : nothing,
              )}
        </div>
      </div>
      <div class="ts-mode-notes">
        <div>
          <b>👥 Manual teams</b> In team mode, open the Players tab and drag a
          player (or tap the player, then the team) to move them.
        </div>
        <div>
          <b>⏱ Scheduled start</b> Pick "Start in" next to Start Game: the
          countdown starts the game for everyone.
        </div>
      </div>
    </section>`;
  }

  // TeamStats.Pro: tabs of the create-lobby window
  private renderTabs() {
    const players = this.clients.filter((c) => !c.spectator).length;
    const tabs: [typeof this.tab, string, string][] = [
      ["map", translateText("map.map"), "🗺"],
      ["gamemodes", "TeamStats Gamemodes", "⭐"],
      ["mode", translateText("host_modal.tribes_and_nations"), "⚔"],
      ["options", translateText("game_settings.options"), "⚙"],
      ["units", translateText("game_settings.disable_units"), "🚫"],
      ["players", `${translateText("host_modal.players")} (${players})`, "👥"],
      ["profile", "Your Profile and settings", "👤"],
    ];
    return html`<nav class="ts-tabs" role="tablist">
      ${tabs.map(
        ([key, label, icon]) =>
          html`<button
            type="button"
            role="tab"
            aria-selected=${this.tab === key}
            class="ts-tab ${this.tab === key ? "ts-tab-on" : ""}"
            @click=${() => (this.tab = key)}
          >
            <span class="ts-tab-ico">${icon}</span><span>${label}</span>
          </button>`,
      )}
    </nav>`;
  }

  // TeamStats.Pro: pick when the game starts after pressing Start (the
  // server's start delay); the countdown then starts it for everyone.
  private renderStartIn() {
    const options: [number, string][] = [
      [3, "Now"],
      [60, "1 min"],
      [120, "2 min"],
      [300, "5 min"],
      [600, "10 min"],
      [900, "15 min"],
    ];
    const current = this.startDelayValue ?? 0;
    const counting = this.lobbyStartAt !== null;
    return html`<div class="ts-startin">
      <span class="ts-side-label">Start in</span>
      ${options.map(
        ([seconds, label]) =>
          html`<button
            type="button"
            class="ts-startin-b ${current === seconds ? "on" : ""}"
            ?disabled=${counting}
            @click=${() => {
              this.startDelayValue = seconds;
              this.putGameConfig();
            }}
          >
            ${label}
          </button>`,
      )}
    </div>`;
  }

  // TeamStats.Pro: what the lobby is set to, always in view
  private renderSideSummary() {
    const config = this.currentConfig() as unknown as GameConfig;
    const mapName = this.useRandomMap
      ? translateText("map.random")
      : (getMapName(this.selectedMap) ?? String(this.selectedMap));
    let thumb: string | null = null;
    if (!this.useRandomMap) {
      try {
        thumb = terrainMapFileLoader.getMapData(this.selectedMap).webpPath;
      } catch {
        thumb = null;
      }
    }
    const mode =
      this.gameMode === GameMode.Team
        ? typeof this.teamCount === "number"
          ? translateText("public_lobby.teams", { num: this.teamCount })
          : this.teamCount === HumansVsNations
            ? translateText("public_lobby.teams_hvn")
            : translateText(`host_modal.teams_${this.teamCount}`)
        : translateText("game_mode.ffa");
    const settings = notableLobbySettings(config, this.nations);
    const players = this.clients.filter((c) => !c.spectator).length;
    const link = `${location.origin}/game/${this.lobbyId}`;
    // Streamer mode (hidden lobby ID): the code is masked on screen, the copied link is complete
    const hidden = !this.userSettings.lobbyIdVisibility();
    const shown = link.replace(/^https?:\/\//, "");
    return html`
      <div class="ts-side-map" @click=${() => (this.tab = "map")}>
        ${thumb
          ? html`<img src=${thumb} alt="" />`
          : html`<div class="ts-side-map-q">?</div>`}
        <div class="ts-side-map-name">${mapName}</div>
      </div>
      <div class="ts-side-facts">
        <div>
          <span>${translateText("host_modal.mode")}</span><b>${mode}</b>
        </div>
        <div>
          <span>${translateText("difficulty.difficulty")}</span
          ><b
            >${translateText(
              `difficulty.${String(this.selectedDifficulty).toLowerCase()}`,
            )}</b
          >
        </div>
        <div>
          <span>${translateText("host_modal.players")}</span><b>${players}</b>
        </div>
        <div>
          <span>Bots / Nations</span><b>${this.bots} / ${this.nations}</b>
        </div>
      </div>
      <div class="ts-side-opts">
        <div class="ts-side-label">Enabled</div>
        ${settings.length === 0
          ? html`<div class="ts-side-none">Standard rules</div>`
          : settings.map(
              (s) =>
                html`<span class="ts-opt"
                  >${s.label}${s.value &&
                  s.value !== translateText("common.enabled")
                    ? html` <b>${s.value}</b>`
                    : nothing}</span
                >`,
            )}
      </div>
      ${this.createError !== null && !this.lobbyId
        ? html`<div class="ts-create-error" role="alert">
            <b>Lobby not created</b>
            <span>${this.createError}</span>
            <button type="button" @click=${() => location.assign("/")}>
              Try again
            </button>
          </div>`
        : nothing}
      ${this.renderTspPublicToggle()}
      <button
        type="button"
        class="ts-invite"
        ?hidden=${this.createError !== null && !this.lobbyId}
        ?disabled=${!this.lobbyId}
        title=${hidden ? "" : link}
        @click=${async () => {
          // Never copy a link without the lobby code
          if (!this.lobbyId) return;
          try {
            await copyToClipboard(link);
            showToast("Invite link copied", "green", 1500);
          } catch {
            // Clipboard blocked: show the link so it can be copied by hand
            window.prompt("Copy the invite link:", link);
          }
        }}
      >
        <span>${this.lobbyId ? "Copy invite link" : "Creating lobby…"}</span
        ><small
          >${!this.lobbyId
            ? ""
            : hidden
              ? shown.replace(this.lobbyId, "••••••••")
              : shown}</small
        >
      </button>
    `;
  }

  protected renderBody() {
    const secondsRemaining =
      this.lobbyStartAt !== null
        ? getSecondsUntilServerTimestamp(
            this.lobbyStartAt,
            this.serverTimeOffset,
          )
        : null;
    const statusLabel =
      secondsRemaining === null
        ? this.queued
          ? translateText("host_modal.queued_waiting")
          : // TeamStats.Pro: the host may start alone (testing, a game vs bots)
            this.clients.length === 0
            ? translateText("host_modal.waiting")
            : translateText("game_settings.start")
        : // A queued lobby's countdown belongs to the public queue; the host
          // can't cancel it.
          translateText(
            this.queued ? "public_lobby.starting_in" : "host_modal.starting_in",
            { time: renderDuration(secondsRemaining) },
          );

    const inputCards = [
      html`<toggle-input-card
        .labelKey=${"game_settings.max_timer"}
        .checked=${this.maxTimer}
        .inputMin=${1}
        .inputMax=${120}
        .inputValue=${this.maxTimerValue}
        .inputAriaLabel=${translateText("game_settings.max_timer")}
        .inputPlaceholder=${translateText("game_settings.mins_placeholder")}
        .defaultInputValue=${30}
        .minValidOnEnable=${1}
        .onToggle=${this.handleMaxTimerToggle}
        .onInput=${this.handleMaxTimerValueChanges}
        .onKeyDown=${this.handleMaxTimerValueKeyDown}
      ></toggle-input-card>`,
      html`<input-card
        .labelKey=${"host_modal.start_delay"}
        .inputId=${"start-delay-value"}
        .inputMin=${0}
        .inputMax=${3600}
        .inputStep=${"1"}
        .inputValue=${this.startDelayValue}
        .inputAriaLabel=${translateText("host_modal.start_delay")}
        .inputPlaceholder=${"3"}
        .defaultInputValue=${3}
        .onChange=${this.handleStartDelayValueChanges}
        .onKeyDown=${this.handleStartDelayValueKeyDown}
      ></input-card>`,
      html`<toggle-input-card
        .labelKey=${"host_modal.player_immunity_duration"}
        .checked=${this.spawnImmunity}
        .inputMin=${0}
        .inputMax=${120}
        .inputStep=${1}
        .inputValue=${this.spawnImmunityDurationMinutes}
        .inputAriaLabel=${translateText("host_modal.player_immunity_duration")}
        .inputPlaceholder=${translateText("game_settings.mins_placeholder")}
        .defaultInputValue=${5}
        .minValidOnEnable=${0}
        .onToggle=${this.handleSpawnImmunityToggle}
        .onInput=${this.handleSpawnImmunityDurationInput}
        .onKeyDown=${this.handleSpawnImmunityDurationKeyDown}
      ></toggle-input-card>`,
      html`<toggle-input-card
        .labelKey=${"game_settings.custom_alliances"}
        .checked=${this.customAlliances}
        .inputMin=${0}
        .inputMax=${15}
        .inputStep=${1}
        .inputValue=${this.customAllianceMinutes}
        .inputAriaLabel=${translateText("game_settings.custom_alliances")}
        .inputPlaceholder=${translateText("game_settings.mins_placeholder")}
        .defaultInputValue=${0}
        .minValidOnEnable=${0}
        .zeroLabel=${`(${translateText("public_game_modifier.disable_alliances")})`}
        .onToggle=${this.handleCustomAlliancesToggle}
        .onInput=${this.handleCustomAllianceMinutesInput}
        .onKeyDown=${this.handleCustomAllianceMinutesKeyDown}
      ></toggle-input-card>`,
      html`<toggle-input-card
        .labelKey=${"game_settings.overtime"}
        .checked=${this.overtime}
        .inputMin=${1}
        .inputMax=${120}
        .inputStep=${1}
        .inputValue=${this.overtimeStartMinutes}
        .inputAriaLabel=${translateText("game_settings.overtime")}
        .inputPlaceholder=${translateText("game_settings.mins_placeholder")}
        .defaultInputValue=${30}
        .minValidOnEnable=${1}
        .onToggle=${this.handleOvertimeToggle}
        .onInput=${this.handleOvertimeMinutesInput}
        .onKeyDown=${this.handleOvertimeMinutesKeyDown}
      ></toggle-input-card>`,
      html`<toggle-input-card
        .labelKey=${"game_settings.gold_multiplier"}
        .checked=${this.goldMultiplier}
        .inputId=${"gold-multiplier-value"}
        .inputMin=${0.1}
        .inputMax=${1000}
        .inputStep=${"any"}
        .inputValue=${this.goldMultiplierValue}
        .inputAriaLabel=${translateText("game_settings.gold_multiplier")}
        .inputPlaceholder=${"2.0x"}
        .defaultInputValue=${2}
        .minValidOnEnable=${0.1}
        .onToggle=${this.handleGoldMultiplierToggle}
        .onChange=${this.handleGoldMultiplierValueChanges}
        .onKeyDown=${this.handleGoldMultiplierValueKeyDown}
      ></toggle-input-card>`,
      html`<toggle-input-card
        .labelKey=${"game_settings.starting_gold"}
        .checked=${this.startingGold}
        .inputId=${"starting-gold-value"}
        .inputMin=${0.1}
        .inputMax=${1000}
        .inputStep=${"any"}
        .inputValue=${this.startingGoldValue}
        .inputAriaLabel=${translateText("game_settings.starting_gold")}
        .inputPlaceholder=${"5"}
        .defaultInputValue=${5}
        .minValidOnEnable=${0.1}
        .onToggle=${this.handleStartingGoldToggle}
        .onChange=${this.handleStartingGoldValueChanges}
        .onKeyDown=${this.handleStartingGoldValueKeyDown}
      ></toggle-input-card>`,
      // A join whitelist and public listing are mutually exclusive (the
      // server rejects both combinations), so the control disappears while
      // the lobby is listed.
      ...(this.publiclyListed
        ? []
        : [
            html`<toggle-input-card
              .labelKey=${"host_modal.player_whitelist"}
              .checked=${this.whitelistEnabled}
              .inputType=${"text"}
              .inputId=${"allowed-public-ids"}
              .inputValue=${this.allowedPublicIds}
              .inputAriaLabel=${translateText("host_modal.player_whitelist")}
              .inputPlaceholder=${translateText(
                "host_modal.player_whitelist_placeholder",
              )}
              .onToggle=${this.handleWhitelistToggle}
              .onChange=${this.handleAllowedPublicIdsChange}
            ></toggle-input-card>`,
          ]),
    ];

    const hostCheatInputCards = [
      html`<toggle-input-card
        .labelKey=${"game_settings.gold_multiplier"}
        .checked=${this.hostCheatGoldMultiplier}
        .inputId=${"host-cheat-gold-multiplier-value"}
        .inputMin=${0.1}
        .inputMax=${1000}
        .inputStep=${"any"}
        .inputValue=${this.hostCheatGoldMultiplierValue}
        .inputAriaLabel=${translateText("game_settings.gold_multiplier")}
        .inputPlaceholder=${"2.0x"}
        .defaultInputValue=${2}
        .minValidOnEnable=${0.1}
        .onToggle=${this.handleHostCheatGoldMultiplierToggle}
        .onChange=${this.handleHostCheatGoldMultiplierValueChanges}
        .onKeyDown=${this.handleHostCheatGoldMultiplierValueKeyDown}
      ></toggle-input-card>`,
      html`<toggle-input-card
        .labelKey=${"game_settings.starting_gold"}
        .checked=${this.hostCheatStartingGold}
        .inputId=${"host-cheat-starting-gold-value"}
        .inputMin=${0.1}
        .inputMax=${1000}
        .inputStep=${"any"}
        .inputValue=${this.hostCheatStartingGoldValue}
        .inputAriaLabel=${translateText("game_settings.starting_gold")}
        .inputPlaceholder=${"5"}
        .defaultInputValue=${5}
        .minValidOnEnable=${0.1}
        .onToggle=${this.handleHostCheatStartingGoldToggle}
        .onChange=${this.handleHostCheatStartingGoldValueChanges}
        .onKeyDown=${this.handleHostCheatStartingGoldValueKeyDown}
      ></toggle-input-card>`,
    ];

    return html`
      <div class="ts-lobby flex flex-col h-full">
        ${this.renderTabs()}
        <div class="ts-lobby-main">
          <div
            class="ts-lobby-content flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6"
          >
            ${this.publiclyListed
              ? html`<div
                  class="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-medium text-amber-300"
                >
                  ${translateText("host_modal.settings_locked_listed")}
                </div>`
              : nothing}
            <!-- Players joined a listed lobby for its advertised settings, so
               they are frozen (the server rejects changes too). -->
            ${this.tab === "gamemodes" ? this.renderGamemodes() : nothing}
            ${this.tab === "profile"
              ? html`<tsp-lobby-profile
                  .clients=${this.clients}
                  .myClientID=${this.lobbyCreatorClientID}
                ></tsp-lobby-profile>`
              : nothing}
            <game-config-settings
              class="${this.tab === "players" ||
              this.tab === "gamemodes" ||
              this.tab === "profile"
                ? "hidden"
                : "block"} ${this.publiclyListed ? "opacity-60" : ""}"
              ?inert=${this.publiclyListed}
              .sectionGapClass=${"space-y-10"}
              .settings=${{
                map: {
                  selected: this.selectedMap,
                  useRandom: this.useRandomMap,
                  randomMapDivider: true,
                },
                difficulty: {
                  selected: this.selectedDifficulty,
                  disabled: this.nations === 0,
                },
                gameMode: {
                  selected: this.gameMode,
                },
                teamCount: {
                  selected: this.teamCount,
                },
                options: {
                  titleKey: "game_settings.options",
                  bots: {
                    value: this.bots,
                    labelKey: "game_settings.bots",
                    disabledKey: "common.disabled",
                  },
                  nations: {
                    value: this.nations,
                    defaultValue: this.defaultNationCount,
                    labelKey: "game_settings.nations",
                    disabledKey: "common.disabled",
                  },
                  toggles: [
                    {
                      labelKey: "game_settings.instant_build",
                      checked: this.instantBuild,
                    },
                    {
                      labelKey: "game_settings.random_spawn",
                      checked: this.randomSpawn,
                    },
                    {
                      labelKey: "host_modal.donate_gold",
                      checked: this.donateGold,
                    },
                    {
                      labelKey: "host_modal.donate_troops",
                      checked: this.donateTroops,
                    },
                    {
                      labelKey: "game_settings.infinite_gold",
                      checked: this.infiniteGold,
                    },
                    {
                      labelKey: "game_settings.infinite_troops",
                      checked: this.infiniteTroops,
                    },
                    {
                      labelKey: "game_settings.compact_map",
                      checked: this.compactMap,
                    },
                    {
                      labelKey: "host_modal.anonymous_players",
                      checked: this.anonymizeNames,
                    },
                    {
                      labelKey: "game_settings.water_nukes",
                      checked: this.waterNukes,
                    },
                    {
                      labelKey: "game_settings.doomsday_clock",
                      checked: this.doomsdayClock,
                      doomsdayClockSpeed: this.doomsdayClockSpeed,
                    },
                    // Host cheats and public listing are mutually exclusive
                    // (the server rejects both combinations), so the controls
                    // disappear while the lobby is listed.
                    ...(this.publiclyListed
                      ? []
                      : [
                          {
                            labelKey: "host_modal.host_cheats",
                            checked: this.hostCheatsEnabled,
                          },
                        ]),
                  ],
                  inputCards,
                },
                hostCheats: {
                  titleKey: "host_modal.host_cheats",
                  visible: this.hostCheatsEnabled && !this.publiclyListed,
                  toggles: [
                    {
                      labelKey: "game_settings.infinite_gold",
                      checked: this.hostCheatInfiniteGold,
                    },
                    {
                      labelKey: "game_settings.infinite_troops",
                      checked: this.hostCheatInfiniteTroops,
                    },
                  ],
                  inputCards: hostCheatInputCards,
                },
                unitTypes: {
                  titleKey: "game_settings.disable_units",
                  disabledUnits: this.disabledUnits,
                },
              }}
              @map-selected=${this.handleConfigMapSelected}
              @random-map-selected=${this.handleConfigRandomMapSelected}
              @difficulty-selected=${this.handleConfigDifficultySelected}
              @doomsday-clock-speed-selected=${this
                .handleConfigDoomsdayClockSpeedSelected}
              @game-mode-selected=${this.handleConfigGameModeSelected}
              @team-count-selected=${this.handleConfigTeamCountSelected}
              @bots-changed=${this.handleBotsChange}
              @nations-changed=${this.handleNationsChange}
              @option-toggle-changed=${this.handleConfigOptionToggleChanged}
              @host-cheat-toggle-changed=${this
                .handleConfigHostCheatToggleChanged}
              @unit-toggle-changed=${this.handleConfigUnitToggleChanged}
              .section=${this.tab === "players" ||
              this.tab === "gamemodes" ||
              this.tab === "profile"
                ? "map"
                : this.tab}
            ></game-config-settings>

            <lobby-player-view
              class=${this.tab === "players" ? "block" : "hidden"}
              .gameMode=${this.gameMode}
              .clients=${this.clients}
              .lobbyCreatorClientID=${this.lobbyCreatorClientID}
              .currentClientID=${this.lobbyCreatorClientID}
              .teamCount=${this.teamCount}
              .nationCount=${this.nations}
              .onKickPlayer=${this.publiclyListed
                ? undefined
                : (clientID: string) => this.kickPlayer(clientID)}
              .onToggleNameReveal=${this.publiclyListed
                ? undefined
                : (clientID: string) => this.toggleNameReveal(clientID)}
              .nameReveals=${this.nameReveals}
              .anonymizeNames=${this.anonymizeNames}
              .onMovePlayer=${(clientID: string, team: number) => {
                this.teamPins = [
                  ...this.teamPins.filter((p) => p.clientID !== clientID),
                  { clientID, team },
                ];
                this.putGameConfig();
              }}
            ></lobby-player-view>
          </div>

          <!-- TeamStats.Pro side panel: map, mode, options, invite link, start -->
          <aside class="ts-side">
            ${this.renderSideSummary()}
            <div class="ts-start">
              ${this.renderStartIn()}
              <o-button
                variant=${secondsRemaining !== null ? "warning" : "primary"}
                width="block"
                size="lg"
                .title=${statusLabel}
                .uppercase=${secondsRemaining === null}
                ?disable=${this.queued ||
                (this.lobbyStartAt === null && this.clients.length < 1)}
                @click=${this.toggleGameStartTimer}
              ></o-button>
            </div>
          </aside>
        </div>

        ${this.showListLobbyDialog
          ? html`<list-lobby-dialog
              .currentPlayers=${this.clients.length}
              @cancel=${() => (this.showListLobbyDialog = false)}
              @confirm=${(e: CustomEvent<ListLobbyOptions>) => {
                this.showListLobbyDialog = false;
                void this.handlePublicListingToggle(true, e.detail);
              }}
            ></list-lobby-dialog>`
          : ""}
        ${this.showQueueConfirm && this.queuePriceHard !== null
          ? html`<confirm-dialog
              .heading=${translateText("host_modal.queue_confirm_title")}
              .message=${translateText("host_modal.queue_confirm_body", {
                price: this.queuePriceHard,
              })}
              variant="warning"
              .confirmText=${translateText("host_modal.queue_confirm")}
              @cancel=${() => (this.showQueueConfirm = false)}
              @confirm=${() => {
                this.showQueueConfirm = false;
                void this.handleQueue();
              }}
            ></confirm-dialog>`
          : ""}
        <insufficient-currency-dialog
          .info=${this.insufficientInfo}
          @close=${() => (this.insufficientInfo = null)}
        ></insufficient-currency-dialog>
        ${this.showSubscriptionRequired
          ? html`<confirm-dialog
              .heading=${translateText(
                "host_modal.subscription_required_title",
              )}
              .message=${translateText("host_modal.subscription_required_body")}
              variant="warning"
              .showClose=${true}
              .buttons=${"confirmOnly"}
              .confirmText=${translateText("host_modal.view_subscriptions")}
              @cancel=${() => (this.showSubscriptionRequired = false)}
              @confirm=${() => {
                this.showSubscriptionRequired = false;
                window.location.href = "/#modal=store&tab=subscriptions";
              }}
            ></confirm-dialog>`
          : ""}
      </div>
    `;
  }

  protected onOpen(args?: Record<string, unknown>): void {
    // Re-armed here (not in onClose's reset) so that once
    // closeWithoutLeaving() disarms it, no close cascade — e.g. another
    // modal's close() navigating via showPage, which force-closes this one —
    // can re-arm it and disconnect the host mid game-start.
    this.leaveLobbyOnClose = true;
    this.startLobbyUpdates();
    void getUserMe().then((userMe) => {
      // Dev skips the entitlement gate (matching the server) so the
      // listing flow is testable locally.
      this.canListPublicly =
        ClientEnv.env() === GameEnv.Dev ||
        (userMe !== false && userMe.player.canCreatePublicLobbies);
      this.hardBalance =
        userMe === false ? 0 : (userMe.player.currency?.hard ?? 0);
    });
    void fetchCosmetics().then((cosmetics) => {
      this.queuePriceHard = cosmetics?.lobbyQueue?.priceHard ?? null;
    });

    // Attach mode: the server already minted this successor lobby with us as
    // creator (win-screen "New lobby" flow), so bind to the existing id instead
    // of creating another game.
    const existingLobbyId =
      typeof args?.existingLobbyId === "string" ? args.existingLobbyId : null;
    if (existingLobbyId !== null) {
      this.attachToExistingLobby(existingLobbyId).catch(() => {
        // Clear clipboard so the host doesn't accidentally share a dead link,
        // matching the createLobby() failure path below.
        void navigator.clipboard.writeText("").catch(() => {});
      });
      this.loadNationCount();
      return;
    }

    // The server mints the game id, so we don't know it until createLobby
    // resolves. clientID is assigned by the server when we join the lobby.

    // Pass auth token for creator identification (server extracts persistentID from it)
    this.createError = null;
    if (this.createTimer !== null) clearTimeout(this.createTimer);
    this.createTimer = setTimeout(() => {
      if (!this.lobbyId && this.createError === null) {
        this.createError = "The game server did not answer.";
      }
    }, 15000);
    createLobby()
      .then(async ({ lobby, creatorToken }) => {
        this.createError = null;
        this.lobbyId = lobby.gameID;
        if (!isValidGameID(this.lobbyId)) {
          throw new Error(`Invalid lobby ID format: ${this.lobbyId}`);
        }
        crazyGamesSDK.showInviteButton(this.lobbyId);

        // Now that we have the id, build and copy the share link. If lobby
        // creation fails, the catch below clears the clipboard.
        const url = await this.constructUrl();
        this.updateLobbyHistory(url);
        await this.updateComplete;
        void (this.querySelector("copy-button") as CopyButton)?.handleCopy();
        return creatorToken;
      })
      .then((creatorToken) => {
        this.dispatchEvent(
          new CustomEvent("join-lobby", {
            detail: {
              gameID: this.lobbyId,
              source: "host",
              creatorToken,
            } as JoinLobbyEvent,
            bubbles: true,
            composed: true,
          }),
        );
      })
      .catch((error: unknown) => {
        const msg = String((error as Error)?.message ?? error);
        this.createError = /status: 403/.test(msg)
          ? "This browser has no host access. Open your host link (with ?key=… or from teamstats.pro/play) again."
          : /status: 429/.test(msg)
            ? "You already have an open lobby or game. Close it first."
            : "The lobby could not be created.";
        // Clear clipboard so the host doesn't accidentally share a dead link
        void navigator.clipboard.writeText("").catch(() => {});
      });
    // BaseModal.firstUpdated() owns modalEl.onClose so the o-modal close path
    // (backdrop / close button) runs confirmBeforeClose(). Don't override it
    // here — doing so would bypass the leave-lobby confirmation.
    this.loadNationCount();
  }

  // Bind the host view to a lobby the server already created (the successor of a
  // finished game). Mirrors the createLobby() success path, minus the creation.
  private async attachToExistingLobby(lobbyId: string): Promise<void> {
    if (!isValidGameID(lobbyId)) {
      throw new Error(`Invalid lobby ID format: ${lobbyId}`);
    }
    this.lobbyId = lobbyId;
    crazyGamesSDK.showInviteButton(this.lobbyId);

    const url = await this.constructUrl();
    this.updateLobbyHistory(url);
    await this.updateComplete;
    void (this.querySelector("copy-button") as CopyButton)?.handleCopy();

    this.dispatchEvent(
      new CustomEvent("join-lobby", {
        detail: {
          gameID: this.lobbyId,
          source: "host",
        } as JoinLobbyEvent,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private leaveLobby() {
    if (!this.lobbyId) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent("leave-lobby", {
        detail: { lobby: this.lobbyId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  // Close as part of the lobby -> game transition (e.g. auto-start of a
  // listed lobby): the host is entering the game, not leaving the lobby, so
  // closing must not disconnect them (the server would tear the lobby down).
  // disarmLeaveOnClose is separate because closing ANY page-modal navigates
  // via showPage, which force-closes the currently visible page — so all
  // lobby modals must be disarmed before any of them is closed.
  public disarmLeaveOnClose() {
    this.leaveLobbyOnClose = false;
  }

  public closeWithoutLeaving() {
    this.disarmLeaveOnClose();
    this.close();
  }

  public confirmBeforeClose(): boolean | Promise<boolean> {
    return this.confirmClose(translateText("host_modal.leave_confirmation"));
  }

  protected onClose(): void {
    console.log("Closing host lobby modal");
    this.stopLobbyUpdates();
    if (this.leaveLobbyOnClose) {
      this.leaveLobby();
      this.updateHistory("/"); // Reset URL to base
    }
    crazyGamesSDK.hideInviteButton();

    // Clean up timers and resources
    if (this.botsUpdateTimer !== null) {
      clearTimeout(this.botsUpdateTimer);
      this.botsUpdateTimer = null;
    }
    if (this.nationsUpdateTimer !== null) {
      clearTimeout(this.nationsUpdateTimer);
      this.nationsUpdateTimer = null;
    }

    // Reset all transient form state to ensure clean slate
    this.selectedMap = GameMapType.World;
    this.selectedDifficulty = Difficulty.Easy;
    this.nations = 0;
    this.defaultNationCount = 0;
    this.gameMode = GameMode.FFA;
    this.teamCount = 2;
    this.bots = 400;
    this.spawnImmunity = false;
    this.spawnImmunityDurationMinutes = undefined;
    this.infiniteGold = false;
    this.donateGold = false;
    this.infiniteTroops = false;
    this.donateTroops = false;
    this.maxTimer = false;
    this.maxTimerValue = undefined;
    this.startDelayValue = 3;
    this.instantBuild = false;
    this.randomSpawn = false;
    this.compactMap = false;
    this.useRandomMap = false;
    this.disabledUnits = [];
    this.lobbyId = "";
    this.clients = [];
    this.lobbyCreatorClientID = "";
    this.goldMultiplier = false;
    this.goldMultiplierValue = undefined;
    this.startingGold = false;
    this.startingGoldValue = undefined;
    this.customAlliances = false;
    this.customAllianceMinutes = undefined;
    this.doomsdayClock = false;
    this.doomsdayClockSpeed = "normal";
    this.overtime = false;
    this.overtimeStartMinutes = undefined;
    this.anonymizeNames = false;
    this.nameReveals = [];
    this.whitelistEnabled = false;
    this.allowedPublicIds = "";
    this.waterNukes = false;
    this.fogOfWar = false;
    this.timeWarp = false;
    this.selectSilo = false;
    this.airports = false;
    this.homeEconomy = false;
    this.troopsAndWorkers = false;
    this.bossMode = false;
    this.zilkaMode = false;
    this.strongNations = false;
    this.improvedTeams = false;
    this.improvedTeamsSides = "red_left";
    this.kingOfTheHill = false;
    this.kingOfTheHill2 = false;
    this.kingOfTheHill2Minutes = 5;
    this.kingOfTheHill2ArmyShare = 30;
    this.teamPins = [];
    this.hostCheatsEnabled = false;
    this.hostCheatInfiniteGold = false;
    this.hostCheatInfiniteTroops = false;
    this.hostCheatGoldMultiplier = false;
    this.hostCheatGoldMultiplierValue = undefined;
    this.hostCheatStartingGold = false;
    this.hostCheatStartingGoldValue = undefined;
    this.publiclyListed = false;
    this.tspPublic = false;
    this.showSubscriptionRequired = false;
    this.showListLobbyDialog = false;
    this.queued = false;
    this.queueRequestInFlight = false;
    this.showQueueConfirm = false;
    this.insufficientInfo = null;
    this.autoStartAt = null;
  }

  private async handleSelectRandomMap() {
    this.useRandomMap = true;
    this.selectedMap = getRandomMapType();
    await this.loadNationCount();
    this.putGameConfig();
  }

  private handleConfigRandomMapSelected = () => {
    void this.handleSelectRandomMap();
  };

  private async handleMapSelection(value: GameMapType) {
    this.selectedMap = value;
    this.useRandomMap = false;
    await this.loadNationCount();
    this.putGameConfig();
  }

  private handleConfigMapSelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ map: GameMapType }>;
    void this.handleMapSelection(customEvent.detail.map);
  };

  private async handleDifficultySelection(value: Difficulty) {
    this.selectedDifficulty = value;
    this.putGameConfig();
  }

  private handleConfigDifficultySelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ difficulty: Difficulty }>;
    void this.handleDifficultySelection(customEvent.detail.difficulty);
  };

  private handleConfigDoomsdayClockSpeedSelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ speed: DoomsdayClockSpeed }>;
    this.doomsdayClockSpeed = customEvent.detail.speed;
    this.putGameConfig();
  };

  private handleConfigGameModeSelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ mode: GameMode }>;
    void this.handleGameModeSelection(customEvent.detail.mode);
  };

  private handleConfigTeamCountSelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ count: TeamCountConfig }>;
    void this.handleTeamCountSelection(customEvent.detail.count);
  };

  private handleConfigOptionToggleChanged = (e: Event) => {
    const customEvent = e as CustomEvent<{
      labelKey: string;
      checked: boolean;
    }>;
    const { labelKey, checked } = customEvent.detail;

    switch (labelKey) {
      case "game_settings.instant_build":
        this.handleInstantBuildChange(checked);
        break;
      case "game_settings.random_spawn":
        this.handleRandomSpawnChange(checked);
        break;
      case "host_modal.donate_gold":
        this.handleDonateGoldChange(checked);
        break;
      case "host_modal.donate_troops":
        this.handleDonateTroopsChange(checked);
        break;
      case "game_settings.infinite_gold":
        this.handleInfiniteGoldChange(checked);
        break;
      case "game_settings.infinite_troops":
        this.handleInfiniteTroopsChange(checked);
        break;
      case "game_settings.compact_map":
        this.handleCompactMapChange(checked);
        break;
      case "host_modal.anonymous_players":
        this.anonymizeNames = checked;
        this.putGameConfig();
        break;
      case "game_settings.water_nukes":
        this.waterNukes = checked;
        this.putGameConfig();
        break;
      case "game_settings.fog_of_war":
        this.fogOfWar = checked;
        this.putGameConfig();
        break;
      case "game_settings.home_economy":
        this.homeEconomy = checked;
        this.putGameConfig();
        break;
      case "game_settings.doomsday_clock":
        this.doomsdayClock = checked;
        this.putGameConfig();
        break;
      case "host_modal.host_cheats":
        this.hostCheatsEnabled = checked;
        this.putGameConfig();
        break;
      default:
        break;
    }
  };

  private handleConfigHostCheatToggleChanged = (e: Event) => {
    const customEvent = e as CustomEvent<{
      labelKey: string;
      checked: boolean;
    }>;
    const { labelKey, checked } = customEvent.detail;

    switch (labelKey) {
      case "game_settings.infinite_gold":
        this.hostCheatInfiniteGold = checked;
        this.putGameConfig();
        break;
      case "game_settings.infinite_troops":
        this.hostCheatInfiniteTroops = checked;
        this.putGameConfig();
        break;
      default:
        break;
    }
  };

  private handleConfigUnitToggleChanged = (e: Event) => {
    const customEvent = e as CustomEvent<{ unit: UnitType; checked: boolean }>;
    const { unit, checked } = customEvent.detail;
    this.disabledUnits = getUpdatedDisabledUnits(
      this.disabledUnits,
      unit,
      checked,
    );
    this.putGameConfig();
  };

  // Modified to include debouncing
  private handleBotsChange = (e: Event) => {
    const customEvent = e as CustomEvent<{ value: number }>;
    const value = customEvent.detail.value;
    if (isNaN(value) || value < 0 || value > MAX_TRIBES) {
      return;
    }

    // Update the display value immediately
    this.bots = value;

    // Clear any existing timer
    if (this.botsUpdateTimer !== null) {
      clearTimeout(this.botsUpdateTimer);
    }

    // Set a new timer to call putGameConfig after 300ms of inactivity
    this.botsUpdateTimer = window.setTimeout(() => {
      this.putGameConfig();
      this.botsUpdateTimer = null;
    }, 300);
  };

  private handleInstantBuildChange = (val: boolean) => {
    this.instantBuild = val;
    this.putGameConfig();
  };

  private handleMaxTimerToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.maxTimer = checked;
    this.maxTimerValue = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleOvertimeToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.overtime = checked;
    this.overtimeStartMinutes = toOptionalNumber(value);
    this.putGameConfig();
  };

  // TeamStats.Pro King of the Hill 2: reign minutes + garrison share
  private handleKoth2MinutesInput = (e: Event) => {
    const value = parseBoundedIntegerFromInput(e.target as HTMLInputElement, {
      min: 1,
      max: 60,
      stripPattern: /[e+-]/gi,
    });
    if (value === undefined) return;
    this.kingOfTheHill2Minutes = value;
    this.putGameConfig();
  };

  private handleKoth2ShareInput = (e: Event) => {
    const value = parseBoundedIntegerFromInput(e.target as HTMLInputElement, {
      min: 5,
      max: 90,
      stripPattern: /[e+-]/gi,
    });
    if (value === undefined) return;
    this.kingOfTheHill2ArmyShare = value;
    this.putGameConfig();
  };

  private handleOvertimeMinutesKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e"]);
  };

  private handleOvertimeMinutesInput = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedIntegerFromInput(input, {
      min: 1,
      max: 120,
      stripPattern: /[e+-]/gi,
    });
    if (value === undefined) {
      return;
    }
    this.overtimeStartMinutes = value;
    this.putGameConfig();
  };

  private handleSpawnImmunityToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.spawnImmunity = checked;
    this.spawnImmunityDurationMinutes = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleGoldMultiplierToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.goldMultiplier = checked;
    this.goldMultiplierValue = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleStartingGoldToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.startingGold = checked;
    this.startingGoldValue = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleSpawnImmunityDurationKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E"]);
  };

  private handleSpawnImmunityDurationInput = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedIntegerFromInput(input, { min: 0, max: 120 });
    if (value === undefined) {
      return;
    }
    this.spawnImmunityDurationMinutes = value;
    this.putGameConfig();
  };

  private handleCustomAlliancesToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.customAlliances = checked;
    this.customAllianceMinutes = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleCustomAllianceMinutesKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E"]);
  };

  private handleCustomAllianceMinutesInput = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedIntegerFromInput(input, { min: 0, max: 15 });
    if (value === undefined) {
      return;
    }
    this.customAllianceMinutes = value;
    this.putGameConfig();
  };

  private handleGoldMultiplierValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["+", "-", "e", "E"]);
  };

  private handleGoldMultiplierValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedFloatFromInput(input, { min: 0.1, max: 1000 });

    if (value === undefined) {
      this.goldMultiplierValue = undefined;
      input.value = "";
    } else {
      this.goldMultiplierValue = value;
    }
    this.putGameConfig();
  };

  private handleStartingGoldValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E"]);
  };

  private handleStartingGoldValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedFloatFromInput(input, {
      min: 0.1,
      max: 1000,
    });

    if (value === undefined) {
      this.startingGoldValue = undefined;
      input.value = "";
    } else {
      this.startingGoldValue = value;
    }
    this.putGameConfig();
  };

  private handleHostCheatGoldMultiplierToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.hostCheatGoldMultiplier = checked;
    this.hostCheatGoldMultiplierValue = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleHostCheatGoldMultiplierValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["+", "-", "e", "E"]);
  };

  private handleHostCheatGoldMultiplierValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedFloatFromInput(input, { min: 0.1, max: 1000 });

    if (value === undefined) {
      this.hostCheatGoldMultiplierValue = undefined;
      input.value = "";
    } else {
      this.hostCheatGoldMultiplierValue = value;
    }
    this.putGameConfig();
  };

  private handleHostCheatStartingGoldToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.hostCheatStartingGold = checked;
    this.hostCheatStartingGoldValue = toOptionalNumber(value);
    this.putGameConfig();
  };

  private handleHostCheatStartingGoldValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E"]);
  };

  private handleHostCheatStartingGoldValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedFloatFromInput(input, {
      min: 0.1,
      max: 1000,
    });

    if (value === undefined) {
      this.hostCheatStartingGoldValue = undefined;
      input.value = "";
    } else {
      this.hostCheatStartingGoldValue = value;
    }
    this.putGameConfig();
  };

  private handleRandomSpawnChange = (val: boolean) => {
    this.randomSpawn = val;
    this.putGameConfig();
  };

  private handleInfiniteGoldChange = (val: boolean) => {
    this.infiniteGold = val;
    this.putGameConfig();
  };

  private handleDonateGoldChange = (val: boolean) => {
    this.donateGold = val;
    this.putGameConfig();
  };

  private handleInfiniteTroopsChange = (val: boolean) => {
    this.infiniteTroops = val;
    this.putGameConfig();
  };

  private handleCompactMapChange = (val: boolean) => {
    this.compactMap = val;
    this.bots = getBotsForCompactMap(this.bots, val);
    this.nations = getNationsForCompactMap(
      this.nations,
      this.defaultNationCount,
      val,
    );
    this.putGameConfig();
  };

  private handleDonateTroopsChange = (val: boolean) => {
    this.donateTroops = val;
    this.putGameConfig();
  };

  private handleMaxTimerValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e"]);
  };

  private handleMaxTimerValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedIntegerFromInput(input, {
      min: 1,
      max: 120,
      stripPattern: /[e+-]/gi,
    });

    if (value === undefined) {
      return;
    }
    this.maxTimerValue = value;
    this.putGameConfig();
  };

  private handleStartDelayValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E", "."]);
  };

  private handleStartDelayValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedIntegerFromInput(input, {
      min: 0,
      max: 3600,
    });

    if (value === undefined) {
      this.startDelayValue = undefined;
      input.value = "";
    } else {
      this.startDelayValue = value;
    }
    this.putGameConfig();
  };

  private handleNationsChange = (e: Event) => {
    const customEvent = e as CustomEvent<{ value: number }>;
    const value = customEvent.detail.value;
    if (isNaN(value) || value < 0 || value > MAX_NATIONS) {
      return;
    }
    this.nations = value;

    if (this.nationsUpdateTimer !== null) {
      clearTimeout(this.nationsUpdateTimer);
    }
    this.nationsUpdateTimer = window.setTimeout(() => {
      this.putGameConfig();
      this.nationsUpdateTimer = null;
    }, 300);
  };

  private async handleGameModeSelection(value: GameMode) {
    this.gameMode = value;
    if (this.gameMode === GameMode.Team) {
      this.donateGold = true;
      this.donateTroops = true;
    } else {
      this.donateGold = false;
      this.donateTroops = false;
    }
    this.putGameConfig();
  }

  private async handleTeamCountSelection(value: TeamCountConfig) {
    this.teamCount = value;
    this.putGameConfig();
  }

  private handleWhitelistToggle = (checked: boolean) => {
    this.whitelistEnabled = checked;
    this.putGameConfig();
  };

  // Server-authoritative: it re-verifies the subscription and enforces the
  // listing limits, so a failed request reverts the toggle.
  private async handlePublicListingToggle(
    checked: boolean,
    options?: ListLobbyOptions,
  ) {
    this.listingRequestInFlight = true;
    this.publiclyListed = checked;
    const result = await setLobbyListed(this.lobbyId, checked, options);
    if (result.ok) {
      this.publiclyListed = result.listed;
    } else {
      this.publiclyListed = !checked;
      this.showListingError(result.error);
    }
    this.listingRequestInFlight = false;
  }

  private showListingError(serverError?: string) {
    let key = "private_lobby.listing_failed";
    if (serverError === "subscription_required") {
      key = "private_lobby.listing_requires_subscription";
    } else if (serverError === "listing_limit_reached") {
      key = "private_lobby.listing_limit_reached";
    } else if (serverError === "listing_whitelist_enabled") {
      key = "private_lobby.listing_whitelist_enabled";
    } else if (serverError === "listing_host_cheats_enabled") {
      key = "private_lobby.listing_host_cheats_enabled";
    } else if (serverError === "listing_full") {
      key = "private_lobby.listing_full";
    } else if (serverError === "listing_max_players_too_low") {
      key = "private_lobby.listing_max_players_too_low";
    }
    showToast(translateText(key), "red", 3000);
  }

  private handleAllowedPublicIdsChange = (e: Event) => {
    this.allowedPublicIds = (e.target as HTMLInputElement).value;
    this.putGameConfig();
  };

  // Comma/space/newline-separated publicIds, capped at the 200 the schema
  // allows so a large paste can't make the config update fail validation.
  // Undefined when empty (no allowlist).
  private parseAllowedPublicIds(): string[] | undefined {
    const ids = this.allowedPublicIds
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .slice(0, 200);
    return ids.length > 0 ? ids : undefined;
  }

  // The lobby config as the host has it set right now (sent to the server by
  // putGameConfig, summarised in the side panel).
  private currentConfig() {
    const spawnImmunityTicks = this.spawnImmunityDurationMinutes
      ? this.spawnImmunityDurationMinutes * 60 * 10
      : 0;
    return {
      gameMap: this.selectedMap,
      gameMapSize: this.compactMap ? GameMapSize.Compact : GameMapSize.Normal,
      // Humans vs Strong Nations: nations always play Impossible tactics;
      // the chosen difficulty only decides whether they get the Impossible
      // troop bonus (otherwise they have the same troops as humans)
      difficulty: this.strongNations
        ? Difficulty.Impossible
        : this.selectedDifficulty,
      strongNationsBonus:
        this.strongNations && this.selectedDifficulty === Difficulty.Impossible
          ? true
          : null,
      bots: this.bots,
      infiniteGold: this.infiniteGold,
      donateGold: this.donateGold,
      infiniteTroops: this.infiniteTroops,
      donateTroops: this.donateTroops,
      instantBuild: this.instantBuild,
      randomSpawn: this.randomSpawn,
      gameMode: this.gameMode,
      disabledUnits: this.disabledUnits,
      spawnImmunityDuration: this.spawnImmunity ? spawnImmunityTicks : null,
      playerTeams: this.teamCount,
      nations: sliderToNationsConfig(this.nations, this.defaultNationCount),
      maxTimerValue: this.maxTimer === true ? this.maxTimerValue : null,
      startDelay: this.startDelayValue,
      goldMultiplier:
        this.goldMultiplier === true ? this.goldMultiplierValue : null,
      startingGold:
        this.startingGold === true && this.startingGoldValue !== undefined
          ? Math.round(this.startingGoldValue * 1_000_000)
          : null,
      customAllianceDuration: this.customAlliances
        ? (this.customAllianceMinutes ?? 0)
        : null,
      // Send {enabled:false} (not undefined) when off: undefined is dropped
      // by JSON.stringify, so the server's "!== undefined" merge would keep a
      // previously-enabled config and the toggle could never turn off.
      doomsdayClock: this.doomsdayClock
        ? { enabled: true, speed: this.doomsdayClockSpeed }
        : { enabled: false },
      // Same {enabled:false} rule as doomsdayClock above: undefined is
      // dropped by JSON.stringify, so the toggle could never turn off.
      overtime: this.overtime
        ? {
            enabled: true,
            startMinutes: this.overtimeStartMinutes ?? 30,
          }
        : { enabled: false },
      anonymizeNames: this.anonymizeNames,
      nameReveals: this.nameReveals,
      allowedPublicIds: this.whitelistEnabled
        ? (this.parseAllowedPublicIds() ?? [])
        : [],
      waterNukes: this.waterNukes ? true : null,
      fogOfWar: this.fogOfWar ? true : null,
      timeWarp: this.timeWarp ? true : null,
      selectSilo: this.selectSilo ? true : null,
      airports: this.airports ? true : null,
      homeEconomy: this.homeEconomy ? true : null,
      troopsAndWorkers: this.troopsAndWorkers ? true : null,
      bossMode: this.bossMode ? true : null,
      zilkaMode: this.zilkaMode ? true : null,
      strongNations: this.strongNations ? true : null,
      improvedTeams: this.improvedTeams ? true : null,
      improvedTeamsSides: this.improvedTeams ? this.improvedTeamsSides : null,
      kingOfTheHill: this.kingOfTheHill ? true : null,
      kingOfTheHillMinutes: null,
      kingOfTheHill2: this.kingOfTheHill2 ? true : null,
      kingOfTheHill2Minutes: this.kingOfTheHill2
        ? this.kingOfTheHill2Minutes
        : null,
      kingOfTheHill2ArmyShare: this.kingOfTheHill2
        ? this.kingOfTheHill2ArmyShare
        : null,
      teamPins: this.teamPins,
      hostCheats: this.hostCheatsEnabled
        ? {
            infiniteGold: this.hostCheatInfiniteGold || undefined,
            infiniteTroops: this.hostCheatInfiniteTroops || undefined,
            goldMultiplier:
              this.hostCheatGoldMultiplier === true
                ? this.hostCheatGoldMultiplierValue
                : null,
            startingGold:
              this.hostCheatStartingGold === true &&
              this.hostCheatStartingGoldValue !== undefined
                ? Math.round(this.hostCheatStartingGoldValue * 1_000_000)
                : null,
          }
        : undefined,
    } satisfies Partial<GameConfig>;
  }

  private async putGameConfig() {
    const url = await this.constructUrl();
    this.updateLobbyHistory(url);
    this.dispatchEvent(
      new CustomEvent("update-game-config", {
        detail: {
          config: this.currentConfig(),
        },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private toggleNameReveal(clientID: string) {
    this.nameReveals = this.nameReveals.includes(clientID)
      ? this.nameReveals.filter((c) => c !== clientID)
      : [...this.nameReveals, clientID];
    this.putGameConfig();
  }

  private async toggleGameStartTimer() {
    await this.putGameConfig();
    console.log(
      `Starting private game with map: ${GameMapType[this.selectedMap as keyof typeof GameMapType]} ${this.useRandomMap ? " (Randomly selected)" : ""}`,
    );

    // If the modal closes as part of starting the game, do not leave the lobby
    this.leaveLobbyOnClose = false;

    this.dispatchEvent(
      new CustomEvent("toggle_game_start_timer", {
        bubbles: true,
        composed: true,
      }),
    );
  }

  private kickPlayer(clientID: string) {
    this.dispatchEvent(
      new CustomEvent("kick-player", {
        detail: { target: clientID },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private async loadNationCount() {
    const currentMap = this.selectedMap;
    try {
      const mapData = this.mapLoader.getMapData(currentMap);
      const manifest = await mapData.manifest();
      // Only update if the map hasn't changed
      if (this.selectedMap === currentMap) {
        this.defaultNationCount = manifest.nations.length;
        this.nations = this.compactMap
          ? Math.max(0, Math.floor(manifest.nations.length * 0.25))
          : manifest.nations.length;
      }
    } catch (error) {
      console.warn("Failed to load nation count", error);
      // Leave existing values unchanged so the UI stays consistent
    }
  }
}
