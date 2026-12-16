// TeamStats.Pro Improved Teams: the submarine sprite, in the same pixel style
// and bands as the warship sprite (L = light band: territory colour or the
// owner's skin colour, D = dark band: border colour). The warship is a round
// emblem with a cross; the submarine is a long capsule with a conning tower
// and periscope on top and the same cross inside, so it reads as "same
// family, different unit". Bow to the right; drawn upright like warships.
// Used in game (SubmarineOverlay.ts) and in the effects picker preview
// (components/TspEffectCanvas.ts).
export const SUBMARINE_SPRITE: readonly string[] = [
  "......LDL......",
  ".....LLDLL.....",
  "..LLLLLDLLLLL..",
  ".LLDDDDLDDDDLL.",
  "LDDDDLLLLLDDDDL",
  ".LLDDDDLDDDDLL.",
  "..LLLLLLLLLLL..",
];
