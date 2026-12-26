import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HeadsUpMessage } from "../../src/client/hud/layers/HeadsUpMessage";
import { UserSettings } from "../../src/client/UserSettings";

function dispatchPointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  x: number,
  y: number,
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    pointerId: 1,
    button: 0,
    clientX: x,
    clientY: y,
  });
  target.dispatchEvent(event);
}

describe("HeadsUpMessage toast gestures", () => {
  let element: HeadsUpMessage;

  beforeEach(async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
    });
    if (!customElements.get("heads-up-message")) {
      customElements.define("heads-up-message", HeadsUpMessage);
    }
    element = document.createElement("heads-up-message") as HeadsUpMessage;
    document.body.appendChild(element);
    await element.updateComplete;
  });

  afterEach(() => {
    element.remove();
    vi.unstubAllGlobals();
  });

  async function showToast(): Promise<HTMLElement> {
    window.dispatchEvent(
      new CustomEvent("show-message", {
        detail: {
          message: "Connection failed",
          color: "red",
          duration: 60_000,
        },
      }),
    );
    await element.updateComplete;
    const toast = element.querySelector<HTMLElement>("[data-game-toast]");
    expect(toast).not.toBeNull();
    Object.defineProperty(toast, "setPointerCapture", { value: () => {} });
    return toast!;
  }

  it("follows a drag and snaps back below the dismissal threshold", async () => {
    const toast = await showToast();

    dispatchPointer(toast, "pointerdown", 10, 10);
    dispatchPointer(toast, "pointermove", 50, 30);
    await element.updateComplete;
    expect(
      element.querySelector<HTMLElement>("[data-game-toast-content]")?.style
        .transform,
    ).toBe("translate3d(40px, 20px, 0)");

    dispatchPointer(toast, "pointerup", 50, 30);
    await element.updateComplete;
    expect(element.querySelector("[data-game-toast]")).not.toBeNull();
    expect(
      element.querySelector<HTMLElement>("[data-game-toast-content]")?.style
        .transform,
    ).toBe("translate3d(0px, 0px, 0)");
  });

  it("dismisses the toast after dragging past the threshold", async () => {
    const toast = await showToast();

    dispatchPointer(toast, "pointerdown", 0, 0);
    dispatchPointer(toast, "pointermove", 80, 0);
    dispatchPointer(toast, "pointerup", 80, 0);
    await element.updateComplete;

    expect(element.querySelector("[data-game-toast]")).toBeNull();
  });

  it("uses the final pointer position when no move event arrives", async () => {
    const toast = await showToast();

    dispatchPointer(toast, "pointerdown", 0, 0);
    dispatchPointer(toast, "pointerup", 80, 0);
    await element.updateComplete;

    expect(element.querySelector("[data-game-toast]")).toBeNull();
  });

  it("restores the toast when the pointer gesture is cancelled", async () => {
    const toast = await showToast();

    dispatchPointer(toast, "pointerdown", 0, 0);
    dispatchPointer(toast, "pointermove", 100, 20);
    dispatchPointer(toast, "pointercancel", 100, 20);
    await element.updateComplete;

    expect(element.querySelector("[data-game-toast]")).not.toBeNull();
    expect(
      element.querySelector<HTMLElement>("[data-game-toast-content]")?.style
        .transform,
    ).toBe("translate3d(0px, 0px, 0)");
  });
});

describe("HeadsUpMessage spawn message", () => {
  const spawningGame = (tutorial: boolean) => ({
    updatesSinceLastTick: () => null,
    ticks: () => 0,
    inSpawnPhase: () => true,
    isSpawnImmunityActive: () => false,
    isCatchingUp: () => false,
    elapsedGameSeconds: () => 0,
    config: () => ({
      numSpawnPhaseTurns: () => 100,
      hasExtendedSpawnImmunity: () => false,
      isReplay: () => false,
      isIntentionalSpectator: () => false,
      isRandomSpawn: () => false,
      overtimeConfig: () => ({ enabled: false, startMinutes: 0 }),
      gameConfig: () => ({ tutorial }),
    }),
  });

  it.each([
    [false, true],
    [true, false],
  ])("in the tutorial: %s, shows it: %s", async (tutorial, shown) => {
    const element = new HeadsUpMessage();
    element.game = spawningGame(tutorial) as never;
    element.tick();
    document.body.appendChild(element);
    await element.updateComplete;
    expect(element.textContent?.includes("heads_up_message.choose_spawn")).toBe(
      shown,
    );
    element.remove();
  });

  it("leaves catch-up warnings to the health icons instead of showing a banner", async () => {
    const element = new HeadsUpMessage();
    element.game = {
      ...spawningGame(false),
      inSpawnPhase: () => false,
      isCatchingUp: () => true,
    } as never;
    for (let tick = 0; tick < 20; tick++) element.tick();
    document.body.appendChild(element);
    await element.updateComplete;
    expect(element.textContent).not.toContain("heads_up_message.catching_up");
    expect(element.querySelector(".fixed")).toBeNull();
    element.remove();
  });
});

describe("HeadsUpMessage sound hint", () => {
  const game = (isReplay = false) => ({
    updatesSinceLastTick: () => null,
    ticks: () => 0,
    inSpawnPhase: () => true,
    isSpawnImmunityActive: () => false,
    elapsedGameSeconds: () => 0,
    players: () => [],
    myPlayer: () => null,
    config: () => ({
      numSpawnPhaseTurns: () => 300,
      hasExtendedSpawnImmunity: () => false,
      overtimeConfig: () => ({ enabled: false, startMinutes: 0 }),
      isReplay: () => isReplay,
      isIntentionalSpectator: () => false,
      isRandomSpawn: () => false,
      bossMode: () => false,
      gameConfig: () => ({ tutorial: false }),
    }),
  });

  beforeEach(() => {
    localStorage.clear();
    // The settings cache outlives a cleared storage
    new UserSettings().resetAudio();
  });
  afterEach(() => localStorage.clear());

  async function show(isReplay = false): Promise<HeadsUpMessage> {
    const element = document.createElement(
      "heads-up-message",
    ) as HeadsUpMessage;
    (element as unknown as { game: unknown }).game = game(isReplay);
    document.body.appendChild(element);
    element.tick();
    await element.updateComplete;
    return element;
  }
  const buttons = (el: HeadsUpMessage) =>
    el.querySelectorAll<HTMLButtonElement>("[data-sound-hint] button");

  it("turns the sound on and does not come back", async () => {
    const element = await show();
    buttons(element)[0].click();
    expect(new UserSettings().audioVolume("master")).toBeGreaterThan(0);
    element.tick();
    await element.updateComplete;
    expect(element.querySelector("[data-sound-hint]")).toBeNull();
    element.remove();
  });

  it("keeps the sound off when asked, and does not ask again", async () => {
    const element = await show();
    buttons(element)[1].click();
    expect(new UserSettings().audioVolume("master")).toBe(0);
    element.remove();
    const next = await show();
    expect(next.querySelector("[data-sound-hint]")).toBeNull();
    next.remove();
  });

  it("is silent for a player who chose a volume, and in replays", async () => {
    const replay = await show(true);
    expect(replay.querySelector("[data-sound-hint]")).toBeNull();
    replay.remove();
    new UserSettings().setAudioVolume("master", 0);
    const element = await show();
    expect(element.querySelector("[data-sound-hint]")).toBeNull();
    element.remove();
  });
});
