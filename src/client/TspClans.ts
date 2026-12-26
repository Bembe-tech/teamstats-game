// TeamStats.Pro: "Clans" on the home page (Bembe 2026-12-22, after Zilka's clan proposal). The clans, members and
// ranks live on teamstats.pro (JR-WEBPAGE play-clans.js); teamstats/front.cjs passes the questions on
// (/api/tsp/clans, /api/tsp/clan) and keeps the "Call clan" list (/api/tsp/clan/calls).
//   <tsp-clans>        the panel: list, one clan, members and applications, new clan
//   <tsp-clan-calls>   home page: "your clan is called to a lobby", with Join
//   <tsp-clan-call>    lobby side panel: the host's "Call clan" switch
import { html, LitElement, nothing, TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { tspMe, type TspMe } from "./TspProfile";
import { serverText } from "./utilities/ServerText";
import { showToast } from "./Utils";
import { dateLocale, translateText } from "./Utils";

type Role = "leader" | "officer" | "member";
interface ClanRow {
  tag: string;
  name: string;
  elo: number | null;
  rank: number | null;
  players: number;
  wins: number;
  games: number;
  here: number;
  open: boolean;
  led: boolean;
  own: boolean;
}
interface Person {
  id: string;
  name: string;
  avatar: string;
  player: string | null;
}
interface ClanView extends ClanRow {
  about: string;
  discord: string;
  leaders: string[];
  myRole: Role | null;
  applied: boolean;
  join: "now" | "apply" | "none" | null;
  members?: (Person & { role: Role; at: number })[];
  requests?: (Person & { at: number; text: string })[];
  log?: { at: number; what: string; by: string; who: string }[];
}
interface ClanMe {
  tag: string | null;
  role: Role | null;
  name: string;
  waiting: number;
  applied: string[];
  cooldownUntil: number;
  linked: boolean;
}
export interface ClanCall {
  gameID: string;
  host: string;
  avatar: string;
  map: string;
  mode: string;
  teams: string | null;
  players: number;
  maxPlayers: number | null;
  mine: boolean;
}

const CHANGED = "tsp-clan-changed";
const roleName = (role: Role): string => {
  switch (role) {
    case "leader":
      return translateText("tsp_clans.leader");
    case "officer":
      return translateText("tsp_clans.officer");
    case "member":
      return translateText("tsp_clans.member");
    default:
      return role;
  }
};
const PAGE = 60;
const nice = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2");
const day = (t: number) =>
  new Date(t).toLocaleDateString(dateLocale(), {
    day: "numeric",
    month: "short",
  });

async function api<T>(path: string, body?: object): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, {
      credentials: "same-origin",
      ...(body
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
  } catch {
    throw new Error(translateText("tsp_clans.no_connection"));
  }
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok)
    throw new Error(
      d.error ? serverText(d.error) : translateText("tsp_clans.no_answer"),
    );
  return d;
}

/** Applications that wait for this player's answer (0 = none, or not theirs to answer). */
export async function clanWaiting(): Promise<number> {
  try {
    if (!(await tspMe()).loggedIn) return 0;
    return (await api<ClanMe>("/api/tsp/clan/me")).waiting || 0;
  } catch {
    return 0;
  }
}

/** One line of the clan log. */
export function logLine(e: { what: string; by: string; who: string }): string {
  if (e.what === "created")
    return translateText("tsp_clans.log_created", { who: e.who });
  if (e.what === "joined")
    return translateText("tsp_clans.log_joined", { who: e.who });
  if (e.what === "left")
    return translateText("tsp_clans.log_left", { who: e.who });
  if (e.what === "accepted")
    return translateText("tsp_clans.log_accepted", { by: e.by, who: e.who });
  if (e.what === "removed")
    return translateText("tsp_clans.log_removed", { by: e.by, who: e.who });
  if (e.what.startsWith("rank:"))
    return translateText("tsp_clans.log_role", {
      by: e.by,
      who: e.who,
      role: roleName(e.what.slice(5) as Role),
    });
  return e.what;
}

/** The list as the search box, the filter and the order leave it. */
export function shownClans(
  rows: ClanRow[],
  query: string,
  filter: "all" | "here" | "open",
  sort: "elo" | "players" | "tag",
): ClanRow[] {
  const q = query
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  const out = rows.filter(
    (c) =>
      (!q ||
        c.tag.toLowerCase().startsWith(q) ||
        c.name.toLowerCase().includes(q)) &&
      (filter === "all" || (filter === "here" ? c.here > 0 : c.open)),
  );
  if (sort === "players")
    out.sort((a, b) => b.players - a.players || a.tag.localeCompare(b.tag));
  else if (sort === "tag") out.sort((a, b) => a.tag.localeCompare(b.tag));
  // the exact tag comes first; the rest keeps the server's order (Clan ELO)
  if (q)
    out.sort(
      (a, b) =>
        Number(b.tag.toLowerCase() === q) - Number(a.tag.toLowerCase() === q),
    );
  return out;
}

