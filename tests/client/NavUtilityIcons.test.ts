import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/client/DesktopShell", () => ({
  desktopQuit: () => null,
  requestDesktopQuit: vi.fn(),
}));
vi.mock("../../src/client/components/NavNotificationsController", () => ({
  NavNotificationsController: class {
    onHelpClick = vi.fn();
    showHelpDot = () => false;
  },
}));

import "../../src/client/components/NavUtilityIcons";

type Mountable = HTMLElement & { updateComplete: Promise<unknown> };

describe("nav utility icons", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  // TeamStats.Pro: the bell only led to OpenFront's release notes.
  it("shows settings but no notifications bell", async () => {
    const element = document.createElement("nav-utility-icons") as Mountable;
    document.body.appendChild(element);
    await element.updateComplete;

    expect(element.querySelector('[data-page="page-settings"]')).not.toBeNull();
    expect(element.querySelector("[data-notifications-trigger]")).toBeNull();
    expect(element.querySelectorAll("button")).toHaveLength(2);
  });
});
