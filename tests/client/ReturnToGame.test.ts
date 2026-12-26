import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dropSeat,
  freeSeat,
  holdSeat,
  takeSeat,
} from "../../src/client/ReturnToGame";

const TAB = "player_persistent_id";
const otherTab = () => sessionStorage.setItem(TAB, "new-tab");

describe("coming back to a match whose tab was closed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.setItem(TAB, "old-tab");
  });

  it("gives the country to the next tab only once the first is closed", async () => {
    holdSeat("GAME1234", () => false);
    otherTab();
    expect(await freeSeat()).toBeNull();
    expect(await takeSeat("GAME1234")).toBe(false);

    window.dispatchEvent(new Event("pagehide"));
    vi.clearAllTimers(); // the tab is gone
    expect(await freeSeat()).toBe("GAME1234");
    expect(await takeSeat("OTHER123")).toBe(false);
    expect(await takeSeat("GAME1234")).toBe(true);
    expect(sessionStorage.getItem(TAB)).toBe("old-tab");
  });

  it("finds the match of a crashed browser after a while", async () => {
    holdSeat("GAME1234", () => false);
    vi.clearAllTimers();
    expect(await freeSeat(Date.now() + 60_000)).toBeNull();
    expect(await freeSeat(Date.now() + 4 * 60_000)).toBe("GAME1234");
  });

  it("knows at once that a tab is gone when the browser can tell", async () => {
    const held: { name: string }[] = [];
    vi.stubGlobal("navigator", {
      locks: {
        request: (name: string) => (held.push({ name }), new Promise(() => {})),
        query: async () => ({ held }),
      },
    });
    holdSeat("GAME1234", () => false);
    vi.clearAllTimers();
    expect(await freeSeat()).toBeNull();
    held.length = 0;
    expect(await freeSeat()).toBe("GAME1234");
    vi.unstubAllGlobals();
  });

  it("offers nothing once the match is over for the player", async () => {
    let over = false;
    const leave = holdSeat("GAME1234", () => over);
    over = true;
    leave();
    expect(await freeSeat()).toBeNull();
  });

  it("offers nothing to a kicked player", async () => {
    const leave = holdSeat("GAME1234", () => false);
    leave();
    dropSeat();
    expect(await freeSeat()).toBeNull();
  });
});
