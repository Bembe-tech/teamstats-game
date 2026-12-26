// TeamStats.Pro "Commanders" and "Buffs" (created by Zilka): the names,
// colours and descriptions shown in the lobby and in the game. Its own module
// so the lobby does not load the game's HUD. All numbers come from the rules
// (engine-lib game/ZilkaMode.ts), the texts are the "zilka" keys of en.json.
import { PASSIVE_GOLD_PER_TICK } from "@openfront/engine-lib/configuration/Config";
import { RADAR } from "@openfront/engine-lib/game/Radar";
import {
  COMMANDERS,
  Commander,
  WARSHIP_LEVEL_BONUS_PERCENT,
  ZILKA,
  ZilkaSite,
  commanderKey,
} from "@openfront/engine-lib/game/ZilkaMode";
import { assetUrl } from "@openfront/shared/AssetUrls";
import { translateText } from "./Utils";

export interface CommanderStyle {
  icon: string;
  name: string;
  /** Banner colours (Zilka 12-16: Warlord red, Banker gold, Scientist
   *  toxic green, Tank blue, Pirate black & white). */
  color: string;
  dark: string;
  text: string;
}

/** One passive: its own window with an icon, a title and a description. */
export interface ZilkaPerk {
  /** Key of the texts (zilka.*, zilka_titles.*) and name of the icon file. */
  id: string;
  title: string;
  text: string;
  /** A few words for the commander picker (zilka_short.*). */
  short: string;
}

function perk(id: string, params?: Record<string, string | number>): ZilkaPerk {
  return {
    id,
    title: translateText(`zilka_titles.${id}`),
    text: translateText(`zilka.${id}`, params),
    short: translateText(`zilka_short.${id}`, params),
  };
}

export interface CommanderInfo extends CommanderStyle {
  /** Who this commander is for, one or two sentences. */
  about: string;
  /** One line for the picker. */
  tagline: string;
  perks: ZilkaPerk[];
  ultimateTitle: string;
  ultimate: string;
  ultimateShort: string;
  /** What unlocks the ultimate. */
  unlock: string;
}

/** Banner art (ChatGPT, 12-16) per commander; CSS banner behind it if missing. */
export function commanderBanner(c: Commander): string {
  return assetUrl(`images/zilka/banner-${commanderKey(c)}.png`);
}

// Short numbers (250K, 1M)
const k = (n: number): string =>
  n >= 1_000_000 && n % 1_000_000 === 0
    ? `${n / 1_000_000}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}K`
      : String(n);
// Troops: the game shows internal troops / 10 (like renderTroops)
const kt = (n: number): string => k(n / 10);
/** A city's normal max troops per level (Config.cityTroopIncrease). */
const CITY_TROOPS = 250_000;

const STYLES: Record<number, CommanderStyle> = {
  [Commander.Warlord]: {
    icon: "⚔️",
    color: "#b91c1c",
    dark: "#450a0a",
    text: "#fee2e2",
    get name() {
      return translateText("tsp_zilka.warlord");
    },
  },
  [Commander.Banker]: {
    icon: "💰",
    color: "#d4a017",
    dark: "#5c4300",
    text: "#fff7d6",
    get name() {
      return translateText("tsp_zilka.banker");
    },
  },
  [Commander.Scientist]: {
    icon: "🧪",
    color: "#39ff14",
    dark: "#0b3d02",
    text: "#eaffe0",
    get name() {
      return translateText("tsp_zilka.scientist");
    },
  },
  [Commander.Tank]: {
    icon: "🛡️",
    color: "#1d4ed8",
    dark: "#0b1a4a",
    text: "#dbeafe",
    get name() {
      return translateText("tsp_zilka.tank");
    },
  },
  [Commander.Pirate]: {
    icon: "🏴‍☠️",
    color: "#f5f5f5",
    dark: "#0a0a0a",
    text: "#ffffff",
    get name() {
      return translateText("tsp_zilka.pirate");
    },
  },
  [Commander.Saboteur]: {
    icon: "🥷",
    color: "#a855f7",
    dark: "#2e1065",
    text: "#f3e8ff",
    get name() {
      return translateText("tsp_zilka.saboteur");
    },
  },
};

