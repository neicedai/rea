import { expect, it } from "vitest";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { snesDataAccess } from "./snesDataAddress.js";
import {
  normalizeSnesRegisterBits,
  setSnesWordRegisterBits,
  setSnesRegisterBits,
} from "./snesRegisterBits.js";
import { bindSnesValuePredicate } from "./snesValuePredicate.js";
import { ok } from "./result.js";
import { snesCurrentFlagSupportMask } from "./snesConditionSupport.js";

const physical = (address: number): number | null => {
  const bank = address >>> 16,
    offset = address & 65535;
  return bank === 0x7e
    ? offset
    : bank === 0x7f
      ? 65536 + offset
      : (bank <= 0x3f || (bank >= 0x80 && bank <= 0xbf)) && offset < 0x2000
        ? offset
        : null;
};
const instructionAt = (bytes: number[], context: SnesCpuDecodeContext) => {
  const instruction = decodeSnesInstruction(
    (address) => ok({ value: bytes[address - 0x8000]!, file_offset: address }),
    0x8000,
    context,
  );
  if (!instruction.ok) throw new Error("Missing authored write instruction");
  return instruction.value;
};

it("qualifies high scalar bytes by their word mode while keeping pointer reads in the original mode", () => {
  for (const [opcode, context] of [
    [0x85, { e: null, m: null, x: true, c: false }],
    [0x86, { e: null, m: true, x: null, c: false }],
  ] as const) {
    const instruction = instructionAt([opcode, 255], context);
    const facts = { ...initialSnesFlowFacts(), d_value: 0xff00 };
    const beforeInstruction = structuredClone(instruction),
      beforeFacts = structuredClone(facts);
    const access = snesDataAccess(instruction, facts, () => {
      throw new Error("A direct operand cannot read a pointer");
    });
    expect(access.at(0).address).toBe(0xffff);
    expect(access.at(1).address).toBe(0);
    expect(access.wramRanges(1)).toEqual([{ start: 0, end: 1 }]);
    expect(
      access.readEffect([{ position: 1, mandatory: false }]) !== "none",
    ).toBe(false);
    expect(access.at(2).address).toBeNull();
    expect(access.wramRanges(2)).toEqual([]);
    expect(instruction).toEqual(beforeInstruction);
    expect(facts).toEqual(beforeFacts);
  }
  for (const [opcode, context, expected] of [
    [0xd4, { e: true, m: true, x: true, c: false }, [0xffff, 0]],
    [0xb2, { e: true, m: true, x: true, c: false }, [0xffff, 0xff00]],
    [0xb2, { e: null, m: null, x: true, c: false }, [0xffff]],
  ] as const) {
    const instruction = instructionAt([opcode, 255], context);
    const read: number[] = [];
    const access = snesDataAccess(
      instruction,
      { ...initialSnesFlowFacts(), d_value: 0xff00, dbr_value: 0 },
      (address) => {
        read.push(address);
        return {
          source: "unavailable",
          cpu_address: address,
          value: null,
          reason: "Literal unavailable pointer value",
        };
      },
    );
    expect(read).toEqual(expected);
    for (const position of [0, 1]) {
      access.at(position);
      access.wramRanges(position);
      access.readEffect([{ position, mandatory: false }]);
    }
    expect(read).toEqual(expected);
    if (context.e === null) {
      expect(access.pointer?.source_bytes).toHaveLength(1);
      expect(access.pointer?.value).toBeNull();
    }
  }
});

it("bounds partial direct-page writes and port queries against complete concrete D/index domains", () => {
  let compared = 0;
  for (const [mask, value] of [
    [0xff00, 0x800],
    [0xfeff, 0x800],
    [0xff80, 0xff80],
    [0xffff, 0x1200],
    [0xff00, 0x2100],
  ])
    for (const e of [false, true, null]) {
      const context = { e, m: e === true ? true : null, x: true, c: false },
        facts = initialSnesFlowFacts();
      setSnesWordRegisterBits(
        facts,
        "d",
        [
          { known_mask: mask! & 255, value: value! & 255 },
          { known_mask: mask! >>> 8, value: value! >>> 8 },
        ],
        context,
        0,
      );
      normalizeSnesRegisterBits(facts, context);
      const access = snesDataAccess(
        instructionAt([0x95, 0x80], context),
        facts,
        () => {
          throw new Error("No pointer read");
        },
      );
      for (const position of [0, 1]) {
        if (position === 1 && e === true) {
          expect(access.wramRanges(position)).toEqual([]);
          expect(
            access.readEffect([{ position, mandatory: false }]) !== "none",
          ).toBe(false);
          expect(access.at(position).address).toBeNull();
          compared++;
          continue;
        }
        const ranges = access.wramRanges(position);
        let missed = false,
          port = false,
          outside = false;
        for (let d = 0; d < 65536; d++) {
          if ((d & mask!) !== value) continue;
          for (let x = 0; x < 256; x++)
            for (const mode of position === 1
              ? [false]
              : e === null
                ? [false, true]
                : [e]) {
              const address =
                mode && (d & 255) === 0
                  ? d | ((0x80 + x + position) & 255)
                  : (d + 0x80 + x + position) & 65535;
              port ||= address === 0x2180;
              const offset = physical(address);
              outside ||= offset === null;
              if (
                ranges !== null &&
                (offset === null ||
                  !ranges.some((r) => r.start <= offset && offset < r.end))
              )
                missed = true;
            }
        }
        expect(missed, JSON.stringify({ mask, value, e, position })).toBe(
          false,
        );
        if (outside) expect(ranges).toBe(null);
        if (port)
          expect(
            access.readEffect([{ position, mandatory: false }]) !== "none",
          ).toBe(true);
        if (ranges !== null) expect(ranges.length).toBeLessThanOrEqual(2);
        compared++;
      }
    }
  expect(compared).toBe(30);
});

