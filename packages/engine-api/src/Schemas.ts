import { zb } from "@openfront/zbin";
import quickChatData from "resources/QuickChat.json";
import { z } from "zod";
import {
  AllPlayers,
  CustomGameMap,
  Difficulty,
  Duos,
  GameMapSize,
  GameMapType,
  GameMode,
  GameType,
  HumansVsNations,
  MAX_UPGRADE_AMOUNT,
  Quads,
  RankedType,
  Trios,
  UnitType,
} from "./game/GameTypes";
import { TSP_MAP_RE } from "./game/TspMaps";
import { PlayerStatsSchema } from "./StatsSchemas";

export type GameID = string;
export type ClientID = string;

export type Intent =
  | SpawnIntent
  | AttackIntent
  | CancelAttackIntent
  | BoatAttackIntent
  | CancelBoatIntent
  | AllianceRequestIntent
  | AllianceRejectIntent
  | AllianceExtensionIntent
  | BreakAllianceIntent
  | TargetPlayerIntent
  | EmojiIntent
  | DonateGoldIntent
  | DonateTroopsIntent
  | BuildUnitIntent
  | EmbargoIntent
  | QuickChatIntent
  | MoveWarshipIntent
  | MarkDisconnectedIntent
  | EmbargoAllIntent
  | UpgradeStructureIntent
  | DeleteUnitIntent
  | KickPlayerIntent
  | TogglePauseIntent
  | UpdateGameConfigIntent
  | ToggleGameStartTimer
  | TimeEchoIntent
  | DelayedOrderIntent
  | TimeGhostIntent
  | TimeLoopIntent
  | ThroneIntent
  | ZilkaCommanderIntent
  | ZilkaUltimateIntent
  | SubmarineModeIntent
  | TroopRatioIntent
  | TspIdentityIntent
  | ZilkaLobbyIntent
  | SetLobbyScenarioIntent
  | CrowdControlIntent
  | SetLobbyMapIntent
  | PickScenarioNationIntent;

export type AttackIntent = z.infer<typeof AttackIntentSchema>;
export type CancelAttackIntent = z.infer<typeof CancelAttackIntentSchema>;
export type SpawnIntent = z.infer<typeof SpawnIntentSchema>;
export type BoatAttackIntent = z.infer<typeof BoatAttackIntentSchema>;
export type EmbargoAllIntent = z.infer<typeof EmbargoAllIntentSchema>;
export type CancelBoatIntent = z.infer<typeof CancelBoatIntentSchema>;
export type AllianceRequestIntent = z.infer<typeof AllianceRequestIntentSchema>;
export type AllianceRejectIntent = z.infer<typeof AllianceRejectIntentSchema>;
export type BreakAllianceIntent = z.infer<typeof BreakAllianceIntentSchema>;
export type TargetPlayerIntent = z.infer<typeof TargetPlayerIntentSchema>;
export type EmojiIntent = z.infer<typeof EmojiIntentSchema>;
export type DonateGoldIntent = z.infer<typeof DonateGoldIntentSchema>;
export type DonateTroopsIntent = z.infer<typeof DonateTroopIntentSchema>;
export type EmbargoIntent = z.infer<typeof EmbargoIntentSchema>;
export type BuildUnitIntent = z.infer<typeof BuildUnitIntentSchema>;
export type UpgradeStructureIntent = z.infer<
  typeof UpgradeStructureIntentSchema
>;
export type MoveWarshipIntent = z.infer<typeof MoveWarshipIntentSchema>;
export type QuickChatIntent = z.infer<typeof QuickChatIntentSchema>;
export type MarkDisconnectedIntent = z.infer<
  typeof MarkDisconnectedIntentSchema
>;
export type AllianceExtensionIntent = z.infer<
  typeof AllianceExtensionIntentSchema
>;
export type DeleteUnitIntent = z.infer<typeof DeleteUnitIntentSchema>;
export type KickPlayerIntent = z.infer<typeof KickPlayerIntentSchema>;
export type TogglePauseIntent = z.infer<typeof TogglePauseIntentSchema>;
export type UpdateGameConfigIntent = z.infer<
  typeof UpdateGameConfigIntentSchema
>;
export type ToggleGameStartTimer = z.infer<
  typeof ToggleGameStartTimerIntentSchema
>;
export type SetLobbyScenarioIntent = z.infer<
  typeof SetLobbyScenarioIntentSchema
>;
export type CrowdControlIntent = z.infer<typeof CrowdControlIntentSchema>;
export type SetLobbyMapIntent = z.infer<typeof SetLobbyMapIntentSchema>;

export type Turn = z.infer<typeof TurnSchema>;
export type GameConfig = z.infer<typeof GameConfigSchema>;

export type AllPlayersStats = z.infer<typeof AllPlayersStatsSchema>;
export type Player = z.infer<typeof PlayerSchema>;

export type GameStartInfo = z.infer<typeof GameStartInfoSchema>;

