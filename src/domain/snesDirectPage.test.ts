import { expect, it } from "vitest";
import { decodeSnesInstruction } from "./snesCpu.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import {
  normalizeSnesRegisterBits,
  setSnesWordRegisterBits,
} from "./snesRegisterBits.js";
import { needsSnesDirectPageMode } from "./snesDirectPage.js";
import { ok } from "./result.js";

it("matches E-dependent direct and short-pointer wrapping against concrete masked byte products", () => {
  const context = { e: null, m: true, x: true, c: false } as const;
  const products = [
    [0, 0],
    [255, 0],
    [255, 1],
    [255, 255],
    [254, 0],
    [253, 1],
    [240, 128],
  ] as const;
  for (const [dm, dv] of products)
    for (const [im, iv] of products) {
      const facts = initialSnesFlowFacts(0x1f0);
      setSnesWordRegisterBits(
        facts,
        "d",
        [
          { known_mask: dm, value: dv },
          { known_mask: 255, value: 0x12 },
        ],
        context,
        0,
      );
      setSnesWordRegisterBits(
        facts,
        "x",
        [
          { known_mask: im, value: iv },
          { known_mask: 255, value: 0 },
        ],
        context,
        0,
      );
      normalizeSnesRegisterBits(facts, context);
      const before = structuredClone(facts);
      for (const displacement of [0, 0x7f, 0xfe, 0xff])
        for (const [opcode, indexed, pointer] of [
          [0xa5, false, false],
          [0xb5, true, false],
          [0xb2, false, true],
          [0xa1, true, true],
        ] as const) {
          let different = false;
          for (let d = 0; d < 256 && !different; d++) {
            if ((d & dm) !== dv) continue;
            for (let i = 0; i < 256 && !different; i++) {
              if ((i & im) !== iv) continue;
              const offset = displacement + (indexed ? i : 0),
                base = 0x1200 + d + offset;
              for (let p = 0; p < (pointer ? 2 : 1); p++) {
                const native = (base + p) & 65535;
                const emulation =
                  d === 0
                    ? 0x1200 | ((offset + p) & 255)
                    : pointer && indexed
                      ? (base & 0xff00) | ((base + p) & 255)
                      : native;
                if (native !== emulation) different = true;
              }
            }
          }
          const decoded = decodeSnesInstruction(
            (at) =>
              ok({
                file_offset: at,
                value: at === 0x808000 ? opcode : displacement,
              }),
            0x808000,
            context,
          );
          if (!decoded.ok) throw new Error(decoded.error.message);
          expect(
            needsSnesDirectPageMode(decoded.value, facts),
            JSON.stringify({ dm, dv, im, iv, displacement, opcode }),
          ).toBe(different);
        }
      for (const opcode of [0xa7, 0xb7, 0xd4]) {
        const decoded = decodeSnesInstruction(
          (at) =>
            ok({ file_offset: at, value: at === 0x808000 ? opcode : 255 }),
          0x808000,
          context,
        );
        if (!decoded.ok) throw new Error(decoded.error.message);
        expect(needsSnesDirectPageMode(decoded.value, facts)).toBe(false);
      }
      expect(facts).toEqual(before);
    }
});
