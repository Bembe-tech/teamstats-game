// TeamStats.Pro: the lobby this tab is hosting, kept over a page reload so the host gets the host window back
// (Main.handleUrl) and not the window of a guest. The server keeps the lobby for a while (GameServer HOST_RETURN_MS).
const KEY = "tsp.hosted-lobby";

export interface HostedLobby {
  id: string;
  // The allowlist: the one setting the server does not send back.
  allowedPublicIds: string | null;
}

export function readHostedLobby(): HostedLobby | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (typeof v?.id !== "string") return null;
    return {
      id: v.id,
      allowedPublicIds:
        typeof v.allowedPublicIds === "string" ? v.allowedPublicIds : null,
    };
  } catch {
    return null;
  }
}

export function rememberHostedLobby(lobby: HostedLobby | null): void {
  try {
    if (lobby === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify(lobby));
  } catch {
    // no storage: a reload opens the guest's window, as before
  }
}