/** Everything about one commander, null for none / random. */
export function commanderInfo(c: number): CommanderInfo | null {
  const style = STYLES[c];
  if (style === undefined) return null;
  const { warlord, banker, scientist, tank, pirate, saboteur } = COMMANDERS;
  switch (c) {
    case Commander.Warlord:
      return {
        ...style,
        about: translateText("zilka.warlord_about"),
        tagline: translateText("zilka_short.warlord_about"),
        perks: [
          perk("warlord_cities", {
            troops: kt(warlord.cityTroopsMult * CITY_TROOPS),
            normal: kt(CITY_TROOPS),
          }),
          perk("warlord_growth", {
            percent: warlord.regenBp / 100,
          }),
          perk("warlord_attack", {
            percent: warlord.attackSpeedPercent - 100,
          }),
        ],
        ultimateTitle: translateText("zilka_titles.warlord_ultimate"),
        ultimate: translateText("zilka.warlord_ultimate", {
          troops: kt(warlord.ultTroops),
        }),
        ultimateShort: translateText("zilka_short.warlord_ultimate", {
          troops: kt(warlord.ultTroops),
        }),
        unlock: translateText("zilka.unlock_city", {
          level: warlord.ultCityLevel,
        }),
      };
    case Commander.Banker:
      return {
        ...style,
        about: translateText("zilka.banker_about"),
        tagline: translateText("zilka_short.banker_about"),
        perks: [
          perk("banker_buildings", {
            percent: 100 - banker.buildingCostPercent,
          }),
          perk("banker_trade", {
            percent: banker.tradeTrainGoldPercent - 100,
          }),
          perk("banker_conquest", {
            percent: banker.conquestGoldPercent - 100,
          }),
        ],
        ultimateTitle: translateText("zilka_titles.banker_ultimate"),
        ultimate: translateText("zilka.banker_ultimate", {
          spawn: banker.ultSpawnPercent - 100,
          speed: banker.ultSpeedPercent - 100,
        }),
        ultimateShort: translateText("zilka_short.banker_ultimate", {
          spawn: banker.ultSpawnPercent - 100,
          speed: banker.ultSpeedPercent - 100,
        }),
        unlock: translateText("zilka.unlock_trade", { level: banker.ultLevel }),
      };
    case Commander.Scientist:
      return {
        ...style,
        about: translateText("zilka.scientist_about"),
        tagline: translateText("zilka_short.scientist_about"),
        perks: [
          perk("scientist_nuke_cost", {
            percent: 100 - scientist.nukeCostPercent,
          }),
          perk("scientist_buildings", {
            silo: 100 - scientist.siloCostPercent,
            sam: 100 - scientist.samCostPercent,
          }),
          perk("scientist_blast", {
            percent: scientist.nukeSizePercent - 100,
          }),
          perk("scientist_silos", {
            troops: kt(scientist.siloTroops),
          }),
          perk("scientist_sams", {
            percent: scientist.samPostRangePercent - 100,
          }),
        ],
        ultimateTitle: translateText("zilka_titles.scientist_ultimate"),
        ultimate: translateText("zilka.scientist_ultimate", {
          level: scientist.ultSamProofLevel,
        }),
        ultimateShort: translateText("zilka_short.scientist_ultimate", {
          level: scientist.ultSamProofLevel,
        }),
        unlock: translateText("zilka.unlock_silo", {
          level: scientist.ultSiloLevel,
        }),
      };
    case Commander.Tank:
      return {
        ...style,
        about: translateText("zilka.tank_about"),
        tagline: translateText("zilka_short.tank_about"),
        perks: [
          perk("tank_posts", {
            times: tank.defensePostMult,
            range: tank.defensePostRangePercent / 100,
          }),
          perk("tank_troops", {
            troops: kt(tank.defensePostTroops),
          }),
          perk("tank_rail"),
        ],
        ultimateTitle: translateText("zilka_titles.tank_ultimate"),
        ultimate: translateText("zilka.tank_ultimate", {
          percent: tank.ultAttackTimePercent - 100,
        }),
        ultimateShort: translateText("zilka_short.tank_ultimate", {
          percent: tank.ultAttackTimePercent - 100,
        }),
        unlock: translateText("zilka.unlock_posts", {
          count: tank.ultDefensePosts,
        }),
      };
    case Commander.Saboteur:
      return {
        ...style,
        about: translateText("zilka.saboteur_about"),
        tagline: translateText("zilka_short.saboteur_about"),
        perks: [
          perk("saboteur_cost", {
            percent: 100 - saboteur.radarCostPercent,
            cost: `${(RADAR.cost * saboteur.radarCostPercent) / 100_000_000}M`,
          }),
          perk("saboteur_vision", {
            level: saboteur.radarFullMapLevel,
            normal: RADAR.fullMapLevel,
          }),
          perk("saboteur_troops", {
            troops: kt(saboteur.radarTroops),
          }),
          perk("saboteur_defense", {
            percent: saboteur.radarPostRangePercent - 100,
          }),
        ],
        ultimateTitle: translateText("zilka_titles.saboteur_ultimate"),
        ultimate: translateText("zilka.saboteur_ultimate", {
          secs: saboteur.freezeSec,
        }),
        ultimateShort: translateText("zilka_short.saboteur_ultimate", {
          secs: saboteur.freezeSec,
        }),
        unlock: translateText("zilka.unlock_radar", {
          level: saboteur.ultRadarLevel,
        }),
      };
    default:
      return {
        ...style,
        about: translateText("zilka.pirate_about"),
        tagline: translateText("zilka_short.pirate_about"),
        perks: [
          perk("pirate_ships", {
            step: pirate.shipStep,
            first: k(pirate.shipCosts[0]),
            second: k(pirate.shipCosts[1]),
            rest: k(pirate.shipCosts[2]),
          }),
          perk("pirate_ports", {
            percent: 100 - pirate.portCostPercent,
            times: 100 / pirate.portBuildPercent,
          }),
          perk("pirate_gold", {
            percent: pirate.piracyGoldPercent - 100,
          }),
          perk("pirate_upgrade", { percent: WARSHIP_LEVEL_BONUS_PERCENT }),
        ],
        ultimateTitle: translateText("zilka_titles.pirate_ultimate"),
        ultimate: translateText("zilka.pirate_ultimate", {
          level: pirate.samShipLevel,
        }),
        ultimateShort: translateText("zilka_short.pirate_ultimate", {
          level: pirate.samShipLevel,
        }),
        unlock: translateText("zilka.unlock_port", {
          level: pirate.ultPortLevel,
        }),
      };
  }
}

