// @vitest-environment jsdom
import type { UserMeResponse } from "@openfront/shared/ApiSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_USERNAME_LENGTH } from "../src/client/validations/username";

// The identity bar pulls in the whole client bootstrap (auth, Steam,
// CrazyGames, the clan API). Stub the boundaries so the test exercises the
// component's own behaviour — tag selection, verified-name swapping — rather
// than the network.
const fetchCosmetics = vi.fn(async () => null);
vi.mock("../src/client/Cosmetics", () => ({
  fetchCosmetics: () => fetchCosmetics(),
}));
const getUserMe = vi.fn(async (): Promise<UserMeResponse | false> => false);
const invalidateUserMe = vi.fn();
vi.mock("../src/client/Api", () => ({
  getUserMe: () => getUserMe(),
  invalidateUserMe: () => invalidateUserMe(),
}));
const checkClanTagOwnership = vi.fn(
  async (
    tag: string,
  ): Promise<{ tag: string | null; error: string | null }> => ({
    tag,
    error: null,
  }),
);
vi.mock("../src/client/ClanApi", () => ({
  checkClanTagOwnership: (tag: string) => checkClanTagOwnership(tag),
}));
vi.mock("../src/client/CrazyGamesSDK", () => ({
  crazyGamesSDK: {
    isOnCrazyGames: () => false,
    getUsername: async () => null,
    addAuthListener: () => {},
  },
}));
vi.mock("../src/client/SteamSDK", () => ({
  steamSDK: { isOnSteam: () => false, getUser: async () => null },
}));
const { showInGameAlert, showInGameConfirm } = vi.hoisted(() => ({
  showInGameAlert: vi.fn(async (_message: string) => Promise.resolve(true)),
  showInGameConfirm: vi.fn(async (_message: string, _options?: unknown) =>
    Promise.resolve(false),
  ),
}));
vi.mock("../src/client/InGameModal", () => ({
  showInGameConfirm: (message: string, options?: unknown) =>
    showInGameConfirm(message, options),
  showInGameAlert: (message: string) => showInGameAlert(message),
}));
// Partial: only translateText is stubbed (echoing keys so assertions read as
// i18n keys). The rest of Utils stays real, so an unrelated import added to
// this graph later doesn't fail on a missing export.
vi.mock("../src/client/Utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/client/Utils")>()),
  // Interpolations are echoed after the key so assertions can read both.
  translateText: (key: string, vars?: Record<string, unknown>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

// Side-effect import registers <username-input>; vi.mock is hoisted above it.
import { gamePortal } from "../src/client/GamePortal";
import "../src/client/UsernameInput";
import { STEAM_GRANT_NOTICE_KEY } from "../src/client/SteamGrantNotices";
import type { UsernameInput as UsernameInputEl } from "../src/client/UsernameInput";
import { UserSettings } from "../src/client/UserSettings";

function premiumUser(
  clans: { tag: string; name: string }[] = [],
): UserMeResponse {
  return {
    player: {
      username: "RyanTheGreat",
      usernameBase: "RyanTheGreat",
      usernameStatus: "premium",
      clans: clans.map((c) => ({
        ...c,
        role: "member" as const,
        joinedAt: "2024-01-01T00:00:00.000Z",
        memberCount: 3,
      })),
    },
  } as unknown as UserMeResponse;
}

function heldNameUser(): UserMeResponse {
  return {
    player: {
      username: "RyanTheGreat.2222",
      usernameBase: "RyanTheGreat",
      usernameStatus: "premium",
      clans: [],
    },
  } as unknown as UserMeResponse;
}

async function mount(): Promise<UsernameInputEl> {
  const el = document.createElement("username-input") as UsernameInputEl;
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

async function signIn(el: UsernameInputEl, user: UserMeResponse) {
  document.dispatchEvent(new CustomEvent("userMeResponse", { detail: user }));
  await el.updateComplete;
}

const q = <T extends HTMLElement>(el: UsernameInputEl, sel: string) =>
  el.querySelector<T>(sel);

const TOGGLE = "#verified-name-toggle";
const DICE = "#random-name-toggle";
const CHANGE = 'button[aria-label="username.verified_use_custom"]';

beforeEach(() => {
  localStorage.clear();
  const statics = UserSettings as unknown as {
    cache: Map<string, string | null>;
    playerId: string | null;
  };
  statics.cache.clear();
  statics.playerId = null;
  document.body.innerHTML = "";
  fetchCosmetics.mockReset();
  fetchCosmetics.mockResolvedValue(null);
  getUserMe.mockReset();
  getUserMe.mockResolvedValue(false);
  invalidateUserMe.mockReset();
  checkClanTagOwnership.mockReset();
  checkClanTagOwnership.mockImplementation(async (tag: string) => ({
    tag,
    error: null,
  }));
  showInGameAlert.mockClear();
  showInGameConfirm.mockClear();
  showInGameConfirm.mockResolvedValue(false);
});

// Lets a handler's `await getUserMe()` continuation run before asserting.
const settle = () => new Promise((r) => setTimeout(r, 0));

// TeamStats.Pro (2026-12-18): the random-name (mask) button is removed.
describe.skip("UsernameInput random name toggle", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["tribe", "anon"] as const)(
    "toggles on a %s name while preserving custom username and clan tag",
    async (style) => {
      new UserSettings().setRandomNameStyle(style);
      localStorage.setItem("username", "MyName");
      localStorage.setItem("clanTag", "TAG");
      const el = await mount();
      const button = q<HTMLButtonElement>(el, DICE)!;
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(button.querySelector('[aria-hidden="true"] svg')).not.toBeNull();

      button.click();
      await el.updateComplete;
      expect(
        el.querySelector('input[type="text"]:not(#clan-tag-manual):not(#clan-tag-input)'),
      ).toBeNull();
      const chip = q<HTMLElement>(el, "#anonymized-name-chip")!;
      expect(chip).not.toBeNull();
      const name = chip.textContent!.trim();
      expect(name).not.toBe("MyName");
      expect(name.startsWith("Anon")).toBe(style === "anon");
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(new UserSettings().anonymizeToggle()).toBe(true);
      expect(localStorage.getItem("username")).toBe("MyName");
      expect(el.getClanTag()).toBe("TAG");
      expect(el.resolvedName().name).toBe(name);
      expect(fetchCosmetics).toHaveBeenCalled();

      // Turning off restores the saved custom name in an editable input.
      button.click();
      await el.updateComplete;
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(new UserSettings().anonymizeToggle()).toBe(false);
      expect(q(el, "#anonymized-name-chip")).toBeNull();
      expect(el.resolvedName().name).toBe("MyName");
      expect(q<HTMLInputElement>(el, 'input[type="text"]:not(#clan-tag-input)')!.value).toBe(
        "MyName",
      );
    },
  );

  it("rerolls a fresh name on each join when anonymize toggle is active", async () => {
    new UserSettings().setRandomNameStyle("anon");
    localStorage.setItem("username", "MyName");
    const el = await mount();
    q<HTMLButtonElement>(el, DICE)!.click();
    await el.updateComplete;
    const first = el.resolvedName().name;
    const second = el.rerollIfAnonymized().name;
    const third = el.rerollIfAnonymized().name;
    expect(second).not.toBe(first);
    expect(third).not.toBe(second);
    expect(localStorage.getItem("username")).toBe("MyName");
  });

  it("stays clickable during verified play and switches straight to anonymize mode", async () => {
    localStorage.setItem("useVerifiedName", "true");
    localStorage.setItem("username", "MyName");
    const el = await mount();
    await signIn(el, premiumUser());
    expect(el.resolvedName().verified).toBe(true);
    expect(q(el, DICE)).not.toBeNull();

    q<HTMLButtonElement>(el, DICE)!.click();
    await el.updateComplete;
    expect(el.resolvedName().verified).toBe(false);
    expect(localStorage.getItem("useVerifiedName")).toBe("true");
    expect(new UserSettings().anonymizeToggle()).toBe(true);
    expect(el.resolvedName().name).not.toBe("RyanTheGreat");
  });

  it("reloads the last valid localStorage name on disable even if the input was cleared before enabling", async () => {
    localStorage.setItem("username", "SavedName");
    const el = await mount();
    const input = q<HTMLInputElement>(el, 'input[type="text"]:not(#clan-tag-input)')!;
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    expect(el.canPlay()).toBe(false);

    q<HTMLButtonElement>(el, DICE)!.click();
    await el.updateComplete;
    expect(el.canPlay()).toBe(true);
    expect(
      el.querySelector('input[type="text"]:not(#clan-tag-manual):not(#clan-tag-input)'),
    ).toBeNull();

    q<HTMLButtonElement>(el, DICE)!.click();
    await el.updateComplete;
    expect(el.canPlay()).toBe(true);
    expect(el.resolvedName().name).toBe("SavedName");
    expect(q<HTMLInputElement>(el, 'input[type="text"]:not(#clan-tag-input)')!.value).toBe(
      "SavedName",
    );
  });

  it("restores saved custom name when switching from anonymize to verified and then back to custom", async () => {
    localStorage.setItem("useVerifiedName", "false");
    localStorage.setItem("username", "SavedName");
    const el = await mount();
    await signIn(el, premiumUser());

    const input = q<HTMLInputElement>(el, 'input[type="text"]:not(#clan-tag-input)')!;
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    expect(el.canPlay()).toBe(false);

    q<HTMLButtonElement>(el, DICE)!.click();
    await el.updateComplete;
    expect(new UserSettings().anonymizeToggle()).toBe(true);

    q<HTMLButtonElement>(el, TOGGLE)!.click();
    await el.updateComplete;
    expect(new UserSettings().anonymizeToggle()).toBe(false);
    expect(el.isVerified()).toBe(true);
    expect(el.resolvedName().name).toBe("RyanTheGreat");

    q<HTMLButtonElement>(el, CHANGE)!.click();
    await el.updateComplete;
    expect(el.isVerified()).toBe(false);
    expect(el.canPlay()).toBe(true);
    expect(el.resolvedName().name).toBe("SavedName");
    expect(q<HTMLInputElement>(el, 'input[type="text"]:not(#clan-tag-input)')!.value).toBe(
      "SavedName",
    );
  });

  it("updates the displayed anonymized name immediately when randomNameStyle changes", async () => {
    const settings = new UserSettings();
    settings.setRandomNameStyle("anon");
    const el = await mount();
    q<HTMLButtonElement>(el, DICE)!.click();
    await el.updateComplete;
    expect(q(el, "#anonymized-name-chip")!.textContent!.trim()).toMatch(
      /^Anon/,
    );

    settings.setRandomNameStyle("tribe");
    await el.updateComplete;
    expect(q(el, "#anonymized-name-chip")!.textContent!.trim()).not.toMatch(
      /^Anon/,
    );

    settings.setRandomNameStyle("anon");
    await el.updateComplete;
    expect(q(el, "#anonymized-name-chip")!.textContent!.trim()).toMatch(
      /^Anon/,
    );
  });

  it.each(["true", null])(
    "preserves anonymize choice when account details arrive with preference %s",
    async (preference) => {
      if (preference !== null)
        localStorage.setItem("useVerifiedName", preference);
      let resolveAccount!: (user: UserMeResponse) => void;
      getUserMe.mockReturnValue(
        new Promise((resolve) => {
          resolveAccount = resolve;
        }),
      );
      const el = await mount();
      q<HTMLButtonElement>(el, DICE)!.click();
      const chosenName = el.getUsername();
      expect(localStorage.getItem("useVerifiedName")).toBe(preference);

      resolveAccount(premiumUser());
      await settle();
      await el.updateComplete;
      expect(el.isVerified()).toBe(false);
      expect(el.getUsername()).toBe(chosenName);
    },
  );

  it.each(["dice", "typing", "restored", "unchanged"])(
    "handles a delayed portal name after %s",
    async (action) => {
      vi.spyOn(gamePortal, "isOnGamePortal").mockReturnValue(true);
      let resolvePortal!: (name: string) => void;
      vi.spyOn(gamePortal, "getUsername").mockReturnValue(
        new Promise((resolve) => {
          resolvePortal = resolve;
        }),
      );
      const el = await mount();
      if (action === "dice") {
        q<HTMLButtonElement>(el, DICE)!.click();
      } else if (action === "typing" || action === "restored") {
        const input = q<HTMLInputElement>(el, 'input[type="text"]:not(#clan-tag-input)')!;
        const originalName = input.value;
        input.value = "MyChosenName";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        if (action === "restored") {
          input.value = originalName;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
      const chosenName = el.getUsername();
      resolvePortal("PortalPlayer");
      await settle();
      await el.updateComplete;
      expect(el.getUsername()).toBe(
        action === "unchanged" ? "PortalPlayer" : chosenName,
      );
      expect(localStorage.getItem("username")).toBeNull();
    },
  );
});

describe("UsernameInput clan tag picker", () => {
  it("shows the tag placeholder and no menu until opened", async () => {
    const el = await mount();
    const input = q<HTMLInputElement>(el, "#clan-tag-input");
    expect(input).not.toBeNull();
    expect(input?.placeholder).toBe("username.tag");
    expect(q(el, "#clan-tag-menu")).toBeNull();
    expect(q(el, "#clan-tag-button")).toBeNull();
  });

  it("takes a typed tag, uppercased", async () => {
    const el = await mount();
    const input = q<HTMLInputElement>(el, "#clan-tag-input")!;
    input.value = "abc";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await el.updateComplete;
    expect(el.getClanTag()).toBe("ABC");
  });

  it("keeps an empty field as no tag", async () => {
    const el = await mount();
    expect(el.getClanTag()).toBeNull();
  });

  it("still clears account state on an explicit sign-out", async () => {
    localStorage.setItem("useVerifiedName", "true");
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, premiumUser());
    expect(el.isVerified()).toBe(true);

    // Distinct from a failed refresh: this one is authoritative.
    document.dispatchEvent(
      new CustomEvent("userMeResponse", { detail: false }),
    );
    await el.updateComplete;

    expect(el.isVerified()).toBe(false);
    expect(el.getUsername()).toBe("MyCoolName");
  });
});

describe("UsernameInput name length", () => {
  it("trims a stored name that predates the cap instead of blocking play", async () => {
    const long = "a".repeat(MAX_USERNAME_LENGTH + 7);
    localStorage.setItem("username", long);

    const el = await mount();

    expect(el.getUsername()).toBe("a".repeat(MAX_USERNAME_LENGTH));
    expect(el.canPlay()).toBe(true);
  });

  it("caps what can be typed into the field", async () => {
    const el = await mount();
    expect(
      q<HTMLInputElement>(el, 'input[aria-label="username.enter_username"]')!
        .maxLength,
    ).toBe(MAX_USERNAME_LENGTH);
  });
});

describe("UsernameInput verified name", () => {
  // An eligible subscriber who has expressed no preference plays under the
  // name they paid for. The preference used to be read as `=== "true"`, which
  // collapsed "never asked" into "declined" — so every fresh profile, which is
  // every Steam install, silently opted out of the headline perk.
  it("plays verified by default when eligible and no preference is stored", async () => {
    const el = await mount();
    await signIn(el, premiumUser());

    expect(el.isVerified()).toBe(true);
    expect(el.getUsername()).toBe("RyanTheGreat");
    // Only the active trailing button exists, so neither can be tabbed to or
    // read out while it doesn't apply.
    expect(q(el, CHANGE)).not.toBeNull();
    expect(q(el, TOGGLE)).toBeNull();
  });

  // The regression this guards: before the default existed the toggle rendered
  // off and only a click wrote the preference, so an existing subscriber who
  // saw the toggle and left it alone has no key either. Defaulting them on
  // would change the name they play under, in public, with no action on their
  // part — which is the harm a privacy default is meant to avoid.
  it("stays off for an existing profile that never answered", async () => {
    // A stored username is the trace of a profile that has played here before.
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, premiumUser());

    expect(el.isVerified()).toBe(false);
    expect(el.getUsername()).toBe("MyCoolName");
    expect(q(el, TOGGLE)).not.toBeNull();
  });

  // The cohort has to be recorded, not recomputed: one boot later the new
  // profile has a stored username too, so re-deriving it would revoke the
  // default it had just granted.
  it("keeps the default across a remount, once the profile is known to be new", async () => {
    const first = await mount();
    await signIn(first, premiumUser());
    expect(first.isVerified()).toBe(true);
    // loadStoredUsername has now written a username, destroying the evidence.
    expect(localStorage.getItem("username")).not.toBeNull();

    document.body.innerHTML = "";
    const second = await mount();
    await signIn(second, premiumUser());

    expect(second.isVerified()).toBe(true);
  });

  it("decides the cohort once and does not revisit it", async () => {
    localStorage.setItem("username", "MyCoolName");
    await mount();
    expect(localStorage.getItem("verifiedNameDefaultAllowed")).toBe("false");

    // Even if the stored username is later cleared, the profile does not
    // become "new" again.
    localStorage.removeItem("username");
    document.body.innerHTML = "";
    const second = await mount();
    await signIn(second, premiumUser());

    expect(localStorage.getItem("verifiedNameDefaultAllowed")).toBe("false");
    expect(second.isVerified()).toBe(false);
  });

  // The default fills a gap; it never overrides an answer.
  it("stays off when the player has explicitly opted out", async () => {
    localStorage.setItem("useVerifiedName", "false");
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, premiumUser());

    expect(el.isVerified()).toBe(false);
    expect(el.getUsername()).toBe("MyCoolName");
    expect(q(el, TOGGLE)).not.toBeNull();
    expect(q(el, CHANGE)).toBeNull();
  });

  // Leaving the default unpersisted is what keeps a later opt-out
  // distinguishable from it.
  it("does not persist the default, and records an explicit opt-out", async () => {
    const el = await mount();
    await signIn(el, premiumUser());
    expect(localStorage.getItem("useVerifiedName")).toBeNull();

    q(el, CHANGE)!.click();
    await el.updateComplete;

    expect(localStorage.getItem("useVerifiedName")).toBe("false");
    expect(el.isVerified()).toBe(false);
  });

  it("renders the free-text field and an off-state toggle when ineligible", async () => {
    const el = await mount();
    await signIn(el, {
      player: { username: null, usernameBase: null, usernameStatus: "none" },
    } as unknown as UserMeResponse);

    expect(el.isVerified()).toBe(false);
    expect(q(el, TOGGLE)).not.toBeNull();
    expect(q(el, CHANGE)).toBeNull();
  });

  it("swaps the input for a labelled chip when playing verified", async () => {
    localStorage.setItem("useVerifiedName", "true");
    const el = await mount();
    await signIn(el, premiumUser());

    expect(el.isVerified()).toBe(true);
    expect(el.getUsername()).toBe("RyanTheGreat");
    // The name is no longer an editable field — it reads as an identity chip.
    expect(el.querySelector('input[type="text"]:not(#clan-tag-input)')).toBe(
      null,
    );
    expect(el.textContent).toContain("RyanTheGreat");
    // The check mark alone carries the state; it is the labelled element.
    expect(
      el.querySelector('svg[aria-label="username.verified_player"]'),
    ).not.toBeNull();
    expect(q(el, CHANGE)).not.toBeNull();
    expect(q(el, TOGGLE)).toBeNull();
  });

  it("restores the stored custom name when switching back", async () => {
    // Starts opted out so the round trip begins on the free-form name; the
    // default-on case is covered above.
    localStorage.setItem("useVerifiedName", "false");
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, premiumUser());
    expect(el.getUsername()).toBe("MyCoolName");

    q(el, TOGGLE)!.click();
    await el.updateComplete;
    expect(el.isVerified()).toBe(true);
    expect(el.getUsername()).toBe("RyanTheGreat");

    q(el, 'button[aria-label="username.verified_use_custom"]')!.click();
    await el.updateComplete;
    expect(el.isVerified()).toBe(false);
    expect(el.getUsername()).toBe("MyCoolName");
  });

  it("stays on the free-text name when the account is not eligible", async () => {
    localStorage.setItem("useVerifiedName", "true");
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, {
      player: { username: null, usernameBase: null, usernameStatus: "none" },
    } as unknown as UserMeResponse);

    expect(el.isVerified()).toBe(false);
    expect(el.getUsername()).toBe("MyCoolName");
  });
});

