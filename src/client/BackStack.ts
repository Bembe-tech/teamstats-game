// TeamStats.Pro: the browser's Back button (and a phone's back gesture) closes
// the window on top instead of leaving the site, and Escape closes the windows
// that are not a BaseModal (profile, skin gallery, home panels).
//
// Opening the first window adds one history entry; Back removes it and closes
// the window. Closing a window by its own button keeps the entry for the next
// window, so there is never more than one.

export interface BackLayer {
  /** Closes the window. False (or a promise of it): it stays open. */
  close(): void | boolean | Promise<void | boolean>;
  /** The address while it is open; missing = the page's own. */
  url?(): string;
  /** False while another page covers it. */
  visible?(): boolean;
  /** Escape closes it too (a BaseModal has its own handling). */
  escape?: boolean;
}

const STATE_KEY = "tspBack";
const hasMark = (state: unknown) =>
  (state as Record<string, unknown> | null)?.[STATE_KEY] === true;

export class BackStack {
  private layers: BackLayer[] = [];
  /** Our entry is the current one, or right under the page's own. */
  private entry = false;
  private baseHref = "";

  constructor() {
    window.addEventListener("keydown", this.onKey, true);
  }

  open(layer: BackLayer): void {
    this.remove(layer);
    this.layers.push(layer);
    this.addEntry();
  }

  remove(layer: BackLayer): void {
    this.layers = this.layers.filter((l) => l !== layer);
  }

  /** Makes sure that Back has an entry of ours to remove. */
  addEntry(url?: string): void {
    if (this.entry || document.body.classList.contains("in-game")) return;
    this.entry = true;
    this.baseHref = window.location.href;
    history.pushState(
      { [STATE_KEY]: true },
      "",
      url ??
        window.location.pathname +
          window.location.search +
          window.location.hash,
    );
  }

  /**
   * Called on popstate, outside a game. True when that closed a window, or
   * there was nothing to close and the player goes on back.
   */
  popped(state: unknown, routedModalOpen: boolean): boolean {
    const was = this.entry;
    this.entry = hasMark(state);
    if (!was || this.entry) return false;
    const top = this.top();
    if (top !== undefined) {
      void Promise.resolve(top.close()).then((closed) => {
        if (closed === false && this.layers.includes(top)) {
          this.addEntry(top.url?.());
        } else {
          this.keepEntry();
        }
      });
      return true;
    }
    this.keepEntry();
    // Nothing is open: this entry was a leftover, not a page to stop at
    if (
      !routedModalOpen &&
      window.location.href === this.baseHref &&
      this.layers.length === 0
    ) {
      history.back();
      return true;
    }
    return false;
  }

  // Another window is still open under the one that closed
  private keepEntry(): void {
    if (this.layers.length > 0)
      setTimeout(() => {
        if (this.layers.length > 0) this.addEntry();
      });
  }

  private top(): BackLayer | undefined {
    const shown = this.layers.filter((l) => l.visible?.() !== false);
    return shown[shown.length - 1];
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    const top = this.top();
    if (top?.escape !== true) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void top.close();
  };
}

export const backStack = new BackStack();
