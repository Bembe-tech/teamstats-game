/**
 * TeamStats.Pro: a scenario of the teamstats.pro Scenario Gallery, made
 * playable by this client. The gallery has the document (ScenarioDocument),
 * and playing needs map files and a snapshot, which belong to one build of
 * the engine. The engine is deterministic, so every client builds the same
 * ones from the same document: nothing has to be uploaded, stored or trusted,
 * and a replay only needs the document, which the game's front keeps.
 *
 * The bundle's `hash` is the SHA-256 of the document's JSON, not of the
 * bundle: a lobby names it, so all its players start from the same document.
 */

import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import { ClientEnv } from "../ClientEnv";
import { tspScenarioUrl } from "../TspScenariosClient";
import { type ScenarioBundle, ScenarioBundleError } from "./ScenarioBundle";
import {
  type ScenarioDocument,
  ScenarioDocumentSchema,
} from "./ScenarioDocument";
import { rememberScenarioName } from "./ScenarioName";
import { readCapped, type ScenarioApiError } from "./ScenariosApi";

/**
 * The largest document a client loads. A 25M-tile map is 33 MB of base64.
 * The front refuses to keep a larger one (teamstats/front.cjs).
 */
export const MAX_DOCUMENT_JSON_BYTES = 64 * 1024 * 1024;

/** The document couldn't be downloaded. */
export class ScenarioDownloadError extends Error {
  constructor(readonly problem: ScenarioApiError) {
    super(`the scenario's download failed: ${problem}`);
  }
}

/**
 * Downloads a version's document and builds it. Throws a
 * ScenarioDownloadError, or a ScenarioBundleError if it is too large, isn't
 * the one `expectedHash` names, or isn't a scenario this build can play.
 */
export async function loadTspScenario(
  id: string,
  version: number,
  expectedHash?: string,
): Promise<ScenarioBundle> {
  let json: Uint8Array | "too_large";
  try {
    const res = await fetch(tspScenarioUrl(id, version, "scenario.json"));
    if (!res.ok) {
      throw new ScenarioDownloadError(
        res.status === 404 || res.status === 410
          ? "not_found"
          : "request_failed",
      );
    }
    json = await readCapped(res, MAX_DOCUMENT_JSON_BYTES);
  } catch (e) {
    if (e instanceof ScenarioDownloadError) throw e;
    console.warn(`scenario ${id} v${version}: download failed`, e);
    throw new ScenarioDownloadError("request_failed");
  }
  if (json === "too_large") {
    throw new ScenarioBundleError("too_large", "the document is too large");
  }
  const hash = await sha256(json);
  if (expectedHash !== undefined && hash !== expectedHash) {
    throw new ScenarioBundleError(
      "hash",
      "the document is not the one asked for",
    );
  }
  let doc: ScenarioDocument;
  try {
    doc = ScenarioDocumentSchema.parse(
      JSON.parse(new TextDecoder().decode(json)),
    );
  } catch (e) {
    throw new ScenarioBundleError("malformed", `not a scenario: ${String(e)}`);
  }
  rememberScenarioName(id, doc.meta.name);
  return buildTspScenario(doc, { id, version, hash });
}

/** Runs the document through the engine (ScenarioExport). */
async function buildTspScenario(
  doc: ScenarioDocument,
  { id, version, hash }: { id: string; version: number; hash: string },
): Promise<ScenarioBundle> {
  // Not static imports: the lobby modals use this, and the worker client
  // belongs to the game client's chunk.
  const [{ WorkerClient }, { editorStartInfo, startEditorEngine }, exporting] =
    await Promise.all([
      import("../WorkerClient"),
      import("./EditorEngine"),
      import("./ScenarioExport"),
    ]);
  let worker: InstanceType<typeof WorkerClient> | null = null;
  const sent: Promise<MapFiles | undefined>[] = [];
  try {
    // Only the terrain: the export's own engine replays the rest.
    await startEditorEngine(
      {
        ...doc,
        nations: [],
        owners: new Uint16Array(doc.owners.length),
        structures: [],
        warships: [],
        alliances: [],
      },
      async (files) => {
        worker = new WorkerClient(
          editorStartInfo(),
          undefined,
          undefined,
          files,
        );
        await worker.initialize();
        const engine = worker;
        return (command) => void sent.push(engine.editorCommand(command));
      },
    );
    const { header, files, snapshot, thumbnail } =
      await exporting.buildScenario(
        doc,
        async (command) => {
          const answer = worker!.editorCommand(command);
          const files = await Promise.all([answer, ...sent]).then((a) => a[0]);
          // Before the second engine starts, so only one is in memory.
          worker!.cleanup();
          worker = null;
          return files;
        },
        {
          scenario: { id, version },
          gitCommit: ClientEnv.gitCommit(),
          renderThumbnail: renderAnyThumbnail,
        },
      );
    return {
      header: { ...header, format: 1, kinds: ["scenario"], hash },
      files,
      snapshot: snapshot!,
      thumbnail,
    };
  } catch (e) {
    console.warn(`scenario ${id} v${version} doesn't build`, e);
    throw new ScenarioBundleError("malformed", String(e));
  } finally {
    // The sends of an engine that failed reject too.
    for (const s of sent) s.catch(() => {});
    (worker as InstanceType<typeof WorkerClient> | null)?.cleanup();
  }
}

/**
 * The thumbnail stays in this browser, so one that can't encode webp
 * (Safari) isn't a reason not to play.
 */
async function renderAnyThumbnail(files: MapFiles): Promise<Uint8Array> {
  const { renderScenarioThumbnail } = await import("./ScenarioExport");
  return renderScenarioThumbnail(files).catch(() => new Uint8Array(0));
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