const STYLE = `
.tsc{color:#edf2f7;font:400 15px/1.5 "Inter",system-ui,sans-serif}
.tsc h2{margin:0}.tsc h3{margin:26px 0 8px;font:700 20px/1.2 "Rajdhani",sans-serif}
.tsc-top{display:flex;flex-wrap:wrap;align-items:center;gap:10px 22px;margin-bottom:16px}
.tsc-tab{padding:4px 0;border:0;border-bottom:2px solid transparent;background:none;color:#a3afc2;font:700 22px/1.2 "Rajdhani",sans-serif;cursor:pointer}
.tsc-tab:hover{color:#fff}.tsc-tab[aria-pressed="true"]{color:#fff;border-color:#57e6ff}
.tsc-n{display:inline-block;min-width:20px;margin-left:6px;padding:0 6px;border-radius:10px;background:#f6cf6b;color:#1a1405;font:700 13px/20px "Inter",sans-serif;text-align:center}
.tsc-tools{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px}
.tsc :is(input,select,textarea){box-sizing:border-box;padding:10px 12px;border:1px solid #2a3750;border-radius:4px;background:#070b14;color:#fff;font:400 15px/1.3 "Inter",sans-serif}
.tsc-tools input{flex:1 1 180px;min-width:0}
.tsc :is(input,select,textarea,button,a):focus-visible{outline:2px solid #57e6ff;outline-offset:2px}
.tsc-row{display:grid;grid-template-columns:72px minmax(0,1fr) 84px 96px 90px;align-items:center;gap:12px;width:100%;padding:11px 8px;border:0;border-top:1px solid #1f2a3e;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.tsc-row:hover{background:#141d30}
.tsc-row.head{border:0;padding-block:4px;color:#8f9bab;font-size:13px;cursor:default;background:none}
.tsc-row>:nth-child(3),.tsc-row>:nth-child(4){text-align:right;font-variant-numeric:tabular-nums}
.tsc-row>:last-child{text-align:right;font-size:13px;color:#b9c4d6}
.tsc-tag{font:700 20px/1 "Rajdhani",sans-serif;color:#57e6ff}
.tsc-cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsc-dim{color:#b9c4d6;font-size:14px}
.tsc-btn{display:inline-block;padding:10px 16px;border:1px solid #2a3750;border-radius:4px;background:#141d30;color:#fff;font:700 14px/1.2 "Inter",sans-serif;text-decoration:none;cursor:pointer}
.tsc-btn:hover{border-color:#57e6ff}.tsc-btn:disabled{opacity:.5;cursor:default}
.tsc-btn.go{border-color:#57e6ff;background:#57e6ff;color:#05222a}.tsc-btn.go:hover{background:#8cefff}
.tsc-btn.bad{color:#ff9aa5}.tsc-btn.small{padding:6px 10px;font-size:13px}
.tsc-acts{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:14px 0}
.tsc-big{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px}
.tsc-big b{font:700 38px/1 "Rajdhani",sans-serif;color:#57e6ff}.tsc-big span{font:700 26px/1.1 "Rajdhani",sans-serif}
.tsc-nums{display:flex;flex-wrap:wrap;gap:8px 28px;margin:14px 0;padding:0;list-style:none}
.tsc-nums b{display:block;font:700 24px/1.1 "Rajdhani",sans-serif}.tsc-nums li{color:#b9c4d6;font-size:13px}
.tsc-who{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;padding:9px 0;border-top:1px solid #1f2a3e}
.tsc-who img{width:30px;height:30px;border-radius:50%}.tsc-who>div{flex:1 1 150px;min-width:0}
.tsc-form{display:grid;gap:12px;max-width:560px}.tsc-form label{display:grid;gap:5px;font-weight:600;font-size:14px}
.tsc-form label.on{display:flex;align-items:center;gap:9px}.tsc-form label.on input{width:18px;height:18px}
.tsc-form small{font-weight:400;color:#b9c4d6;font-size:13px}
.tsc-err{margin:12px 0;padding:10px 12px;border-radius:4px;background:#3a141b;color:#ffc4cb}
@media (min-width:1024px) and (max-width:1279px){.tsc-row{grid-template-columns:64px minmax(0,1fr) 72px 60px}.tsc-row>:nth-child(5){display:none}}
@media (max-width:639px){.tsc-tools input{flex-basis:100%}.tsc-tools select{flex:1 1 40%;min-width:0;padding-inline:8px}.tsc-row{grid-template-columns:62px minmax(0,1fr) 56px;gap:8px}.tsc-row>:nth-child(n+4){display:none}.tsc :is(input,select,textarea){font-size:16px}}
`;

