// TeamStats.Pro Commanders / Buffs (by Zilka): the buff bar, the ultimate
// button, and the commander descriptions in the lobby.
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  COMMANDER_IDS,
  Commander,
  ZilkaView,
  emptyZilkaView,
} from "@openfront/engine-lib/game/ZilkaMode";
import fs from "fs";
import { ZilkaStartPoints } from "../../src/client/components/ZilkaStartPoints";
import { ZilkaBar } from "../../src/client/hud/layers/ZilkaBar";
import { zilkaAuras, zilkaUltimate } from "../../src/client/ZilkaAuras";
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
      commander: Commander.Saboteur,
      ultUnlocked: true,
    }),
    zilkaSites: () => [],
  };
  return p;
}

async function bar(zilka: Partial<ZilkaView> = {}) {
  const me = player("me", PlayerType.Human, 10, 1);
  const view = { ...me.zilka(), ...zilka };
  me.zilka = () => view;
  const nations = Array.from({ length: 60 }, (_, i) =>
    player(`nation${i}`, PlayerType.Nation, 1000 + i, 10 + i),
  );
  const small = player("zed", PlayerType.Human, 1, 5);
  const other = player("amy", PlayerType.Human, 2, 6);
  const emit = vi.fn();
  const el = new ZilkaBar();
  el.game = {
    inSpawnPhase: () => false,
    ticks: () => 100,
    width: () => 100,
    height: () => 100,
    myPlayer: () => me,
    playerViews: () => [me, ...nations, small, other],
  } as never;
  el.eventBus = { emit } as never;
  document.body.appendChild(el);
  await el.updateComplete;
  const targets = () => [
    ...el.querySelectorAll<HTMLButtonElement>("[data-target]"),
  ];
  const ult = () => el.querySelector<HTMLButtonElement>("[data-ultimate]")!;
  const click = async (b: HTMLElement) => {
    b.click();
    await el.updateComplete;
  };
  return { el, small, other, nations, emit, targets, ult, click };
}

afterEach(() => document.body.replaceChildren());

describe("ultimate button", () => {
  test("Saboteur: opens the targets, people before the nations, and fires at the clicked one", async () => {
    const { el, targets, ult, click, emit, other, nations } = await bar();
    expect(ult().dataset.ultimate).toBe("ready");
    expect(targets()).toHaveLength(0);
    await click(ult());
    expect(emit).not.toHaveBeenCalled();
    expect(targets()).toHaveLength(62);
    expect(
      targets()
        .slice(0, 2)
        .map((b) => b.dataset.target),
    ).toEqual(["amy", "zed"]);
    // the list does not jump when sizes change
    other.tiles = 5000;
    nations[0].tiles = 1;
    el.tick();
    await el.updateComplete;
    expect(targets()[1].dataset.target).toBe("zed");
    await click(targets()[1]);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ target: "zed" });
    expect(targets()).toHaveLength(0);
  });

  test("a friend is no target", async () => {
    const { el, targets, ult, click, small } = await bar();
    await click(ult());
    small.friend = true;
    el.tick();
    await el.updateComplete;
    expect(targets().some((b) => b.dataset.target === "zed")).toBe(false);
  });

  test("Warlord fires at once; locked, cooling down and passive ones do not", async () => {
    const warlord = await bar({ commander: Commander.Warlord });
    await warlord.click(warlord.ult());
    expect(warlord.emit).toHaveBeenCalledTimes(1);
    for (const [zilka, status] of [
      [{ commander: Commander.Warlord, ultUnlocked: false }, "locked"],
      [{ commander: Commander.Warlord, ultReadyTick: 1600 }, "cooldown"],
      [{ commander: Commander.Tank }, "passive"],
    ] as const) {
      document.body.replaceChildren();
      const b = await bar(zilka);
      expect(b.ult().dataset.ultimate).toBe(status);
      await b.click(b.ult());
      expect(b.emit).not.toHaveBeenCalled();
      expect(b.el.querySelector("[role=tooltip]")).not.toBeNull();
      if (status === "cooldown") {
        expect(b.ult().textContent).toContain("2:30"); // 150 s left of 300
        expect(b.ult().innerHTML).toContain("180.0deg");
      }
    }
  });
});

describe("buff bar", () => {
  test("every passive has its own window with title and text, debuffs first and red", async () => {
    const { el, click } = await bar({
      frozen: true,
      frozenUntil: 115,
      refinery: true,
      stateOn: true,
      stateUntil: 700,
    });
    const windows = [...el.querySelectorAll<HTMLElement>("[data-aura]")];
    expect(windows.map((w) => w.dataset.aura)).toEqual([
      "debuff",
      "site_state",
      "site_refinery",
      "saboteur_cost",
      "saboteur_vision",
      "saboteur_troops",
      "saboteur_defense",
    ]);
    expect(windows.map((w) => w.dataset.kind === "debuff")).toEqual([
      true,
      ...Array(6).fill(false),
    ]);
    expect(windows[0].className).toContain("border-red-500");
    expect(windows[1].className).toContain("border-green-400");
    expect(windows[0].textContent).toContain("2s");
    expect(windows[1].textContent).toContain("1:00");
    await click(windows[3].parentElement!);
    const tip = el.querySelector("[role=tooltip]")!.textContent;
    expect(tip).toContain("zilka_titles.saboteur_cost");
    expect(tip).toContain("zilka.saboteur_cost");
  });

  test("an icon file and a title exist for everything shown", () => {
    const en = JSON.parse(fs.readFileSync("resources/lang/en.json", "utf8"));
    const ids = new Set(["debuff"]);
    for (const commander of COMMANDER_IDS) {
      const z = {
        ...emptyZilkaView(),
        commander,
        refinery: true,
        barracks: true,
        stateOn: true,
        stateUntil: 99,
      };
      for (const a of zilkaAuras(z, 0)) ids.add(a.id);
      ids.add(zilkaUltimate(z, 0)!.id);
    }
    expect(ids.size).toBe(33);
    for (const id of ids) {
      expect(fs.existsSync(`resources/images/zilka/icons/${id}.webp`), id).toBe(
        true,
      );
      if (!id.startsWith("site_")) expect(en.zilka_titles[id], id).toBeTruthy();
    }
    expect(zilkaAuras(null, 0)).toEqual([]);
    expect(zilkaUltimate(emptyZilkaView(), 0)).toBeNull();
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
