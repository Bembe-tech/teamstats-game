// TeamStats.Pro Commanders / Buffs (by Zilka): the Scientist's target list in
// the game panel, and the commander descriptions in the lobby.
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  COMMANDER_IDS,
  Commander,
  emptyZilkaView,
} from "@openfront/engine-lib/game/ZilkaMode";
import { ZilkaStartPoints } from "../../src/client/components/ZilkaStartPoints";
import { ZilkaPanel } from "../../src/client/hud/layers/ZilkaPanel";
import { commanderInfo } from "../../src/client/ZilkaInfo";

function player(id: string, type: PlayerType, tiles: number, small: number) {
  const p = {
    tiles,
    friend: false,
    id: () => id,
    smallID: () => small,
    displayName: () => id,
    type: () => type,
    isAlive: () => true,
    numTilesOwned: () => p.tiles,
    isFriendly: (o: { friend?: boolean }) => o.friend === true,
    zilka: () => ({
      ...emptyZilkaView(),
      commander: Commander.Scientist,
      ultUnlocked: true,
    }),
    zilkaSites: () => [],
  };
  return p;
}

async function panel(commanders = true) {
  const me = player("me", PlayerType.Human, 10, 1);
  const nations = Array.from({ length: 60 }, (_, i) =>
    player(`nation${i}`, PlayerType.Nation, 1000 + i, 10 + i),
  );
  const small = player("zed", PlayerType.Human, 1, 5);
  const other = player("amy", PlayerType.Human, 2, 6);
  const emit = vi.fn();
  const el = new ZilkaPanel();
  el.game = {
    inSpawnPhase: () => false,
    ticks: () => 100,
    width: () => 100,
    height: () => 100,
    myPlayer: () => me,
    playerViews: () => [me, ...nations, small, other],
    config: () => ({
      commandersMode: () => commanders,
      buffsMode: () => !commanders,
    }),
  } as never;
  el.eventBus = { emit } as never;
  document.body.appendChild(el);
  await el.updateComplete;
  const targets = () => [
    ...el.querySelectorAll<HTMLButtonElement>("[data-target]"),
  ];
  const fire = () =>
    [...el.querySelectorAll("button")].find((b) =>
      /pick_target|use_on/.test(b.textContent ?? ""),
    )!;
  return { el, small, other, nations, emit, targets, fire };
}

afterEach(() => document.body.replaceChildren());

describe("Scientist ultimate target", () => {
  test("small players are in the list, before the nations", async () => {
    const { targets } = await panel();
    expect(targets()).toHaveLength(62);
    expect(
      targets()
        .slice(0, 2)
        .map((b) => b.dataset.target),
    ).toEqual(["amy", "zed"]);
  });

  test("fires at the player that was clicked, also after sizes change", async () => {
    const { el, targets, fire, emit, other, nations } = await panel();
    expect(fire().disabled).toBe(true); // nobody picked yet
    targets()
      .find((b) => b.dataset.target === "zed")!
      .click();
    other.tiles = 5000;
    nations[0].tiles = 1;
    el.tick();
    await el.updateComplete;
    expect(fire().disabled).toBe(false);
    fire().click();
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ target: "zed" }),
    );
  });

  test("a target that became a friend is dropped, not swapped", async () => {
    const { el, targets, fire, small } = await panel();
    targets()
      .find((b) => b.dataset.target === "zed")!
      .click();
    small.friend = true;
    el.tick();
    await el.updateComplete;
    expect(fire().disabled).toBe(true);
  });
});

describe("lobby: what a commander does", () => {
  async function lobby(withCommanders: boolean) {
    const el = new ZilkaStartPoints();
    el.gameMap = "x";
    el.withCommanders = withCommanders;
    el.clients = [{ clientID: "c1", username: "me" }] as never;
    el.myClientID = "c1";
    // no map files in the test
    (el as never as { willUpdate(): void }).willUpdate = () => {};
    document.body.appendChild(el);
    await el.updateComplete;
    return el;
  }

  test("a click on a commander opens the description and can take it", async () => {
    const el = await lobby(true);
    const sent: unknown[] = [];
    const listen = (e: Event) =>
      sent.push((e as CustomEvent<{ commander: number }>).detail.commander);
    document.addEventListener("tsp-zilka-lobby", listen);
    const tab = el.querySelector<HTMLButtonElement>(
      `[data-commander="${Commander.Tank}"]`,
    )!;
    tab.click();
    await el.updateComplete;
    expect(el.textContent).toContain("zilka.tank_about");
    expect(el.textContent).toContain("zilka.tank_ultimate");
    [...el.querySelectorAll("button")]
      .find((b) => b.textContent?.includes("zilka.choose"))!
      .click();
    document.removeEventListener("tsp-zilka-lobby", listen);
    expect(sent).toEqual([Commander.Tank]);
  });

  test("Buffs alone: no commanders to pick", async () => {
    const el = await lobby(false);
    expect(el.querySelector("[data-commander]")).toBeNull();
    expect(el.textContent).not.toContain("Commander");
  });

  test("every commander has a full description", () => {
    for (const c of COMMANDER_IDS) {
      const i = commanderInfo(c)!;
      expect(i.perks.length).toBeGreaterThanOrEqual(3);
      expect(i.about && i.ultimate && i.unlock).toBeTruthy();
    }
    expect(commanderInfo(0)).toBeNull();
  });
});
