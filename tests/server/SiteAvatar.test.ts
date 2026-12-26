import { describe, expect, it } from "vitest";
import { siteAvatar } from "../../src/server/SiteLink";

describe("the avatar shown in the lobby", () => {
  it.each([
    "https://cdn.discordapp.com/embed/avatars/0.png",
    // how teamstats.pro gives avatars since 2026-12-26
    "https://teamstats.pro/avatar/uAbCdEfGhIjKlMnOpQrSt/AbCd_123?size=64",
  ])("takes %s", (url) => expect(siteAvatar(url)).toBe(url));

  it.each([
    "https://evil.example/avatar/x12345",
    "https://teamstats.pro.evil.example/avatar/x12345",
    "https://teamstats.pro/logout?all=1",
    'https://teamstats.pro/avatar/x"onerror=1',
  ])("refuses %s", (url) => expect(siteAvatar(url)).toBeNull());
});
