import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  publishedScenarioName,
  rememberScenarioName,
  scenarioThumbnailUrl,
} from "../../../src/client/scenario/ScenarioName";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("ScenarioName", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("names a scenario from our gallery's list, asked again a while after a failure", async () => {
    vi.useFakeTimers();
    const onLoaded = vi.fn();
    fetchMock.mockResolvedValueOnce(json({}, 503));
    expect(publishedScenarioName("Retry123", onLoaded)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(publishedScenarioName("Retry123", onLoaded)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/tsp/scenarios");

    await vi.advanceTimersByTimeAsync(30_000);
    fetchMock.mockResolvedValueOnce(
      json({ items: [{ id: "Retry123", name: "Islands" }] }),
    );
    expect(publishedScenarioName("Retry123", onLoaded)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(publishedScenarioName("Retry123", onLoaded)).toBe("Islands");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the name of a scenario played here, listed or not", () => {
    rememberScenarioName("Priv1234", "Secret war");
    expect(publishedScenarioName("Priv1234", vi.fn())).toBe("Secret war");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the thumbnail's URL", () => {
    expect(scenarioThumbnailUrl("Scen1234", 3)).toBe(
      "/api/tsp/scenarios/Scen1234/3/thumb",
    );
  });
});
