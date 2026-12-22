// TeamStats.Pro Fog of War: the Radar (Zilka 12-19). A building that only
// exists with Fog of War on. The engine just builds, upgrades and captures it;
// what its owner sees is worked out by the client (src/client/FogOfWar.ts).
//   level 1: the whole land of every neighbour (shared land border), also of
//            those who are not allies
//   level 2: also the land of the neighbours' neighbours
//   level 3: the whole map (Zilka 12-22, was level 2; the Saboteur: level 2)
// Only the owner sees more, not their allies or team mates.
export const RADAR = {
  /** Price of a new radar and of each upgrade. No commander discount. */
  cost: 3_000_000,
  maxLevel: 3,
  /** From this level the radar shows the whole map. */
  fullMapLevel: 3,
  constructionTicks: 10 * 10,
};
