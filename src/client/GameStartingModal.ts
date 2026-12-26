import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import { SOURCE_URL } from "./SourceUrl";
import { translateText } from "./Utils";

@customElement("game-starting-modal")
export class GameStartingModal extends LitElement {
  @state()
  isVisible = false;

  createRenderRoot() {
    return this;
  }

  render() {
    const isVisible = this.isVisible;
    return html`
      <div
        class="fixed inset-0 bg-black/30 backdrop-blur-[4px] z-[9998] transition-all duration-150 ${
          isVisible ? "opacity-100 visible" : "opacity-0 invisible"
        }"
      ></div>
      <div
        class="fixed top-1/2 left-1/2 bg-zinc-900/90 backdrop-blur-md border border-white/10 p-6 rounded-2xl z-[9999] shadow-2xl text-white w-[400px] max-w-[calc(100vw-2rem)] text-center transition-all duration-150 motion-reduce:transition-[opacity,visibility] -translate-x-1/2 ${
          isVisible
            ? "opacity-100 visible -translate-y-1/2"
            : "opacity-0 invisible -translate-y-[48%]"
        }"
      >
        <!-- TeamStats.Pro name on top; the OpenFront credit and licence below
             stay (AGPL). -->
        <div
          class="mb-5 pb-5 border-b border-white/10 text-white"
          style='font:800 32px/1 "Orbitron","Rajdhani",sans-serif;letter-spacing:-.01em'
        >
          TEAMSTATS<span style="color:#57e6ff">.PRO</span>
        </div>
        <div
          class="text-base font-medium tracking-wider uppercase text-white/40 mb-3"
        >
          ${translateText("main.copyright")}
        </div>
        <a
          href="https://github.com/Bembe-tech/teamstats-game/blob/main/CREDITS.md"
          target="_blank"
          rel="noopener noreferrer"
          class="block mb-4 text-lg font-medium tracking-wider uppercase text-malibu-blue no-underline transition-colors duration-200 hover:text-aquarius"
          >${translateText("game_starting_modal.credits")}</a
        >
        <p class="text-base text-white/40 mb-4">
          <a
            href=${SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            class="underline text-white/70 hover:text-white"
            >${translateText("game_starting_modal.source_code")}</a
          ><br />
          ${translateText("game_starting_modal.code_license")}
        </p>
        <p
          class="text-xl font-medium tracking-wider text-white bg-white/5 border border-white/10 px-4 py-3 rounded-xl"
        >
          ${translateText("game_starting_modal.title")}
        </p>
      </div>
    `;
  }

  show() {
    this.isVisible = true;
    this.requestUpdate();
  }

  hide() {
    this.isVisible = false;
    this.requestUpdate();
  }
}
