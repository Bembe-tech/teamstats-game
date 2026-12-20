// @vitest-environment jsdom
import fs from "fs";
import { describe, expect, it } from "vitest";
import { templateShot } from "../../src/client/components/TspGraphics";
import { BUILTIN_PRESETS } from "../../src/client/GraphicsPresets";

describe("home page template screenshots", () => {
  it("every built-in template has its screenshot and thumbnail", () => {
    for (const preset of BUILTIN_PRESETS)
      for (const size of ["", "-small"] as const)
        expect(
          fs.existsSync(`resources/${templateShot(preset.overrides, size)}`),
          `${preset.nameKey}${size}`,
        ).toBe(true);
  });

  it("a look tuned by hand has none", () => {
    expect(templateShot({ lighting: { ambient: 0.5 } })).toBeNull();
  });
});
