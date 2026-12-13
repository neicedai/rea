import { expect, it } from "vitest";
import { initialSnesFlowFacts, type SnesStackByte } from "./snesControlFlow.js";
import { SnesStackView } from "./snesStackView.js";

const bytes: SnesStackByte[] = Array.from({ length: 256 }, (_, index) => ({
  index,
  parent_index: index === 0 ? null : index - 1,
  origin_state: 0,
  physical_address: null,
  value: index,
  byte_facts: null,
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
  frame_index: null,
  role: "data",
}));

it("matches word-relative reads to every emulation SP bit product without selecting a physical SP", () => {
  let products = 0;
  const context = { e: true, m: true, x: true, c: false };
  for (let mask = 0; mask < 256; mask++) {
    let value = mask;
    for (;;) {
      const candidates = Array.from(
        { length: 256 },
        (_, low) => 0x100 | low,
      ).filter((sp) => (sp & mask) === value);
      const facts = {
        ...initialSnesFlowFacts(mask === 255 ? 0x100 | value : null),
        stack_index: 255,
        stack_height: 256,
        sp_bits:
          mask === 0 || mask === 255
            ? null
            : { known_mask: mask, value, origin_state: 0 },
      };
      const view = new SnesStackView(bytes, facts, context);
      for (const displacement of [0, 1, 2, 127, 128, 254, 255, 256]) {
        const matches = candidates.every(
          (sp) =>
            ((sp + displacement) & 65535) ===
            (0x100 | ((sp + displacement) & 255)),
        );
        const depth = (displacement - 1) & 255;
        expect(
          view.readRelative(displacement, 256)?.index,
          JSON.stringify({ mask, value, displacement }),
        ).toBe(matches ? 255 - depth : undefined);
        // A populated ancestry cache never grants a byte beyond the new live bound.
        expect(view.readRelative(displacement, depth)).toBeUndefined();
      }
      products++;
      if (value === 0) break;
      value = (value - 1) & mask;
    }
  }
  expect(products).toBe(6561);
});