it("matches partial bank carry and wrap port admission against every concrete compatible DBR", () => {
  const context = { e: false, m: false, x: false, c: false };
  let compared = 0;
  for (const [mask, value] of [
    [0xfe, 0x7e],
    [0xfe, 0x7c],
    [0xfe, 0xfe],
    [0x40, 0x40],
    [0x40, 0],
    [0, 0],
  ])
    for (const [operand, index] of [
      [0x2180, 0],
      [0xffff, 0x2181],
      [0x2800, 0],
      [0xfff0, 0xff],
    ]) {
      const facts = initialSnesFlowFacts();
      setSnesRegisterBits(
        facts,
        "dbr",
        { known_mask: mask!, value: value! },
        context,
        0,
        0,
      );
      setSnesWordRegisterBits(
        facts,
        "x",
        [
          { known_mask: 255, value: index! & 255 },
          { known_mask: 255, value: index! >>> 8 },
        ],
        context,
        0,
      );
      normalizeSnesRegisterBits(facts, context);
      const access = snesDataAccess(
        instructionAt([0xbd, operand! & 255, operand! >>> 8], context),
        facts,
        () => {
          throw new Error("No pointer read");
        },
      );
      for (const position of [0, 1]) {
        const ranges = access.wramRanges(position);
        let possible = false,
          missed = false;
        for (let bank = 0; bank < 256; bank++) {
          if ((bank & mask!) !== value) continue;
          const address =
              (bank * 65536 + operand! + index! + position) & 0xffffff,
            offset = physical(address);
          possible ||=
            (address & 65535) === 0x2180 && ((address >>> 16) & 0x40) === 0;
          if (
            ranges !== null &&
            (offset === null ||
              !ranges.some((r) => r.start <= offset && offset < r.end))
          )
            missed = true;
        }
        expect(
          access.readEffect([{ position, mandatory: false }]) !== "none",
          JSON.stringify({ mask, value, operand, index, position }),
        ).toBe(possible);
        expect(missed).toBe(false);
        compared++;
      }
    }
  expect(compared).toBe(48);
});

