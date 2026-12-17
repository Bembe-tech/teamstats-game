import { ClientEnv } from "./ClientEnv";

// The account/shop API origin (api.<audience>). Lives apart from Api.ts so
// modules that Api.ts itself depends on (ServerList) can reach it without an
// import cycle; Api.ts re-exports both for its existing importers.

// StreamLobby: no OpenFront account/shop API. Every call to it fails at once
// (accounts, cosmetics, store, stats, clans stay empty), the game works without it.
// The `.invalid` TLD never resolves (RFC 2606), so these calls cannot reach a
// machine. It used to be http://127.0.0.1:9, a loopback address, which made
// Chrome ask visitors to allow "access to other apps and services on this
// device" (Local Network Access) on every visit.
export const NO_API = "https://no-api.invalid";

// Fail those calls right here, without a DNS lookup or a request at all.
if (typeof window !== "undefined" && typeof window.fetch === "function") {
  const realFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.startsWith(NO_API)) {
      return Promise.reject(new TypeError("TeamStats: no account API"));
    }
    return realFetch(input, init);
  };
}

export function getApiBase() {
  return NO_API;
}

export function openFrontApiBase() {
  const domainname = getAudience();

  if (domainname === "localhost") {
    const apiDomain = process.env.API_DOMAIN;
    if (apiDomain) {
      return `https://${apiDomain}`;
    }
    return localStorage.getItem("apiHost") ?? "http://localhost:8787";
  }

  return `https://api.${domainname}`;
}

export function getAudience() {
  // Sourced from BOOTSTRAP_CONFIG (server/desktop-injected) rather than
  // window.location, so the desktop app (app://openfront) targets real infra.
  return ClientEnv.jwtAudience();
}
