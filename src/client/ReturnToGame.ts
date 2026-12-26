// TeamStats.Pro: a player who closed the tab of a running match gets their
// country back. The server knows a player by the tab's own id (Auth.ts,
// sessionStorage), which is gone with the tab, so while a match runs the id is
// also kept here for the next tab of this browser: the home page offers
// "Return to your match", and the match's own link takes the country back too.
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { ClientEnv } from "./ClientEnv";
import { translateText } from "./Utils";

const KEY = "tsp.running-match";
// Auth.ts PERSISTENT_ID_KEY
const TAB_ID_KEY = "player_persistent_id";
const BEAT_MS = 10_000;
// No sign of life for this long = the browser crashed (tabs in the background
// may run their timers only once a minute).
const SILENT_MS = 3 * 60_000;
const MAX_AGE_MS = 6 * 3600_000;

interface Seat {
  id: string;
  tab: string;
  at: number;
  closed: boolean;
}

function read(): Seat | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof v?.id === "string" &&
      typeof v.tab === "string" &&
      typeof v.at === "number"
      ? { id: v.id, tab: v.tab, at: v.at, closed: v.closed === true }
      : null;
  } catch {
    return null;
  }
}

function write(seat: Seat | null): void {
  try {
    if (seat === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(seat));
  } catch {
    // no storage: closing the tab loses the country, as before
  }
}

// Held by the tab for as long as it plays; the browser lets go of it with the tab.
const lockName = (tab: string) => `tsp-running-match-${tab}`;

const tabID = () => {
  try {
    return sessionStorage.getItem(TAB_ID_KEY);
  } catch {
    return null;
  }
};

/**
 * Keeps this tab's place in a running match while the page is open. `over`:
 * nothing to come back to any more (the match is decided, the player is dead).
 * Returns the function to call when the match is left: the place is free then.
 */
export function holdSeat(id: string, over: () => boolean): () => void {
  const tab = tabID();
  if (tab === null) return () => {};
  const beat = (closed: boolean) => {
    if (over()) {
      // another tab may play another match by now
      if (read()?.tab === tab) write(null);
      return;
    }
    write({ id, tab, at: Date.now(), closed });
  };
  const onHide = () => beat(true);
  const onShow = () => beat(false);
  beat(false);
  let unlock = () => {};
  const left = new Promise<void>((resolve) => (unlock = resolve));
  // Missing on plain http: then silence tells (SILENT_MS)
  (navigator.locks as LockManager | undefined)
    ?.request(lockName(tab), () => left)
    .catch(() => {});
  const timer = setInterval(() => beat(false), BEAT_MS);
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", onShow);
  return () => {
    beat(true);
    unlock();
    clearInterval(timer);
    window.removeEventListener("pagehide", onHide);
    window.removeEventListener("pageshow", onShow);
  };
}

/** The server does not want this player back (kicked). */
export function dropSeat(): void {
  if (read()?.tab === tabID()) write(null);
}

/** The match whose tab is gone, or null. */
export async function freeSeat(now = Date.now()): Promise<string | null> {
  const seat = read();
  if (seat === null || now - seat.at > MAX_AGE_MS) return null;
  if (seat.closed || now - seat.at >= SILENT_MS) return seat.id;
  // Closed without a goodbye (a phone does that): the browser still knows
  try {
    const { held } = await navigator.locks.query();
    return held?.some((l) => l.name === lockName(seat.tab)) === false
      ? seat.id
      : null;
  } catch {
    return null;
  }
}

/** Makes this tab the one that played `id`, if that tab is gone. */
export async function takeSeat(id: string): Promise<boolean> {
  if ((await freeSeat()) !== id) return false;
  try {
    sessionStorage.setItem(TAB_ID_KEY, read()!.tab);
    return true;
  } catch {
    return false;
  }
}

/** Home page: the way back into the match whose tab was closed. */
@customElement("tsp-return-to-game")
export class TspReturnToGame extends LitElement {
  @state() private gameID: string | null = null;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    void this.look();
  }

  private async look() {
    const id = await freeSeat();
    if (id === null) return;
    try {
      const r = await fetch(
        `${ClientEnv.gameHttpBase(id)}/${ClientEnv.gameWorkerPath(id)}/api/game/${id}/exists`,
      );
      if (!r.ok) return;
      if (((await r.json()) as { exists?: boolean }).exists === true)
        this.gameID = id;
      else if (read()?.id === id) write(null);
    } catch {
      // the server does not answer: nothing to offer now
    }
  }

  private forget() {
    write(null);
    this.gameID = null;
  }

  render() {
    if (this.gameID === null) return nothing;
    const id = this.gameID;
    return html`<div
      role="status"
      class="fixed z-[60] left-3 right-3 bottom-3 lg:bottom-auto lg:top-6 lg:left-[42vw] lg:right-[18vw] flex items-center gap-3 px-3.5 py-3 rounded-md bg-[#f6cf6b] text-[#2a1d00] text-sm"
    >
      <div class="flex-1 min-w-0">
        <b class="block text-base">${translateText("tsp_home.match_runs")}</b>
        ${translateText("tsp_home.match_waits")}
      </div>
      <a
        href=${ClientEnv.gamePath(id)}
        class="px-4 py-2.5 rounded bg-[#2a1d00] text-white font-bold no-underline"
        >${translateText("tsp_home.return")}</a
      >
      <button
        type="button"
        class="px-2 text-xl font-bold cursor-pointer"
        aria-label=${translateText("tsp_home.no_return")}
        @click=${this.forget}
      >
        ×
      </button>
    </div>`;
  }
}
