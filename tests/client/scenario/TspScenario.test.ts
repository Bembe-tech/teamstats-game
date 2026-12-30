import { UnitType } from "@openfront/engine-api/game/GameTypes";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import type { GameStartInfo } from "@openfront/engine-api/Schemas";
import {
  createGameRunner,
  type GameRunner,
} from "@openfront/engine/GameRunner";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The engine worker, in this thread.
const engines = vi.hoisted(() => ({ open: 0 }));
vi.mock("../../../src/client/WorkerClient", () => ({
  WorkerClient: class {
    private runner: GameRunner | null = null;
    constructor(
      private start: GameStartInfo,
      _clientID: undefined,
      _snapshot: undefined,
      private files: MapFiles,
    ) {}
    async initialize() {
      engines.open++;
      this.runner = await createGameRunner(
        this.start,
        undefined,
        this.files,
        (gu) => {
          if ("errMsg" in gu) throw new Error(gu.errMsg);
        },
        true,
      );
    }
    async editorCommand(
      command: Parameters<GameRunner["applyEditorCommand"]>[0],
    ) {
      return this.runner!.applyEditorCommand(command);
    }
    async snapshot(gitCommit?: string) {
      return this.runner!.snapshot(gitCommit);
    }
    cleanup() {
      engines.open--;
    }
  },
}));

import { ClientEnv } from "../../../src/client/ClientEnv";
import {
  addStructure,
  land,
  newScenarioDocument,
  serializeScenarioDocument,
} from "../../../src/client/scenario/ScenarioDocument";
import {
  ScenarioDownloadError,
  loadTspScenario,
} from "../../../src/client/scenario/TspScenario";

/** What the gallery keeps: two nations on a small island. */
function stored(): string {
  const doc = newScenarioDocument("Islands", 200, 160);
  const nation = { flag: null, troops: 20_000, gold: 5_000, team: null };
  doc.nations.push(
    { ...nation, id: "WESTNAT1", name: "West", playable: true },
    { ...nation, id: "EASTNAT1", name: "East", playable: false },
  );
  for (let y = 40; y < 120; y++) {
    for (let x = 30; x < 170; x++) {
      const tile = y * doc.width + x;
      doc.terrain[tile] = land(5);
      doc.owners[tile] = x < 80 ? 1 : x > 120 ? 2 : 0;
    }
  }
  addStructure(doc, {
    type: UnitType.City,
    tile: 80 * doc.width + 50,
    nation: "WESTNAT1",
    level: 2,
  });
  return JSON.stringify(serializeScenarioDocument(doc));
}

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Buffer.from(d).toString("hex");
}

describe("loadTspScenario", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    engines.open = 0;
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", webcrypto); // jsdom's has no subtle
    vi.spyOn(ClientEnv, "gitCommit").mockReturnValue("DEV");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  const serve = (body: string, status = 200) =>
    fetchMock.mockImplementation(async () => new Response(body, { status }));

  it("builds the same game from the same document every time", async () => {
    const json = stored();
    serve(json);
    const hash = await sha256(json);
    const a = await loadTspScenario("Ab-_1234", 2, hash);
    const b = await loadTspScenario("Ab-_1234", 2);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tsp/scenarios/Ab-_1234/2/scenario.json",
    );
    expect(a.header).toMatchObject({
      scenario: { id: "Ab-_1234", version: 2 },
      hash,
      kinds: ["scenario"],
      nations: [
        { id: "WESTNAT1", playable: true },
        { id: "EASTNAT1", playable: false },
      ],
    });
    expect(a.files.manifest.map.num_land_tiles).toBe(140 * 80);
    expect(a.snapshot.length).toBeGreaterThan(0);
    expect(Buffer.from(b.snapshot).equals(Buffer.from(a.snapshot))).toBe(true);
    expect(
      Buffer.from(b.files.mapBin!).equals(Buffer.from(a.files.mapBin!)),
    ).toBe(true);
    expect(engines.open).toBe(0);
  });

  it("refuses a document other than the one the lobby named", async () => {
    serve(stored());
    await expect(
      loadTspScenario("Ab-_1234", 2, "0".repeat(64)),
    ).rejects.toMatchObject({ problem: "hash" });
  });

  it("refuses what isn't a scenario", async () => {
    serve("{}");
    await expect(loadTspScenario("Ab-_1234", 2)).rejects.toMatchObject({
      problem: "malformed",
    });
    expect(engines.open).toBe(0);
  });

  it("says why there was nothing to download", async () => {
    for (const [status, problem] of [
      [404, "not_found"],
      [410, "not_found"],
      [502, "request_failed"],
    ] as const) {
      serve("{}", status);
      const e = await loadTspScenario("Ab-_1234", 2).catch((e) => e);
      expect(e).toBeInstanceOf(ScenarioDownloadError);
      expect(e.problem).toBe(problem);
    }
  });
});
