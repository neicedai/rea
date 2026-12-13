import { expect, it } from "vitest";
import { snesRestoredStackCopyOffset } from "./snesStackCopyGeometry.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { decodeSnesInstruction } from "./snesCpu.js";
import { ok } from "./result.js";

it("derives restored source-word differences from literal push/pull addresses at page and word wraps", () => {
  let examined = 0;
  for (const [sourceE, nativePush, pushed] of [
    [false, false, 1],
    [false, false, 2],
    [true, false, 1],
    [true, true, 2],
    [false, true, 2],
  ] as const) {
    const sourceContext = {
      e: sourceE,
      m: !nativePush && pushed === 2 ? false : true,
      x: true,
      c: false,
    };
    const decoded = decodeSnesInstruction(
      () => ok({ file_offset: 0, value: nativePush ? 0x0b : 0x48 }),
      0x808000,
      sourceContext,
    );
    if (!decoded.ok) throw new Error(decoded.error.message);
    for (const [e, nativePull, count] of [
      [false, false, 1],
      [false, false, 2],
      [false, true, 2],
      [true, false, 1],
      [true, true, 2],
    ] as const)
      for (const sp of [
        0, 1, 0xfe, 0xff, 0x100, 0x101, 0x1fc, 0x1fd, 0x1fe, 0x1ff, 0x200,
        0x201, 65535,
      ]) {
        if (e && (sp < 256 || sp >= 512)) continue;
        const address =
          e && !nativePull ? 256 + ((sp + 1) % 256) : (sp + 1) % 65536;
        const origin =
          sourceE && !nativePush
            ? 256 + ((address + pushed - 1) % 256)
            : (address + pushed - 1) % 65536;
        if (sourceE && (origin < 256 || origin >= 512)) continue;
        const written =
          sourceE && !nativePush
            ? 256 + ((origin - pushed + 1 + 256) % 256)
            : (origin - pushed + 1 + 65536) % 65536;
        if (written !== address) continue;
        const after = e ? 256 + ((sp + count) % 256) : (sp + count) % 65536;
        const result = snesRestoredStackCopyOffset(
          initialSnesFlowFacts(sp),
          { e, m: count === 1, x: true, c: false },
          { instruction: decoded.value, facts: initialSnesFlowFacts(origin) },
          pushed,
          count,
          nativePull,
        );
        expect(
          result,
          JSON.stringify({
            sourceE,
            nativePush,
            pushed,
            e,
            nativePull,
            count,
            sp,
            origin,
            after,
          }),
        ).toBe((origin - after + 65536) % 65536);
        examined++;
      }
  }
  expect(examined).toBeGreaterThan(100);
});

it("keeps ambiguous page projection unresolved and uses the actual producer page to exclude incompatible pull candidates", () => {
  const context = { e: true, m: true, x: true, c: false };
  const make = (e: boolean) => {
    const d = decodeSnesInstruction(
      () => ok({ file_offset: 0, value: 0x0b }),
      0x808000,
      { ...context, e },
    );
    if (!d.ok) throw new Error(d.error.message);
    return { instruction: d.value, facts: initialSnesFlowFacts() };
  };
  const before = {
    ...initialSnesFlowFacts(),
    sp_bits: { known_mask: 0xfffc, value: 0x1fc, origin_state: 1 },
  };
  expect(
    snesRestoredStackCopyOffset(before, context, make(false), 2, 2, true),
  ).toBeUndefined();
  expect(
    snesRestoredStackCopyOffset(
      {
        ...before,
        sp_bits: { known_mask: 0xfffe, value: 0x1fe, origin_state: 1 },
      },
      context,
      make(false),
      2,
      2,
      true,
    ),
  ).toBe(256);
  expect(
    snesRestoredStackCopyOffset(before, context, make(true), 2, 2, true),
  ).toBe(0);
});
