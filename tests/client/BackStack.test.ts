import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backStack, BackStack } from "../../src/client/BackStack";

// jsdom goes back asynchronously, so the tests hand popstate over themselves.
describe("Back closes the window on top", () => {
  let stack: BackStack;
  let push: ReturnType<typeof vi.spyOn>;
  let back: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    stack = new BackStack();
    push = vi.spyOn(history, "pushState");
    back = vi.spyOn(history, "back").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.className = "";
  });
  const settle = () => new Promise((r) => setTimeout(r, 5));

  it("one entry for any number of windows, closed one by one", async () => {
    const closed: string[] = [];
    const layer = (name: string) => {
      const l = {
        close: () => {
          closed.push(name);
          stack.remove(l);
        },
      };
      return l;
    };
    stack.open(layer("profile"));
    stack.open(layer("gallery"));
    expect(push).toHaveBeenCalledTimes(1);
    expect(stack.popped(null, false)).toBe(true);
    await settle();
    expect(closed).toEqual(["gallery"]);
    expect(push).toHaveBeenCalledTimes(2); // the profile is still open
    expect(stack.popped(null, false)).toBe(true);
    await settle();
    expect(closed).toEqual(["gallery", "profile"]);
    expect(push).toHaveBeenCalledTimes(2);
    expect(back).not.toHaveBeenCalled();
  });

  it("a lobby whose player says no stays open, with its address", async () => {
    stack.open({ close: async () => false, url: () => "/game/ABCD1234" });
    stack.popped(null, false);
    await settle();
    expect(push).toHaveBeenLastCalledWith(
      { tspBack: true },
      "",
      "/game/ABCD1234",
    );
  });

  it("a leftover entry does not cost a second Back", () => {
    const l = { close: () => {} };
    stack.open(l);
    stack.remove(l);
    stack.open(l);
    stack.remove(l);
    expect(push).toHaveBeenCalledTimes(1);
    expect(stack.popped(null, false)).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("leaves the router's own windows and the game alone", () => {
    stack.addEntry();
    expect(stack.popped(null, true)).toBe(false);
    expect(back).not.toHaveBeenCalled();
    document.body.className = "in-game";
    push.mockClear();
    stack.addEntry();
    expect(push).not.toHaveBeenCalled();
  });

  it("Escape closes a visible window only", () => {
    const close = vi.fn();
    let visible = false;
    const l = { close, escape: true, visible: () => visible };
    backStack.open(l);
    const press = () =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    press();
    expect(close).not.toHaveBeenCalled();
    visible = true;
    press();
    expect(close).toHaveBeenCalledTimes(1);
    backStack.remove(l);
  });
});
