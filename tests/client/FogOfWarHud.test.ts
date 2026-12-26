import { GameMode, GameType } from "@openfront/engine-api/game/GameTypes";
import { EventBus } from "@openfront/shared/EventBus";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HoverHighlightController } from "../../src/client/controllers/HoverHighlightController";
import { FogOfWar } from "../../src/client/FogOfWar";
import { SpawnTimer } from "../../src/client/hud/layers/SpawnTimer";
import { TeamStats } from "../../src/client/hud/layers/TeamStats";
import { MouseMoveEvent } from "../../src/client/InputHandler";

const player = (id: number, team: string, tiles: number) => ({
  id: () => `p${id}`,
  smallID: () => id,
  team: () => team,
  numTilesOwned: () => tiles,
  isAlive: () => true,
});
const players = [player(1, "Blue", 10), player(2, "Red", 30)];
const game: any = {
  myPlayer: () => players[0],
  players: () => players,
  playerViews: () => players,
  inSpawnPhase: () => false,
  numLandTiles: () => 100,
  numTilesWithFallout: () => 0,
  config: () => ({
    gameConfig: () => ({
      gameMode: GameMode.Team,
      gameType: GameType.Private,
    }),
  }),
};

function fog(hidden: boolean) {
  FogOfWar.current = {
    hidesStatsOf: (id: number) => hidden && id === 2,
    hidesTile: () => hidden,
  } as any;
}

describe("Fog of War: enemy teams in the HUD", () => {
  afterEach(() => (FogOfWar.current = null));

  it("gives no numbers of an enemy team, not even through the order", () => {
    const table = new TeamStats() as any;
    const columns = [{ id: "tiles", value: (p: any) => p.numTilesOwned() }];
    const row = (key: string) =>
      table.buildRows(game, columns).find((r: any) => r.key === key);
    fog(true);
    expect(row("Red").fogged).toBe("all");
    expect(row("Red").values.size).toBe(0);
    expect(row("Blue").fogged).toBe(false);
    expect(row("Blue").values.get("tiles")).toBe(10);
    fog(false);
    expect(row("Red").values.get("tiles")).toBe(30);
  });

  it("hides the team land bar", () => {
    const bar = new SpawnTimer() as any;
    bar.game = game;
    bar.init();
    fog(true);
    bar.tick();
    expect(bar.ratios).toEqual([]);
    fog(false);
    bar.tick();
    expect(bar.ratios).toEqual([0.25, 0.75]);
  });

  it("does not outline a country in the fog", () => {
    const bus = new EventBus();
    const view = {
      setMouseWorldPos: vi.fn(),
      setHighlightOwner: vi.fn(),
      getSettings: () => ({}),
    };
    const at = { x: 0, y: 0 };
    new HoverHighlightController(
      {
        isValidCoord: () => true,
        ref: () => 0,
        isLand: () => true,
        tileState: () => 2,
      } as any,
      bus,
      {
        screenToWorldCoordinatesFloat: () => at,
        screenToWorldCoordinates: () => at,
      } as any,
      view as any,
    ).init();
    fog(true);
    bus.emit(new MouseMoveEvent(0, 0));
    expect(view.setHighlightOwner).not.toHaveBeenCalled();
    fog(false);
    bus.emit(new MouseMoveEvent(0, 0));
    expect(view.setHighlightOwner).toHaveBeenCalledWith(2);
  });
});