// Deliberately looser than MAX_USERNAME_LENGTH, which caps what the form will
// accept at 20. This schema also reads data at rest: it backs PlayerSchema,
// so every archived GameRecord embeds names written under the rules of its
// era. Lowering the bound doesn't rewrite those records — it makes them
// unparseable, which dead-ends replay links (JoinLobbyModal parses before the
// gitCommit check, so a failure never reaches the versioned-shell fallback)
// and share previews (GamePreviewBuilder). Widen freely; never narrow.
//
// The charset accepts everything AccountUsernameSchema can produce, hyphens
// included, so a verified account name is always representable on the wire —
// verified play skips free-form validation, so an unrepresentable name would
// reach the server and be closed with CloseCode.BadRequest.
//
// Letters and digits the in-game name renderer can actually draw, plus the
// punctuation a name may carry. This is what lets José, Müller, Renée and
// Bjørn keep their names instead of falling back to a generated one.
//
// The bound is U+00FF — the end of Latin-1 Supplement — and it is set by the
// renderer twice over. Do not raise it without changing the renderer first:
//
//  1. The string path is 8-bit end to end. `TextLayout` writes
//     `charCodes[i] = text.charCodeAt(i)` into a `Uint8Array`, `DataTextures`
//     uploads it as `R8UI`/`UNSIGNED_BYTE`, and `name.vert.glsl` uses the
//     byte directly as the glyph index. Anything above 255 silently truncates
//     mod 256: Ł (U+0141) would draw as "A", ā (U+0101) as a code-0 slot the
//     shader drops while still consuming a layout position.
//  2. The atlas has no glyphs up there anyway. Of the 128 Latin Extended-A
//     entries in `resources/atlases/msdf-atlas.json`, exactly three (Œ œ Ÿ)
//     have a real glyph; the other 125 point at .notdef. All 64 Latin-1
//     Supplement entries are real.
//
// `CHAR_RANGE = 384` in the name-pass sizes the metrics and kerning tables, so
// it looks like the limit and is not — it is an upper bound on ids the atlas
// file may contain, not on what the string path can carry.
//
// Deliberately NOT every codepoint below the bound: that would admit control
// characters, the C1 block, and HTML-significant punctuation. The ranges skip
// × (U+00D7) and ÷ (U+00F7), maths symbols sitting inside the Latin-1 letter
// block, and the ordinal/micro signs.
//
// Emoji are excluded on purpose and stay excluded: the renderer draws them as
// a separate icon beside the name, never inline, so an emoji in the name
// itself has no glyph at all.
//
// Regex source for the character class, not a finished pattern: the wire
// schema, the free-form form rule and the persona sanitiser all need the same
// set in different shapes, and a single source is what keeps them from
// drifting apart by hand (which is how the charsets got out of step before).
export const RENDERABLE_NAME_ALNUM =
  "a-zA-Z0-9\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u00FF";
export const RENDERABLE_NAME_CHARS = ` _.\\-${RENDERABLE_NAME_ALNUM}`;

/** One renderable character. Used per-codepoint by the persona sanitiser. */
export const RENDERABLE_NAME_CHAR_RE = new RegExp(
  `^[${RENDERABLE_NAME_CHARS}]$`,
  "u",
);

/** At least one letter or digit — punctuation alone is not a name. */
export const RENDERABLE_NAME_HAS_ALNUM_RE = new RegExp(
  `[${RENDERABLE_NAME_ALNUM}]`,
  "u",
);

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 20;
export const MAX_STORED_USERNAME_LENGTH = 27;

// Requires at least one non-space so a name is never all padding.
// Wide enough to read names already written into archived game records (replays).
export const UsernameSchema = z
  .string()
  .regex(new RegExp(`^(?=.*\\S)[${RENDERABLE_NAME_CHARS}]+$`, "u"))
  .min(MIN_USERNAME_LENGTH)
  .max(MAX_STORED_USERNAME_LENGTH);

// Active username schema enforced on live player joins: prevents bypassing the 20-character cap.
export const JoinUsernameSchema = z
  .string()
  .regex(new RegExp(`^(?=.*\\S)[${RENDERABLE_NAME_CHARS}]+$`, "u"))
  .min(MIN_USERNAME_LENGTH)
  .max(MAX_USERNAME_LENGTH);

export const ClanTagSchema = z
  .string()
  .regex(/^[a-zA-Z0-9]{2,5}$/)
  .nullable();

//
// Utility types
//

// select: encoding an untagged union without one costs a zod safeParse per
// rejected candidate (~10 µs each) — real money on schemas embedded in every
// GameConfig on the wire. The candidate ORDER is the wire layout; only the
// picking got cheaper.
const TEAM_COUNT_PRESETS = [Duos, Trios, Quads, HumansVsNations] as const;
export const TeamCountConfigSchema = zb.union(
  [
    zb.uint(),
    z.literal(Duos),
    z.literal(Trios),
    z.literal(Quads),
    z.literal(HumansVsNations),
  ],
  {
    select: (v) =>
      typeof v === "number"
        ? 0
        : TEAM_COUNT_PRESETS.indexOf(v as (typeof TEAM_COUNT_PRESETS)[number]) +
          1,
  },
);
export type TeamCountConfig = z.infer<typeof TeamCountConfigSchema>;

// Doomsday Clock (anti-stall). Below a rising share of the map a player (or, in
// team modes, their whole team) gets skulled and their troops drain to zero. The
// required share rises in discrete waves per the `speed` preset (see
// DoomsdayClock.ts). Only `enabled` and `speed` are wire-configurable; the
// drain/warn tuning lives in DOOMSDAY_CLOCK_DEFAULTS (Config.ts).
export const DoomsdayClockConfigSchema = z.object({
  enabled: z.boolean().optional(),
  speed: z.enum(["slow", "normal", "fast", "veryfast"]).optional(),
});

// Overtime (anti-stalemate). After startMinutes of game time the tile share
// required to win drops steadily from the 80% base at a fixed rate (see
// OVERTIME_DEFAULTS in Config.ts), so the leading side eventually crosses the
// shrinking bar and a stalled game is guaranteed to end. Only `enabled` and
// `startMinutes` are wire-configurable.
export const OvertimeConfigSchema = z.object({
  enabled: z.boolean().optional(),
  startMinutes: zb.uint({ min: 1, max: 120 }).optional(),
});

// 8–10: today's ids are 8 chars; multi-server ids (docs/MultiServer.md) will
// be 10 (instance letter + 9 random). The range ships ahead of the new format
// so every deployed client/server validates the longer ids before any are
// minted — old bundles reject unknown id lengths at the Zod layer.
export const GAME_ID_REGEX = /^[A-Za-z0-9]{8,10}$/;

export const isValidGameID = (value: string): boolean =>
  GAME_ID_REGEX.test(value);

export const ID = z.string().regex(GAME_ID_REGEX);

