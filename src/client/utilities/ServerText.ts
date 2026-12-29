// TeamStats.Pro: what the game's own server (front.cjs) and teamstats.pro answer
// when they refuse something. They answer in English; the known answers are shown
// in the player's language, any other one as it came.
import { translateText } from "../Utils";

const KNOWN = new Map<string, () => string>(
  Object.entries({
    "Clans are off here.": () => translateText("tsp_server.clans_off"),
    "Log in with Discord first.": () => translateText("tsp_server.log_in"),
    "Only the host of this lobby can call the clan.": () =>
      translateText("tsp_server.call_host_only"),
    "You are not in a clan yet. Join one in Clans on the home page.": () =>
      translateText("tsp_server.no_clan_home"),
    "This lobby has already started or closed.": () =>
      translateText("tsp_server.lobby_gone"),
    "Log in with Discord to rate skins.": () =>
      translateText("tsp_server.log_in_rate"),
    "Log in with Discord to make a lobby public.": () =>
      translateText("tsp_server.log_in_public"),
    "Only the host of this lobby can do that.": () =>
      translateText("tsp_server.host_only"),
    "The public list is full right now. Share the invite link instead.": () =>
      translateText("tsp_server.public_full"),
    "Log in with Discord to create a lobby.": () =>
      translateText("tsp_server.log_in_create"),
    "All lobby slots are in use right now. Join a friend's lobby or try again in a few minutes.":
      () => translateText("tsp_server.slots_full"),
    "You already have an open lobby or game. Close it before you create another one.":
      () => translateText("tsp_server.already_open"),
    "Please write that without insults.": () =>
      translateText("tsp_server.insults"),
    "This clan has too many open applications. Try later.": () =>
      translateText("tsp_server.many_pending"),
    "The clan name needs 3 to 30 characters.": () =>
      translateText("tsp_server.name_length"),
    "That name or text is not allowed.": () =>
      translateText("tsp_server.name_refused"),
    "The clan list is not ready yet. Try again in a minute.": () =>
      translateText("tsp_server.list_not_ready"),
    "A clan with this name already exists.": () =>
      translateText("tsp_server.name_taken"),
    "You are not in a clan.": () => translateText("tsp_server.no_clan"),
    "Make another member Leader first, then you can leave.": () =>
      translateText("tsp_server.leader_first"),
    "Only the Leader and Officers can answer applications.": () =>
      translateText("tsp_server.staff_answer"),
    "This application is gone.": () =>
      translateText("tsp_server.application_gone"),
    "Only the Leader and Officers can remove members.": () =>
      translateText("tsp_server.staff_remove"),
    "This member is not in the clan.": () =>
      translateText("tsp_server.not_member"),
    "You can only remove members with a lower rank.": () =>
      translateText("tsp_server.lower_rank"),
    "Only the Leader can change ranks.": () =>
      translateText("tsp_server.leader_ranks"),
    "You cannot change your own rank.": () =>
      translateText("tsp_server.own_rank"),
    "This member is a Leader too.": () =>
      translateText("tsp_server.also_leader"),
    "Only the Leader can change the clan's settings.": () =>
      translateText("tsp_server.leader_settings"),
    "That text is not allowed.": () => translateText("tsp_server.text_refused"),
    "Use a Discord invite link, like https://discord.gg/abc123.": () =>
      translateText("tsp_server.discord_link"),
    "No permission.": () => translateText("tsp_server.no_permission"),
    "Too many games in an hour. Try again a bit later.": () =>
      translateText("tsp_server.too_many_games"),
    "The game did not start. Try again.": () =>
      translateText("tsp_server.game_not_started"),
    "No such game.": () => translateText("tsp_server.no_such_game"),
    "Slow down a little, then try again.": () =>
      translateText("tsp_server.slow_down"),
    "The clans did not answer. Try again in a moment.": () =>
      translateText("tsp_server.clans_silent"),
  }),
);

const WITH_VALUES: [RegExp, (value: string) => string][] = [
  [
    /^You made (\d+) lobbies in the last hour\. Try again a bit later\.$/,
    (n) => translateText("tsp_server.hour_limit", { n }),
  ],
  [
    /^You can apply to (\d+) clans at a time\. Withdraw one first\.$/,
    (n) => translateText("tsp_server.apply_limit", { n }),
  ],
  [
    /^\[(\w+)\] already exists\. Open it in the list and join it there\.$/,
    (tag) => translateText("tsp_server.tag_exists", { tag }),
  ],
  [
    /^\[(\w+)\] is already taken\.$/,
    (tag) => translateText("tsp_server.tag_taken", { tag }),
  ],
  [
    /^You are already in \[(\w+)\]\. Leave it first\.$/,
    (tag) => translateText("tsp_clans.leave_first", { tag }),
  ],
  [
    /^You left a clan less than 7 days ago\. You can join again on ([\d-]+)\.$/,
    (day) => translateText("tsp_clans.left_join", { day }),
  ],
];

export function serverText(answer: string): string {
  const known = KNOWN.get(answer);
  if (known) return known();
  for (const [pattern, text] of WITH_VALUES) {
    const m = pattern.exec(answer);
    if (m) return text(m[1]);
  }
  return answer;
}
