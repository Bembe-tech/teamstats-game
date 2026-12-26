import { HumansVsNations } from "@openfront/engine-api/game/GameTypes";
import {
  CustomGameMap,
  Difficulty,
  GameMapSize,
  GameMapType,
  GameMode,
  UnitType,
} from "@openfront/engine-api/game/GameTypes";
import {
  GameConfig,
  MAX_NATIONS,
  MAX_TRIBES,
} from "@openfront/engine-api/Schemas";
import {
  ClientID,
  GameConfigPatch,
  isValidGameID,
  MAX_BOTS,
  TeamCountConfig,
} from "@openfront/engine-api/Schemas";
import { DoomsdayClockSpeed } from "@openfront/engine-lib/game/DoomsdayClock";
import {
  IMPROVED_TEAMS,
  IMPROVED_TEAMS_MAPS,
  isImprovedTeamsMap,
} from "@openfront/engine-lib/game/ImprovedTeamsRules";
import { seatNationCount } from "@openfront/engine-lib/game/NationCount";
import { TEST_LIMIT } from "@openfront/engine-lib/game/TestLimitMode";
import { GameEnv } from "@openfront/shared/configuration/Env";
import { EventBus } from "@openfront/shared/EventBus";
import {
  ClientInfo,
  LOBBY_QUEUE_CUTOFF_MS,
  LobbyInfoEvent,
} from "@openfront/shared/WireSchemas";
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
import { createLobby, getUserMe, queueLobby, setLobbyListed } from "./Api";
import "./components/baseComponents/Modal";
import { backStack, type BackLayer } from "./BackStack";
import { BaseModal } from "./components/BaseModal";
import "./components/ConfirmDialog";
import { CopyButton } from "./components/CopyButton";
import "./components/GameConfigSettings";
import type { GameConfigSettings } from "./components/GameConfigSettings";
import "./components/InputCard";
import "./components/InsufficientCurrencyDialog";
// The type import below is erased at runtime; keep this to register the dialog.
// oxlint-disable-next-line import/no-duplicates -- Required custom-element registration.
import "./components/ListLobbyDialog";
import { ZILKA_DIFFICULTY, ZILKA } from "@openfront/engine-lib/game/ZilkaMode";
import "./components/LobbyPlayerView";
import "./components/LobbyPresetControls";
import { readHostedLobby, rememberHostedLobby } from "./HostedLobbySession";
import "./components/PlutoniumIcon";
import "./components/ToggleInputCard";
import "./components/TspLobbyProfile";
import "./TspClans";
import { ListLobbyOptions } from "./components/ListLobbyDialog";
import "./components/ZilkaStartPoints";
import { modalHeader } from "./components/ui/ModalHeader";
import { fetchCosmetics, InsufficientCurrency } from "./Cosmetics";
import { gamePortal } from "./GamePortal";
import { HIDDEN_MODES } from "./HiddenModes";
import { whenModalLoaded } from "./LazyModals";
import {
  SendSetLobbyMapEvent,
  SendSetLobbyScenarioEvent,
  SendSpectateEvent,
} from "./LobbyEvents";
import {
  deleteLobbyPreset,
  LobbyPreset,
  LobbyPresetConfig,
  saveLobbyPreset,
} from "./LobbyPresets";
import { JoinLobbyEvent } from "./Main";
import { type BrowserPick, browserPickFrom } from "./scenario/BrowserPick";
import type { CustomMapPick } from "./scenario/CustomMapList";
import "./scenario/CustomMapList";
import {
  type LobbyScenarioRef,
  rememberLobbyMap,
  rememberLobbyScenario,
} from "./scenario/LobbyScenario";
import {
  type CustomMapEntry,
  type DownloadedScenario,
  downloadPlayableMap,
  downloadPlayableScenario,
  scenarioPickerAllowed,
  scenarioPlayErrorKey,
} from "./scenario/ScenarioPicker";
import "./scenario/LobbyScenarioCard";
import { terrainMapFileLoader } from "./TerrainMapFileLoader";
import "./scenario/ScenarioPickerPanel";
import { UserSettings } from "./UserSettings";
import {
  getBotsForCompactMap,
  getNationsForCompactMap,
  getRandomMapType,
  getUpdatedDisabledUnits,
  nationsConfigToSlider,
  parseBoundedFloatFromInput,
  parseBoundedIntegerFromInput,
  preventDisallowedKeys,
  sliderToNationsConfig,
  toOptionalNumber,
} from "./utilities/GameConfigHelpers";
import {
  clashingModes,
  modesWithoutTheirTeams,
} from "./utilities/ModeRules";
import { notableLobbySettings } from "./utilities/LobbySettingsSummary";
import { getMapName } from "./Utils";
import { buffsDescription } from "./ZilkaInfo";

