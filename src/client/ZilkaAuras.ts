// TeamStats.Pro "Commanders" and "Buffs" (created by Zilka): what is working on
// a player right now, as small icon windows like the buff bars of WoW and LoL
// (Zilka 12-21). Green border = buff, red border = debuff. Used by the player's
// own bar (hud/layers/ZilkaBar.ts), the hover card and the player panel.
import {
  COMMANDERS,
  Commander,
  ZILKA,
  ZilkaSite,
  ZilkaView,
  commanderKey,
  ultimateIsPassive,
} from "@openfront/engine-lib/game/ZilkaMode";
import { assetUrl } from "@openfront/shared/AssetUrls";
import { html, nothing, TemplateResult } from "lit";
import { translateText } from "./Utils";
import { commanderBanner, commanderInfo, secs, SITE_INFO } from "./ZilkaInfo";

export interface Aura {
  /** Also the icon's file name. */
  id: string;
  kind: "buff" | "debuff";
  title: string;
  text: string;
  /** Parts of the text shown in bold (player names, Zilka 12-22). */
  strong?: string[];
  /** Ticks left and how many it had, null while it has no end. */
  time: { left: number; total: number } | null;
}

export type UltimateStatus = "locked" | "cooldown" | "ready" | "passive";

export interface UltimateState {
  /** Icon file name. */
  id: string;
  title: string;
  text: string;
  unlock: string;
  status: UltimateStatus;
  /** The cooldown's ticks left and length (status "cooldown"). */
  time: { left: number; total: number } | null;
}

export function zilkaIcon(id: string): string {
  return assetUrl(`images/zilka/icons/${id}.webp`);
}

/**
 * Debuffs first, then what is held or timed, then the commander's passives.
 * `held`: the buff sites this player holds, for the time left on their buffs.
 */
export function zilkaAuras(
  z: ZilkaView | null,
  now: number,
  held: ZilkaSite[] = [],
  nameOf: (smallID: number) => string | null = () => null,
): Aura[] {
  if (z === null) return [];
  const out: Aura[] = [];
  if (z.frozen && z.frozenUntil > now) {
    out.push({
      id: "debuff",
      kind: "debuff",
      title: translateText("zilka_titles.debuff"),
      text: translateText("zilka.debuff_text"),
      time: {
        left: z.frozenUntil - now,
        total: COMMANDERS.saboteur.freezeSec * 10,
      },
    });
  }
  // Zilka 12-22: troops or gold were sent, more only after the cooldown
  const cooldowns = (z.sendCooldowns ?? []).filter((c) => c.until > now);
  if (cooldowns.length > 0) {
    const last = cooldowns.reduce((a, b) => (b.until > a.until ? b : a));
    const names = cooldowns.map((c) => nameOf(c.to)).filter((n) => n !== null);
    out.push({
      id: "cooldown",
      kind: "debuff",
      title: translateText("zilka_titles.cooldown"),
      text:
        names.length > 0
          ? translateText("zilka.cooldown_text", { names: names.join(", ") })
          : translateText("zilka.cooldown_text_anyone"),
      strong: names,
      time: { left: last.until - now, total: last.until - last.from },
    });
  }
  const site = (kind: "refinery" | "barracks" | "state"): Aura => ({
    id: `site_${kind}`,
    kind: "buff",
    title: SITE_INFO[kind].name,
    text: SITE_INFO[kind].buff,
    time: siteTime(held, kind, now),
  });
  if (z.stateOn && z.stateUntil > now) {
    out.push({
      ...site("state"),
      time: { left: z.stateUntil - now, total: ZILKA.stateDurationSec * 10 },
    });
  }
  if (z.refinery) out.push(site("refinery"));
  if (z.barracks) out.push(site("barracks"));
  for (const p of commanderInfo(z.commander)?.perks ?? []) {
    out.push({ ...p, kind: "buff", time: null });
  }
  return out;
}