export const SITE_INFO: Record<
  ZilkaSite["kind"],
  { readonly name: string; readonly buff: string }
> = {
  refinery: {
    get name() {
      return translateText("tsp_zilka.refinery");
    },
    get buff() {
      return translateText("zilka.refinery_buff", {
        times: ZILKA.refineryGoldMult,
        gold: k(PASSIVE_GOLD_PER_TICK * (ZILKA.refineryGoldMult - 1) * 10),
      });
    },
  },
  barracks: {
    get name() {
      return translateText("tsp_zilka.barracks");
    },
    get buff() {
      return translateText("zilka.barracks_buff", {
        percent: ZILKA.barracksRegenBp / 100,
        troops: kt(ZILKA.barracksMaxTroops),
      });
    },
  },
  state: {
    get name() {
      return translateText("tsp_zilka.state");
    },
    get buff() {
      return translateText("zilka.state_buff", {
        gold: k(ZILKA.stateGold),
        min: ZILKA.stateDurationSec / 60,
        attack: Math.round((ZILKA.stateAttackSpeedMult - 1) * 100),
        nukes: ZILKA.stateNukeSpeedMult,
        vision: ZILKA.stateVisionMult,
        troops: kt(ZILKA.stateMaxTroops),
      });
    },
  },
};

/** The Buffs mode in the lobby: how sites work, then each site's buff. */
export function buffsDescription(): string {
  return [
    translateText("zilka.buffs_desc", {
      first: ZILKA.firstSiteSec / 60,
      hold: ZILKA.captureHoldSec,
      life: ZILKA.siteLifeSec / 60,
    }),
    ...(["refinery", "barracks"] as const).map(
      (s) => `${SITE_INFO[s].name}: ${SITE_INFO[s].buff}`,
    ),
    translateText("zilka.state_desc", {
      first: ZILKA.stateFirstSec / 60,
      hold: ZILKA.stateCaptureHoldSec,
    }),
    SITE_INFO.state.buff,
  ].join(" ");
}

/** How a site works, for the hover tooltip of its map icon. */
export function siteHelp(site: ZilkaSite, now: number): string {
  const info = SITE_INFO[site.kind];
  const lines = [`${info.name}: ${info.buff}`];
  if (site.kind === "state") {
    lines.push(
      site.active
        ? translateText("tsp_zilka.state_help", {
            need: site.need,
            time: secs(site.expireTick - now),
          })
        : translateText("tsp_zilka.state_help_soon", {
            time: secs(site.activeTick - now),
            need: site.need,
          }),
      translateText("zilka.state_contested", { tiles: site.radius }),
    );
    return lines.join("\n");
  }
  if (!site.active) {
    lines.push(
      site.activeTick > 0
        ? translateText("tsp_zilka.active_in", {
            time: secs(site.activeTick - now),
          })
        : translateText("tsp_zilka.active_after_spawn", {
            min: ZILKA.firstSiteSec / 60,
          }),
    );
  } else {
    lines.push(
      translateText("tsp_zilka.moves_in", {
        time: secs(site.expireTick - now),
      }),
    );
  }
  lines.push(
    translateText("tsp_zilka.site_help", {
      need: site.need,
      tiles: site.radius,
    }),
  );
  return lines.join("\n");
}

/** A player's name by smallID, null for nobody (free land, gone). */
export function playerName(
  game: { playerBySmallID(id: number): { isPlayer(): boolean } },
  smallID: number,
): string | null {
  const p = game.playerBySmallID(smallID);
  return p.isPlayer()
    ? (p as unknown as { displayName(): string }).displayName()
    : null;
}

/** Ticks as m:ss or seconds. */
export function secs(ticks: number): string {
  const s = Math.max(0, Math.ceil(ticks / 10));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${r < 10 ? "0" : ""}${r}` : `${r}s`;
}