// How long a picked scenario shows before lobby info has it. Lobby info
// comes back within a second or so; past this the server refused it.
const PENDING_SCENARIO_MS = 10_000;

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

  @state() private lobbyPresets: LobbyPreset[] = [];
  @state() private selectedPresetName: string = "";

  connectedCallback(): void {
    super.connectedCallback();
    this.lobbyPresets = this.userSettings.getLobbyPresets();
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
  @state() private winThreshold: boolean = false;
  @state() private winThresholdValue: number | undefined = undefined;
  @state() private playerLimit: boolean = false;
  @state() private playerLimitValue: number | undefined = undefined;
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
  @state() private disableClanTags: boolean = false;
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
  @state() private testLimit: boolean = false;
  @state() private commanders: boolean = false;
  @state() private buffSites: boolean = false;
  // Commanders & Buffs: start points the players picked (server's copy)
  @state() private zilkaSpawnSlots: { clientID: string; slot: number }[] = [];
  @state() private zilkaCommanders: { clientID: string; commander: number }[] =
    [];
  @state() private strongNations: boolean = false;
  @state() private improvedTeams: boolean = false;
  @state() private improvedTeamsSides: "red_left" | "red_right" | "random" =
    "red_left";
  @state() private improvedTeamsBotsPerTeam: number =
    IMPROVED_TEAMS.defaultBotsPerTeam;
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
  @state() private myFriends: ClientID[] = [];
  @state() private useRandomMap: boolean = false;
  @state() private disabledUnits: UnitType[] = [];
  @state() private hostCheatsEnabled: boolean = false;
  @state() private crowdControl: boolean = false;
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
  // Whether the host may start the lobby from a scenario (the scenario
  // editor entitlement, which the server checks too).
  @state() private scenarioAllowed = false;
  // The scenario the lobby starts from, as lobby info has it. While set it
  // decides the map, the nations and the game's settings.
  @state() private scenario: LobbyScenarioRef | null = null;
  // The scenario the host just picked, shown until lobby info has it, so the
  // picker doesn't vanish while the server takes it. The server refuses one
  // without a reply, so it is dropped after a while if lobby info never does.
  @state() private pendingScenario: LobbyScenarioRef | null = null;
  private pendingScenarioTimer: number | null = null;
  // The players the shown scenario seats, one per nation: the cap the
  // server gives the lobby while it's set, listed or not.
  private scenarioSeats: number | undefined = undefined;
  // The custom map the lobby plays on (gameConfig.customMap), as lobby info
  // has it, and the one the host just picked, shown until lobby info has it
  // (as pendingScenario). Only the map changes: the other settings stay the
  // host's.
  @state() private customMap: LobbyScenarioRef | null = null;
  @state() private pendingCustomMap: LobbyScenarioRef | null = null;
  private pendingCustomMapTimer: number | null = null;
  // The map picked in the map picker's Custom tab, and how its download is
  // going. The count is bumped on every map choice, custom or not
  // (clearCustomMap), so the work of a choice that was replaced is dropped.
  @state() private customMapPick: CustomMapPick | null = null;
  private customMapPicks = 0;
  // A scenario or map picked in the scenario browser, put on the lobby once
  // the server has made it (its first lobby info).
  private browserPick: BrowserPick | null = null;
  // The lobby's mode as the server has it: a host returning to a lobby
  // (?host) doesn't load it into the mode setting.
  @state() private lobbyGameMode: GameMode | undefined = undefined;

  @property({ attribute: false }) eventBus: EventBus | null = null;
  // Timers for debouncing slider changes
  private botsUpdateTimer: number | null = null;
  private nationsUpdateTimer: number | null = null;
  private mapLoader = terrainMapFileLoader;
  private userSettings = new UserSettings();

  private leaveLobbyOnClose = true;

  // Back leaves the lobby like the arrow of this window, after the same question
  private readonly backLayer: BackLayer = {
    close: async () => {
      if (this.lobbyId && !(await this.confirmBeforeClose())) return false;
      this.leaveLobbyOnClose = true;
      this.close();
    },
    url: () =>
      this.lobbyId === ""
        ? "/"
        : this.userSettings.lobbyIdVisibility()
          ? ClientEnv.gamePath(this.lobbyId) + "?lobby"
          : "/streamer-mode",
  };
  @state() private clanOverflowBlocked = false;
  @state() private currentClientID: string = "";
  private pendingPlayAttempt = false;

  private get isSpectating(): boolean {
    const myID = this.currentClientID || this.lobbyCreatorClientID;
    return this.clients.find((c) => c.clientID === myID)?.spectator === true;
  }

  private setSpectating(spectator: boolean) {
    // TeamStats.Pro: the host watching their own lobby sees the whole map
    // through Fog of War (read by FogOfWar.shouldFog for this game only)
    (globalThis as { tspHostSpectate?: string }).tspHostSpectate = spectator
      ? this.lobbyId
      : undefined;
    this.pendingPlayAttempt = !spectator;
    this.eventBus?.emit(new SendSpectateEvent(spectator));
  }

  private renderSpectateToggle() {
    if (!this.lobbyId) return html``;
    const spectating = this.isSpectating;
    const playBlocked = this.clanOverflowBlocked;
    const cls = (on: boolean) =>
      `px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-widest transition ${
        on
          ? "bg-white text-black"
          : "text-white/60 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-white/60"
      }`;
    return html`
      <div class="flex items-center gap-1 rounded-xl bg-white/5 p-1 shrink-0">
        <button
          class=${cls(!spectating)}
          ?disabled=${!spectating || playBlocked}
          title=${
            playBlocked
              ? translateText("private_lobby.clan_team_full")
              : nothing
          }
          @click=${() => this.setSpectating(false)}
        >
          ${translateText("private_lobby.play")}
        </button>
        <button
          class=${cls(spectating && !playBlocked)}
          ?disabled=${spectating && !playBlocked}
          @click=${() => this.setSpectating(true)}
        >
          ${translateText("private_lobby.spectate")}
        </button>
      </div>
    `;
  }

  // Guards against overlapping listing requests: rapid Public/Private clicks
  // could otherwise be applied out of order by the server, leaving the UI
  // showing the opposite of the real listed state.
  private listingRequestInFlight = false;

  // The lobby whose player limit is settled: read from its first lobby info,
  // or edited by the host before that arrived. Either way later broadcasts
  // don't snap the field back.
  private playerLimitLoadedFor: string | null = null;

  // Same idea for the win threshold: until the lobby's own value has been
  // read from lobby info (or the host edited it), "off" may just mean "not
  // loaded yet", so an unrelated setting change must not clear it.
  private winThresholdLoadedFor: string | null = null;
  private disableClanTagsLoadedFor: string | null = null;
  private gameModeLoadedFor: string | null = null;
  // The lobby whose settings still have to be read into this window
  // ("waiting" for its first lobby info, "loading": see restoreSettings).
  private restoring: "waiting" | "loading" | null = null;

  private readonly handleLobbyInfo = (event: LobbyInfoEvent) => {
    const lobby = event.lobby;
    if (!this.lobbyId || lobby.gameID !== this.lobbyId) {
      return;
    }
    if (this.gameModeLoadedFor !== this.lobbyId) {
      this.gameModeLoadedFor = this.lobbyId;
      if (lobby.gameConfig?.gameMode !== undefined) {
        this.gameMode = lobby.gameConfig.gameMode;
        if (lobby.gameConfig.playerTeams !== undefined) {
          this.teamCount = lobby.gameConfig.playerTeams;
        }
      }
    }
    // A host returning to an existing lobby (?host) starts with default
    // settings; without this, their next change of any setting would send
    // maxPlayers: null and clear the lobby's cap. Only a cap the server
    // already has is adopted, so a fresh lobby's first broadcast can't undo
    // a limit the host just switched on.
    if (this.playerLimitLoadedFor !== this.lobbyId) {
      this.playerLimitLoadedFor = this.lobbyId;
      const maxPlayers = lobby.gameConfig?.maxPlayers;
      if (maxPlayers !== undefined) {
        this.playerLimit = true;
        this.playerLimitValue = maxPlayers;
      }
    }
    if (this.winThresholdLoadedFor !== this.lobbyId) {
      this.winThresholdLoadedFor = this.lobbyId;
      const tenths = lobby.gameConfig?.winThresholdTenths;
      if (typeof tenths === "number") {
        this.winThreshold = true;
        this.winThresholdValue = tenths / 10;
      }
    }
    if (this.restoring === "waiting" && lobby.gameConfig) {
      this.restoring = "loading";
      void this.restoreSettings(lobby.gameConfig);
    }
    if (this.disableClanTagsLoadedFor !== this.lobbyId) {
      this.disableClanTagsLoadedFor = this.lobbyId;
      if (lobby.gameConfig?.disableClanTags === true) {
        this.disableClanTags = true;
      }
    }
    if ("serverTime" in lobby && typeof lobby.serverTime === "number") {
      this.serverTimeOffset = calculateServerTimeOffset(lobby.serverTime);
    }
    this.lobbyStartAt = lobby.startsAt ?? null;
    const scenario = lobby.scenario ?? null;
    if (this.scenario !== null && scenario === null && lobby.gameConfig) {
      // Clearing a scenario gives the lobby back its own cap. The one read
      // while it was set was the scenario's, so adopt the lobby's again.
      const maxPlayers = lobby.gameConfig.maxPlayers;
      this.playerLimit = maxPlayers !== undefined;
      this.playerLimitValue = maxPlayers;
    }
    this.scenario = scenario;
    if (scenario !== null) {
      this.setPendingScenario(null);
      this.scenarioSeats = lobby.gameConfig?.maxPlayers;
    }
    this.customMap = lobby.gameConfig?.customMap ?? null;
    if (this.customMap !== null) this.setPendingCustomMap(null);
    this.lobbyGameMode = lobby.gameConfig?.gameMode ?? this.lobbyGameMode;
    this.currentClientID = event.myClientID;
    this.lobbyCreatorClientID = lobby.lobbyCreatorClientID ?? "";
    if (lobby.clients) {
      this.clients = lobby.clients;
    }
    this.zilkaSpawnSlots = lobby.gameConfig?.zilkaSpawnSlots ?? [];
    this.zilkaCommanders = lobby.gameConfig?.zilkaCommanders ?? [];
    this.myFriends = event.myFriends ?? [];
    const wasOverflowBlocked = this.clanOverflowBlocked;
    this.clanOverflowBlocked = event.clanOverflowBlocked;
    if (this.isSpectating && this.clanOverflowBlocked) {
      if (!wasOverflowBlocked || this.pendingPlayAttempt) {
        showToast(translateText("private_lobby.clan_team_full"), "red", 3000);
      }
    } else if (
      wasOverflowBlocked &&
      !this.clanOverflowBlocked &&
      !this.isSpectating
    ) {
      showToast(
        translateText("private_lobby.clan_team_promoted"),
        "green",
        3000,
      );
    }
    this.pendingPlayAttempt = false;
    // The server can delist on its own (duplicate creator / cap overflow
    // resolved by the master); follow its state unless our own toggle
    // request is mid-flight.
    if (!this.listingRequestInFlight && lobby.listed !== undefined) {
      this.publiclyListed = lobby.listed;
    }
    this.autoStartAt = lobby.autoStartAt ?? null;
    this.queued = lobby.queued ?? false;
    if (this.browserPick !== null) {
      const pick = this.browserPick;
      this.browserPick = null;
      void this.applyBrowserPick(pick);
    }
  };

  private async applyBrowserPick(pick: BrowserPick): Promise<void> {
    if (pick.kind === "map") {
      await this.pickCustomMap(pick.entry);
      // The custom map list shows a failure beside the map, but it is on the
      // map picker's Custom tab, which may not be the one in view.
      const download = this.customMapPick?.download;
      if (
        this.customMapPick?.entry === pick.entry &&
        typeof download === "string" &&
        download !== "loading"
      ) {
        showToast(translateText(scenarioPlayErrorKey(download)), "red");
      }
      return;
    }
    const lobbyId = this.lobbyId;
    // Any map or scenario the host picks meanwhile bumps the count
    // (clearCustomMap), and wins. Not bumped here: that would also drop the
    // stock map's nation count still loading.
    const mapPick = this.customMapPicks;
    const download = await downloadPlayableScenario(pick.entry.id);
    if (!this.isModalOpen || lobbyId !== this.lobbyId) return;
    if (mapPick !== this.customMapPicks) return;
    // A scenario picked in the panel meanwhile, still downloading, wins too:
    // applying this one would reset the panel and drop it.
    if (this.querySelector("scenario-picker-panel")?.hasPick()) return;
    if (typeof download === "string") {
      showToast(translateText(scenarioPlayErrorKey(download)), "red");
      return;
    }
    this.applyScenario(download);
  }

  private getRandomString(): string {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from(
      { length: 5 },
      () => chars[Math.floor(Math.random() * chars.length)],
    ).join("");
  }

  private async buildLobbyUrl(): Promise<string> {
    if (gamePortal.isOnGamePortal()) {
      const link = await gamePortal.createInviteLink(this.lobbyId);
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
    if (gamePortal.isOnGamePortal()) {
      return;
    }
    history.replaceState(null, "", url);
  }

  private updateLobbyHistory(lobbyUrl: string): void {
    if (gamePortal.isOnGamePortal()) {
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
      onBack: async () => {
        // Leaving closes the lobby for everyone in it: ask, as Escape does
        if (this.lobbyId && !(await this.confirmBeforeClose())) return;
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
        class="px-3 py-1 text-[10px] font-bold uppercase tracking-widest rounded-full transition-all ${
          this.publiclyListed === isPublic
            ? "bg-malibu-blue text-white"
            : "text-white/50 hover:text-white"
        }"
        @click=${() => this.handleVisibilitySelect(isPublic)}
      >
        ${translateText(labelKey)}
      </button>
    `;
    return html`
      <div
        class="flex items-center rounded-full border border-white/10 bg-white/5 p-0.5 shrink-0"
      >
        ${
          this.publiclyListed
            ? nothing
            : segment("host_modal.visibility_private", false)
        }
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
      role="switch"
      aria-checked=${this.tspPublic ? "true" : "false"}
      style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:8px 12px;border-radius:12px;border:1px solid ${
        this.tspPublic ? "rgba(87,230,255,.45)" : "rgba(255,255,255,.1)"
      };background:${
        this.tspPublic ? "rgba(87,230,255,.08)" : "rgba(255,255,255,.03)"
      };color:#edf2f7;cursor:pointer;text-align:left;flex:none"
      ?disabled=${this.tspPublicBusy}
      @click=${() => void this.tspSetPublic(!this.tspPublic)}
      title=${
        this.tspPublic
          ? "Listed on the home page, anyone can join. Click to make it private."
          : "Only people with the invite link can join. Click to list it on the home page."
      }
    >
      <span
        style="font:800 11px Inter,system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase"
        >Public game<small
          style="display:block;margin-top:2px;font:500 11px Inter,system-ui,sans-serif;letter-spacing:0;text-transform:none;color:#8f9bab"
          >${
            this.tspPublic
              ? "On: listed on the home page, anyone can join"
              : "Off: only people with your link can join"
          }</small
        ></span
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
          "You only see around your land and units. Warships, SAMs and ports see further, so scout. Bigger countries, upgraded buildings and your railroads see further too. Spawns are hidden while players pick a spot. Your own nuke lights up its flight and the blast for a few seconds. " +
            translateText("zilka.fog_rules", { cost: "3M" }),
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
        ${
          HIDDEN_MODES.selectSilo // hidden, see HiddenModes.ts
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
              )
        }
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
            "Teams that see what their mates do. Arrows on the map show every attack (who hits whom, with the troops sent), and your team's troop and gold gifts of the last minute (green = troops, gold = gold). Attacks on your team glow red. Everyone starts with a city already built and 50% more troops. Sent troops travel by train when your cities are rail-linked to your mate's, otherwise by a fast troop ship (3x a trade ship) between ports on the same sea; no link = no sending. Submarines: hidden, sonar, torpedoes, atom bomb. Warships repair at allied ports and, like submarines, sail out of a falling nuke's blast. Always 2 teams, each on its own side of the map (players are never mixed; pick below which side Red starts on). The map's nations are pirates: each holds its whole island from the start, has 2 warships, never attacks first, fights back, and keeps a treasury (1M gold, growing) for whoever conquers it. Played on its own maps (Pirate Seas for now): turning it on switches the map. In Tribes and Nations you pick the smart bots per team; the pirates come from the map. Turns on Teams (2) and troop/gold donations.",
            () => {
              this.improvedTeams = !this.improvedTeams;
              if (this.improvedTeams) {
                Object.assign(this, clashingModes("improvedTeams"));
                if (this.gameMode !== GameMode.Team) {
                  this.gameMode = GameMode.Team;
                }
                this.teamCount = 2;
                this.donateGold = true;
                this.donateTroops = true;
                // The mode is played on its own maps
                if (!isImprovedTeamsMap(this.selectedMap)) {
                  void this.handleMapSelection(IMPROVED_TEAMS_MAPS[0]);
                  return;
                }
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
            this.commanders,
            "🎖️",
            "Commanders",
            translateText("zilka.commanders_desc", {
              min: ZILKA.ultimateCooldownSec / 60,
            }),
            () => {
              this.zilkaDifficulty(!this.commanders);
              this.commanders = !this.commanders;
              this.putGameConfig();
            },
            html`<span class="ts-mode-hint">✍️ Created by <b>Zilka</b></span>`,
          )}
          ${card(
            this.buffSites,
            "🛢️",
            "Buffs",
            buffsDescription(),
            () => {
              this.zilkaDifficulty(!this.buffSites);
              this.buffSites = !this.buffSites;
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
                Object.assign(this, clashingModes("strongNations"));
                this.gameMode = GameMode.Team;
                this.teamCount = HumansVsNations;
                this.donateGold = true;
                this.donateTroops = true;
              }
              this.putGameConfig();
            },
          )}
          ${card(
            this.testLimit,
            "📈",
            "TeamStats Test Limit",
            "A stress test of the game (private lobbies only, best played alone): always the huge World 10000 map (no other map can be picked) with 1000 AI nations (change the number in Options). The game cuts corners to stay smooth: nations think half as often and plan no MIRVs, surrounded land is checked every 10 s and names move every 10 s. Turning it on switches the map.",
            () => {
              this.testLimit = !this.testLimit;
              if (this.testLimit) {
                Object.assign(this, clashingModes("testLimit"));
                this.compactMap = false;
                void this.switchToTestLimitMap();
                return;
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
                Object.assign(this, clashingModes("bossMode"));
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
            "The old troops/workers slider is back. Your population is split into troops and workers: troops attack and defend, workers make the gold (there is no flat income). A slider under your troop bar sets the split (start 70% troops). More workers = much more gold but a smaller army, so you can build an economy and switch back to troops before a war (troops come back slowly, about 1% of your cap per second). Nukes kill workers too.",
            () => {
              this.troopsAndWorkers = !this.troopsAndWorkers;
              this.putGameConfig();
            },
          )}
          ${card(
            this.airports,
            "✈️",
            "Airports and Planes",
            "Ports become airports, built anywhere on your land (also on maps without water). Trade ships become cargo planes flying straight between airports, longer flights pay more. Boats become troop planes: pick any land tile, troops take off from your nearest land and land right there (free and no cooldown, like a boat, max 3 in the air). Warships become fighters that take off from an airport, patrol and shoot planes down. SAMs shoot down enemy troop planes on their way to land, and a nuke destroys every plane in its blast.",
            () => {
              this.airports = !this.airports;
              this.putGameConfig();
            },
          )}
          ${
            HIDDEN_MODES.timeWarp // hidden, see HiddenModes.ts
              ? nothing
              : card(
                  this.timeWarp,
                  "⏳",
                  "4D Time Warp",
                  "Time is the fourth dimension. Look back up to 15 s to see how the map changed, and a forecast shows where boats land and how far attacks get in the next 10 s. Twice per game a Time Echo gives back the land you lost in the last 10 s and freezes attacks on you for 5 s (costs 30% of your gold, at least 100K).",
                  () => {
                    this.timeWarp = !this.timeWarp;
                    this.putGameConfig();
                  },
                )
          }
          ${
            HIDDEN_MODES.kingOfTheHill2 // hidden, see HiddenModes.ts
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
                )
          }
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

  // Phones and tablets send the link through their own share window.
  private sharesLink(): boolean {
    return (
      typeof navigator.share === "function" &&
      window.matchMedia?.("(pointer: coarse)")?.matches === true
    );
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
        ${
          thumb
            ? html`<img src=${thumb} alt="" />`
            : html`<div class="ts-side-map-q">?</div>`
        }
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
          <span>Bots / Nations</span><b>${this.bots} / ${this.seatNations()}</b>
        </div>
      </div>
      <div class="ts-side-opts">
        <div class="ts-side-label">Enabled</div>
        ${
          settings.length === 0
            ? html`<div class="ts-side-none">Standard rules</div>`
            : settings.map(
                (s) =>
                  html`<span class="ts-opt"
                    >${s.label}${
                      s.value && s.value !== translateText("common.enabled")
                        ? html` <b>${s.value}</b>`
                        : nothing
                    }</span
                  >`,
              )
        }
      </div>
      ${
        this.createError !== null && !this.lobbyId
          ? html`<div class="ts-create-error" role="alert">
              <b>Lobby not created</b>
              <span>${this.createError}</span>
              <button type="button" @click=${() => location.assign("/")}>
                Try again
              </button>
            </div>`
          : nothing
      }
      ${this.renderTspPublicToggle()}
      <tsp-clan-call .lobbyId=${this.lobbyId}></tsp-clan-call>
      <button
        type="button"
        class="ts-invite"
        ?hidden=${this.createError !== null && !this.lobbyId}
        ?disabled=${!this.lobbyId}
        title=${hidden ? "" : link}
        @click=${async () => {
          // Never copy a link without the lobby code
          if (!this.lobbyId) return;
          if (this.sharesLink()) {
            try {
              await navigator.share({ title: "TeamStats.Pro lobby", url: link });
              return;
            } catch (e) {
              // Closed without picking an app; anything else: copy it instead
              if ((e as Error)?.name === "AbortError") return;
            }
          }
          try {
            await copyToClipboard(link);
            showToast("Invite link copied", "green", 1500);
          } catch {
            // Clipboard blocked: show the link so it can be copied by hand
            window.prompt("Copy the invite link:", link);
          }
        }}
      >
        <span
          >${
            !this.lobbyId
              ? "Creating lobby…"
              : this.sharesLink()
                ? "Share invite link"
                : "Copy invite link"
          }</span
        ><small
          >${
            !this.lobbyId
              ? ""
              : hidden
                ? shown.replace(this.lobbyId, "••••••••")
                : shown
          }</small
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
            this.seatedPlayerCount() < 1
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
      html`<toggle-input-card
        .labelKey=${"host_modal.player_limit"}
        .checked=${this.playerLimit}
        .inputId=${"player-limit-value"}
        .inputMin=${2}
        .inputMax=${1000}
        .inputValue=${this.playerLimitValue}
        .inputAriaLabel=${translateText("host_modal.player_limit")}
        .inputPlaceholder=${translateText(
          "host_modal.player_limit_placeholder",
        )}
        .defaultInputValue=${50}
        .minValidOnEnable=${2}
        .onToggle=${this.handlePlayerLimitToggle}
        .onInput=${this.handlePlayerLimitValueChanges}
        .onKeyDown=${this.handlePlayerLimitValueKeyDown}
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
        .labelKey=${"game_settings.win_threshold"}
        .checked=${this.winThreshold}
        .inputId=${"win-threshold-value"}
        .inputMin=${10}
        .inputMax=${99.9}
        .inputStep=${"0.1"}
        .inputValue=${this.winThresholdValue}
        .inputAriaLabel=${translateText("game_settings.win_threshold")}
        .inputPlaceholder=${"80"}
        .defaultInputValue=${80}
        .minValidOnEnable=${10}
        .onToggle=${this.handleWinThresholdToggle}
        .onChange=${this.handleWinThresholdValueChanges}
        .onKeyDown=${this.handleWinThresholdValueKeyDown}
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
            ${
              this.publiclyListed
                ? html`<div
                    class="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-medium text-amber-300"
                  >
                    ${translateText("host_modal.settings_locked_listed")}
                  </div>`
                : nothing
            }
            <!-- Players joined a listed lobby for its advertised settings, so
               they are frozen (the server rejects changes too). -->
            ${this.tab === "gamemodes" ? this.renderGamemodes() : nothing}
            ${
              this.tab === "profile"
                ? html`<tsp-lobby-profile
                    .clients=${this.clients}
                    .myClientID=${this.lobbyCreatorClientID}
                  ></tsp-lobby-profile>`
                : nothing
            }
            <game-config-settings
              class="${
                this.tab === "players" ||
                this.tab === "gamemodes" ||
                this.tab === "profile"
                  ? "hidden"
                  : "block"
              } ${this.publiclyListed ? "opacity-60" : ""}"
              ?inert=${this.publiclyListed}
              .sectionGapClass=${"space-y-10"}
              .settings=${{
                map: {
                  selected: this.selectedMap,
                  useRandom: this.useRandomMap,
                  randomMapDivider: true,
                  onlyMaps: this.testLimit ? [TEST_LIMIT.map] : undefined,
                  onlyMapsTitle: "TeamStats Test Limit",
                  onlyMapsHint:
                    "This stress test is played only on World 10000. Turn the mode off to pick another map.",
                },
                testLimit: this.testLimit,
                difficulty: {
                  selected: this.selectedDifficulty,
                  disabled: this.nations === 0,
                  recommended:
                    this.commanders || this.buffSites
                      ? ZILKA_DIFFICULTY
                      : undefined,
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
                improvedTeams: this.improvedTeams
                  ? {
                      botsPerTeam: this.improvedTeamsBotsPerTeam,
                      pirates: this.defaultNationCount,
                    }
                  : undefined,
              }}
              @map-selected=${this.handleConfigMapSelected}
              @random-map-selected=${this.handleConfigRandomMapSelected}
              @difficulty-selected=${this.handleConfigDifficultySelected}
              @doomsday-clock-speed-selected=${
                this.handleConfigDoomsdayClockSpeedSelected
              }
              @game-mode-selected=${this.handleConfigGameModeSelected}
              @team-count-selected=${this.handleConfigTeamCountSelected}
              @bots-changed=${this.handleBotsChange}
              @nations-changed=${this.handleNationsChange}
              @improved-teams-bots-changed=${(e: Event) => {
                this.improvedTeamsBotsPerTeam = (
                  e as CustomEvent<{ value: number }>
                ).detail.value;
                this.putGameConfig();
              }}
              @option-toggle-changed=${this.handleConfigOptionToggleChanged}
              @host-cheat-toggle-changed=${
                this.handleConfigHostCheatToggleChanged
              }
              @unit-toggle-changed=${this.handleConfigUnitToggleChanged}
              .section=${
                this.tab === "players" ||
                this.tab === "gamemodes" ||
                this.tab === "profile"
                  ? "map"
                  : this.tab
              }
            ></game-config-settings>

            ${
              (this.commanders || this.buffSites) &&
              this.tab === "players" &&
              !this.useRandomMap
                ? html`<zilka-start-points
                    class="mb-4 block"
                    .gameMap=${this.selectedMap}
                    .mapSize=${
                      this.compactMap ? GameMapSize.Compact : GameMapSize.Normal
                    }
                    .picks=${this.zilkaSpawnSlots}
                    .commanders=${this.zilkaCommanders}
                    .withCommanders=${this.commanders}
                    .withPoints=${!this.randomSpawn}
                    .clients=${this.clients}
                    .myClientID=${this.currentClientID}
                    .lobbyCreatorClientID=${this.lobbyCreatorClientID}
                    .teams=${this.gameMode === GameMode.Team}
                    .numTeams=${
                      this.gameMode === GameMode.Team &&
                      typeof this.teamCount === "number"
                        ? this.teamCount
                        : null
                    }
                  ></zilka-start-points>`
                : nothing
            }
            <lobby-player-view
              class=${this.tab === "players" ? "block" : "hidden"}
              .gameMode=${this.gameMode}
              .clients=${this.clients}
              .lobbyCreatorClientID=${this.lobbyCreatorClientID}
              .currentClientID=${this.lobbyCreatorClientID}
              .teamCount=${this.teamCount}
              .nationCount=${this.seatNations()}
              .bossMode=${this.bossMode}
              .onKickPlayer=${
                this.publiclyListed
                  ? undefined
                  : (clientID: string) => this.kickPlayer(clientID)
              }
              .onToggleNameReveal=${
                this.publiclyListed
                  ? undefined
                  : (clientID: string) => this.toggleNameReveal(clientID)
              }
              .nameReveals=${this.nameReveals}
              .anonymizeNames=${this.anonymizeNames}
              .onMovePlayer=${(teams: { clientID: string; team: number }[]) => {
                this.teamPins = teams;
                this.putGameConfig();
              }}
            ></lobby-player-view>
          </div>

          <!-- TeamStats.Pro side panel: map, mode, options, invite link, start -->
          <aside class="ts-side">
            ${this.renderSideSummary()}
            <div class="ts-start">
              <!-- TeamStats.Pro: the host can watch instead of playing -->
              <div class="mb-2 flex items-center justify-between gap-2">
                <span
                  class="text-[10px] font-bold uppercase tracking-widest text-white/50"
                  >You</span
                >
                ${this.renderSpectateToggle()}
              </div>
              ${this.renderStartIn()}
              <o-button
                variant=${secondsRemaining !== null ? "warning" : "primary"}
                width="block"
                size="lg"
                .title=${statusLabel}
                .uppercase=${secondsRemaining === null}
                ?disable=${
                  this.queued ||
                  (this.lobbyStartAt === null && this.clients.length < 1)
                }
                @click=${this.toggleGameStartTimer}
              ></o-button>
            </div>
          </aside>
        </div>

        ${
          this.showListLobbyDialog
            ? html`<list-lobby-dialog
                .currentPlayers=${this.seatedPlayerCount()}
                .suggestedMaxPlayers=${
                  this.playerLimit ? this.playerLimitValue : undefined
                }
                .playerTeams=${
                  this.gameMode === GameMode.Team ? this.teamCount : undefined
                }
                .scenarioPlayers=${
                  this.shownScenario() !== null ? this.scenarioSeats : undefined
                }
                @cancel=${() => (this.showListLobbyDialog = false)}
                @confirm=${(e: CustomEvent<ListLobbyOptions>) => {
                  this.showListLobbyDialog = false;
                  void this.handlePublicListingToggle(true, e.detail);
                }}
              ></list-lobby-dialog>`
            : ""
        }
        ${
          this.showQueueConfirm && this.queuePriceHard !== null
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
            : ""
        }
        <insufficient-currency-dialog
          .info=${this.insufficientInfo}
          @close=${() => (this.insufficientInfo = null)}
        ></insufficient-currency-dialog>
        ${
          this.showSubscriptionRequired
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
                  window.location.href =
                    "/#modal=store&tab=subscriptions&from=host_lobby";
                }}
              ></confirm-dialog>`
            : ""
        }
      </div>
    `;
  }

  protected onOpen(args?: Record<string, unknown>): void {
    if (!gamePortal.isOnGamePortal()) backStack.open(this.backLayer);
    this.lobbyPresets = this.userSettings.getLobbyPresets();
    // Re-armed here (not in onClose's reset) so that once
    // closeWithoutLeaving() disarms it, no close cascade — e.g. another
    // modal's close() navigating via showPage, which force-closes this one —
    // can re-arm it and disconnect the host mid game-start.
    this.leaveLobbyOnClose = true;
    this.myFriends = [];
    this.clanOverflowBlocked = false;
    this.pendingPlayAttempt = false;
    this.currentClientID = "";
    this.browserPick = browserPickFrom(args);
    this.startLobbyUpdates();
    void getUserMe().then((userMe) => {
      // Dev skips the entitlement gate (matching the server) so the
      // listing flow is testable locally.
      this.canListPublicly =
        ClientEnv.env() === GameEnv.Dev ||
        (userMe !== false && userMe.player.canCreatePublicLobbies);
      this.hardBalance =
        userMe === false ? 0 : (userMe.player.currency?.hard ?? 0);
      this.scenarioAllowed = scenarioPickerAllowed(userMe);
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
      // The nations come with the lobby's settings (restoreSettings)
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
        rememberHostedLobby({ id: this.lobbyId, allowedPublicIds: null });
        gamePortal.showInviteButton(this.lobbyId);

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
            cancelable: true,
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
    void this.loadNationCount();
  }

  // Bind the host view to a lobby the server already created (the successor of a
  // finished game). Mirrors the createLobby() success path, minus the creation.
  private async attachToExistingLobby(lobbyId: string): Promise<void> {
    if (!isValidGameID(lobbyId)) {
      throw new Error(`Invalid lobby ID format: ${lobbyId}`);
    }
    this.lobbyId = lobbyId;
    this.restoring = "waiting";
    if (readHostedLobby()?.id !== lobbyId) {
      rememberHostedLobby({ id: lobbyId, allowedPublicIds: null });
    }
    gamePortal.showInviteButton(this.lobbyId);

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
        cancelable: true,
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
    backStack.remove(this.backLayer);
    console.log("Closing host lobby modal");
    this.closeCount++;
    this.browserPick = null;
    this.restoring = null;
    // Left, or on the way into the game: a reload is not a host's return
    rememberHostedLobby(null);
    this.stopLobbyUpdates();
    if (this.leaveLobbyOnClose) {
      this.leaveLobby();
      this.updateHistory("/"); // Reset URL to base
    }
    gamePortal.hideInviteButton();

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
    this.selectedPresetName = "";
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
    this.winThreshold = false;
    this.winThresholdValue = undefined;
    this.winThresholdLoadedFor = null;
    this.playerLimit = false;
    this.playerLimitValue = undefined;
    this.playerLimitLoadedFor = null;
    this.startDelayValue = 3;
    this.instantBuild = false;
    this.randomSpawn = false;
    this.compactMap = false;
    this.useRandomMap = false;
    this.disabledUnits = [];
    this.lobbyId = "";
    this.clients = [];
    this.myFriends = [];
    this.clanOverflowBlocked = false;
    this.pendingPlayAttempt = false;
    this.currentClientID = "";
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
    this.disableClanTags = false;
    this.disableClanTagsLoadedFor = null;
    this.gameModeLoadedFor = null;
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
    this.testLimit = false;
    this.commanders = false;
    this.buffSites = false;
    this.strongNations = false;
    this.improvedTeams = false;
    this.improvedTeamsSides = "red_left";
    this.improvedTeamsBotsPerTeam = IMPROVED_TEAMS.defaultBotsPerTeam;
    this.kingOfTheHill = false;
    this.kingOfTheHill2 = false;
    this.kingOfTheHill2Minutes = 5;
    this.kingOfTheHill2ArmyShare = 30;
    this.teamPins = [];
    this.hostCheatsEnabled = false;
    this.crowdControl = false;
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
    this.scenarioAllowed = false;
    this.scenario = null;
    this.setPendingScenario(null);
    this.clearCustomMap();
    this.lobbyGameMode = undefined;
    this.querySelector("scenario-picker-panel")?.reset();
    // Not upgraded until the browser's chunk loads, and then never opened.
    const picker = this.querySelector("scenario-browser-picker");
    if (picker?.isOpen?.()) picker.close();
  }

  private shownScenario(): LobbyScenarioRef | null {
    return this.scenario ?? this.pendingScenario;
  }

  private setPendingScenario(scenario: LobbyScenarioRef | null) {
    if (this.pendingScenarioTimer !== null) {
      clearTimeout(this.pendingScenarioTimer);
      this.pendingScenarioTimer = null;
    }
    this.pendingScenario = scenario;
    if (scenario === null) return;
    this.pendingScenarioTimer = window.setTimeout(() => {
      this.pendingScenarioTimer = null;
      this.pendingScenario = null;
    }, PENDING_SCENARIO_MS);
  }

  private shownCustomMap(): LobbyScenarioRef | null {
    return this.customMap ?? this.pendingCustomMap;
  }

  private setPendingCustomMap(customMap: LobbyScenarioRef | null) {
    if (this.pendingCustomMapTimer !== null) {
      clearTimeout(this.pendingCustomMapTimer);
      this.pendingCustomMapTimer = null;
    }
    this.pendingCustomMap = customMap;
    if (customMap === null) return;
    this.pendingCustomMapTimer = window.setTimeout(() => {
      this.pendingCustomMapTimer = null;
      this.pendingCustomMap = null;
    }, PENDING_SCENARIO_MS);
  }

  // Locally only: the server drops the custom map itself when the lobby
  // gets a stock map or a scenario.
  private clearCustomMap() {
    this.customMapPicks++;
    this.customMapPick = null;
    this.customMap = null;
    this.setPendingCustomMap(null);
  }

  // Bumped on close, so a Browse click still loading the browser's chunk
  // doesn't open it over a closed modal.
  private closeCount = 0;

  private openBrowser = (e: CustomEvent<"scenarios" | "maps">) => {
    const tab = e.detail;
    const request = this.closeCount;
    // The browser is its own chunk; the picker upgrades once it arrives,
    // unless the modal was closed meanwhile.
    whenModalLoaded("scenario-browser-modal", () => {
      if (request !== this.closeCount) return;
      this.querySelector("scenario-browser-picker")?.open({ tab });
    });
  };

  /**
   * A pick from the browser opened over the modal: a map downloads into the
   * custom map list, a scenario into the panel, each showing how it goes.
   */
  private handleBrowserPick = (e: CustomEvent<BrowserPick>) => {
    // The lobby got listed while the browser was open: its map and
    // scenario are frozen.
    if (!this.scenarioAllowed || this.publiclyListed) return;
    const pick = e.detail;
    if (pick.kind === "map") {
      // The custom map list shows the download and any failure, but only on
      // the map picker's Custom tab.
      this.querySelector<GameConfigSettings>(
        "game-config-settings",
      )?.showCustomMap();
      void this.pickCustomMap(pick.entry);
    } else {
      const panel = this.querySelector("scenario-picker-panel");
      // The panel gives way to the scenario's card once one is set, maybe
      // while the browser was open.
      if (panel !== null) panel.preselect(pick.entry);
      else void this.applyBrowserPick(pick);
    }
  };

  /**
   * Downloads and checks the picked map's latest version, then puts it on
   * the lobby: the server takes it from the host only (set_lobby_map).
   */
  private handleCustomMapPick = (e: Event) =>
    this.pickCustomMap((e as CustomEvent<CustomMapEntry>).detail);

  private async pickCustomMap(entry: CustomMapEntry): Promise<void> {
    const pick = ++this.customMapPicks;
    // A map or a scenario, not both: the map drops a scenario picked in the
    // panel, so one still downloading doesn't replace it when it lands. (The
    // server drops a set one when the map is set.)
    this.querySelector("scenario-picker-panel")?.reset();
    this.customMapPick = { entry, download: "loading" };
    const download = await downloadPlayableMap(entry.id);
    if (pick !== this.customMapPicks) return;
    this.customMapPick = { entry, download };
    if (typeof download === "string") return;
    rememberLobbyMap(download.customMap, download.bundle);
    this.setPendingCustomMap(download.customMap);
    this.useRandomMap = false;
    const nations = download.bundle.files.manifest.nations.length;
    this.eventBus?.emit(
      new SendSetLobbyMapEvent({ ...download.customMap, nationCount: nations }),
    );
    this.defaultNationCount = nations;
    this.nations = this.compactMap
      ? Math.max(0, Math.floor(nations * 0.25))
      : nations;
    void this.putGameConfig();
  }

  private renderCustomMap() {
    const customMap = this.shownCustomMap();
    if (customMap === null) return nothing;
    return html`<lobby-scenario-card
      class="block mb-10"
      map
      .scenario=${customMap}
      .onClear=${
        // Players joined a listed lobby for its map, so it stays (the server
        // refuses changes too).
        this.publiclyListed
          ? undefined
          : () => {
              this.clearCustomMap();
              this.eventBus?.emit(new SendSetLobbyMapEvent(null));
              void this.loadNationCount().then(() => this.putGameConfig());
            }
      }
    ></lobby-scenario-card>`;
  }

  private renderScenario() {
    const scenario = this.shownScenario();
    if (scenario !== null) {
      return html`<lobby-scenario-card
        class="block mb-10"
        .scenario=${scenario}
        .onClear=${
          // Players joined a listed lobby under its scenario, so it stays
          // (the server refuses changes too).
          this.publiclyListed
            ? undefined
            : () => {
                this.setPendingScenario(null);
                this.eventBus?.emit(new SendSetLobbyScenarioEvent(null));
              }
        }
      ></lobby-scenario-card>`;
    }
    // A listed lobby's scenario is frozen with its other settings.
    if (!this.scenarioAllowed || this.publiclyListed) return nothing;
    return html`<scenario-picker-panel
      class="block mb-10"
      lobby
      @choose-scenario=${this.chooseScenario}
      @open-scenario-browser=${this.openBrowser}
    ></scenario-picker-panel>`;
  }

  // The server refuses a scenario without a word back (it only logs the
  // rejected intent), so what it would refuse is checked here first.
  private chooseScenario = (e: CustomEvent<DownloadedScenario>) =>
    this.applyScenario(e.detail);

  private applyScenario(download: DownloadedScenario): void {
    const { id, version, bundle, nations } = download;
    if (
      this.gameMode === GameMode.Team ||
      this.lobbyGameMode === GameMode.Team
    ) {
      showToast(translateText("scenario_picker.lobby_team_mode"), "red");
      return;
    }
    // The lobby seats one player per nation and needs two to start.
    if (nations.length < 2) {
      showToast(translateText("scenario_picker.lobby_too_few_nations"), "red");
      return;
    }
    const players = this.seatedPlayerCount();
    if (players > nations.length) {
      showToast(
        translateText("scenario_picker.lobby_too_many_players", {
          nations: nations.length,
          players,
        }),
        "red",
      );
      return;
    }
    const ref = { id, version, hash: bundle.header.hash };
    this.clearCustomMap();
    rememberLobbyScenario(ref, bundle);
    this.setPendingScenario(ref);
    this.scenarioSeats = nations.length;
    const { playerTeams } = bundle.header;
    this.eventBus?.emit(
      new SendSetLobbyScenarioEvent({
        ...ref,
        nations: nations.map((n) => n.id),
        // The server deals the seats evenly across a team scenario's teams.
        ...(playerTeams !== undefined
          ? { playerTeams, teams: nations.map((n) => n.team!) }
          : {}),
      }),
    );
    this.querySelector("scenario-picker-panel")?.reset();
  }

  private async handleSelectRandomMap() {
    if (this.testLimit) return this.switchToTestLimitMap();
    this.clearCustomMap();
    const pick = this.customMapPicks;
    this.useRandomMap = true;
    this.selectedMap = getRandomMapType(
      this.improvedTeams ? IMPROVED_TEAMS_MAPS : null,
    );
    await this.loadNationCount();
    void this.putGameConfig(pick);
  }

  private handleConfigRandomMapSelected = () => {
    void this.handleSelectRandomMap();
  };

  /** TeamStats Test Limit: World 10000, 400 tribes, 1000 Hard nations. */
  private async switchToTestLimitMap() {
    this.clearCustomMap();
    const pick = this.customMapPicks;
    this.selectedMap = TEST_LIMIT.map;
    this.useRandomMap = false;
    this.bots = TEST_LIMIT.defaultTribes;
    this.selectedDifficulty = TEST_LIMIT.defaultDifficulty;
    await this.loadNationCount();
    this.nations = TEST_LIMIT.defaultNations;
    void this.putGameConfig(pick);
  }

  private async handleMapSelection(value: GameMapType) {
    // TeamStats Test Limit is played only on World 10000
    if (this.testLimit) value = TEST_LIMIT.map;
    this.clearCustomMap();
    const pick = this.customMapPicks;
    this.selectedMap = value;
    this.useRandomMap = false;
    await this.loadNationCount();
    void this.putGameConfig(pick);
  }

  private handleConfigMapSelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ map: GameMapType }>;
    void this.handleMapSelection(customEvent.detail.map);
  };

  /** Commanders or Buffs turned on: the nations' advised difficulty, Hard. */
  private zilkaDifficulty(on: boolean) {
    if (on && !this.commanders && !this.buffSites) {
      this.selectedDifficulty = ZILKA_DIFFICULTY;
    }
  }

  private async handleDifficultySelection(value: Difficulty) {
    this.selectedDifficulty = value;
    void this.putGameConfig();
  }

  private handleConfigDifficultySelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ difficulty: Difficulty }>;
    void this.handleDifficultySelection(customEvent.detail.difficulty);
  };

  private handleConfigDoomsdayClockSpeedSelected = (e: Event) => {
    const customEvent = e as CustomEvent<{ speed: DoomsdayClockSpeed }>;
    this.doomsdayClockSpeed = customEvent.detail.speed;
    void this.putGameConfig();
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
        void this.putGameConfig();
        break;
      case "host_modal.disable_clan_tags":
        this.disableClanTags = checked;
        this.disableClanTagsLoadedFor = this.lobbyId || null;
        this.gameModeLoadedFor = this.lobbyId || null;
        void this.putGameConfig();
        break;
      case "game_settings.water_nukes":
        this.waterNukes = checked;
        void this.putGameConfig();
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
        void this.putGameConfig();
        break;
      case "host_modal.host_cheats":
        this.hostCheatsEnabled = checked;
        void this.putGameConfig();
        break;
      case "host_modal.crowd_control":
        this.crowdControl = checked;
        void this.putGameConfig();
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
        void this.putGameConfig();
        break;
      case "game_settings.infinite_troops":
        this.hostCheatInfiniteTroops = checked;
        void this.putGameConfig();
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
    void this.putGameConfig();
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
      void this.putGameConfig();
      this.botsUpdateTimer = null;
    }, 300);
  };

  private handleInstantBuildChange = (val: boolean) => {
    this.instantBuild = val;
    void this.putGameConfig();
  };

  private handleMaxTimerToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.maxTimer = checked;
    this.maxTimerValue = toOptionalNumber(value);
    void this.putGameConfig();
  };

  private handleWinThresholdToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.winThreshold = checked;
    this.winThresholdValue = toOptionalNumber(value);
    this.winThresholdLoadedFor = this.lobbyId;
    void this.putGameConfig();
  };

  private handleWinThresholdValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E"]);
  };

  private handleWinThresholdValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedFloatFromInput(input, { min: 10, max: 99.9 });
    this.winThresholdLoadedFor = this.lobbyId;

    if (value === undefined) {
      this.winThresholdValue = undefined;
      input.value = "";
    } else {
      // One decimal at most, matching the tenths the server stores.
      this.winThresholdValue = Math.round(value * 10) / 10;
    }
    void this.putGameConfig();
  };

  private handleOvertimeToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.overtime = checked;
    this.overtimeStartMinutes = toOptionalNumber(value);
    void this.putGameConfig();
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
    void this.putGameConfig();
  };

  private handleSpawnImmunityToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.spawnImmunity = checked;
    this.spawnImmunityDurationMinutes = toOptionalNumber(value);
    void this.putGameConfig();
  };

  private handleGoldMultiplierToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.goldMultiplier = checked;
    this.goldMultiplierValue = toOptionalNumber(value);
    void this.putGameConfig();
  };

  private handleStartingGoldToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.startingGold = checked;
    this.startingGoldValue = toOptionalNumber(value);
    void this.putGameConfig();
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
    void this.putGameConfig();
  };

  private handleCustomAlliancesToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.customAlliances = checked;
    this.customAllianceMinutes = toOptionalNumber(value);
    void this.putGameConfig();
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
    void this.putGameConfig();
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
    void this.putGameConfig();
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
    void this.putGameConfig();
  };

  private handleHostCheatGoldMultiplierToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.hostCheatGoldMultiplier = checked;
    this.hostCheatGoldMultiplierValue = toOptionalNumber(value);
    void this.putGameConfig();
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
    void this.putGameConfig();
  };

  private handleHostCheatStartingGoldToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.hostCheatStartingGold = checked;
    this.hostCheatStartingGoldValue = toOptionalNumber(value);
    void this.putGameConfig();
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
    void this.putGameConfig();
  };

  private handleRandomSpawnChange = (val: boolean) => {
    this.randomSpawn = val;
    void this.putGameConfig();
  };

  private handleInfiniteGoldChange = (val: boolean) => {
    this.infiniteGold = val;
    void this.putGameConfig();
  };

  private handleDonateGoldChange = (val: boolean) => {
    this.donateGold = val;
    void this.putGameConfig();
  };

  private handleInfiniteTroopsChange = (val: boolean) => {
    this.infiniteTroops = val;
    void this.putGameConfig();
  };

  private handleCompactMapChange = (val: boolean) => {
    this.compactMap = val;
    this.bots = getBotsForCompactMap(this.bots, val);
    this.nations = getNationsForCompactMap(
      this.nations,
      this.defaultNationCount,
      val,
    );
    void this.putGameConfig();
  };

  private handleDonateTroopsChange = (val: boolean) => {
    this.donateTroops = val;
    void this.putGameConfig();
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
    void this.putGameConfig();
  };

  private handlePlayerLimitToggle = (
    checked: boolean,
    value: number | string | undefined,
  ) => {
    this.playerLimit = checked;
    this.playerLimitValue = toOptionalNumber(value);
    this.markPlayerLimitSettled();
    void this.putGameConfig();
  };

  private handlePlayerLimitValueKeyDown = (e: KeyboardEvent) => {
    preventDisallowedKeys(e, ["-", "+", "e", "E", "."]);
  };

  private handlePlayerLimitValueChanges = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const value = parseBoundedIntegerFromInput(input, { min: 2, max: 1000 });
    if (value === undefined) {
      return;
    }
    this.playerLimitValue = value;
    this.markPlayerLimitSettled();
    void this.putGameConfig();
  };

  // The host's own edit is what the card should show from now on: a lobby
  // info still carrying the old cap must not replace it.
  private markPlayerLimitSettled() {
    this.playerLimitLoadedFor = this.lobbyId;
  }

  // Players holding a seat. Spectators take none, matching the server's
  // listing check.
  private seatedPlayerCount(): number {
    return this.clients.filter((c) => c.spectator !== true).length;
  }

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
    void this.putGameConfig();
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
      void this.putGameConfig();
      this.nationsUpdateTimer = null;
    }, 300);
  };

  private async handleGameModeSelection(value: GameMode) {
    this.gameMode = value;
    this.lobbyGameMode = value;
    this.gameModeLoadedFor = this.lobbyId || null;
    if (this.gameMode === GameMode.Team) {
      this.donateGold = true;
      this.donateTroops = true;
    } else {
      this.donateGold = false;
      this.donateTroops = false;
    }
    Object.assign(this, modesWithoutTheirTeams(this.modeTeams()));
    void this.putGameConfig();
  }

  private async handleTeamCountSelection(value: TeamCountConfig) {
    this.teamCount = value;
    Object.assign(this, modesWithoutTheirTeams(this.modeTeams()));
    void this.putGameConfig();
  }

  private modeTeams() {
    return { gameMode: this.gameMode, teamCount: this.teamCount };
  }

  // Nations that take a seat in the teams: what the game will really have,
  // not the slider (Boss Mode has none, Strong Nations match the humans...).
  private seatNations(): number {
    return seatNationCount(
      this.currentConfig() as unknown as GameConfig,
      this.defaultNationCount,
      this.seatedPlayerCount(),
    );
  }

  private handleWhitelistToggle = (checked: boolean) => {
    this.whitelistEnabled = checked;
    void this.putGameConfig();
  };

  // Server-authoritative: it re-verifies the subscription and enforces the
  // listing limits, so a failed request reverts the toggle.
  private async handlePublicListingToggle(
    checked: boolean,
    options?: ListLobbyOptions,
  ) {
    this.listingRequestInFlight = true;
    const wasListed = this.publiclyListed;
    this.publiclyListed = checked;
    const result = await setLobbyListed(this.lobbyId, checked, options);
    if (result.ok) {
      this.publiclyListed = result.listed;
      // Listing replaces the player limit with the dialog's cap (the server
      // applies it only on the unlisted -> listed transition); mirror it so
      // the card is right if the host later unlists.
      if (!wasListed && result.listed && options?.maxPlayers !== undefined) {
        this.playerLimit = true;
        this.playerLimitValue = options.maxPlayers;
      }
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
    } else if (serverError === "listing_crowd_control_enabled") {
      key = "private_lobby.listing_crowd_control_enabled";
    } else if (serverError === "listing_full") {
      key = "private_lobby.listing_full";
    } else if (serverError === "listing_max_players_too_low") {
      key = "private_lobby.listing_max_players_too_low";
    } else if (serverError === "listing_max_players_too_high") {
      key = "private_lobby.listing_max_players_too_high";
    }
    showToast(translateText(key), "red", 3000);
  }

  private handleAllowedPublicIdsChange = (e: Event) => {
    this.allowedPublicIds = (e.target as HTMLInputElement).value;
    void this.putGameConfig();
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
      // Off is only sent once the lobby's own value was read (or the host
      // touched it): before that it may just not be loaded yet. A scenario
      // brings its own cap.
      winThresholdTenths:
        this.winThreshold && this.winThresholdValue !== undefined
          ? Math.round(this.winThresholdValue * 10)
          : this.lobbyId !== "" && this.winThresholdLoadedFor === this.lobbyId
            ? null
            : undefined,
      maxPlayers:
        this.scenario !== null
          ? undefined
          : this.playerLimit && this.playerLimitValue !== undefined
            ? this.playerLimitValue
            : this.lobbyId !== "" && this.playerLimitLoadedFor === this.lobbyId
              ? null
              : undefined,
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
      testLimit: this.testLimit ? true : null,
      zilkaMode: null,
      commanders: this.commanders ? true : null,
      buffSites: this.buffSites ? true : null,
      strongNations: this.strongNations ? true : null,
      improvedTeams: this.improvedTeams ? true : null,
      improvedTeamsSides: this.improvedTeams ? this.improvedTeamsSides : null,
      improvedTeamsBotsPerTeam: this.improvedTeams
        ? this.improvedTeamsBotsPerTeam
        : null,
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
    } satisfies GameConfigPatch;
  }

  // A host back in their lobby (page reload, "New lobby" after a game) gets a
  // window with default settings: fill it with the lobby's own, the other way
  // round than currentConfig. Until then nothing is sent (putGameConfig), or
  // the defaults would overwrite the lobby.
  private async restoreSettings(c: Partial<GameConfig>): Promise<void> {
    const lobbyId = this.lobbyId;
    // A custom map comes with the lobby info itself (customMap)
    if (c.gameMap !== undefined && c.gameMap !== CustomGameMap) {
      this.selectedMap = c.gameMap;
    }
    this.compactMap = c.gameMapSize === GameMapSize.Compact;
    this.strongNations = c.strongNations === true;
    this.selectedDifficulty = this.strongNations
      ? c.strongNationsBonus === true
        ? Difficulty.Impossible
        : Difficulty.Hard
      : (c.difficulty ?? this.selectedDifficulty);
    this.bots = c.bots ?? this.bots;
    this.infiniteGold = c.infiniteGold === true;
    this.donateGold = c.donateGold === true;
    this.infiniteTroops = c.infiniteTroops === true;
    this.donateTroops = c.donateTroops === true;
    this.instantBuild = c.instantBuild === true;
    this.randomSpawn = c.randomSpawn === true;
    this.disabledUnits = [...(c.disabledUnits ?? [])];
    this.spawnImmunity = typeof c.spawnImmunityDuration === "number";
    this.spawnImmunityDurationMinutes = this.spawnImmunity
      ? c.spawnImmunityDuration! / 600
      : undefined;
    this.maxTimer = typeof c.maxTimerValue === "number";
    this.maxTimerValue = c.maxTimerValue ?? undefined;
    this.startDelayValue = c.startDelay ?? this.startDelayValue;
    this.goldMultiplier = typeof c.goldMultiplier === "number";
    this.goldMultiplierValue = c.goldMultiplier ?? undefined;
    this.startingGold = typeof c.startingGold === "number";
    this.startingGoldValue = this.startingGold
      ? c.startingGold! / 1_000_000
      : undefined;
    this.customAlliances = typeof c.customAllianceDuration === "number";
    this.customAllianceMinutes = c.customAllianceDuration ?? undefined;
    this.doomsdayClock = c.doomsdayClock?.enabled === true;
    this.doomsdayClockSpeed = c.doomsdayClock?.speed ?? "normal";
    this.overtime = c.overtime?.enabled === true;
    this.overtimeStartMinutes = c.overtime?.startMinutes;
    this.anonymizeNames = c.anonymizeNames === true;
    this.nameReveals = [...(c.nameReveals ?? [])];
    this.waterNukes = c.waterNukes === true;
    this.fogOfWar = c.fogOfWar === true;
    this.timeWarp = c.timeWarp === true;
    this.selectSilo = c.selectSilo === true;
    this.airports = c.airports === true;
    this.homeEconomy = c.homeEconomy === true;
    this.troopsAndWorkers = c.troopsAndWorkers === true;
    this.bossMode = c.bossMode === true;
    this.testLimit = c.testLimit === true;
    this.commanders = c.commanders === true;
    this.buffSites = c.buffSites === true;
    this.improvedTeams = c.improvedTeams === true;
    this.improvedTeamsSides = c.improvedTeamsSides ?? this.improvedTeamsSides;
    this.improvedTeamsBotsPerTeam =
      c.improvedTeamsBotsPerTeam ?? this.improvedTeamsBotsPerTeam;
    this.kingOfTheHill = c.kingOfTheHill === true;
    this.kingOfTheHill2 = c.kingOfTheHill2 === true;
    this.kingOfTheHill2Minutes =
      c.kingOfTheHill2Minutes ?? this.kingOfTheHill2Minutes;
    this.kingOfTheHill2ArmyShare =
      c.kingOfTheHill2ArmyShare ?? this.kingOfTheHill2ArmyShare;
    this.teamPins = [...(c.teamPins ?? [])];
    this.pinnedTeamsKey = this.teamsKey();
    const cheats = c.hostCheats;
    this.hostCheatsEnabled = cheats !== undefined && cheats !== null;
    this.hostCheatInfiniteGold = cheats?.infiniteGold === true;
    this.hostCheatInfiniteTroops = cheats?.infiniteTroops === true;
    this.hostCheatGoldMultiplier = typeof cheats?.goldMultiplier === "number";
    this.hostCheatGoldMultiplierValue = cheats?.goldMultiplier ?? undefined;
    this.hostCheatStartingGold = typeof cheats?.startingGold === "number";
    this.hostCheatStartingGoldValue = this.hostCheatStartingGold
      ? cheats!.startingGold! / 1_000_000
      : undefined;
    const allowed = readHostedLobby();
    if (allowed?.id === lobbyId && allowed.allowedPublicIds !== null) {
      this.whitelistEnabled = true;
      this.allowedPublicIds = allowed.allowedPublicIds;
    }
    void fetch("/api/tsp/public-lobbies")
      .then((r) => r.json())
      .then((d: { lobbies?: { gameID: string }[] }) => {
        if (this.lobbyId !== lobbyId) return;
        this.tspPublic = (d.lobbies ?? []).some((l) => l.gameID === lobbyId);
      })
      .catch(() => {});
    try {
      const manifest = await this.mapLoader
        .getMapData(this.selectedMap)
        .manifest();
      if (this.lobbyId !== lobbyId) return;
      this.defaultNationCount = manifest.nations.length;
    } catch (error) {
      console.warn("Failed to load nation count", error);
      if (this.lobbyId !== lobbyId) return;
    }
    this.nations = nationsConfigToSlider(
      c.nations ?? "default",
      this.defaultNationCount,
    );
    this.restoring = null;
  }

  private async putGameConfig(_stockPick?: number) {
    if (this.restoring !== null) return;
    // Teams picked by hand mean nothing once the teams themselves changed
    const teams = this.teamsKey();
    if (this.pinnedTeamsKey !== teams) {
      this.pinnedTeamsKey = teams;
      this.teamPins = [];
    }
    if (this.lobbyId) {
      rememberHostedLobby({
        id: this.lobbyId,
        allowedPublicIds: this.whitelistEnabled ? this.allowedPublicIds : null,
      });
    }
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

  private pinnedTeamsKey = "";
  private teamsKey(): string {
    return `${this.gameMode}/${this.teamCount}/${this.bossMode}`;
  }

  private toggleNameReveal(clientID: string) {
    this.nameReveals = this.nameReveals.includes(clientID)
      ? this.nameReveals.filter((c) => c !== clientID)
      : [...this.nameReveals, clientID];
    void this.putGameConfig();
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
    const pick = this.customMapPicks;
    try {
      const mapData = this.mapLoader.getMapData(currentMap);
      const manifest = await mapData.manifest();
      // Only update if no other map was chosen meanwhile. A custom map pick
      // leaves selectedMap alone and brings its own counts.
      if (this.selectedMap === currentMap && pick === this.customMapPicks) {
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