it("bounds ordinary write envelopes against complete forward index domains without selecting an address", () => {
  let qualified = 0,
    rejected = 0;
  for (const shape of [
    { op: 0x9f, operand: 0x2800, bank: 0x7e, e: false },
    { op: 0x9f, operand: 0xfff0, bank: 0x7f, e: false },
    { op: 0x9d, operand: 0xfff0, bank: 0x7e, e: false },
    { op: 0x99, operand: 0x1fff, bank: 0, e: false },
    { op: 0x9d, operand: 0x2180, bank: 0x80, e: false },
    { op: 0x95, operand: 0x80, bank: 0, d: 0xff80, e: false },
    { op: 0x95, operand: 0xff, bank: 0, d: 0x1200, e: true },
    { op: 0x95, operand: 0xff, bank: 0, d: 0x1200, e: null },
    { op: 0x96, operand: 0xff, bank: 0, d: 0x1201, e: true },
    { op: 0x95, operand: 0x80, bank: 0, d: 0x1f80, e: null },
  ])
    for (const byte of shape.e === false ? [true, false] : [true])
      for (const [mask, value] of [
        [0, 0],
        [0xfff0, 0],
        [0xfffe, 0],
        [0xfffe, 0xfe],
        [0xffff, 0xff],
      ]) {
        const context = {
          e: shape.e,
          m: shape.e === true ? true : null,
          x: byte,
          c: false,
        };
        const facts = {
          ...initialSnesFlowFacts(),
          d_value: shape.d ?? 0,
          dbr_value: shape.bank,
        };
        const indexName = shape.op === 0x99 || shape.op === 0x96 ? "y" : "x";
        setSnesWordRegisterBits(
          facts,
          indexName,
          [
            { known_mask: mask! & 255, value: value! & 255 },
            { known_mask: mask! >>> 8, value: value! >>> 8 },
          ],
          context,
          0,
        );
        normalizeSnesRegisterBits(facts, context);
        const instruction = instructionAt(
          [shape.op, shape.operand & 255, shape.operand >>> 8, shape.bank],
          context,
        );
        const access = snesDataAccess(instruction, facts, () => {
          throw new Error("Flat writes read no pointer");
        });
        for (const position of [0, 1]) {
          if (
            position === 1 &&
            (shape.op === 0x96 ? byte : context.m) === true
          ) {
            expect(access.wramRanges(position)).toEqual([]);
            expect(
              access.readEffect([{ position, mandatory: false }]) !== "none",
            ).toBe(false);
            continue;
          }
          const ranges = access.wramRanges(position);
          let outside = false,
            missed = false;
          for (let index = 0; index <= (byte ? 255 : 65535); index++) {
            if ((index & mask!) !== value) continue;
            for (const e of position === 1
              ? [false]
              : shape.e === null
                ? [false, true]
                : [shape.e]) {
              const address =
                shape.d === undefined
                  ? (shape.bank * 65536 + shape.operand + index + position) &
                    0xffffff
                  : e && (shape.d & 255) === 0
                    ? shape.d | ((shape.operand + index + position) & 255)
                    : (shape.d + shape.operand + index + position) & 65535;
              const offset = physical(address);
              outside ||= offset === null;
              if (
                ranges !== null &&
                (offset === null ||
                  !ranges.some(
                    (range) => range.start <= offset && offset < range.end,
                  ))
              )
                missed = true;
            }
          }
          expect(
            missed,
            JSON.stringify({ shape, byte, mask, value, position }),
          ).toBe(false);
          if (outside) expect(ranges).toBe(null);
          if (ranges === null) rejected++;
          else {
            qualified++;
            expect(ranges.length).toBeLessThanOrEqual(2);
          }
        }
      }
  expect(qualified).toBeGreaterThan(50);
  expect(rejected).toBeGreaterThan(10);
});

it("keeps partial pointer and SP write bounds conservative without choosing their unknown bytes", () => {
  const context = { e: false, m: false, x: true, c: false };
  for (const bankPartial of [false, true]) {
    const values = bankPartial
      ? [
          { known_mask: 0xf0, value: 0x80 },
          { known_mask: 255, value: 0x28 },
          { known_mask: 0xfe, value: 0x7e },
        ]
      : [
          { known_mask: 0, value: 0 },
          { known_mask: 255, value: 0x28 },
          { known_mask: 255, value: 0x7e },
        ];
    const facts = { ...initialSnesFlowFacts(), d_value: 0, dbr_value: 0x7e };
    setSnesWordRegisterBits(
      facts,
      "y",
      [
        { known_mask: 0xf0, value: 0 },
        { known_mask: 255, value: 0 },
      ],
      context,
      0,
    );
    const access = snesDataAccess(
      instructionAt([0x97, 0x20], context),
      facts,
      (address) => {
        const bits = values[address - 0x20]!;
        return {
          source: "ram",
          cpu_address: address,
          ram_offset: address,
          write_index: null,
          value: bits.known_mask === 255 ? bits.value : null,
        };
      },
      (byte) => {
        if (byte.cpu_address === null)
          throw new Error("Expected addressed pointer");
        return values[byte.cpu_address - 0x20]!;
      },
    );
    expect(access.pointer?.value).toBe(null);
    expect(access.pointer?.data_address).toBe(null);
    for (const position of [0, 1]) {
      const ranges = access.wramRanges(position)!;
      expect(ranges.length).toBeLessThanOrEqual(2);
      let missed = false;
      for (const bank of bankPartial ? [0x7e, 0x7f] : [0x7e])
        for (let low = 0; low < 256; low++) {
          if ((low & values[0]!.known_mask) !== values[0]!.value) continue;
          for (let index = 0; index < 16; index++) {
            const offset = physical(
              bank * 65536 + 0x2800 + low + index + position,
            )!;
            missed ||= !ranges.some(
              (range) => range.start <= offset && offset < range.end,
            );
          }
        }
      expect(missed).toBe(false);
    }
  }
  const facts = {
    ...initialSnesFlowFacts(),
    sp_bits: { known_mask: 0xff00, value: 0x800, origin_state: 0 },
  };
  const access = snesDataAccess(
    instructionAt([0x83, 0x10], context),
    facts,
    () => {
      throw new Error("No stack data pointer");
    },
  );
  expect(access.at(0).address).toBe(null);
  expect(access.wramRanges(0)).toEqual([{ start: 0x810, end: 0x910 }]);
  expect(access.wramRanges(1)).toEqual([{ start: 0x811, end: 0x911 }]);
});