// A lobby pool: several lobbies that arriving players are spread across, so
// one advertised entry point can absorb more players than a single lobby
// holds. Assignment is a hash of the joiner's identity (server/PoolRouting.ts),
// so members need no shared state. Every member carries this same config and
// recognises itself by its own game id.
//
// The advertised entry point is itself a member rather than an empty router:
// a lobby nobody plays in would start, leave the Lobby phase, drop out of the
// listing and be reaped, taking the entry point with it.
export const PoolConfigSchema = z
  .object({
    id: z.string().min(1).max(64),
    siblings: ID.array().min(1).max(64),
  })
  // Rejected rather than deduped: a repeated id holds more than one slot and
  // draws proportionally more players than the rest.
  .refine((pool) => new Set(pool.siblings).size === pool.siblings.length, {
    error: "pool siblings must be unique",
    path: ["siblings"],
  });
export type PoolConfig = z.infer<typeof PoolConfigSchema>;

// A published scenario version: its id, version and the hash every client
// checks its download against. TeamStats.Pro: a scenario of the teamstats.pro
// Scenario Gallery (its ids may have - and _), and the SHA-256 of its JSON.
export const SCENARIO_ID_REGEX = /^[A-Za-z0-9_-]{4,20}$/;
export const ScenarioVersionSchema = z.object({
  id: z.string().regex(SCENARIO_ID_REGEX),
  version: zb.uint(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});

export const MAX_BOTS = 1000;

// TeamStats.Pro: hosts may ask for up to 1000 tribes and 1000 nations
// (OpenFront allowed 400). Tile owner ids have 12 bits (4095 players), so
// 1000 + 1000 + humans still fits. Above BOT_COUNT_WARNING the lobby shows a
// small "may be unstable" note: big counts slow the simulation down.
export const MAX_TRIBES = MAX_BOTS;
// TeamStats.Pro: 3500 for TeamStats Test Limit (World 10000); the engine
// holds at most 4095 players in all (12-bit tile owner)
export const MAX_NATIONS = 3500;
export const BOT_COUNT_WARNING = 400;

// A built-in map, or a TeamStats map of the teamstats.pro Map Gallery
// ("tsp:<id>:<version>", game/TspMaps.ts), carried as a GameMapType value.
// Custom goes last in the enum, so the stock maps keep their zbin enum indices.
const GameMapSchema = z.union([
  z.enum({ ...GameMapType, Custom: CustomGameMap }),
  z.string().regex(TSP_MAP_RE),
]) as unknown as z.ZodEnum<
  typeof GameMapType & { Custom: typeof CustomGameMap }
>; // zbin derives its codec from the plain union

export const GameConfigSchema = z.compile(
  z.object({
    gameMap: GameMapSchema,
    difficulty: z.enum(Difficulty),
    donateGold: z.boolean(), // Configures donations to humans only
    donateTroops: z.boolean(), // Configures donations to humans only
    gameType: z.enum(GameType),
    gameMode: z.enum(GameMode),
    rankedType: z.enum(RankedType).optional(), // Only set for ranked games.
    gameMapSize: z.enum(GameMapSize),
    doomsdayClock: DoomsdayClockConfigSchema.optional(),
    overtime: OvertimeConfigSchema.optional(),
    publicGameModifiers: z
      .object({
        isCompact: z.boolean().optional(),
        isRandomSpawn: z.boolean().optional(),
        isCrowded: z.boolean().optional(),
        isHardNations: z.boolean().optional(),
        startingGold: zb.uint().optional(),
        goldMultiplier: zb.float({ min: 0.1, max: 1000 }).optional(),
        isAlliancesDisabled: z.boolean().optional(),
        isPortsDisabled: z.boolean().optional(),
        isNukesDisabled: z.boolean().optional(),
        isSAMsDisabled: z.boolean().optional(),
        isPeaceTime: z.boolean().optional(),
        isWaterNukes: z.boolean().optional(),
        isDoomsdayClock: z.boolean().optional(),
      })
      .optional(),
    nations: zb.union(
      [zb.uint({ min: 1, max: MAX_NATIONS }), z.enum(["default", "disabled"])],
      {
        select: (v) => (typeof v === "number" ? 0 : 1),
      },
    ),
    bots: zb.uint({ max: MAX_BOTS }),
    infiniteGold: z.boolean(),
    infiniteTroops: z.boolean(),
    instantBuild: z.boolean(),
    disableNavMesh: z.boolean().optional(),
    disableAlliances: z.boolean().nullable().optional(),
    disableClanTags: z.boolean().optional(),
    // Opt-in live game stats reporting for the admin bot. Off by default and has
    // no UI — the admin bot sets it when creating tournament games, since it adds
    // per-client traffic. See LiveStatsController / GameServer.handleLiveStats.
    liveStatsEnabled: z.boolean().optional(),
    anonymizeNames: z.boolean().optional(),
    // While anonymizeNames is on, clientIDs the host has granted real-name
    // visibility to (e.g. casters / observers). Everyone else stays anonymized.
    nameReveals: z.string().array().optional(),
    // Like nameReveals but keyed by stable account publicId (for automated hosts
    // that only know publicIds at create_game); resolved to clientID at lookup.
    nameRevealPublicIds: z.string().array().max(200).optional(),
    waterNukes: z.boolean().nullable().optional(),
    // TeamStats.Pro: each player sees only around their own (and allies') land and units
    fogOfWar: z.boolean().nullable().optional(),
    // TeamStats.Pro "OpenFront 4D": past view + forecast (client) and Time Echo (time_echo intent)
    timeWarp: z.boolean().nullable().optional(),
    // TeamStats.Pro "Select Silo mode": numbered silos, choose the launch silo (build_unit.silo)
    selectSilo: z.boolean().nullable().optional(),
    // TeamStats.Pro "Airports and Planes": ports become airports (built on land),
    // trade ships become cargo planes, boats become troop planes, warships become
    // fighters (the only thing that can shoot planes down). See game/Airports.ts
    airports: z.boolean().nullable().optional(),
    // TeamStats.Pro "Self Economy": no trade with other players (allies too), own ports trade with
    // each other, every train stop pays 35k
    homeEconomy: z.boolean().nullable().optional(),
    // TeamStats.Pro "King of the Hill": crown time decides the winner after 30 min
    kingOfTheHill: z.boolean().nullable().optional(),
    // TeamStats.Pro "Commanders & Buffs" (created by Zilka): buff sites + commanders (game/ZilkaMode.ts)
    // (the old single switch: both parts at once)
    zilkaMode: z.boolean().nullable().optional(),
    // The two parts as separate modes (Zilka 12-19): commanders only / buff sites only
    commanders: z.boolean().nullable().optional(),
    buffSites: z.boolean().nullable().optional(),
    kingOfTheHillMinutes: zb.uint().nullable().optional(),
    // TeamStats.Pro "King of the Hill 2": the powered throne (game/Throne.ts).
    // Reign minutes needed to win and the garrison share of the army (%)
    kingOfTheHill2: z.boolean().nullable().optional(),
    kingOfTheHill2Minutes: zb.uint({ min: 1, max: 60 }).nullable().optional(),
    kingOfTheHill2ArmyShare: zb.uint({ min: 5, max: 90 }).nullable().optional(),
    // TeamStats.Pro "Troops and Workers": the old OpenFront population split
    // (game/Workforce.ts). Workers make the gold, troops fight.
    troopsAndWorkers: z.boolean().nullable().optional(),
    // TeamStats.Pro "Boss Mode": the host is the boss (bigger start, more troops and gold,
    // self trade), everyone else is one team; the boss scales with the number of
    // challengers and gets a gentle rubber band during the game (game/BossMode.ts)
    bossMode: z.boolean().nullable().optional(),
    // TeamStats.Pro: nations play with the strong team AI (StrongNationBehavior)
    strongNations: z.boolean().nullable().optional(),
    // Strong nations also get the Impossible troop bonus (+25% cap)
    strongNationsBonus: z.boolean().nullable().optional(),
    // TeamStats.Pro "Improved Teams": arrows on the map show who attacks / sends
    // troops and gold to whom; everyone starts with a built city and more troops
    // (game/ImprovedTeams.ts)
    improvedTeams: z.boolean().nullable().optional(),
    /** Improved Teams: which side of the map the Red team spawns on. */
    improvedTeamsSides: z
      .enum(["red_left", "red_right", "random"])
      .nullable()
      .optional(),
    /** Improved Teams: smart team bots on each of the two teams. */
    improvedTeamsBotsPerTeam: zb.uint().nullable().optional(),
    // TeamStats.Pro "TeamStats Test Limit": World 10000 only, up to 1000
    // nations, the engine skips work to stay smooth (game/TestLimitMode.ts)
    testLimit: z.boolean().nullable().optional(),
    randomSpawn: z.boolean(),
    // The onboarding tutorial (docs/OnboardingTutorial.md): nations and tribes
    // only grow into free land, and the game ends once the human is alone.
    tutorial: z.boolean().optional(),
    maxPlayers: zb.uint().optional(),
    // OFM: allowlist of publicIds allowed to join (admin-only, see create_game).
    allowedPublicIds: z.array(z.string()).max(200).optional(),
    // TeamStats.Pro: players the host moved to a team (index into the team list)
    teamPins: z
      .array(z.object({ clientID: z.string(), team: zb.uint() }))
      .max(200)
      .optional(),
    // Only accounts the API reports as trusted (users/@me `trustTier`) may join.
    // Enforced server-side at join (GameServer.joinClient); advertised in the
    // lobby browser so a card can show a lock. No host UI yet: set through
    // create_game / update_game_config.
    trusted: z.boolean().optional(),
    maxTimerValue: zb.uint({ min: 1, max: 120 }).nullable().optional(), // In minutes
    // Tile share needed to win, in tenths of a percent (755 = 75.5%). Capped at
    // 99.9%: the win check is a strict ">", so 100% could never be won.
    winThresholdTenths: zb.uint({ min: 100, max: 999 }).nullable().optional(),
    customAllianceDuration: zb.uint({ max: 15 }).nullable().optional(), // In minutes; 0 disables alliances
    // TeamStats.Pro: up to an hour, so a streamer can schedule the start
    startDelay: zb.uint({ max: 3600 }).nullable().optional(), // In seconds
    spawnImmunityDuration: zb.uint().nullable().optional(), // In ticks
    // TeamStats.Pro 1v1 Trainer (teamstats/trainer.cjs): one nation = our bot, with this name...
    trainerBotName: z.string().max(40).optional(),
    // ...and these numbers (JSON, engine execution/nation/TrainerPolicy.ts)
    trainerPolicy: z.string().max(20000).optional(),
    // ...and this territory pattern (a PlayerPattern; only drawn, the engine ignores it)
    trainerBotPattern: z
      .object({
        name: z.string().max(32),
        patternData: z.string().max(1403),
        colorPalette: z.object({
          name: z.string().max(32),
          primaryColor: z.string().max(9),
          secondaryColor: z.string().max(9),
        }),
      })
      .optional(),
    disabledUnits: z.enum(UnitType).array().optional(),
    playerTeams: TeamCountConfigSchema.optional(),
    goldMultiplier: zb.float({ min: 0.1, max: 1000 }).nullable().optional(),
    startingGold: zb.uint({ max: 1000000000 }).nullable().optional(),
    hostCheats: z
      .object({
        infiniteGold: z.boolean().optional(),
        infiniteTroops: z.boolean().optional(),
        goldMultiplier: zb.float({ min: 0.1, max: 1000 }).nullable().optional(),
        startingGold: zb.uint({ max: 1000000000 }).nullable().optional(),
      })
      .optional(),
    // Lets players' Crowd Control viewers buy crowd_control effects on them.
    // Singleplayer and unlisted private lobbies only (IntentAuthorization).
    crowdControl: z.boolean().optional(),
    // Stripped from gameStartInfo and from the advertised lobby config: sibling
    // ids are private lobby ids, which are join secrets.
    pool: PoolConfigSchema.optional(),
    // Set only with gameMap Custom on a published map: the version the game
    // was played on, so a record names the exact bundle its terrain came from.
    // A lobby gets one only from its host's set_lobby_map.
    customMap: ScenarioVersionSchema.optional(),
    // TeamStats.Pro Commanders & Buffs (Zilka 12-16): numbered start points
    // the players picked in the lobby (slot 1-16, 0 = "?" a random free one).
    // Set by each player's zilka_lobby intent, never by the host's patch.
    zilkaSpawnSlots: z
      .array(z.object({ clientID: z.string(), slot: zb.uint({ max: 16 }) }))
      .max(200)
      .optional(),
    // Commanders picked in the lobby (1-6, 0 = "?" random), like the army
    // column of a C&C / AoE lobby. Still changeable in the spawn phase.
    zilkaCommanders: z
      .array(z.object({ clientID: z.string(), commander: zb.uint({ max: 6 }) }))
      .max(200)
      .optional(),
  }),
);

// What a host sends in update_game_config. maxPlayers is the private-lobby
// player cap: nullable so the host can lift it (null clears, undefined leaves
// it alone), and at least 2 so a lobby can't be capped down to the host alone.
export const GameConfigPatchSchema = GameConfigSchema.partial().extend({
  // Stock maps (and TeamStats Map Gallery maps) only: a lobby gets a Custom
  // map from set_lobby_map or set_lobby_scenario. Picking one takes a custom
  // map off the lobby.
  gameMap: z
    .union([z.enum(GameMapType), z.string().regex(TSP_MAP_RE)])
    .optional() as unknown as z.ZodOptional<z.ZodEnum<typeof GameMapType>>,
  maxPlayers: zb.uint({ min: 2, max: 1000 }).nullable().optional(),
});
export type GameConfigPatch = z.infer<typeof GameConfigPatchSchema>;

export const TeamSchema = z.string();

export const SafeString = z
  .string()
  .regex(
    /^([a-zA-Z0-9\s.,!?@#$%&*()\-_+=[\]{}|;:"'/\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff]|[üÜ])*$/u,
  )
  .max(1000);

export const emojiTable = [
  ["😀", "😊", "🥰", "😇", "😎"],
  ["😞", "🥺", "😭", "😱", "😡"],
  ["😈", "🤡", "🥱", "🫡", "🖕"],
  ["👋", "👏", "✋", "🙏", "💪"],
  ["👍", "👎", "🫴", "🤌", "🤦‍♂️"],
  ["🤝", "🆘", "🕊️", "🏳️", "⏳"],
  ["🔥", "💥", "💀", "☢️", "⚠️"],
  ["↖️", "⬆️", "↗️", "👑", "🥇"],
  ["⬅️", "🎯", "➡️", "🥈", "🥉"],
  ["↙️", "⬇️", "↘️", "❤️", "💔"],
  ["💰", "⚓", "⛵", "🏡", "🛡️"],
  ["🏭", "🚂", "❓", "🐔", "🐀"],
] as const;

// 2d to 1d array
export const flattenedEmojiTable = emojiTable.flat();

export type Emoji = (typeof flattenedEmojiTable)[number];

const EmojiSchema = zb.uint({ max: flattenedEmojiTable.length - 1 });

// zbin dictionary for player clientIDs (see ZbinWire.ts): both peers seed it
// from GameStartInfo.players, so an in-game player id costs one byte on the
// binary wire. Validates exactly like ID; ids outside the roster (e.g.
// ADMIN_BOT_CLIENT_ID) encode inline via the escape byte.
export const CLIENT_ID_MAPPING = "clientId";
export const MappedID = zb.mapped(CLIENT_ID_MAPPING, { regex: GAME_ID_REGEX });

export const AllPlayersStatsSchema = z.record(ID, PlayerStatsSchema);

export const QuickChatKeySchema = z.enum(
  Object.entries(quickChatData).flatMap(([category, entries]) =>
    entries.map((entry) => `${category}.${entry.key}`),
  ) as [string, ...string[]],
);

//
// Intents
//

export const AllianceExtensionIntentSchema = z.object({
  type: z.literal("allianceExtension"),
  recipient: MappedID,
});

export const AttackIntentSchema = z.object({
  type: z.literal("attack"),
  targetID: MappedID.nullable(),
  troops: zb.float({ min: 0 }).nullable(),
});

export const SpawnIntentSchema = z.object({
  type: z.literal("spawn"),
  // A TileRef indexes the typed-array terrain buffers, so it must be a
  // non-negative integer. Fractional refs silently corrupt those lookups.
  tile: zb.uint(),
});

export const BoatAttackIntentSchema = z.object({
  type: z.literal("boat"),
  // Not an int: troops are fractional throughout the sim (attackRatio *
  // troops(), combat attrition), and the client sends the raw float.
  troops: zb.float({ min: 0 }),
  dst: zb.uint(),
});

export const AllianceRequestIntentSchema = z.object({
  type: z.literal("allianceRequest"),
  recipient: MappedID,
});

export const AllianceRejectIntentSchema = z.object({
  type: z.literal("allianceReject"),
  requestor: MappedID,
});

export const BreakAllianceIntentSchema = z.object({
  type: z.literal("breakAlliance"),
  recipient: MappedID,
});

export const TargetPlayerIntentSchema = z.object({
  type: z.literal("targetPlayer"),
  target: MappedID,
});

export const EmojiIntentSchema = z.object({
  type: z.literal("emoji"),
  recipient: zb.union([MappedID, z.literal(AllPlayers)], {
    select: (v) => (v === AllPlayers ? 1 : 0),
  }),
  emoji: EmojiSchema,
});

export const EmbargoIntentSchema = z.object({
  type: z.literal("embargo"),
  targetID: MappedID,
  action: z.union([z.literal("start"), z.literal("stop")]),
});

export const EmbargoAllIntentSchema = z.object({
  type: z.literal("embargo_all"),
  action: z.union([z.literal("start"), z.literal("stop")]),
});

export const DonateGoldIntentSchema = z.object({
  type: z.literal("donate_gold"),
  recipient: MappedID,
  gold: zb.float({ min: 0 }).nullable(),
});

export const DonateTroopIntentSchema = z.object({
  type: z.literal("donate_troops"),
  recipient: MappedID,
  troops: zb.float({ min: 0 }).nullable(),
});

export const BuildUnitIntentSchema = z.object({
  type: z.literal("build_unit"),
  unit: z.enum(UnitType),
  tile: zb.uint(),
  rocketDirectionUp: z.boolean().optional(),
  amount: zb.uint({ min: 1, max: MAX_UPGRADE_AMOUNT }).optional(),
  allowBetrayal: z.boolean().optional(),
  // TeamStats.Pro Select Silo mode: unit id of the silo the nuke must launch from
  silo: zb.uint().optional(),
});

export const UpgradeStructureIntentSchema = z.object({
  type: z.literal("upgrade_structure"),
  unit: z.enum(UnitType),
  unitId: zb.uint(),
  amount: zb.uint({ min: 1, max: MAX_UPGRADE_AMOUNT }).optional(),
});

export const CancelAttackIntentSchema = z.object({
  type: z.literal("cancel_attack"),
  attackID: z.string(),
});

export const CancelBoatIntentSchema = z.object({
  type: z.literal("cancel_boat"),
  unitID: zb.uint(),
});

export const MoveWarshipIntentSchema = z.object({
  type: z.literal("move_warship"),
  unitIds: z.array(zb.int()).nonempty(),
  tile: zb.uint(),
});

export const DeleteUnitIntentSchema = z.object({
  type: z.literal("delete_unit"),
  unitId: zb.uint(),
});

export const QuickChatIntentSchema = z.object({
  type: z.literal("quick_chat"),
  recipient: MappedID,
  quickChatKey: QuickChatKeySchema,
  target: MappedID.optional(),
});

// Server-internal (rejected from clients). The player being marked is the
// intent's own sender, so the target rides the stamped `clientID` that
// StampedIntentSchema adds to every intent — declaring it here too would
// write the same key twice on the binary wire.
export const MarkDisconnectedIntentSchema = z.object({
  type: z.literal("mark_disconnected"),
  isDisconnected: z.boolean(),
});

export const KickPlayerIntentSchema = z.object({
  type: z.literal("kick_player"),
  // Either a live clientID (lobby / in-game kick) OR an account publicID, for
  // callers that identify a player by account rather than per-session clientID;
  // the server resolves the publicID to the live clientID. Exactly one is set.
  targetClientID: MappedID.optional(),
  targetPublicID: MappedID.optional(),
});

export const TogglePauseIntentSchema = z.object({
  type: z.literal("toggle_pause"),
  paused: z.boolean().default(false),
});

export const UpdateGameConfigIntentSchema = z.object({
  type: z.literal("update_game_config"),
  // zb.json: too rare and too config-shaped to deserve a binary layout —
  // rides the binary wire as length-prefixed JSON.
  config: zb.json(GameConfigPatchSchema),
});

export const ToggleGameStartTimerIntentSchema = z.object({
  type: z.literal("toggle_game_start_timer"),
});

// TeamStats.Pro "OpenFront 4D": the sender's Time Echo (see game/TimeWarp.ts)
export const TimeEchoIntentSchema = z.object({
  type: z.literal("time_echo"),
});
export type TimeEchoIntent = z.infer<typeof TimeEchoIntentSchema>;

// TeamStats.Pro "OpenFront 4D": the sender's Time Loop (see TimeLoopExecution)
export const TimeLoopIntentSchema = z.object({
  type: z.literal("time_loop"),
});
export type TimeLoopIntent = z.infer<typeof TimeLoopIntentSchema>;

// TeamStats.Pro "OpenFront 4D": raise a ghost army (see TimeGhostExecution)
export const TimeGhostIntentSchema = z.object({
  type: z.literal("time_ghost"),
});
export type TimeGhostIntent = z.infer<typeof TimeGhostIntentSchema>;

// TeamStats.Pro "OpenFront 4D": an attack, boat or build that fires `delay`
// ticks after the turn it arrives in (see execution/DelayedOrderExecution)
export const DelayedOrderIntentSchema = z.object({
  type: z.literal("delayed_order"),
  delay: zb.uint({ min: 1, max: 600 }),
  order: z.discriminatedUnion("type", [
    AttackIntentSchema,
    BoatAttackIntentSchema,
    BuildUnitIntentSchema,
  ]),
});
export type DelayedOrderIntent = z.infer<typeof DelayedOrderIntentSchema>;

// TeamStats.Pro "King of the Hill 2": send `percent` of the troops to the
// throne garrison, or bring the garrison home (see ThroneOrderExecution)
export const ThroneIntentSchema = z.object({
  type: z.literal("throne"),
  action: z.enum(["send", "withdraw"]),
  percent: zb.uint({ max: 100 }),
});
export type ThroneIntent = z.infer<typeof ThroneIntentSchema>;

// TeamStats.Pro "Commanders & Buffs" (created by Zilka): pick a commander in
// the spawn phase / fire the ultimate (Scientist: target player). See
// execution/ZilkaIntentExecution.ts
export const ZilkaCommanderIntentSchema = z.object({
  type: z.literal("zilka_commander"),
  commander: zb.uint({ min: 1, max: 6 }),
});
export type ZilkaCommanderIntent = z.infer<typeof ZilkaCommanderIntentSchema>;
export const ZilkaUltimateIntentSchema = z.object({
  type: z.literal("zilka_ultimate"),
  target: MappedID.nullable(),
});
export type ZilkaUltimateIntent = z.infer<typeof ZilkaUltimateIntentSchema>;

// TeamStats.Pro "Troops and Workers": the share of the population that should
// be troops (the rest are workers), in percent (see TroopRatioExecution)
export const TroopRatioIntentSchema = z.object({
  type: z.literal("troop_ratio"),
  percent: zb.uint({ min: 1, max: 100 }),
});
export type TroopRatioIntent = z.infer<typeof TroopRatioIntentSchema>;

// TeamStats.Pro Improved Teams: the player's submarines sink enemy trade
// ships (on) or leave them alone (off), see SubmarineExecution
export const SubmarineModeIntentSchema = z.object({
  type: z.literal("submarine_mode"),
  sinkTrade: z.boolean(),
});
export type SubmarineModeIntent = z.infer<typeof SubmarineModeIntentSchema>;

// TeamStats.Pro "Your Profile and settings" (lobby): the sender's new nickname, clan tag
// and Skin Gallery pattern ("tsp_<hex>", null = none). Lobby only, handled by the server
// (GameServer.handleIntent), never part of a turn: the player stays in the lobby.
export const TspIdentityIntentSchema = z.object({
  type: z.literal("tsp_identity"),
  username: UsernameSchema,
  clanTag: ClanTagSchema,
  patternName: z
    .string()
    .regex(/^tsp_[0-9a-f]{4,28}$/)
    .nullable(),
  // Own cosmetic effects (shared/TspEffects.ts): slot -> effect name
  // (CosmeticNameSchema's rule). Absent = unchanged.
  effects: z
    .record(
      z.string().max(32),
      z
        .string()
        .regex(/^[a-z0-9_]+$/)
        .max(32),
    )
    .optional(),
});
export type TspIdentityIntent = z.infer<typeof TspIdentityIntentSchema>;

// TeamStats.Pro Commanders & Buffs: the sender's lobby row. slot = start
// point (1-16, 0 = "?" random, null = none: pick on the map), commander (1-6,
// 0 = "?" random, null = pick in the game). Absent = unchanged. Lobby only,
// handled by the server (GameServer.handleIntent), never part of a turn.
export const ZilkaLobbyIntentSchema = z.object({
  type: z.literal("zilka_lobby"),
  slot: zb.uint({ max: 16 }).nullable().optional(),
  commander: zb.uint({ max: 6 }).nullable().optional(),
});
export type ZilkaLobbyIntent = z.infer<typeof ZilkaLobbyIntentSchema>;

/**
 * The teams a scenario's nations can be on, in the order a team game of
 * that many teams has them (resolveTeamsList): a scenario with n teams uses
 * the first n.
 */
export const SCENARIO_TEAMS = [
  "Red",
  "Blue",
  "Yellow",
  "Green",
  "Purple",
  "Orange",
  "Teal",
] as const;
export type ScenarioTeam = (typeof SCENARIO_TEAMS)[number];

// The scenario a private lobby will start from, with its playable nations.
// The server hands them out at start, so it never reads the bundle.
export const LobbyScenarioSchema = ScenarioVersionSchema.extend({
  // A scenario holds at most 400 nations (MAX_NATIONS).
  nations: ID.array().min(1).max(400),
  // A team scenario's: how many teams it has, and each nation's team, in
  // the order of `nations`.
  playerTeams: zb.uint({ min: 2, max: SCENARIO_TEAMS.length }).optional(),
  teams: z.enum(SCENARIO_TEAMS).array().max(400).optional(),
})
  .refine((s) => new Set(s.nations).size === s.nations.length, {
    error: "scenario nations must be unique",
    path: ["nations"],
  })
  .refine(
    (s) =>
      s.playerTeams === undefined
        ? s.teams === undefined
        : s.teams !== undefined &&
          s.teams.length === s.nations.length &&
          s.teams.every((t) => SCENARIO_TEAMS.indexOf(t) < s.playerTeams!),
    {
      error: "a team scenario needs one of its teams for each nation",
      path: ["teams"],
    },
  );
export type LobbyScenario = z.infer<typeof LobbyScenarioSchema>;

// Host only, lobby only, never reaches a turn. null clears the scenario.
export const SetLobbyScenarioIntentSchema = z.object({
  type: z.literal("set_lobby_scenario"),
  scenario: LobbyScenarioSchema.nullable(),
});

// TeamStats.Pro: the nation the sender wants in a scenario lobby, null for a
// random one. Lobby only, never reaches a turn.
export const PickScenarioNationIntentSchema = z.object({
  type: z.literal("pick_scenario_nation"),
  nationID: ID.nullable(),
});
export type PickScenarioNationIntent = z.infer<
  typeof PickScenarioNationIntentSchema
>;

// Host only, lobby only, never reaches a turn: the published map the lobby
// plays on (gameMap Custom). null clears it.
export const SetLobbyMapIntentSchema = z.object({
  type: z.literal("set_lobby_map"),
  customMap: ScenarioVersionSchema.extend({
    // How many nations the map's manifest has. The server never reads the
    // bundle, and sizes teams with it (MAX_NATIONS is 400).
    nationCount: zb.uint({ max: 400 }),
  }).nullable(),
});

export const CrowdControlInstantEffects = [
  "gift_gold",
  "tax_gold",
  "reinforcements",
  "plague",
  "robin_hood",
  "boomtown",
  "fortify",
  "renovation",
  "earthquake",
  "land_grab",
  "border_dispute",
  "backstab",
  "charm_offensive",
  "diplomatic_incident",
  "berserk",
  "cold_feet",
  "nuke_strike",
  "airstrike",
  "pirate_warship",
  "rebel_nation",
] as const;
// These last for the request's duration, in game time.
export const CrowdControlTimedEffects = [
  "gold_rush",
  "recession",
  "adrenaline",
  "famine",
] as const;
export const CrowdControlGameEffects = [
  ...CrowdControlInstantEffects,
  ...CrowdControlTimedEffects,
] as const;
export type CrowdControlInstantEffect =
  (typeof CrowdControlInstantEffects)[number];
export type CrowdControlTimedEffect = (typeof CrowdControlTimedEffects)[number];
export type CrowdControlGameEffect = (typeof CrowdControlGameEffects)[number];

// Crowd Control lets streamers set a timed effect's length within these bounds.
export const CROWD_CONTROL_MAX_DURATION_SEC = 180;
// Land effects move a tenth of the streamer's territory, within these bounds.
export const CROWD_CONTROL_LAND_MIN = 50;
export const CROWD_CONTROL_LAND_MAX = 5_000;

// A Nuke Strike waits until the streamer holds an atom bomb's blast area.
// Only the inner radius is sure to burn, so one viewer can't wipe them out.
export function crowdControlNukeMinTiles(outerRadius: number): number {
  return Math.ceil(Math.PI * outerRadius * outerRadius);
}

// A viewer-bought effect on the sender's own nation. stop ends the sender's
// running timed effect of that kind instead, when the streamer cancels it.
export const CrowdControlIntentSchema = z.object({
  type: z.literal("crowd_control"),
  effect: z.enum(CrowdControlGameEffects),
  // Rolled by the sender, so effects that land in the same tick differ.
  seed: zb.uint({ max: 0xffff_ffff }),
  stop: z.boolean().optional(),
  durationSec: zb
    .uint({ min: 1, max: CROWD_CONTROL_MAX_DURATION_SEC })
    .optional(),
});

export const IntentSchema = z.compile(
  z.discriminatedUnion("type", [
    AttackIntentSchema,
    CancelAttackIntentSchema,
    SpawnIntentSchema,
    MarkDisconnectedIntentSchema,
    BoatAttackIntentSchema,
    CancelBoatIntentSchema,
    AllianceRequestIntentSchema,
    AllianceRejectIntentSchema,
    BreakAllianceIntentSchema,
    TargetPlayerIntentSchema,
    EmojiIntentSchema,
    DonateGoldIntentSchema,
    DonateTroopIntentSchema,
    BuildUnitIntentSchema,
    UpgradeStructureIntentSchema,
    EmbargoIntentSchema,
    EmbargoAllIntentSchema,
    MoveWarshipIntentSchema,
    QuickChatIntentSchema,
    AllianceExtensionIntentSchema,
    DeleteUnitIntentSchema,
    KickPlayerIntentSchema,
    TogglePauseIntentSchema,
    UpdateGameConfigIntentSchema,
    ToggleGameStartTimerIntentSchema,
    SetLobbyScenarioIntentSchema,
    CrowdControlIntentSchema,
    SetLobbyMapIntentSchema,
    TimeEchoIntentSchema,
    DelayedOrderIntentSchema,
    TimeGhostIntentSchema,
    TimeLoopIntentSchema,
    ThroneIntentSchema,
    ZilkaCommanderIntentSchema,
    ZilkaUltimateIntentSchema,
    TroopRatioIntentSchema,
    SubmarineModeIntentSchema,
    TspIdentityIntentSchema,
    ZilkaLobbyIntentSchema,
    PickScenarioNationIntentSchema,
  ]),
);

// StampedIntent = Intent with server-stamped clientID (used in turns and execution)
export const StampedIntentSchema = zb.stamped(IntentSchema, {
  clientID: MappedID,
});
export type StampedIntent = Intent & { clientID: ClientID };

// Placeholder clientID stamped onto admin-bot intents (HTTP admin API). The bot
// is not a player, but toggle_pause — the one bot intent that reaches the turn
// queue — needs a valid clientID. Chosen so it can never collide with a real id:
// generateID() omits 0/l/I/O, and this contains I and O.
export const ADMIN_BOT_CLIENT_ID: ClientID = "ADMINBOT";

//
// Server utility types
//

export const TurnSchema = z.compile(
  z.object({
    turnNumber: zb.uint(),
    intents: StampedIntentSchema.array(),
    // The hash of the game state at the end of the turn.
    hash: zb.float().nullable().optional(),
  }),
);

export const PlayerSchema = z.object({
  clientID: ID,
  username: UsernameSchema,
  clanTag: ClanTagSchema,
  isLobbyCreator: z.boolean().optional(),
  friends: z.array(ID).optional(),
  // Server-stamped team slot for matchmade team games (index into the
  // game's team list). Feeds deterministic team assignment, so it must be
  // identical for every client (like clanTag/friends).
  teamIndex: zb.uint().optional(),
});

// A purchased bot tribe name in use this game (active names are globally
// unique, so the name alone identifies the tribe). Loose to mirror infra's
// analytics-ingest schema — a field the API adds later flows through to the
// record without a game-side change, instead of being silently stripped.
export const TribeSchema = z
  .object({
    name: SafeString.min(1).max(64),
  })
  .loose();
export type Tribe = z.infer<typeof TribeSchema>;

// A game started from a scenario bundle (docs/ScenarioEditor.md, "Starting a
// game from a bundle"): which published version, the bundle hash every
// client checks its download against, and the nation each player takes over.
export const ScenarioStartSchema = ScenarioVersionSchema.extend({
  // At most one per nation, and a scenario holds at most 400 (MAX_NATIONS).
  assignments: z.array(z.object({ clientID: ID, nationID: ID })).max(400),
});
export type ScenarioStart = z.infer<typeof ScenarioStartSchema>;

export const GameStartInfoSchema = z.object({
  gameID: ID,
  lobbyCreatedAt: zb.uint(),
  visibleAt: zb.uint().optional(),
  listed: z.boolean().optional(),
  config: GameConfigSchema,
  players: PlayerSchema.array(),
  // Purchased bot tribe names in use this game (public games only). Rides
  // the analytics record to infra at game end for owner appearance stats.
  // zb.json: TribeSchema is `.loose()`, and a positional binary layout would
  // silently drop the passthrough keys that looseness exists to preserve.
  tribes: z.array(zb.json(TribeSchema)).max(100).optional(),
  // Set only for a game that restores a scenario's snapshot.
  scenario: ScenarioStartSchema.optional(),
});

export const WinnerSchema = z
  .union([
    z.tuple([z.literal("player"), ID]).rest(ID),
    z.tuple([z.literal("team"), SafeString]).rest(ID),
    z.tuple([z.literal("nation"), SafeString]).rest(ID),
  ])
  .optional();
export type Winner = z.infer<typeof WinnerSchema>;