@customElement("tsp-clans")
export class TspClans extends LitElement {
  @state() private user: TspMe | null = null;
  @state() private me: ClanMe | null = null;
  @state() private rows: ClanRow[] | null = null;
  @state() private statsReady = true;
  @state() private view: "list" | "clan" | "create" = "list";
  @state() private clan: ClanView | null = null;
  @state() private error = "";
  @state() private busy = false;
  @state() private query = "";
  @state() private filter: "all" | "here" | "open" = "all";
  @state() private sort: "elo" | "players" | "tag" = "elo";
  @state() private limit = PAGE;
  // the button that asks "sure?" right now
  @state() private sure = "";
  private wanted = "";

  createRenderRoot() {
    return this;
  }
  connectedCallback() {
    super.connectedCallback();
    void this.start();
  }

  private async start() {
    this.user = await tspMe();
    await Promise.all([this.loadMe(), this.loadList()]);
    // members land in their own clan, the others in the list
    if (this.me?.tag && this.view === "list" && !this.query)
      void this.open(this.me.tag);
  }
  private async loadMe() {
    if (!this.user?.loggedIn) return;
    try {
      this.me = await api<ClanMe>("/api/tsp/clan/me");
    } catch (e) {
      this.error = (e as Error).message;
    }
  }
  private async loadList() {
    try {
      const d = await api<{ clans: ClanRow[]; statsReady: boolean }>(
        "/api/tsp/clans",
      );
      this.rows = d.clans;
      this.statsReady = d.statsReady;
    } catch (e) {
      this.rows = this.rows ?? [];
      this.error = (e as Error).message;
    }
  }
  private show(view: "list" | "create") {
    this.view = view;
    this.wanted = "";
    this.error = "";
    this.sure = "";
  }
  private async open(tag: string) {
    this.view = "clan";
    this.wanted = tag;
    this.error = "";
    this.sure = "";
    if (this.clan?.tag !== tag) this.clan = null;
    try {
      const c = await api<ClanView>(
        "/api/tsp/clan?tag=" + encodeURIComponent(tag),
      );
      if (this.wanted === tag) this.clan = c;
    } catch (e) {
      if (this.wanted === tag) this.error = (e as Error).message;
    }
  }
  // Every change answers with the clan as it is now (leaving: with who I am now).
  private async act(op: string, more: object = {}, done = "") {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    this.sure = "";
    try {
      const d = await api<ClanView>("/api/tsp/clan", { op, ...more });
      if (op === "leave") this.show("list");
      else {
        this.clan = d;
        this.wanted = d.tag;
        this.view = "clan";
      }
      if (done) showToast(done, "green", 2500);
      await Promise.all([this.loadMe(), this.loadList()]);
      window.dispatchEvent(new CustomEvent(CHANGED));
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.busy = false;
    }
  }

  private btn(label: string, onClick: () => void, cls = "") {
    return html`<button
      type="button"
      class="tsc-btn ${cls}"
      ?disabled=${this.busy}
      @click=${onClick}
    >
      ${label}
    </button>`;
  }
  /** A button that asks once more before it does something that hurts. */
  private sureBtn(
    key: string,
    label: string,
    ask: string,
    go: () => void,
    cls = "",
  ) {
    return this.btn(
      this.sure === key ? ask : label,
      () => (this.sure === key ? go() : (this.sure = key)),
      "bad " + cls,
    );
  }

