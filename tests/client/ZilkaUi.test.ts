// TeamStats.Pro Commanders / Buffs (by Zilka): the buff bar, the ultimate
// button, and the commander descriptions in the lobby.
import { PlayerType } from "@openfront/engine-api/game/GameTypes";
import {
  COMMANDER_IDS,
  Commander,
  ZilkaSite,
  ZilkaView,
  emptyZilkaView,
} from "@openfront/engine-lib/game/ZilkaMode";
import { EventBus } from "@openfront/shared/EventBus";
import fs from "fs";
import { ZilkaStartPoints } from "../../src/client/components/ZilkaStartPoints";
import { ZilkaBar } from "../../src/client/hud/layers/ZilkaBar";
import { ZilkaPanel } from "../../src/client/hud/layers/ZilkaPanel";
import { CloseViewEvent, PickPlayerEvent } from "../../src/client/InputHandler";
import { SendZilkaUltimateEvent } from "../../src/client/Transport";
import { UIState } from "../../src/client/UIState";
import {
  clockShade,
  fadeShade,
  zilkaAuras,
  zilkaUltimate,
} from "../../src/client/ZilkaAuras";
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
    isPlayer: () => true,
    numTilesOwned: () => p.tiles,
    isFriendly: (o: { friend?: boolean }) => o.friend === true,
    zilka: () => ({
      ...emptyZilkaView(),
      commander: Commander.Saboteur,
      ultUnlocked: true,
    }),
    zilkaSites: () => [] as ZilkaSite[],
  };
  return p;
}

async function bar(zilka: Partial<ZilkaView> = {}, sites: ZilkaSite[] = []) {
  const me = player("me", PlayerType.Human, 10, 1);
  const view = { ...me.zilka(), ...zilka };
  me.zilka = () => view;
  const nations = Array.from({ length: 60 }, (_, i) =>
    player(`nation${i}`, PlayerType.Nation, 1000 + i, 10 + i),
  );
  me.zilkaSites = () => sites;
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
    playerBySmallID: (id: number) =>
      [me, ...nations, small, other].find((p) => p.smallID() === id) ?? {
        isPlayer: () => false,
      },
    isValidCoord: (x: number) => x >= 0,
    ref: (x: number) => x,
    owner: (ref: number) =>
      [me, ...nations, small, other].find((p) => p.smallID() === ref) ?? {
        isPlayer: () => false,
      },
  } as never;
  const bus = new EventBus();
  bus.on(SendZilkaUltimateEvent, emit);
  el.eventBus = bus;
  const uiState = { pickingPlayer: false } as UIState;
  el.uiState = uiState;
  // the land at x belongs to the player with that smallID
  el.transformHandler = {
    screenToWorldCoordinates: (x: number, y: number) => ({ x, y }),
  } as never;
  el.init();
  document.body.appendChild(el);
  await el.updateComplete;
  /** Clicks the map (null: right click). */
  const pick = async (x: number | null) => {
    bus.emit(new PickPlayerEvent(x === null ? null : { x, y: 0 }));
    await el.updateComplete;
  };
  const hint = () => el.querySelector("[role=status]")?.textContent ?? null;
  const ult = () => el.querySelector<HTMLButtonElement>("[data-ultimate]")!;
  const click = async (b: HTMLElement) => {
    b.click();
    await el.updateComplete;
  };
  return { el, bus, small, emit, uiState, pick, hint, ult, click };
}

afterEach(() => document.body.replaceChildren());