it("matches fixed-port inverse checks against complete forward masked-index domains", () => {
  const cases = [
    { opcode: 0xbd, operand: 0x4000, bank: 0x7e },
    { opcode: 0xb9, operand: 0xffff, bank: 0xff },
    { opcode: 0xbf, operand: 0xffff, bank: 0x7f },
    { opcode: 0xbf, operand: 0xffff, bank: 0xff },
    { opcode: 0xbd, operand: 0x2180, bank: null },
    { opcode: 0xbd, operand: 0x217f, bank: 0x3f },
    { opcode: 0xbd, operand: 0x2180, bank: 0xbf },
    { opcode: 0xb5, operand: 0xff, bank: 0, direct: 0 },
    { opcode: 0xb5, operand: 0x40, bank: 0, direct: 0x2100 },
    { opcode: 0xb6, operand: 0xff, bank: 0, direct: 0x2101 },
  ];
  let comparisons = 0;
  for (const shape of cases)
    for (const byte of [false, true])
      for (const emulation of shape.direct === undefined
        ? [false]
        : byte
          ? [false, true, null]
          : [false])
        for (const [mask, value] of [
          [0, 0],
          [0xf0, 0],
          [0xff00, 0],
          [0xfff0, 0x2170],
          [0xffff, 0x80],
        ] as const)
          for (const predicate of [null, "nonzero", "nonnegative"] as const) {
            const context: SnesCpuDecodeContext = {
              e: emulation,
              m: emulation === true ? true : null,
              x: byte,
              c: false,
            };
            if (byte && (value & mask & 0xff00) !== 0) continue;
            const facts = {
              ...initialSnesFlowFacts(),
              dbr_value: shape.bank,
              d_value: shape.direct ?? 0,
            };
            const register =
              shape.opcode === 0xb9 || shape.opcode === 0xb6 ? "y" : "x";
            setSnesWordRegisterBits(
              facts,
              register,
              [
                { known_mask: mask & 255, value: value & 255 },
                { known_mask: mask >>> 8, value: value >>> 8 },
              ],
              context,
              0,
            );
            normalizeSnesRegisterBits(facts, context);
            if (predicate !== null) {
              bindSnesValuePredicate(
                facts,
                register,
                byte,
                0,
                snesCurrentFlagSupportMask(facts, context.c),
              );
              facts.condition_flags = {
                negative: predicate === "nonnegative" ? false : null,
                zero: predicate === "nonzero" ? false : null,
                overflow: null,
              };
            }
            const bytes = [
              shape.opcode,
              shape.operand & 255,
              shape.operand >>> 8,
              shape.bank ?? 0,
            ];
            const instruction = instructionAt(bytes, context);
            const access = snesDataAccess(instruction, facts, (address) => ({
              source: "unavailable",
              cpu_address: address,
              value: null,
              reason: "Not a selected operand",
            }));
            for (const position of [0, 1]) {
              if (
                position === 1 &&
                (shape.opcode === 0xb6 ? byte : context.m) === true
              ) {
                expect(
                  access.readEffect([{ position, mandatory: false }]) !==
                    "none",
                ).toBe(false);
                expect(access.wramRanges(position)).toEqual([]);
                continue;
              }
              let possible = false,
                admitted = false;
              for (
                let index = 0;
                index <= (byte ? 255 : 65535) && !possible;
                index++
              ) {
                if (
                  (index & mask) !== value ||
                  (predicate === "nonzero" && index === 0) ||
                  (predicate === "nonnegative" &&
                    (index & (byte ? 128 : 32768)) !== 0)
                )
                  continue;
                admitted = true;
                for (const e of position === 1
                  ? [false]
                  : emulation === null
                    ? [false, true]
                    : [emulation]) {
                  const address =
                    shape.direct === undefined
                      ? ((shape.bank ?? 0) * 65536 +
                          shape.operand +
                          index +
                          position) &
                        0xffffff
                      : e && (shape.direct & 255) === 0
                        ? shape.direct |
                          ((shape.operand + index + position) & 255)
                        : (shape.direct + shape.operand + index + position) &
                          65535;
                  if (
                    (address & 65535) === 0x2180 &&
                    ((address >>> 16) & 0x40) === 0
                  )
                    possible = true;
                }
              }
              // Contradictory register/flag combinations have no admitted CPU state.
              if (!admitted) continue;
              expect(
                access.readEffect([{ position, mandatory: false }]) !== "none",
                JSON.stringify({
                  shape,
                  byte,
                  emulation,
                  mask,
                  value,
                  predicate,
                  position,
                }),
              ).toBe(possible);
              comparisons++;
            }
          }
  expect(comparisons).toBeGreaterThan(500);
});
