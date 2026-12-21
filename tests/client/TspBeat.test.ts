import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BEAT = "https://teamstats.pro/api/play/beat?p=tsgame";

describe("TspBeat (admin Traffic card on teamstats.pro)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"));
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // An OpenFront engine update once dropped this import and the players chart went empty.
  it("is loaded by the game page", () => {
    expect(readFileSync("src/client/Main.ts", "utf8")).toMatch(
      /^import "\.\/TspBeat";/m,
    );
  });

  it("sends a beat at once and then every 30 s", async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url === "/api/tsp/me" ? { beat: BEAT } : null),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await import("../../src/client/TspBeat");
    await vi.advanceTimersByTimeAsync(1);
    const beats = () =>
      fetchMock.mock.calls.filter(([url]) => url.startsWith(`${BEAT}&s=`));
    expect(beats()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30000);
    expect(beats()).toHaveLength(2);
    expect(beats()[0][0]).toBe(beats()[1][0]);
  });
});