/** Until the held site moves away; the longest one if there are several. */
function siteTime(
  held: ZilkaSite[],
  kind: ZilkaSite["kind"],
  now: number,
): Aura["time"] {
  const end = Math.max(
    0,
    ...held.filter((s) => s.kind === kind && s.active).map((s) => s.expireTick),
  );
  return end > now ? { left: end - now, total: ZILKA.siteLifeSec * 10 } : null;
}

/** The commander's ultimate, null without a commander. */
export function zilkaUltimate(
  z: ZilkaView | null,
  now: number,
): UltimateState | null {
  const c: Commander = z?.commander ?? Commander.None;
  const info = commanderInfo(c);
  if (z === null || info === null) return null;
  const left = z.ultReadyTick - now;
  let status: UltimateStatus = "ready";
  if (!z.ultUnlocked) status = "locked";
  else if (ultimateIsPassive(c)) status = "passive";
  else if (left > 0) status = "cooldown";
  return {
    id: `${commanderKey(c)}_ultimate`,
    title: info.ultimateTitle,
    text: info.ultimate,
    unlock: info.unlock,
    status,
    time:
      status === "cooldown"
        ? { left, total: ZILKA.ultimateCooldownSec * 10 }
        : null,
  };
}

const SHADE = "rgba(8,10,16,0.62)";

function doneDeg(time: { left: number; total: number }): string {
  const done = Math.max(0, Math.min(1, 1 - time.left / time.total));
  return `${(done * 360).toFixed(1)}deg`;
}

/** The text with its `strong` parts in bold. */
export function auraText(
  a: Pick<Aura, "text" | "strong">,
): string | (string | TemplateResult)[] {
  const strong = (a.strong ?? []).filter((s) => s !== "");
  if (strong.length === 0) return a.text;
  const parts: (string | TemplateResult)[] = [];
  let rest = a.text;
  for (;;) {
    let at = -1;
    let hit = "";
    for (const s of strong) {
      const i = rest.indexOf(s);
      if (i >= 0 && (at < 0 || i < at)) {
        at = i;
        hit = s;
      }
    }
    if (at < 0) break;
    parts.push(rest.slice(0, at), html`<b class="text-white">${hit}</b>`);
    rest = rest.slice(at + hit.length);
  }
  parts.push(rest);
  return parts;
}

/** Cooldown: the dark clock hand uncovers the icon as its time runs. */
export function clockShade(time: { left: number; total: number }): string {
  return `conic-gradient(transparent ${doneDeg(time)}, ${SHADE} 0)`;
}

/** Buff or debuff: bright when fresh, the dark hand covers it as it runs out. */
export function fadeShade(time: { left: number; total: number }): string {
  return `conic-gradient(${SHADE} ${doneDeg(time)}, transparent 0)`;
}

/** The painted icon of an aura or ultimate; a plain tile if it is missing. */
export function zilkaIconImg(id: string, gray = false): TemplateResult {
  return html`<img
    src=${zilkaIcon(id)}
    alt=""
    draggable="false"
    class="h-full w-full object-cover ${gray ? "grayscale" : ""}"
    @error=${(e: Event) => {
      (e.target as HTMLImageElement).style.visibility = "hidden";
    }}
  />`;
}

/** One icon window: border by kind, its clock and the time left. */
export function renderAura(a: Aura, size: string): TemplateResult {
  const border = a.kind === "buff" ? "border-green-400" : "border-red-500";
  return html`<div
    data-aura=${a.id}
    data-kind=${a.kind}
    class="relative ${size} shrink-0 overflow-hidden rounded-md border-2 bg-slate-800 ${border}"
    title="${a.title}: ${a.text}"
  >
    ${zilkaIconImg(a.id)}
    ${
      a.time === null
        ? nothing
        : html`<div
              class="absolute inset-0"
              style="background:${fadeShade(a.time)}"
            ></div>
            <span
              class="absolute inset-x-0 bottom-0 bg-black/60 text-center text-[10px] font-bold leading-tight tabular-nums text-white"
              translate="no"
              >${secs(a.time.left)}</span
            >`
    }
  </div>`;
}

