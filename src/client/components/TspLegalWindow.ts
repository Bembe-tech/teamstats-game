// TeamStats.Pro: Terms of Service and Privacy Policy open in a window over the page (Bembe
// 2026-12-20) instead of a new tab. The links keep their address, so a middle click, "open in new
// tab" or a page without JavaScript still gets the plain page.
import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { translateText } from "../Utils";

interface LegalPage {
  href: string;
  title: string;
}

/** The page's HTML; its own links open in a new tab, not inside the window. */
async function loadPage(href: string): Promise<string> {
  const res = await fetch(href);
  const text = await res.text();
  // A server that answers with the game itself (a missing file) is a failure.
  if (!res.ok || !text.includes("<main>")) throw new Error(`${href}: no page`);
  return text.replace("<head>", '<head><base target="_blank">');
}

const STYLE = `
.tsp-legal{width:min(860px,calc(100vw - 24px));height:min(760px,calc(100dvh - 24px));max-width:none;max-height:none;margin:auto;padding:0;border:0;border-radius:6px;overflow:hidden;background:#0b101c;color:#edf2f7}
.tsp-legal[open]{display:flex;flex-direction:column}
.tsp-legal::backdrop{background:rgba(3,5,10,.72)}
.tsp-legal header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 12px 12px 24px;border-bottom:1px solid #1f2a3e}
.tsp-legal h2{margin:0;font:700 28px/1.1 "Rajdhani","Inter",sans-serif;letter-spacing:0}
.tsp-legal button{min-height:44px;padding:0 16px;border:0;border-radius:4px;background:none;color:#57e6ff;font:700 16px/1 "Inter",sans-serif;cursor:pointer}
.tsp-legal button:hover{background:#1a2438}
.tsp-legal button:focus-visible{outline:2px solid #57e6ff;outline-offset:-2px}
.tsp-legal p{margin:0;padding:24px}.tsp-legal a{color:#57e6ff}
.tsp-legal iframe{flex:1;width:100%;min-height:0;border:0;background:#05060a}
`;

@customElement("tsp-legal-window")
export class TspLegalWindow extends LitElement {
  @state() private page: LegalPage | null = null;
  @state() private body: string | null = null;
  @state() private failed = false;

  createRenderRoot() {
    return this;
  }

  show(page: LegalPage) {
    this.page = page;
    this.body = null;
    this.failed = false;
    loadPage(page.href).then(
      (body) => {
        if (this.page === page) this.body = body;
      },
      (err) => {
        console.warn("legal page:", err);
        if (this.page === page) this.failed = true;
      },
    );
  }

  private close = () => this.querySelector("dialog")?.close();

  protected updated() {
    const dialog = this.querySelector("dialog");
    if (dialog && !dialog.open) dialog.showModal();
  }

  render() {
    const page = this.page;
    if (page === null) return nothing;
    return html`<style>
        ${STYLE}
      </style>
      <dialog
        class="tsp-legal"
        aria-labelledby="tsp-legal-title"
        @close=${() => (this.page = null)}
        @click=${(e: Event) => {
          if (e.target === e.currentTarget) this.close();
        }}
      >
        <header>
          <h2 id="tsp-legal-title">${page.title}</h2>
          <button type="button" autofocus @click=${this.close}>
            ${translateText("tsp_common.close")}
          </button>
        </header>
        ${
          this.body !== null
            ? html`<iframe
                .srcdoc=${this.body}
                sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                title=${page.title}
              ></iframe>`
            : html`<p>
                ${
                  this.failed
                    ? html`${translateText("tsp_home.page_failed")}
                        <a href=${page.href} target="_blank"
                          >${translateText("tsp_home.open_new_tab")}</a
                        >`
                    : translateText("tsp_common.loading")
                }
              </p>`
        }
      </dialog>`;
  }
}

/** Click handler for a legal link. */
export function openLegalWindow(e: MouseEvent): void {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  const link = e.currentTarget as HTMLAnchorElement;
  e.preventDefault();
  let box = document.querySelector<TspLegalWindow>("tsp-legal-window");
  if (box === null) {
    box = document.createElement("tsp-legal-window") as TspLegalWindow;
    document.body.append(box);
  }
  box.show({ href: link.href, title: link.textContent?.trim() ?? "" });
}