  private renderList() {
    if (!this.rows) return html`<p>${translateText("tsp_clans.loading")}</p>`;
    const all = shownClans(this.rows, this.query, this.filter, this.sort);
    return html`<div class="tsc-tools">
        <input
          type="search"
          placeholder=${translateText("tsp_clans.search")}
          aria-label=${translateText("tsp_clans.search_label")}
          .value=${this.query}
          @input=${(e: Event) => {
            this.query = (e.target as HTMLInputElement).value;
            this.limit = PAGE;
          }}
        />
        <select
          aria-label=${translateText("tsp_clans.which")}
          @change=${(e: Event) => {
            this.filter = (e.target as HTMLSelectElement)
              .value as typeof this.filter;
            this.limit = PAGE;
          }}
        >
          <option value="all">${translateText("tsp_clans.all")}</option>
          <option value="here">
            ${translateText("tsp_clans.with_members")}
          </option>
          <option value="open">${translateText("tsp_clans.open_all")}</option>
        </select>
        <select
          aria-label=${translateText("tsp_clans.order")}
          @change=${(e: Event) =>
            (this.sort = (e.target as HTMLSelectElement)
              .value as typeof this.sort)}
        >
          <option value="elo">${translateText("tsp_clans.by_elo")}</option>
          <option value="players">
            ${translateText("tsp_clans.by_players")}
          </option>
          <option value="tag">${translateText("tsp_clans.by_tag")}</option>
        </select>
      </div>
      ${
        this.statsReady
          ? nothing
          : html`<p>${translateText("tsp_clans.no_elo")}</p>`
      }
      ${
        all.length
          ? html`<div class="tsc-row head">
                <span>${translateText("tsp_clans.tag")}</span
                ><span>${translateText("tsp_clans.clan")}</span
                ><span>${translateText("tsp_clans.elo")}</span
                ><span>${translateText("tsp_clans.players")}</span
                ><span>${translateText("tsp_clans.joining")}</span>
              </div>
              ${all.slice(0, this.limit).map(
                (c) =>
                  html`<button
                    type="button"
                    class="tsc-row"
                    @click=${() => void this.open(c.tag)}
                  >
                    <span class="tsc-tag">${c.tag}</span>
                    <span class="tsc-cut"
                      >${
                        c.name ||
                        html`<span class="tsc-dim"
                          >${translateText("tsp_clans.won_of", { wins: c.wins, games: c.games })}</span
                        >`
                      }
                      ${
                        c.here
                          ? html`<span class="tsc-dim"
                              >${translateText("tsp_clans.here", { n: c.here })}</span
                            >`
                          : nothing
                      }</span
                    >
                    <span>${c.elo ?? translateText("tsp_look.none")}</span>
                    <span>${c.players || c.here}</span>
                    <span
                      >${c.open ? translateText("tsp_clans.open") : translateText("tsp_clans.apply")}</span
                    >
                  </button>`,
              )}
              ${
                all.length > this.limit
                  ? html`<div class="tsc-acts">
                      ${this.btn(
                        translateText("tsp_clans.show_more", {
                          n: all.length - this.limit,
                        }),
                        () => (this.limit += PAGE),
                      )}
                    </div>`
                  : nothing
              }`
          : html`<p>${translateText("tsp_clans.none_found")}</p>`
      }`;
  }

  private renderJoin(c: ClanView): TemplateResult | typeof nothing {
    if (c.myRole) return nothing;
    if (!this.user?.loggedIn)
      return this.user?.login
        ? html`<div class="tsc-acts">
            <a class="tsc-btn go" href=${this.user.login}
              >${translateText("tsp_clans.log_in_join")}</a
            >
          </div>`
        : nothing;
    if (this.me?.tag)
      return html`<p>
        ${translateText("tsp_clans.one_at_a_time", { tag: this.me.tag })}
      </p>`;
    if (this.me?.cooldownUntil)
      return html`<p>
        ${translateText("tsp_clans.left_join", { day: day(this.me.cooldownUntil) })}
      </p>`;
    if (c.applied)
      return html`<p>
          ${
            c.led
              ? translateText("tsp_clans.waiting")
              : translateText("tsp_clans.saved_no_leader", { tag: c.tag })
          }
        </p>
        <div class="tsc-acts">
          ${this.btn(
            translateText("tsp_clans.withdraw"),
            () => void this.act("withdraw", { tag: c.tag }),
          )}
        </div>`;
    if (c.join === "now")
      return html`<div class="tsc-acts">
        ${this.btn(
          translateText("tsp_clans.join", { tag: c.tag }),
          () =>
            void this.act(
              "join",
              { tag: c.tag },
              translateText("tsp_clans.you_are_in", { tag: c.tag }),
            ),
          "go",
        )}
      </div>`;
    if (c.join === "apply")
      return html`${
          c.led
            ? nothing
            : html`<p>
                ${translateText("tsp_clans.no_leader_apply", { tag: c.tag })}
                ${this.joinAtOnce(c)}
              </p>`
        }
        <form
          class="tsc-form"
          @submit=${(e: SubmitEvent) => {
            e.preventDefault();
            const f = new FormData(e.target as HTMLFormElement);
            void this.act(
              "join",
              { tag: c.tag, text: f.get("text") },
              translateText("tsp_clans.sent"),
            );
          }}
        >
          <label
            >${translateText("tsp_clans.message")}
            <textarea name="text" rows="3" maxlength="300"></textarea>
          </label>
          <div>
            <button class="tsc-btn go" ?disabled=${this.busy}>
              ${translateText("tsp_clans.apply")}
            </button>
          </div>
        </form>`;
    return html`<p>
      ${translateText("tsp_clans.no_leader", { tag: c.tag })}
      ${this.joinAtOnce(c)}
    </p>`;
  }

