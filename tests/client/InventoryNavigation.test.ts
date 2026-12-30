import fs from "fs";
import type { LitElement } from "lit";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopNavBar } from "../../src/client/components/DesktopNavBar";
import { MobileNavBar } from "../../src/client/components/MobileNavBar";
import { PlayPage } from "../../src/client/components/PlayPage";
import { initNavigation } from "../../src/client/Navigation";

if (!("ResizeObserver" in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: ResizeObserverStub,
  });
}

async function mount<T extends LitElement>(element: T): Promise<T> {
  document.body.appendChild(element);
  await element.updateComplete;
  return element;
}

afterEach(() => document.body.replaceChildren());

describe("Inventory navigation", () => {
  it("offers the home page's panels in the phone menu", async () => {
    const mobile = await mount(new MobileNavBar());
    const opened: string[] = [];
    window.addEventListener("tsp-home-panel", (e) =>
      opened.push((e as CustomEvent<string>).detail),
    );
    for (const b of mobile.querySelectorAll("button:not([data-page])"))
      (b as HTMLElement).click();
    expect(opened).toEqual(["lobbies", "clans", "look", "games"]);
    expect(mobile.querySelector('[data-page="page-settings"]')).toBeTruthy();
    // pages this game doesn't have
    expect(mobile.querySelector('[data-page="page-inventory"]')).toBeNull();
  });

  it("removes cosmetic and flag selectors from the play page", async () => {
    const play = await mount(new PlayPage());
    expect(play.querySelector("cosmetics-input")).toBeNull();
    expect(play.querySelector("flag-input")).toBeNull();
    expect(play.querySelector("username-input")).toBeTruthy();
  });

  it("has none of OpenFront's own pages (store, accounts, clans, leaderboard...)", async () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "index.html"),
      "utf8",
    );
    for (const tag of [
      "account-modal",
      "clan-modal",
      "detailed-view-modal",
      "game-stats-modal",
      "inventory-modal",
      "leaderboard-modal",
      "matchmaking-modal",
      "player-profile-modal",
      "ranked-modal",
      "rewards-modal",
      "scenario-browser-modal",
      "scenario-editor-modal",
      "steam-link-modal",
      "store-modal",
      "token-login",
    ])
      expect(source).not.toContain(`<${tag}`);
    const play = await mount(new PlayPage());
    expect(play.querySelector("token-login, rewards-modal")).toBeNull();
    const desktop = await mount(new DesktopNavBar());
    expect(
      desktop.querySelector(
        '[data-page="page-inventory"], [data-page="page-leaderboard"], [data-page="page-clan"]',
      ),
    ).toBeNull();

    // a leftover call to one of them does not leave the home page
    initNavigation();
    window.showPage?.("page-clan");
    expect(window.currentPageId).toBe("page-play");
  });
});
