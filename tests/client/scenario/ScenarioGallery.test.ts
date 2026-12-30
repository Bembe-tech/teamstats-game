import { beforeEach, describe, expect, it, vi } from "vitest";

const gallery = vi.hoisted(() => ({ loadTspScenarios: vi.fn() }));
vi.mock("../../../src/client/TspScenariosClient", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadTspScenarios: gallery.loadTspScenarios,
}));

// Side-effect import so the custom element registers.
import "../../../src/client/scenario/ScenarioGallery";
import type { ScenarioGallery } from "../../../src/client/scenario/ScenarioGallery";

const item = (id: string, over: object = {}) => ({
  id,
  v: 1,
  name: id,
  description: "",
  owner: "Kosa",
  w: 400,
  h: 300,
  nations: 6,
  playable: 4,
  teams: 0,
  rating: 0,
  ratings: 0,
  updatedAt: 0,
  ...over,
});
const LINKS = {
  gallery: "https://site.test/scenario-gallery.html",
  editor: "https://site.test/scenario-editor.html",
};
const ITEMS = [
  item("Alps", { w: 200, h: 200, updatedAt: 3 }),
  item("Baltic", { rating: 4.5, ratings: 9, owner: "Bembe", updatedAt: 1 }),
  item("Crete", { playable: 1, updatedAt: 2, w: 2000 }),
];

async function mount(players = 1): Promise<ScenarioGallery> {
  const el = document.createElement("tsp-scenario-gallery");
  el.players = players;
  document.body.replaceChildren(el);
  await new Promise((r) => setTimeout(r, 0));
  await el.updateComplete;
  return el;
}
const ids = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>("[data-scenario-id]")].map(
    (c) => c.dataset.scenarioId,
  );

describe("<tsp-scenario-gallery>", () => {
  beforeEach(() =>
    gallery.loadTspScenarios
      .mockReset()
      .mockResolvedValue({ items: ITEMS, failed: false, ...LINKS }),
  );

  it("sorts and searches by name and author", async () => {
    const el = await mount();
    expect(ids(el)[0]).toBe("Baltic");
    const sort = async (value: string) => {
      const select = el.querySelector("select")!;
      select.value = value;
      select.dispatchEvent(new Event("change"));
      await el.updateComplete;
      return ids(el);
    };
    expect(await sort("new")).toEqual(["Alps", "Crete", "Baltic"]);
    expect(await sort("name")).toEqual(["Alps", "Baltic", "Crete"]);
    expect((await sort("small"))[0]).toBe("Alps");

    const search = el.querySelector("input")!;
    search.value = "bemb";
    search.dispatchEvent(new Event("input"));
    await el.updateComplete;
    expect(ids(el)).toEqual(["Baltic"]);
  });

  it("hands over the scenario clicked, but not one too small for the lobby", async () => {
    const el = await mount(3);
    const picks: unknown[] = [];
    el.addEventListener("scenario-pick", (e) =>
      picks.push((e as CustomEvent).detail),
    );
    const card = (id: string) =>
      el.querySelector<HTMLButtonElement>(`[data-scenario-id="${id}"]`)!;
    expect(card("Crete").disabled).toBe(true);
    card("Crete").click();
    card("Alps").click();
    expect(picks).toEqual([
      { id: "Alps", name: "Alps", description: "", version: 1 },
    ]);
  });

  it("with no scenarios yet, leads to the editor", async () => {
    gallery.loadTspScenarios.mockResolvedValue({
      items: [],
      failed: false,
      ...LINKS,
    });
    const el = await mount();
    const empty = el.querySelector("[data-scenarios-empty]")!;
    expect(empty.querySelector("a")!.href).toBe(LINKS.editor);
  });

  it("says when the gallery doesn't answer, and retries", async () => {
    gallery.loadTspScenarios.mockResolvedValueOnce({
      items: [],
      failed: true,
      gallery: null,
      editor: null,
    });
    const el = await mount();
    expect(el.textContent).toContain("scenario_picker.gallery_failed");
    el.querySelector("button")!.click();
    await new Promise((r) => setTimeout(r, 0));
    await el.updateComplete;
    expect(gallery.loadTspScenarios).toHaveBeenLastCalledWith(true);
    expect(ids(el)).toHaveLength(3);
  });
});
