import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
// Side-effect import: the @customElement decorator registers <alert-frame>.
import type { AlertFrame } from "../../src/client/hud/layers/AlertFrame";
import "../../src/client/hud/layers/AlertFrame";
import { UserSettings } from "../../src/client/UserSettings";
import type { GameView } from "../../src/client/view";

describe("alert-frame", () => {
  let frame: AlertFrame;
  // The updates the next tick reads.
  let updates: Partial<Record<GameUpdateType, unknown[]>>;

  const me = {
    isAlive: () => true,
    troops: () => 1000,
    outgoingAttacks: () => [],
    incomingAttacks: () => [],
  };
  const border = () => frame.querySelector<HTMLElement>(".alert-border");
  const betrayed = async () => {
    updates = {
      [GameUpdateType.BrokeAlliance]: [{ traitorID: 2, betrayedID: 1 }],
    };
    frame.tick();
    await frame.updateComplete;
  };

  beforeEach(() => {
    localStorage.clear();
    updates = {};
    frame = document.createElement("alert-frame") as AlertFrame;
    frame.game = {
      ticks: () => 100,
      myPlayer: () => me,
      playerBySmallID: (id: number) => (id === 1 ? me : {}),
      updatesSinceLastTick: () => updates,
    } as unknown as GameView;
    document.body.appendChild(frame);
  });

  afterEach(() => {
    frame.remove();
    document.documentElement.classList.remove("reduce-motion");
    localStorage.clear();
    new UserSettings().removeCached("settings.alertFrame");
  });

  it("shows on a betrayal and goes when its animation ends", async () => {
    expect(border()).toBeNull();
    await betrayed();
    expect(border()).not.toBeNull();

    border()!.dispatchEvent(new Event("animationend"));
    await frame.updateComplete;
    expect(border()).toBeNull();
  });

  it("turns red once when a Saboteur debuffs us (Commanders)", async () => {
    let frozen = false;
    (me as { zilka?: unknown }).zilka = () => ({ frozen });
    const tick = async () => {
      frame.tick();
      await frame.updateComplete;
    };
    await tick();
    expect(border()).toBeNull();
    frozen = true;
    await tick();
    expect(border()!.className).toContain("betrayal");
    border()!.dispatchEvent(new Event("animationend"));
    await tick(); // still debuffed: no second alarm
    expect(border()).toBeNull();
    frozen = false;
    await tick();
    frozen = true;
    await tick();
    expect(border()).not.toBeNull();
    delete (me as { zilka?: unknown }).zilka;
  });

  it("stays hidden when the alert frame setting is off", async () => {
    new UserSettings().toggleAlertFrame();
    await betrayed();
    expect(border()).toBeNull();
  });

  it("holds steady under reduced motion, then goes when its hold ends", async () => {
    // jsdom resolves the shorthand only.
    const animation = () =>
      getComputedStyle(border()!).getPropertyValue("animation");
    await betrayed();
    expect(animation()).toMatch(/^alertBlink /);

    document.documentElement.classList.add("reduce-motion");
    expect(animation()).toMatch(/^alertHold /);

    border()!.dispatchEvent(new Event("animationend"));
    await frame.updateComplete;
    expect(border()).toBeNull();
  });
});
