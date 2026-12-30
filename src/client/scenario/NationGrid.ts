import { assetUrl } from "@openfront/shared/AssetUrls";
import { html, nothing, type TemplateResult } from "lit";
import { getTranslatedPlayerTeamLabel, translateText } from "../Utils";
import type { PlayableNation } from "./ScenarioPicker";

/**
 * A scenario's playable nations as buttons: the Solo picker's, and a lobby's,
 * where `takenBy` has the player on each nation somebody picked. Without
 * `onPick` they only show.
 */
export function renderNationGrid(
  nations: readonly PlayableNation[],
  options: {
    selected: string | null;
    takenBy?: ReadonlyMap<string, string>;
    onPick?: (nationID: string) => void;
  },
): TemplateResult {
  const { selected, takenBy, onPick } = options;
  return html`<div
    class="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-80 overflow-y-auto custom-scrollbar"
  >
    ${nations.map((n) => {
      const mine = selected === n.id;
      const player = mine ? undefined : takenBy?.get(n.id);
      return html`<button
        type="button"
        class="flex items-center gap-2 px-3 py-2 rounded-lg border text-sm text-white text-left transition-colors ${
          mine
            ? "bg-blue-600/40 border-blue-400"
            : player !== undefined
              ? "bg-white/5 border-white/5 opacity-60 cursor-not-allowed"
              : onPick === undefined
                ? "bg-white/5 border-white/10 cursor-default"
                : "bg-white/5 border-white/10 hover:bg-white/10"
        }"
        aria-pressed=${mine}
        ?disabled=${player !== undefined || onPick === undefined}
        data-nation-id=${n.id}
        @click=${() => onPick?.(n.id)}
      >
        ${
          n.flag === null
            ? nothing
            : html`<img
                class="w-6 h-4 shrink-0 object-cover rounded-sm"
                src=${assetUrl(`flags/${n.flag}.svg`)}
                alt=""
              />`
        }
        <span class="min-w-0 flex-1">
          <span class="block truncate">${n.name}</span>
          ${
            mine && takenBy !== undefined
              ? html`<span class="block truncate text-xs text-blue-200"
                  >${translateText("scenario_picker.you")}</span
                >`
              : player !== undefined
                ? html`<span class="block truncate text-xs text-white/70"
                    >${player}</span
                  >`
                : nothing
          }
        </span>
        ${
          n.team === null
            ? nothing
            : html`<span class="shrink-0 text-xs text-white/60">
                ${getTranslatedPlayerTeamLabel(n.team)}
              </span>`
        }
      </button>`;
    })}
  </div>`;
}
