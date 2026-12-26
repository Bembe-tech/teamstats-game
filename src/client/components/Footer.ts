import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import {
  composeVersionDisplay,
  desktopVersion,
  isSteamShell,
} from "../DesktopShell";
import { currentGameVersion } from "../GameVersion";
import { openLegalWindow } from "./TspLegalWindow";

@customElement("page-footer")
export class Footer extends LitElement {
  // Per instance, not at module scope: currentGameVersion reads
  // BOOTSTRAP_CONFIG, which the server injects into the page and which is not
  // guaranteed to exist at the moment this module is first imported.
  private readonly gameVersion = currentGameVersion();

  // Starts as the game version alone and gains the shell version once the
  // bridge answers, so the line is never blank while that call is in flight.
  @state() private versionLabel = this.gameVersion;

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    // desktopVersion() resolves null off the desktop shell and on its own
    // timeout, so this can only ever leave the label as-is or extend it.
    void desktopVersion().then((shellVersion) => {
      this.versionLabel = composeVersionDisplay(this.gameVersion, shellVersion);
    });
  }

  render() {
    // Scaled to 3/4 on compact screens (styles.css), like the nav bar, from sm
    // up so phones keep their full-size footer.
    return html`
      <footer
        class="[.in-game_&]:hidden bg-zinc-900/90 backdrop-blur-md flex flex-col items-center justify-center gap-1 pt-1 pb-3 text-white/50 w-full border-t border-white/10 shrink-0 relative z-50 lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:gap-0 sm:compact:[zoom:0.75]"
      >
        <!-- Icons and legal links stay centred on the bar; on desktop they
             share it with the Steam promo, which gets its own grid column so
             the two can never overlap however wide a translation runs. -->
        <div
          class="flex w-full flex-col items-center gap-1 lg:col-start-2 lg:w-auto"
        >
          <!-- Steam build only. The nav bar shows the game version alone so it
               reads the same across web and Steam; the full string, shell
               version included, lives down here where a player can quote it
               in a bug report. -->
          ${
            isSteamShell()
              ? html`<div
                  class="footer-version text-xs mt-1 lg:mt-2 text-center px-4"
                >
                  ${this.versionLabel}
                </div>`
              : nothing
          }
          <!-- TeamStats.Pro: own legal pages, unofficial notice (OpenFront, 2026-12-18)
               and the AGPL credit + source links. -->
          <div
            class="text-xs mt-1 lg:mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4"
          >
            <a
              href="/terms-of-service.html"
              @click=${openLegalWindow}
              target="_blank"
              class="hover:text-white transition-colors"
              data-i18n="tsp_home.terms"
              >Terms of Service</a
            >
            <a
              href="/privacy-policy.html"
              @click=${openLegalWindow}
              target="_blank"
              class="hover:text-white transition-colors"
              data-i18n="tsp_home.privacy"
              >Privacy Policy</a
            >
            <a
              href="https://github.com/Bembe-tech/teamstats-game"
              target="_blank"
              rel="noopener"
              class="hover:text-white transition-colors"
              data-i18n="tsp_home.source"
              >Source code (AGPL-3.0)</a
            >
            <span data-i18n="main.copyright"></span>
          </div>
          <!-- Shown on the home page only (TspHomeMenu.ts). -->
          <div
            class="ts-stream-note order-first text-xs"
            data-i18n="main.streamer_note"
          ></div>
          <div
            class="ts-unofficial text-xs text-center px-4"
            data-i18n="tsp_home.unofficial"
          >
            Unofficial fan project by TeamStats.pro. Not affiliated with,
            endorsed by or sponsored by OpenFront.
          </div>
        </div>

        <!-- Single instance: translateText() resolves the active language via
             document.querySelector("lang-selector"), so a second one would
             shadow it. -->
        <lang-selector
          class="absolute right-4 top-3 lg:top-1/2 lg:-translate-y-1/2"
        ></lang-selector>
      </footer>
    `;
  }
}