describe("ultimate button", () => {
  test("Saboteur: the next click on the map is the target", async () => {
    const { ult, click, emit, uiState, pick, hint, small } = await bar();
    expect(ult().dataset.ultimate).toBe("ready");
    await pick(5); // not aiming yet
    expect(emit).not.toHaveBeenCalled();
    await click(ult());
    expect(uiState.pickingPlayer).toBe(true);
    expect(hint()).toContain("zilka.click_target");
    // water, own land, off the map and a friend are no target: keep aiming
    small.friend = true;
    for (const x of [0, 1, -3, 5]) {
      await pick(x);
      expect(hint()).toContain("zilka.bad_target");
      expect(uiState.pickingPlayer).toBe(true);
    }
    small.friend = false;
    await pick(5);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0][0]).toMatchObject({ target: "zed" });
    expect(uiState.pickingPlayer).toBe(false);
    expect(hint()).toBeNull();
  });

  test("a right click, Esc or a second click on the button stops aiming", async () => {
    const { el, ult, click, emit, uiState, pick, bus } = await bar();
    for (const stop of [
      () => pick(null),
      () => bus.emit(new CloseViewEvent()),
      () => click(ult()),
      () => el.remove(),
    ]) {
      await click(ult());
      expect(uiState.pickingPlayer).toBe(true);
      await stop();
      expect(uiState.pickingPlayer).toBe(false);
      expect(document.documentElement.className).not.toContain("zilka-aiming");
    }
    expect(emit).not.toHaveBeenCalled();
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

  test("a held site's buff shows how long the site stays", async () => {
    const site = (kind: "refinery" | "barracks", holder: number, end: number) =>
      ({ kind, holder, active: true, expireTick: end }) as ZilkaSite;
    const { el } = await bar({ refinery: true, barracks: true }, [
      site("refinery", 1, 100 + 750),
      site("barracks", 5, 100 + 300), // somebody else's
    ]);
    const text = (id: string) =>
      el.querySelector(`[data-aura=${id}]`)!.textContent;
    expect(text("site_refinery")).toContain("1:15");
    expect(text("site_barracks")!.trim()).toBe("");
  });

  test("a buff gets darker as it runs out, a cooldown brighter", () => {
    const time = { left: 45, total: 60 };
    expect(fadeShade(time)).toMatch(/^conic-gradient\(rgba.* 90\.0deg, trans/);
    expect(clockShade(time)).toMatch(/^conic-gradient\(transparent 90\.0deg/);
  });

  test("Cooldown: a red window with the time and who gets nothing more", async () => {
    const { el } = await bar({
      sendCooldowns: [
        { to: 5, from: 90, until: 190 },
        { to: 6, from: 60, until: 99 }, // over
      ],
    });
    const w = el.querySelector<HTMLElement>("[data-aura=cooldown]")!;
    expect(w.dataset.kind).toBe("debuff");
    expect(w.textContent).toContain("9s");
    w.parentElement!.click();
    await el.updateComplete;
    const tip = el.querySelector("[role=tooltip]")!.textContent!;
    expect(tip).toContain("zilka_titles.cooldown");
    expect(tip).toContain("zilka.cooldown_text");
    expect(tip).not.toContain("cooldown_text_anyone");
    expect(zilkaAuras({ ...emptyZilkaView(), sendCooldowns: [] }, 0)).toEqual(
      [],
    );
  });

  test("picking a commander closes the window into its show button", async () => {
    const { el } = await bar();
    const emit = vi.fn();
    const panel = new ZilkaPanel();
    panel.eventBus = { emit } as never;
    panel.game = {
      inSpawnPhase: () => true,
      myPlayer: el.game.myPlayer,
      width: () => 100,
      height: () => 100,
      config: () => ({ buffsMode: () => false, commandersMode: () => true }),
    } as never;
    document.body.appendChild(panel);
    await panel.updateComplete;
    // the commander was chosen in the lobby: only the button is there
    expect(panel.querySelector("[data-picker]")).toBeNull();
    panel.querySelector<HTMLElement>("[data-show-picker]")!.click();
    await panel.updateComplete;
    expect(panel.querySelector("[data-picker]")).not.toBeNull();
    panel.querySelectorAll<HTMLButtonElement>("button")[1].click();
    await panel.updateComplete;
    expect(emit).toHaveBeenCalledTimes(1);
    expect(panel.querySelector("[data-picker]")).toBeNull();
    const show = panel.querySelector<HTMLElement>("[data-show-picker]")!;
    expect(show.className).toContain("zilka-show-flash");
    show.click();
    await panel.updateComplete;
    expect(panel.querySelector("[data-picker]")).not.toBeNull();
  });

  test("no window at the top right once the game runs", async () => {
    const { el } = await bar();
    const panel = new ZilkaPanel();
    panel.game = {
      inSpawnPhase: () => false,
      myPlayer: el.game.myPlayer,
      config: () => ({ buffsMode: () => true, commandersMode: () => true }),
    } as never;
    document.body.appendChild(panel);
    await panel.updateComplete;
    expect(panel.textContent!.trim()).toBe("");
  });

  test("an icon file and a title exist for everything shown", () => {
    const en = JSON.parse(fs.readFileSync("resources/lang/en.json", "utf8"));
    const ids = new Set(["debuff", "cooldown"]);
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
