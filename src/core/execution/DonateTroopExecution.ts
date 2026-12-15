import {
  Difficulty,
  Execution,
  Game,
  Player,
  PlayerID,
  PlayerType,
} from "../game/Game";
import { findTroopRoute } from "../game/TroopRoute";
import { PseudoRandom } from "../PseudoRandom";
import { assertNever } from "../Util";
import { EmojiExecution } from "./EmojiExecution";
import {
  EMOJI_DONATION_TOO_SMALL,
  EMOJI_LOVE,
} from "./nation/NationEmojiBehavior";
import { TroopConvoyExecution } from "./TroopConvoyExecution";

export class DonateTroopsExecution implements Execution {
  private recipient: Player;

  private random: PseudoRandom;
  private mg: Game;

  private active = true;

  constructor(
    private sender: Player,
    private recipientID: PlayerID,
    private troops: number | null,
  ) {}

  init(mg: Game, ticks: number): void {
    this.mg = mg;
    this.random = new PseudoRandom(mg.ticks());

    if (!mg.hasPlayer(this.recipientID)) {
      console.warn(
        `DonateTroopExecution recipient ${this.recipientID} not found`,
      );
      this.active = false;
      return;
    }

    this.recipient = mg.player(this.recipientID);
    this.troops ??= mg.config().defaultDonationAmount(this.sender);
    const maxDonation =
      mg.config().maxTroops(this.recipient) -
      this.recipient.troops() -
      this.recipient.workers();
    this.troops = Math.min(this.troops, maxDonation);

    if (this.troops <= 0) {
      this.active = false;
    }
  }

  tick(ticks: number): void {
    if (this.troops === null) throw new Error("not initialized");

    const minTroops = this.getMinTroopsForRelationUpdate();

    if (this.sender.canDonateTroops(this.recipient) && this.send(this.troops)) {
      // Prevent players from just buying a good relation by sending 1% troops. Instead, a minimum is needed, and it's random.
      if (this.troops >= minTroops) {
        this.recipient.updateRelation(this.sender, 50);
      }

      // Only AI nations auto-respond with emojis, human players should not
      if (
        this.recipient.type() === PlayerType.Nation &&
        this.recipient.canSendEmoji(this.sender)
      ) {
        this.mg.addExecution(
          new EmojiExecution(
            this.recipient,
            this.sender.id(),
            this.random.randElement(
              this.troops >= minTroops ? EMOJI_LOVE : EMOJI_DONATION_TOO_SMALL,
            ),
          ),
        );
      }
    } else {
      console.warn(
        `cannot send troops from ${this.sender} to ${this.recipient}`,
      );
    }
    this.active = false;
  }

  /**
   * Normal games: the troops arrive at once. Improved Teams: they leave now and
   * travel by train or ship (TroopConvoyExecution, game/TroopRoute.ts).
   */
  private send(troops: number): boolean {
    if (!this.mg.config().improvedTeams()) {
      return this.sender.donateTroops(this.recipient, troops);
    }
    const route = findTroopRoute(this.mg, this.sender, this.recipient);
    if (route === null) return false;
    const sent = this.sender.sendTroopConvoy(this.recipient, troops);
    if (sent <= 0) return false;
    this.mg.addExecution(
      new TroopConvoyExecution(this.sender, this.recipient, sent, route),
    );
    return true;
  }

  private getMinTroopsForRelationUpdate(): number {
    const { difficulty } = this.mg.config().gameConfig();
    const recipientMaxTroops = this.mg.config().maxTroops(this.recipient);

    switch (difficulty) {
      // ~7.7k - ~9.1k troops (for 100k troops)
      case Difficulty.Easy:
        return this.random.nextInt(
          recipientMaxTroops / 13,
          recipientMaxTroops / 11,
        );
      // ~9.1k - ~11.1k troops (for 100k troops)
      case Difficulty.Medium:
        return this.random.nextInt(
          recipientMaxTroops / 11,
          recipientMaxTroops / 9,
        );
      // ~11.1k - ~14.3k troops (for 100k troops)
      case Difficulty.Hard:
        return this.random.nextInt(
          recipientMaxTroops / 9,
          recipientMaxTroops / 7,
        );
      // ~14.3k - ~20k troops (for 100k troops)
      case Difficulty.Impossible:
        return this.random.nextInt(
          recipientMaxTroops / 7,
          recipientMaxTroops / 5,
        );
      default:
        assertNever(difficulty);
    }
  }

  isActive(): boolean {
    return this.active;
  }

  activeDuringSpawnPhase(): boolean {
    return false;
  }
}