describe("UsernameInput lapse notice", () => {
  const SOON = "2026-10-01T00:00:00.000Z";
  const GRACE = "#username-claim-grace";

  // Lapsed: no longer premium, so the name reverts — but the server still
  // reserves the bare claim until the deadline.
  function lapsedUser(overrides: Record<string, unknown> = {}): UserMeResponse {
    return {
      player: {
        username: "RyanTheGreat",
        usernameBase: "RyanTheGreat",
        usernameStatus: "claimed",
        usernameClaimExpiresAt: SOON,
        ...overrides,
      },
    } as unknown as UserMeResponse;
  }

  beforeEach(() => {
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // The whole point: the toggle used to switch itself off and the name revert
  // with nothing said. This is the only channel a Steam-only account has.
  it("announces the lapse once, naming the name and the date", async () => {
    localStorage.setItem("useVerifiedName", "true");
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, lapsedUser());

    expect(el.isVerified()).toBe(false);
    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    const message = showInGameAlert.mock.calls[0][0];
    expect(message).toContain("username.lapse_notice");
    expect(message).toContain("RyanTheGreat");
  });

  // A Steam buyer whose included month ran out never subscribed, so the
  // ordinary "your subscription ended... resubscribe" wording is the sentence
  // that convinces them the game hid one. The notice reads the grant record
  // Main wrote while the month was running, and marks the sign-off shown so
  // the boot sequencer does not say it all again next launch.
  it("uses the after-grant wording for a former Steam grant holder", async () => {
    localStorage.setItem(
      STEAM_GRANT_NOTICE_KEY,
      JSON.stringify({
        p: {
          periodEnd: "2026-08-30T00:00:00.000Z",
          tier: "warlord",
          welcomed: true,
          endedShown: false,
          seenAt: 0,
        },
      }),
    );
    const el = await mount();
    await signIn(el, lapsedUser({ publicId: "p" }));

    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    const message = showInGameAlert.mock.calls[0][0];
    expect(message).toContain("username.lapse_notice_after_grant");
    expect(message).toContain("RyanTheGreat");
    expect(
      JSON.parse(localStorage.getItem(STEAM_GRANT_NOTICE_KEY) ?? "{}").p
        .endedShown,
    ).toBe(true);
  });

  // A dated admin comp or Discord-role grant ran out. Its holder never
  // subscribed either, so no "resubscribe" — but no Steam purchase to name.
  it("uses the neutral after-grant wording for a former non-Steam grant", async () => {
    localStorage.setItem(
      STEAM_GRANT_NOTICE_KEY,
      JSON.stringify({
        p: {
          periodEnd: "2026-08-30T00:00:00.000Z",
          tier: "warlord",
          steam: false,
          welcomed: false,
          endedShown: false,
          seenAt: 0,
        },
      }),
    );
    const el = await mount();
    await signIn(el, lapsedUser({ publicId: "p" }));

    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    const message = showInGameAlert.mock.calls[0][0];
    expect(message).toContain("username.lapse_notice_after_free_access");
    expect(message).not.toContain("after_grant");
    expect(message).toContain("RyanTheGreat");
  });

  it("keeps the ordinary wording when the grant is someone else's", async () => {
    localStorage.setItem(
      STEAM_GRANT_NOTICE_KEY,
      JSON.stringify({
        other: {
          periodEnd: "2026-08-30T00:00:00.000Z",
          tier: "warlord",
          welcomed: true,
          endedShown: false,
          seenAt: 0,
        },
      }),
    );
    const el = await mount();
    await signIn(el, lapsedUser({ publicId: "p" }));

    const message = showInGameAlert.mock.calls[0][0];
    expect(message).toContain("username.lapse_notice");
    expect(message).not.toContain("after_grant");
  });

  it("does not announce it again on the next launch", async () => {
    localStorage.setItem("username", "MyCoolName");
    const first = await mount();
    await signIn(first, lapsedUser());
    expect(showInGameAlert).toHaveBeenCalledTimes(1);

    // A second launch on the same device: same reservation, nothing new.
    showInGameAlert.mockClear();
    document.body.innerHTML = "";
    const second = await mount();
    await signIn(second, lapsedUser());

    expect(showInGameAlert).not.toHaveBeenCalled();
  });

  // Resubscribe clears the record, so a later lapse speaks up again. A bare
  // "already announced" flag would stay quiet for the life of the install.
  it("announces again after a resubscribe and a second lapse", async () => {
    const el = await mount();
    await signIn(el, lapsedUser());
    expect(showInGameAlert).toHaveBeenCalledTimes(1);

    showInGameAlert.mockClear();
    await signIn(el, premiumUser());
    await signIn(el, lapsedUser());

    expect(showInGameAlert).toHaveBeenCalledTimes(1);
  });

  // Neither has a deadline attached and neither costs the player a name, so
  // neither is worth interrupting them for.
  it("stays silent for a sign-out or a TEMPORARY rename", async () => {
    localStorage.setItem("useVerifiedName", "true");
    const el = await mount();

    await signIn(el, premiumUser());
    document.dispatchEvent(
      new CustomEvent("userMeResponse", { detail: false }),
    );
    await el.updateComplete;
    expect(showInGameAlert).not.toHaveBeenCalled();

    await signIn(
      el,
      lapsedUser({
        username: "TEMPORARY7823",
        usernameBase: "TEMPORARY7823",
      }),
    );
    expect(showInGameAlert).not.toHaveBeenCalled();
  });

  // Silent when the server sends no deadline. infra#594 sets
  // usernameClaimExpiresAt, so this is not the common case any more — but a
  // lapse recorded before that shipped still has no date on it.
  it("stays silent while the server sends no deadline", async () => {
    const el = await mount();
    await signIn(el, lapsedUser({ usernameClaimExpiresAt: null }));

    expect(showInGameAlert).not.toHaveBeenCalled();
    expect(q(el, GRACE)).toBeNull();
  });

  it("keeps a standing line while the reservation lasts", async () => {
    const el = await mount();
    await signIn(el, lapsedUser());

    const line = q(el, GRACE);
    expect(line).not.toBeNull();
    expect(line!.textContent).toContain("username.claim_reserved");
    expect(line!.textContent).toContain("RyanTheGreat");
    expect(line!.className).toContain("sm:w-auto");
    expect(line!.parentElement?.className).toContain(
      "sm:max-w-[calc((100%-1rem)*2/3)]",
    );
    expect(line!.parentElement?.className).toContain(
      "lg:group-has-[.streaming-live]/strip:max-w-full",
    );
  });

  // The player dismissed the one-time notice; the standing line is what they
  // still see every launch until they act or the name is gone.
  it("still shows the line on a later launch, after the notice is spent", async () => {
    const first = await mount();
    await signIn(first, lapsedUser());
    document.body.innerHTML = "";

    const second = await mount();
    await signIn(second, lapsedUser());

    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    expect(q(second, GRACE)).not.toBeNull();
  });

  // Inverted from "drops the line once the deadline has passed". That was
  // wrong: usernameClaimExpiresAt's schema comment says a past date means "at
  // risk", not "lost" — the field stays set until the name is actually taken,
  // and resubscribing still recovers it. Going silent switched the warning off
  // at the point of highest risk and lowest cost to act. The `claimed` guard in
  // verifiedClaimGrace is what ends the notice, because a name actually taken
  // moves the player out of that status.
  it("keeps warning past the deadline, in stronger terms", async () => {
    vi.setSystemTime(new Date("2026-10-02T00:00:00.000Z"));
    const el = await mount();
    await signIn(el, lapsedUser());

    expect(q(el, GRACE)!.textContent).toContain("username.claim_at_risk");
    expect(showInGameAlert).toHaveBeenCalledTimes(1);
  });

  it("shows nothing while the subscription is still active", async () => {
    localStorage.setItem("useVerifiedName", "true");
    const el = await mount();
    await signIn(el, premiumUser());

    expect(el.isVerified()).toBe(true);
    expect(q(el, GRACE)).toBeNull();
    expect(showInGameAlert).not.toHaveBeenCalled();
  });
});

describe("UsernameInput claim grace, live behaviour", () => {
  const SOON = "2026-10-01T00:00:00.000Z";
  const GRACE = "#username-claim-grace";
  const ERROR = "#username-validation-error";

  function lapsedUser(overrides: Record<string, unknown> = {}): UserMeResponse {
    return {
      player: {
        username: "RyanTheGreat",
        usernameBase: "RyanTheGreat",
        usernameStatus: "claimed",
        usernameClaimExpiresAt: SOON,
        ...overrides,
      },
    } as unknown as UserMeResponse;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  // The grace value is only re-derived on account events, and a client sitting
  // on the main menu receives none. Without the timer the notice would keep
  // saying "reserved until {date}" after that date had passed.
  it("escalates the notice when the deadline passes while mounted", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-30T23:59:00.000Z") });
    const el = await mount();
    await signIn(el, lapsedUser());
    expect(q(el, GRACE)!.textContent).toContain("username.claim_reserved");

    await vi.advanceTimersByTimeAsync(61_000);
    await el.updateComplete;

    // Still shown, and now saying the name can be taken at any moment. Going
    // silent here would switch the warning off at the point of highest risk.
    const line = q(el, GRACE);
    expect(line).not.toBeNull();
    expect(line!.textContent).toContain("username.claim_at_risk");

    // And the interruption actually fires. Asserting only on the banner missed
    // that the timer updated it silently: the one player the timer exists for
    // — sitting on the menu across their own deadline — got no alert at all.
    expect(showInGameAlert).toHaveBeenCalledTimes(2);
    expect(showInGameAlert.mock.calls[1][0]).toContain(
      "username.lapse_notice_at_risk",
    );
  });

  // Reconnecting after the deadline passed while detached. connectedCallback
  // short-circuits the getUserMe continuation when userMe is already set, so
  // this path never reaches applyVerifiedPreference: re-arming the timer alone
  // left the stale "reserved until {past date}" wording in place. Unreachable
  // in the app today — <play-page> is hidden by class toggling, not removed —
  // but the code claims to handle it, so something should hold that.
  it("hides the reminder when closed, until it escalates", async () => {
    vi.useFakeTimers({ now: new Date("2026-09-30T23:59:00.000Z") });
    const el = await mount();
    await signIn(el, lapsedUser());

    q(el, "#username-claim-grace-close")!.click();
    await el.updateComplete;
    expect(q(el, GRACE)).toBeNull();

    // Closing "reserved until" must not also silence "can be taken now".
    await vi.advanceTimersByTimeAsync(61_000);
    await el.updateComplete;
    expect(q(el, GRACE)!.textContent).toContain("username.claim_at_risk");
  });

  // The at-risk phase lasts until someone takes the name — months, in the
  // ticket that found this — so a close that held only for the session put the
  // banner back over the homepage on every launch.
  it("keeps the at-risk reminder closed on the next launch", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    const first = await mount();
    await signIn(first, lapsedUser());
    q(first, "#username-claim-grace-close")!.click();
    await first.updateComplete;
    expect(q(first, GRACE)).toBeNull();
    first.remove();

    const second = await mount();
    await signIn(second, lapsedUser());
    expect(q(second, GRACE)).toBeNull();
  });

  // The countdown is still worth repeating each launch: it has an end, and
  // the player can still act before it.
  it("brings the 'reserved until' reminder back on the next launch", async () => {
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
    const first = await mount();
    await signIn(first, lapsedUser());
    q(first, "#username-claim-grace-close")!.click();
    await first.updateComplete;
    first.remove();

    const second = await mount();
    await signIn(second, lapsedUser());
    expect(q(second, GRACE)!.textContent).toContain("username.claim_reserved");
  });

  // The resubscribe happened on another device, so this browser never saw the
  // player eligible again: only the new lapse's own expiry can tell it apart.
  it("shows the at-risk reminder for a later lapse of the same name", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    const first = await mount();
    await signIn(first, lapsedUser());
    q(first, "#username-claim-grace-close")!.click();
    await first.updateComplete;
    first.remove();

    vi.setSystemTime(new Date("2027-04-01T00:00:00.000Z"));
    const second = await mount();
    await signIn(
      second,
      lapsedUser({ usernameClaimExpiresAt: "2027-03-01T00:00:00.000Z" }),
    );
    expect(q(second, GRACE)!.textContent).toContain("username.claim_at_risk");
  });

  // Another account on the same browser holding its name must not undo the
  // close: player A's reminder stays closed when A signs in again.
  it("keeps the at-risk close after another account signs in", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    const first = await mount();
    await signIn(first, lapsedUser());
    q(first, "#username-claim-grace-close")!.click();
    await first.updateComplete;
    first.remove();

    const second = await mount();
    await signIn(second, premiumUser());
    second.remove();

    const third = await mount();
    await signIn(third, lapsedUser());
    expect(q(third, GRACE)).toBeNull();
  });

  it("escalates on reconnect when the deadline passed while detached", async () => {
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
    const el = await mount();
    await signIn(el, lapsedUser());
    expect(q(el, GRACE)!.textContent).toContain("username.claim_reserved");
    showInGameAlert.mockClear();

    const parent = el.parentElement!;
    parent.removeChild(el);
    vi.setSystemTime(new Date("2026-10-02T00:00:00.000Z"));
    parent.appendChild(el);
    await el.updateComplete;

    expect(q(el, GRACE)!.textContent).toContain("username.claim_at_risk");
    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    expect(showInGameAlert.mock.calls[0][0]).toContain(
      "username.lapse_notice_at_risk",
    );
  });

  // usernameClaimExpiresAt's schema comment: "A past date means 'at risk', not
  // 'lost' — it stays set until the name is actually taken." The banner has to
  // follow that, not a clock.
  it("still warns after the deadline, while the name is takeable but not taken", async () => {
    vi.setSystemTime(new Date("2026-10-02T00:00:00.000Z"));
    const el = await mount();
    await signIn(el, lapsedUser());

    expect(q(el, GRACE)!.textContent).toContain("username.claim_at_risk");
    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    expect(showInGameAlert.mock.calls[0][0]).toContain(
      "username.lapse_notice_at_risk",
    );
  });

  // Crossing the deadline changes what the player has to do, so it earns one
  // more interruption — the marker is keyed on the phase, not just the name.
  it("announces again when a warned reservation lapses into at-risk", async () => {
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
    const first = await mount();
    await signIn(first, lapsedUser());
    expect(showInGameAlert).toHaveBeenCalledTimes(1);

    showInGameAlert.mockClear();
    document.body.innerHTML = "";
    vi.setSystemTime(new Date("2026-10-02T00:00:00.000Z"));
    const second = await mount();
    await signIn(second, lapsedUser());

    expect(showInGameAlert).toHaveBeenCalledTimes(1);
    expect(showInGameAlert.mock.calls[0][0]).toContain(
      "username.lapse_notice_at_risk",
    );
  });

  // The error is transient and self-inflicted; the reservation is a 30-day
  // countdown the player cannot recover. Rendering them as alternatives put
  // the time-critical one last.
  it("keeps the reservation notice visible alongside a validation error", async () => {
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
    const el = await mount();
    await signIn(el, lapsedUser());
    expect(q(el, GRACE)).not.toBeNull();

    el.validationError = "username.invalid_chars";
    await el.updateComplete;

    expect(q(el, ERROR)).not.toBeNull();
    expect(q(el, GRACE)).not.toBeNull();
  });
});

