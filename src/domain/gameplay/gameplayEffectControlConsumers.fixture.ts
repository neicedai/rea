import { snesStateChangeFixture } from "./gameplayStateChanges.fixture.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";

/** Input guard, game-mode RAM guard, candidate INC, then an inner shared store. */
export async function gameplayEffectControlConsumerFixture() {
  const fixture = await snesStateChangeFixture([
    0xad,
    0x18,
    0x42, // LDA controller word low; native value unknown.
    0x29,
    0x80, // AND #$80.
    0xf0,
    0x0f, // BEQ outside the complete local decision prefix.
    0xad,
    0x05,
    0x09, // LDA candidate mode byte (meaning unknown).
    0x29,
    0x01, // AND #1.
    0xf0,
    0x03, // BEQ the shared inner store sequence.
    0xee,
    0x00,
    0x09, // INC $0900, candidate before shared ROM frontier.
    0xa9,
    0x00,
    0x8d,
    0x01,
    0x09, // STA $0901 is reachable from both inner outcomes.
    0x80,
    0xfe, // Shared ROM code frontier: a polling tail loop.
  ]);
  return { ...fixture, clues: projectCartridgeGameplayClues(fixture.source) };
}
