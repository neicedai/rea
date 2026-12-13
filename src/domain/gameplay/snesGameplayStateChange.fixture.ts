import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

/** Independent second root: every input value is initialized by this root itself. */
export const snesGameplayStateChangeFixtureCase = {
  root: 0x808100,
  program: [
    0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0x10, 0x09, 0xee, 0x10, 0x09, 0xe2,
    0x20, 0xa9, 0x0f, 0x8d, 0x12, 0x09, 0xa9, 0x80, 0x0c, 0x12, 0x09, 0xa9,
    0x04, 0x1c, 0x12, 0x09, 0x9c, 0x13, 0x09, 0xad, 0x12, 0x09, 0xc9, 0x8b,
    0xf0, 0x01, 0xdb, 0xdb,
  ],
  word_store: 0x808105,
  word_increment: 0x808108,
  byte_store: 0x80810f,
  bit_set: 0x808114,
  bit_clear: 0x808119,
  zero_store: 0x80811c,
  reload: 0x80811f,
  compare: 0x808122,
  branch: 0x808124,
  branch_target: 0x808127,
  threshold: 0x8b,
  word_low: 0x910,
  word_high: 0x911,
  flags: 0x912,
  cleared: 0x913,
  main_unresolved_jump: 0x808010,
} as const;

export function snesGameplayStateChangeFixtureBytes() {
  const fixture = snesGameplayFixtureBytes("flow-button");
  fixture.bytes.set([0x6c, 0x02, 0x09], 512 + 0x10);
  fixture.bytes.set(snesGameplayStateChangeFixtureCase.program, 512 + 0x100);
  return {
    ...fixture,
    extra_roots: [snesGameplayStateChangeFixtureCase.root],
    state_changes: snesGameplayStateChangeFixtureCase,
  };
}
