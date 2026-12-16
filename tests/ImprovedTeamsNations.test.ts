// TeamStats.Pro Improved Teams: map nations = pirates, the Nations setting = smart team bots.
import { createNationsForGame } from "@openfront/engine/game/NationCreation";
import { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";
test("nation creation improved teams", () => {
  const manifest = [
    { name: "P1", coordinates: [1, 1] as [number, number] },
    { name: "P2", coordinates: [2, 2] as [number, number] },
  ];
  const mk = (nations: unknown) =>
    createNationsForGame(
      { config: { improvedTeams: true, nations } } as never,
      manifest as never,
      [],
      1,
      new PseudoRandom(1),
    );
  const d = mk("default");
  expect(d.length).toBe(4);
  expect(d.filter((n) => n.playerInfo.teamBot).length).toBe(2);
  const n5 = mk(5);
  expect(n5.filter((n) => n.playerInfo.teamBot).length).toBe(5);
  expect(n5.length).toBe(7);
  const off = mk("disabled");
  expect(off.length).toBe(2);
  expect(off.every((n) => !n.playerInfo.teamBot)).toBe(true);
});
