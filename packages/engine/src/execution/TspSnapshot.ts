import type { ExecRecord } from "../snapshot/SnapshotContext";

/**
 * TeamStats.Pro modes keep their state in their own executions, which the
 * snapshot format (saved games, scenarios) does not know. A save of a game in
 * one of these modes is refused instead of restoring a broken game.
 */
export function tspSnapshotUnsupported(execution: object): ExecRecord {
  throw new Error(
    `${execution.constructor.name}: saving a game is not supported in TeamStats.Pro modes`,
  );
}
