import { describe, expect, it } from "vitest";
import { mergeSettings } from "../../src/client/TspSettingsMerge";

describe("mergeSettings", () => {
  const base = { "settings.a": "1", "settings.b": "1", "settings.c": "1" };

  it("takes the account's settings on the first login in a browser", () => {
    expect(mergeSettings(null, { "settings.a": "9" }, base)).toEqual(base);
  });

  it("keeps a change from here that was not saved in time", () => {
    const local = { ...base, "settings.a": "here" };
    expect(mergeSettings(base, local, base)["settings.a"]).toBe("here");
  });

  it("keeps the changes of both devices", () => {
    const local = { ...base, "settings.a": "here", "settings.new": "x" };
    const account = { ...base, "settings.b": "there" };
    expect(mergeSettings(base, local, account)).toEqual({
      "settings.a": "here",
      "settings.b": "there",
      "settings.c": "1",
      "settings.new": "x",
    });
  });

  it("does not bring back what was removed on either side", () => {
    const { "settings.a": _a, ...local } = base;
    const { "settings.b": _b, ...account } = base;
    expect(mergeSettings(base, local, account)).toEqual({ "settings.c": "1" });
  });
});
