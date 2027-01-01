// Which replays a new build of the game still plays (teamstats/engine.cjs).
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const { engineOf, sameEngine } = createRequire(import.meta.url)(
  "../../teamstats/engine.cjs",
);
const commit = (c: string) => c.repeat(40);

let dir = "";
beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "engine-"))));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("replays after an update of the game", () => {
  it("stay as long as the engine is the same", () => {
    const start = (build: string, engine: string) =>
      sameEngine({ dir, build: commit(build), engine });
    start("a", "one");
    const b = start("b", "one");
    expect(b(commit("a"))).toBe(true);
    expect(b(commit("b"))).toBe(true);
    expect(b(commit("9"))).toBe(false);
    for (const odd of [undefined, "", "constructor", "DEV2"])
      expect(b(odd)).toBe(false);

    const c = start("c", "two");
    expect(c(commit("a"))).toBe(false);
    expect(c(commit("c"))).toBe(true);
    // back to the old engine, for instance after a rollback
    expect(start("d", "one")(commit("a"))).toBe(true);
  });

  it("knows the matches from before this list, and the engines that play alike", () => {
    const of213 = "6e24cf6139b1650501b869c0316a8a41028a8bad";
    const of214 = "468f42a6574161f33c59a2b0123fd28c498c492c";
    const plays = (engine: string) => {
      const is = sameEngine({ dir, build: commit("a"), engine });
      return [is(of213), is(of214)];
    };
    expect(plays("0dd9392eb057cf85590816daba62079143ee5759")).toEqual([
      true,
      true,
    ]);
    // never the other way round without a check
    expect(plays("a5966e69c537641407d3cf8b79aeea4a7508deef")).toEqual([
      true,
      false,
    ]);
    expect(plays("newer")).toEqual([false, false]);
  });

  it("sees every change in the engine, and nothing else", () => {
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    for (const p of ["engine", "engine-api", "engine-lib", "zbin"])
      write(`packages/${p}/src/a/x.ts`, p);
    write("resources/QuickChat.json", "{}");
    write("resources/tribeNameThemes.json", "{}");
    const first = engineOf(dir);
    write("src/client/Main.ts", "changed");
    expect(engineOf(dir)).toBe(first);
    write("packages/engine/src/a/x.ts", "changed");
    const second = engineOf(dir);
    expect(second).not.toBe(first);
    write("packages/engine-lib/src/new.ts", "");
    expect(engineOf(dir)).not.toBe(second);
    expect(engineOf()).toMatch(/^[0-9a-f]{40}$/);
  });
});
