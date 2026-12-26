import type { GameMapType } from "@openfront/engine-api/game/GameTypes";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, expect, it, vi } from "vitest";
import { readMapFile } from "../../src/server/MapFiles";

afterEach(() => vi.unstubAllEnvs());

it("reads a gallery map from the front's folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tsp-maps-"));
  fs.mkdirSync(path.join(dir, "abcd1234.7"));
  fs.writeFileSync(path.join(dir, "abcd1234.7", "map.bin"), "land");
  vi.stubEnv("TSP_MAPS_DIR", dir);
  const buf = await readMapFile("tsp:abcd1234:7" as GameMapType, "map.bin");
  expect(buf.toString()).toBe("land");
  fs.rmSync(dir, { recursive: true });
});