/** Another player's commander, ultimate and auras in one line (hover card). */
export function renderPlayerAuras(
  z: ZilkaView | null,
  now: number,
  nameOf?: (smallID: number) => string | null,
): TemplateResult | typeof nothing {
  const auras = zilkaAuras(z, now, [], nameOf);
  const ult = zilkaUltimate(z, now);
  if (z === null || (auras.length === 0 && ult === null)) return nothing;
  const info = commanderInfo(z.commander);
  return html`<div
    class="flex flex-wrap items-center gap-1 border-t border-white/10 px-1.5 py-1"
    data-player-auras
  >
    ${
      info === null
        ? nothing
        : html`<img
              src=${commanderBanner(z.commander)}
              alt=""
              class="h-7 w-auto shrink-0"
            />
            <span
              class="mr-1 text-xs font-bold uppercase"
              style="color:${info.text}"
              >${info.name}</span
            >`
    }
    ${
      ult === null
        ? nothing
        : html`<div
            class="relative size-7 shrink-0 overflow-hidden rounded-full border-2 ${
              ult.status === "ready" || ult.status === "passive"
                ? "border-amber-300"
                : "border-slate-500"
            }"
            title="${ult.title}: ${ultimateLine(ult)}"
          >
            ${zilkaIconImg(ult.id, ult.status === "locked" || ult.status === "cooldown")}
            ${
              ult.time === null
                ? nothing
                : html`<span
                    class="absolute inset-0 grid place-items-center bg-black/50 text-[9px] font-bold tabular-nums text-white"
                    translate="no"
                    >${secs(ult.time.left)}</span
                  >`
            }
          </div>`
    }
    ${auras.map((a) => renderAura(a, "size-7"))}
  </div>`;
}

/** The same with names and descriptions (player panel). */
export function renderPlayerAuraList(
  z: ZilkaView | null,
  now: number,
  nameOf?: (smallID: number) => string | null,
): TemplateResult | typeof nothing {
  const auras = zilkaAuras(z, now, [], nameOf);
  const ult = zilkaUltimate(z, now);
  if (z === null || (auras.length === 0 && ult === null)) return nothing;
  const info = commanderInfo(z.commander);
  const row = (
    icon: TemplateResult,
    title: string,
    text: string | (string | TemplateResult)[],
  ) =>
    html`<div class="flex items-start gap-2">
      ${icon}
      <div class="min-w-0">
        <div class="text-[13px] font-semibold leading-tight">${title}</div>
        <div class="text-xs leading-snug text-zinc-400">${text}</div>
      </div>
    </div>`;
  return html`<div class="flex flex-col gap-2" data-player-aura-list>
    ${
      info === null
        ? nothing
        : html`<div
            class="flex items-center gap-2 text-sm font-bold uppercase"
            style="color:${info.text}"
          >
            <img
              src=${commanderBanner(z.commander)}
              alt=""
              class="h-9 w-auto shrink-0"
            />${info.name}
          </div>`
    }
    ${
      ult === null
        ? nothing
        : row(
            html`<div
              class="size-9 shrink-0 overflow-hidden rounded-full border-2 border-amber-300"
            >
              ${zilkaIconImg(ult.id, ult.status === "locked")}
            </div>`,
            ult.title,
            ultimateLine(ult),
          )
    }
    ${auras.map((a) => row(renderAura(a, "size-9"), a.title, auraText(a)))}
  </div>`;
}

/** Description plus what the ultimate is waiting for. */
export function ultimateLine(u: UltimateState): string {
  if (u.status === "locked") {
    return `${u.text} ${translateText("zilka.unlock", { condition: u.unlock })}`;
  }
  if (u.time !== null) {
    return `${u.text} ${translateText("zilka.ready_in", { time: secs(u.time.left) })}`;
  }
  return u.text;
}