  /** How a player of the clan gets in without an answer. */
  private joinAtOnce(c: ClanView) {
    return this.me?.linked
      ? translateText("tsp_clans.at_once")
      : html`${translateText("tsp_clans.play_for", { tag: c.tag })}
          <a
            href=${(this.user?.site ?? "") + "/account.html"}
            target="_blank"
            rel="noopener"
            style="color:#57e6ff"
            >${translateText("tsp_clans.link_player")}</a
          >
          ${translateText("tsp_clans.and_at_once")}`;
  }

  private person(p: Person, line: string, acts: unknown) {
    return html`<div class="tsc-who">
      ${
        p.avatar
          ? html`<img src=${p.avatar} alt="" referrerpolicy="no-referrer" />`
          : nothing
      }
      <div>
        <b>${p.name}</b>
        ${
          p.player && p.player !== p.name
            ? html`<span class="tsc-dim"
                >${translateText("tsp_clans.plays_as", { name: p.player })}</span
              >`
            : nothing
        }
        <div class="tsc-dim">${line}</div>
      </div>
      ${acts}
    </div>`;
  }

  private renderMembers(c: ClanView) {
    const rank = { leader: 0, officer: 1, member: 2 };
    const mine = c.myRole ?? "member";
    return html`<h3>${translateText("tsp_clans.members")}</h3>
      ${(c.members ?? []).map((m) =>
        this.person(
          m,
          translateText("tsp_clans.role_since", {
            role: roleName(m.role),
            day: day(m.at),
          }),
          m.id === this.user?.id
            ? html`<span class="tsc-dim"
                >${translateText("tsp_clans.you")}</span
              >`
            : html`${
                mine === "leader" && m.role !== "leader"
                  ? html`${this.btn(
                      m.role === "officer"
                        ? translateText("tsp_clans.make_member")
                        : translateText("tsp_clans.make_officer"),
                      () =>
                        void this.act("role", {
                          target: m.id,
                          role: m.role === "officer" ? "member" : "officer",
                        }),
                      "small",
                    )}
                    ${this.sureBtn(
                      "lead" + m.id,
                      translateText("tsp_clans.make_leader"),
                      translateText("tsp_clans.make_leader_sure"),
                      () =>
                        void this.act("role", { target: m.id, role: "leader" }),
                      "small",
                    )}`
                  : nothing
              }
              ${
                mine !== "member" && rank[m.role] > rank[mine]
                  ? this.sureBtn(
                      "out" + m.id,
                      translateText("tsp_common.remove"),
                      translateText("tsp_clans.remove_sure"),
                      () => void this.act("remove", { target: m.id }),
                      "small",
                    )
                  : nothing
              }`,
        ),
      )}`;
  }

