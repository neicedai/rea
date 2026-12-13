import { expect, it } from "vitest";
import { snesStackPushCaller } from "./snesDiscoveryStack.js";
import { initialSnesFlowFacts, type SnesStackByte } from "./snesControlFlow.js";

const byte = (
  index: number,
  parent_index: number | null,
  physical_address: number | null,
): SnesStackByte => ({
  index,
  parent_index,
  physical_address,
  origin_state: 0,
  value: 0x6b,
  role: "data",
  frame_index: null,
  byte_facts: null,
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
});
it("matches literal physical overlaps and correlated opaque ring slots without treating null positions as independent", () => {
  for (const e of [false, true])
    for (const native of [false, true])
      for (const sp of [0x100, 0x101, 0x1fe, 0x1ff])
        for (const height of [0, 1, 253, 254, 255, 256])
          for (const count of [1, 2, 3]) {
            const context = { e, m: true, x: true, c: false };
            const positions = Array.from({ length: height }, (_, i) =>
              e ? 0x100 | ((sp + i + 1) & 255) : (sp + i + 1) & 65535,
            );
            const pool = positions
              .toReversed()
              .map((p, i) => byte(i, i === 0 ? null : i - 1, p));
            const facts = {
              ...initialSnesFlowFacts(sp),
              stack_index: pool.at(-1)?.index ?? null,
              stack_height: height,
            };
            let raw = sp;
            const addresses = Array.from({ length: count }, () => {
              const at = raw;
              raw =
                e && !native ? 0x100 | ((raw - 1) & 255) : (raw - 1) & 65535;
              return at;
            });
            const target = e && native ? 0x100 | (raw & 255) : raw;
            const plan = {
              addresses,
              sp: target,
              bits: { known_mask: 65535, value: target },
              domain: null,
              reason: null,
            };
            const first = positions.findIndex((p) => addresses.includes(p));
            const result = snesStackPushCaller(
              facts,
              context,
              pool,
              [],
              plan,
              native,
            );
            expect(result.stack_height).toBe(first === -1 ? height : first);
            expect(result.sp_value).toBe(sp);
            if (e && !native) {
              const opaque = pool.map((b) => ({
                ...b,
                physical_address: null,
              }));
              const unknown = { ...facts, sp_value: null };
              const retained = snesStackPushCaller(
                unknown,
                context,
                opaque,
                [],
                {
                  ...plan,
                  addresses: Array<number | null>(count).fill(null),
                  sp: null,
                  bits: { known_mask: 0xff00, value: 0x100 },
                },
              );
              expect(retained.stack_height).toBe(Math.min(height, 256 - count));
              expect(retained.sp_value).toBeNull();
            }
          }
  const positions = [
    0xff,
    0x100,
    ...Array.from({ length: 255 }, (_, i) => 0x101 + i),
  ];
  const pool = positions
    .toReversed()
    .map((p, i) => byte(i, i === 0 ? null : i - 1, p));
  const facts = {
    ...initialSnesFlowFacts(0x1fe),
    stack_index: pool.length - 1,
    stack_height: pool.length,
  };
  const plan = {
    addresses: [0x1fe, 0x1fd, 0x1fc],
    sp: 0x1fb,
    bits: { known_mask: 65535, value: 0x1fb },
    domain: null,
    reason: null,
  };
  expect(
    snesStackPushCaller(
      facts,
      { e: true, m: true, x: true, c: false },
      pool,
      [],
      plan,
    ).stack_height,
  ).toBe(253);
});
