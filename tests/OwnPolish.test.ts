// TeamStats.Pro: our own Polish (resources/lang/teamstats/pl.json).
import {
  parse,
  TYPE,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";
import { describe, expect, it } from "vitest";
import en from "../resources/lang/en.json";
import pl from "../resources/lang/teamstats/pl.json";

type Tree = { [key: string]: string | Tree };

function flat(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]): [string, string][] =>
    typeof v === "string" ? [[prefix + k, v]] : flat(v, `${prefix}${k}.`),
  );
}

function values(
  parts: MessageFormatElement[],
  out = new Set<string>(),
): Set<string> {
  for (const p of parts) {
    if (p.type === TYPE.literal || p.type === TYPE.pound) continue;
    out.add(p.value);
    if (p.type === TYPE.plural || p.type === TYPE.select)
      for (const o of Object.values(p.options)) values(o.value, out);
  }
  return out;
}

const english = new Map(flat(en as Tree));
const polish = flat(pl as Tree);

describe("our Polish texts", () => {
  it("only has texts that exist in English", () => {
    expect(polish.map(([k]) => k).filter((k) => !english.has(k))).toEqual([]);
  });

  it("uses the same values as the English text and can be formatted", () => {
    const wrong = polish.filter(([k, text]) => {
      const mine = [...values(parse(text))].sort().join();
      return mine !== [...values(parse(english.get(k)!))].sort().join();
    });
    expect(wrong).toEqual([]);
  });

  it("has every text of our own screens", () => {
    const have = new Set(polish.map(([k]) => k));
    const missing = [...english.keys()].filter(
      (k) => /^(tsp_\w+|zilka\w*)\./.test(k) && !have.has(k),
    );
    expect(missing).toEqual([]);
  });

  it("names OpenFront only in the legal notes", () => {
    const named = polish.filter(([, t]) => /openfront/i.test(t));
    expect(named.map(([k]) => k).sort()).toEqual([
      "main.streamer_note",
      "main.unofficial_note",
      "tsp_home.unofficial",
    ]);
  });
});

describe("pickLanguage", () => {
  it("takes the player's choice, then the browser, then English", async () => {
    const { pickLanguage } = await import("../src/client/LanguageChoice");
    expect(pickLanguage(null, "pl-PL")).toBe("pl");
    expect(pickLanguage("en", "pl-PL")).toBe("en");
    expect(pickLanguage("pl", "en-US")).toBe("pl");
    expect(pickLanguage(null, "de")).toBe("en");
    expect(pickLanguage("de", "pl")).toBe("pl");
  });
});