  private renderClan() {
    const c = this.clan;
    if (!c)
      return this.error
        ? nothing
        : html`<p>
            ${translateText("tsp_clans.loading_one", { tag: this.wanted })}
          </p>`;
    const tagInput = document.querySelector("username-input") as
      | (HTMLElement & {
          getClanTag(): string | null;
          setClanTag(tag: string): boolean;
        })
      | null;
    return html`<div class="tsc-big"><b>${c.tag}</b><span>${c.name}</span></div>
      <ul class="tsc-nums">
        ${
          c.elo === null
            ? nothing
            : html`<li>
                <b>${c.elo}</b
                >${c.rank ? translateText("tsp_clans.elo_place", { rank: c.rank }) : translateText("tsp_clans.elo")}
              </li>`
        }
        ${
          c.games
            ? html`<li>
                <b
                  >${translateText("tsp_clans.n_of", { n: c.wins, all: c.games })}</b
                >
                ${translateText("tsp_clans.won_season")}
              </li>`
            : nothing
        }
        <li><b>${c.here}</b> ${translateText("tsp_clans.members_here")}</li>
      </ul>
      ${c.about ? html`<p>${c.about}</p>` : nothing}
      ${
        c.leaders.length
          ? html`<p class="tsc-dim">
              ${translateText("tsp_clans.led_by", { names: c.leaders.join(", ") })}
            </p>`
          : nothing
      }
      <div class="tsc-acts">
        ${
          c.myRole && tagInput && tagInput.getClanTag() !== c.tag
            ? this.btn(
                translateText("tsp_clans.wear_tag", { tag: c.tag }),
                () => {
                  if (tagInput.setClanTag(c.tag))
                    showToast(
                      translateText("tsp_clans.play_as", { tag: c.tag }),
                      "green",
                      2500,
                    );
                  this.requestUpdate();
                },
                "go",
              )
            : nothing
        }
        ${
          c.discord
            ? html`<a
                class="tsc-btn"
                href=${c.discord}
                target="_blank"
                rel="noopener noreferrer"
                >${translateText("tsp_clans.discord")}</a
              >`
            : nothing
        }
        ${
          c.own || !this.user?.site
            ? nothing
            : html`<a
                class="tsc-btn"
                href=${`${this.user.site}/clan/${c.tag}`}
                target="_blank"
                rel="noopener"
                >${translateText("tsp_clans.stats")}</a
              >`
        }
      </div>
      ${this.renderJoin(c)}
      ${
        c.requests?.length
          ? html`<h3>${translateText("tsp_clans.applications")}</h3>
              ${c.requests.map((r) =>
                this.person(
                  r,
                  r.text ||
                    translateText("tsp_clans.applied_on", { day: day(r.at) }),
                  html`${this.btn(
                    translateText("tsp_clans.accept"),
                    () => void this.act("accept", { target: r.id }),
                    "small go",
                  )}
                  ${this.btn(
                    translateText("tsp_clans.decline"),
                    () => void this.act("decline", { target: r.id }),
                    "small",
                  )}`,
                ),
              )}`
          : nothing
      }
      ${c.members ? this.renderMembers(c) : nothing}
      ${
        c.myRole === "leader"
          ? html`<h3>${translateText("tsp_clans.settings")}</h3>
              <form
                class="tsc-form"
                @submit=${(e: SubmitEvent) => {
                  e.preventDefault();
                  const f = new FormData(e.target as HTMLFormElement);
                  void this.act(
                    "settings",
                    {
                      about: f.get("about"),
                      discord: f.get("discord"),
                      open: f.get("open") !== null,
                    },
                    translateText("tsp_common.saved"),
                  );
                }}
              >
                <label
                  >${translateText("tsp_clans.about")}
                  <textarea
                    name="about"
                    rows="3"
                    maxlength="200"
                    .value=${c.about}
                  ></textarea>
                </label>
                <label
                  >${translateText("tsp_clans.discord_link")}
                  <input
                    name="discord"
                    maxlength="100"
                    placeholder="https://discord.gg/..."
                    .value=${c.discord}
                  />
                </label>
                <label class="on"
                  ><input type="checkbox" name="open" .checked=${c.open} />
                  ${translateText("tsp_clans.anyone")}</label
                >
                <div>
                  <button class="tsc-btn go" ?disabled=${this.busy}>
                    ${translateText("tsp_clans.save_settings")}
                  </button>
                </div>
              </form>`
          : nothing
      }
      ${
        c.log?.length
          ? html`<h3>${translateText("tsp_clans.log")}</h3>
              ${c.log.map(
                (e) =>
                  html`<div class="tsc-dim">${day(e.at)}: ${logLine(e)}</div>`,
              )}`
          : nothing
      }
      ${
        c.myRole
          ? html`<div class="tsc-acts" style="margin-top:26px">
              ${this.sureBtn(
                "leave",
                translateText("tsp_clans.leave"),
                translateText("tsp_clans.leave_sure"),
                () =>
                  void this.act(
                    "leave",
                    {},
                    translateText("tsp_clans.you_left", { tag: c.tag }),
                  ),
              )}
            </div>`
          : nothing
      }`;
  }