// Spec (10 Sept 2026): a subscriber whose bare name someone else holds is not
// eligible, and the button says why instead of silently doing nothing.
describe("UsernameInput held bare name", () => {
  it("does not lock the box to a suffixed account name", async () => {
    localStorage.setItem("username", "MyCoolName");
    const el = await mount();
    await signIn(el, heldNameUser());
    expect(el.isVerified()).toBe(false);
    expect(el.getUsername()).toBe("MyCoolName");
    expect(q(el, TOGGLE)).not.toBeNull();
  });

  it("explains the held name and offers the rename form", async () => {
    const el = await mount();
    await signIn(el, heldNameUser());
    expect(q(el, TOGGLE)!.getAttribute("title")).toContain(
      "username.verified_held_hint",
    );

    showInGameConfirm.mockResolvedValueOnce(true);
    q(el, TOGGLE)!.click();
    await settle();

    expect(showInGameConfirm).toHaveBeenCalledTimes(1);
    expect(showInGameConfirm.mock.calls[0][0]).toContain(
      'username.verified_held_body:{"name":"RyanTheGreat"}',
    );
    expect(window.location.hash).toBe("#modal=change-username");
    expect(el.isVerified()).toBe(false);
  });

  it("stays put when the player declines the rename", async () => {
    const el = await mount();
    await signIn(el, heldNameUser());
    window.location.hash = "";
    q(el, TOGGLE)!.click();
    await settle();
    expect(window.location.hash).toBe("");
    expect(el.isVerified()).toBe(false);
  });

  // TeamStats.Pro (2026-12-18): no random-name (mask) button to toggle.
  it.skip("restores verified name and badge after toggling Anonymous mode on and back off", async () => {
    localStorage.setItem("useVerifiedName", "true");
    const el = await mount();
    await signIn(el, premiumUser());
    expect(el.isVerified()).toBe(true);
    const verifiedName = el.getUsername();

    const maskToggle = q<HTMLButtonElement>(el, "#random-name-toggle")!;
    maskToggle.click();
    await el.updateComplete;
    expect(el.isVerified()).toBe(false);
    expect(el.resolvedName().verified).toBe(false);
    expect(localStorage.getItem("useVerifiedName")).toBe("true");

    maskToggle.click();
    await el.updateComplete;
    expect(el.isVerified()).toBe(true);
    expect(el.resolvedName()).toMatchObject({
      name: verifiedName,
      verified: true,
    });
    expect(localStorage.getItem("useVerifiedName")).toBe("true");
  });
});
