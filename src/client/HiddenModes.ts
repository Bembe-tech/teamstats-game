// TeamStats: game modes hidden from the lobby (Bembe 12-15: "raczej nie wypał").
// The code of each mode stays in the game. To bring a mode back, set it to false.
export const HIDDEN_MODES = {
  timeWarp: true, // "OpenFront 4D" (Time Echo)
  kingOfTheHill2: true, // "King of the Hill 2" (throne)
  selectSilo: true, // "Select Silo mode"
} as const;