  private renderCreate() {
    if (!this.user?.loggedIn)
      return html`<p>${translateText("tsp_clans.log_in_create")}</p>
        ${
          this.user?.login
            ? html`<div class="tsc-acts">
                <a class="tsc-btn go" href=${this.user.login}
                  >${translateText("tsp_common.log_in_discord")}</a
                >
              </div>`
            : nothing
        }`;
    if (this.me?.tag)
      return html`<p>
        ${translateText("tsp_clans.leave_first", { tag: this.me.tag })}
      </p>`;
    if (this.me?.cooldownUntil)
      return html`<p>
        ${translateText("tsp_clans.left_create", { day: day(this.me.cooldownUntil) })}
      </p>`;
    return html`<p style="margin-bottom:14px">
        ${translateText("tsp_clans.create_intro")}
      </p>
      <form
        class="tsc-form"
        @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          const f = new FormData(e.target as HTMLFormElement);
          void this.act(
            "create",
            { tag: f.get("tag"), name: f.get("name"), about: f.get("about") },
            translateText("tsp_clans.ready"),
          );
        }}
      >
        <label
          >${translateText("tsp_clans.tag")}
          <input
            name="tag"
            required
            minlength="2"
            maxlength="5"
            pattern="[A-Za-z0-9]{2,5}"
            autocomplete="off"
            style="text-transform:uppercase"
          />
          <small>${translateText("tsp_clans.tag_rule")}</small>
        </label>
        <label
          >${translateText("tsp_clans.name")}
          <input
            name="name"
            required
            minlength="3"
            maxlength="30"
            autocomplete="off"
          />
        </label>
        <label
          >${translateText("tsp_clans.about_optional")}
          <textarea name="about" rows="3" maxlength="200"></textarea>
        </label>
        <small>${translateText("tsp_clans.fixed")}</small>
        <div>
          <button class="tsc-btn go" ?disabled=${this.busy}>
            ${translateText("tsp_clans.create_btn")}
          </button>
        </div>
      </form>`;
  }

  private tab(
    label: string,
    on: boolean,
    go: () => void,
    n = 0,
  ): TemplateResult {
    return html`<button
      type="button"
      class="tsc-tab"
      aria-pressed=${on ? "true" : "false"}
      @click=${go}
    >
      ${label}${n ? html`<span class="tsc-n">${n}</span>` : nothing}
    </button>`;
  }

  render() {
    if (!this.user) return nothing;
    const mine = this.me?.tag ?? "";
    return html`<style>
        ${STYLE}
      </style>
      <section class="tsc" aria-label=${translateText("tsp_home.clans")}>
        <div class="tsc-top">
          ${
            mine
              ? this.tab(
                  translateText("tsp_clans.mine"),
                  this.view === "clan" && this.wanted === mine,
                  () => void this.open(mine),
                  this.me?.waiting,
                )
              : nothing
          }
          ${this.tab(translateText("tsp_clans.all"), this.view === "list", () =>
            this.show("list"),
          )}
          ${
            mine
              ? nothing
              : this.tab(
                  translateText("tsp_clans.create"),
                  this.view === "create",
                  () => this.show("create"),
                )
          }
        </div>
        ${
          this.error
            ? html`<div class="tsc-err" role="alert">${this.error}</div>`
            : nothing
        }
        ${
          this.view === "clan"
            ? this.renderClan()
            : this.view === "create"
              ? this.renderCreate()
              : this.renderList()
        }
      </section>`;
  }
}

// Home page: lobbies the player's clan is called to. Asked every 10 s while the home page is in view,
// once a minute for players who are in no clan yet, never for guests.
@customElement("tsp-clan-calls")
export class TspClanCalls extends LitElement {
  @state() private calls: ClanCall[] = [];
  @state() private tag = "";
  private hidden_ = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private nextAt = 0;
  private asking = false;
  private readonly onChanged = () => {
    this.nextAt = 0;
    void this.load();
  };

  createRenderRoot() {
    return this;
  }
  connectedCallback() {
    super.connectedCallback();
    window.addEventListener(CHANGED, this.onChanged);
    this.timer = setInterval(() => void this.load(), 5000);
    void this.load();
  }
  disconnectedCallback() {
    clearInterval(this.timer);
    window.removeEventListener(CHANGED, this.onChanged);
    super.disconnectedCallback();
  }
  private async load() {
    const home = this.parentElement;
    if (
      this.asking ||
      Date.now() < this.nextAt ||
      document.visibilityState !== "visible" ||
      !home?.getClientRects().length
    )
      return;
    this.asking = true;
    try {
      if (!(await tspMe()).loggedIn) return clearInterval(this.timer);
      const d = await api<{ tag: string; calls: ClanCall[] }>(
        "/api/tsp/clan/calls",
      );
      this.tag = d.tag;
      this.calls = d.calls;
      this.nextAt = Date.now() + (d.tag ? 9000 : 60000);
    } catch {
      // keep the last calls and ask again in a minute
      this.nextAt = Date.now() + 60000;
    } finally {
      this.asking = false;
    }
  }

  render() {
    const c = this.calls.find((x) => !x.mine && !this.hidden_.has(x.gameID));
    if (!c) return nothing;
    return html`<style>
        .tscc {
          position: fixed;
          z-index: 59;
          left: 12px;
          right: 12px;
          bottom: max(12px, env(safe-area-inset-bottom));
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 12px 14px;
          border-radius: 6px;
          background: #57e6ff;
          color: #05222a;
          font:
            400 14px/1.35 "Inter",
            system-ui,
            sans-serif;
        }
        .tscc div {
          flex: 1;
          min-width: 0;
        }
        .tscc b {
          display: block;
          font-size: 16px;
        }
        .tscc a {
          padding: 10px 18px;
          border-radius: 4px;
          background: #05222a;
          color: #fff;
          font-weight: 700;
          text-decoration: none;
        }
        .tscc button {
          padding: 6px;
          border: 0;
          background: none;
          color: #05222a;
          font:
            700 20px/1 "Inter",
            sans-serif;
          cursor: pointer;
        }
        .tscc :is(a, button):focus-visible {
          outline: 2px solid #05222a;
          outline-offset: 2px;
        }
        @media (min-width: 1024px) {
          .tscc {
            left: 42vw;
            right: 18vw;
            top: 24px;
            bottom: auto;
          }
        }
      </style>
      <div class="tscc" role="status">
        <div>
          <b
            >${translateText("tsp_clans.calls", { host: c.host, tag: this.tag })}</b
          >
          ${nice(c.map) || translateText("tsp_home.lobby")},
          ${nice(c.mode)}${c.teams ? ` (${c.teams})` : ""},
          ${translateText("tsp_clans.players_in", { n: c.players + (c.maxPlayers ? "/" + c.maxPlayers : "") })}
        </div>
        <a href=${"/game/" + c.gameID}>${translateText("tsp_common.join")}</a>
        <button
          type="button"
          aria-label=${translateText("tsp_clans.hide_call")}
          @click=${() => {
            this.hidden_.add(c.gameID);
            this.requestUpdate();
          }}
        >
          ×
        </button>
      </div>`;
  }
}

// Lobby side panel: the host calls their clan. Only shown to hosts who are in a clan.
@customElement("tsp-clan-call")
export class TspClanCall extends LitElement {
  @property({ type: String }) lobbyId = "";
  @state() private tag = "";
  @state() private called = false;
  @state() private busy = false;

  createRenderRoot() {
    return this;
  }
  // joined, left or created a clan while this lobby panel already exists
  private readonly onChanged = () => void this.load();
  connectedCallback() {
    super.connectedCallback();
    window.addEventListener(CHANGED, this.onChanged);
    void this.load();
  }
  disconnectedCallback() {
    window.removeEventListener(CHANGED, this.onChanged);
    super.disconnectedCallback();
  }
  protected willUpdate(p: Map<string, unknown>) {
    if (p.has("lobbyId")) this.called = false;
  }
  private async load() {
    try {
      if (!(await tspMe()).loggedIn) return;
      this.tag = (await api<ClanMe>("/api/tsp/clan/me")).tag ?? "";
    } catch {
      // no clan button this time, the lobby works without it
    }
  }
  private async toggle() {
    if (this.busy) return;
    this.busy = true;
    const id = this.lobbyId;
    try {
      const d = await api<{ called: boolean }>("/api/tsp/clan/call", {
        gameID: id,
        call: !this.called,
      });
      if (this.lobbyId !== id) return;
      this.called = d.called;
      showToast(
        d.called
          ? translateText("tsp_clans.called_toast", { tag: this.tag })
          : translateText("tsp_clans.not_called"),
        "green",
        2500,
      );
    } catch (e) {
      showToast((e as Error).message, "red", 3500);
    } finally {
      this.busy = false;
    }
  }

  render() {
    if (!this.tag || !this.lobbyId) return nothing;
    return html`<button
      type="button"
      role="switch"
      aria-checked=${this.called ? "true" : "false"}
      style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:8px 12px;border-radius:12px;border:1px solid ${
        this.called ? "rgba(87,230,255,.45)" : "rgba(255,255,255,.1)"
      };background:${
        this.called ? "rgba(87,230,255,.08)" : "rgba(255,255,255,.03)"
      };color:#edf2f7;cursor:pointer;text-align:left;flex:none"
      ?disabled=${this.busy}
      @click=${() => void this.toggle()}
      title=${
        this.called
          ? translateText("tsp_clans.called_title")
          : translateText("tsp_clans.call_title")
      }
    >
      <span
        style="font:800 11px Inter,system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase"
        >${
          this.called
            ? translateText("tsp_clans.is_called", { tag: this.tag })
            : translateText("tsp_clans.call", { tag: this.tag })
        }</span
      >
      <span
        class="ts-switch ${this.called ? "on" : ""}"
        aria-hidden="true"
      ></span>
    </button>`;
  }
}
