import { expect, it } from "vitest";
import { err, ok } from "./result.js";
import {
  decodeSnesInstruction,
  initialSnesDecodeContext,
  normalizeSnesDecodeContext,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import { snesCpuDecodeContextSchema } from "./snesDisassembly.js";
import {
  restoreSnesStatus,
  snesSavedStatusByte,
  snesSavedStatusBreak,
  snesStackValueBits,
} from "./snesStatus.js";
import type { SnesStackValue } from "./snesControlFlow.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";

const run = async (
  main: readonly number[],
  extra: Partial<SnesDiscoveryRoot> = {},
  pieces: readonly (readonly [number, readonly number[]])[] = [],
) => {
  const rom = new Map<number, number>();
  for (const [address, code] of [[0x808000, main] as const, ...pieces])
    code.forEach((value, offset) => rom.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = rom.get(address) ?? rom.get(address | 0x800000);
        return value === undefined
          ? err("Outside authored ROM")
          : ok({ value, file_offset: address & 0x7fffff });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: null, m: true, x: true, c: false },
          stack_pointer: 0x1f0,
          direct_page: 0,
          data_bank: 0,
          ...extra,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};
const named = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};
const matched = (graph: SnesCodeDiscovery, mnemonic: string) => {
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: named(graph, mnemonic).index,
      kind: "return",
      admission: "followed",
      frame_index: expect.any(Number),
    }),
  );
};
const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];

const physicalModes = [false, true].flatMap((e) =>
  [false, true].flatMap((m) =>
    [false, true].flatMap((x) =>
      e && (!m || !x) ? [] : [false, true].map((c) => ({ e, m, x, c })),
    ),
  ),
);
const common = (
  states: readonly SnesCpuDecodeContext[],
): SnesCpuDecodeContext => {
  const field = (key: keyof SnesCpuDecodeContext) =>
    states.every((state) => state[key] === states[0]![key])
      ? states[0]![key]
      : null;
  return { e: field("e"), m: field("m"), x: field("x"), c: field("c") };
};
const rawStatus = (value: number | null, known_mask = 255): SnesStackValue => ({
  value: known_mask === 255 ? value : null,
  byte_facts:
    known_mask === 255
      ? null
      : {
          known_mask,
          value: value! & known_mask,
          origin_state: 0,
          origin_byte: 0,
        },
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
});

it("matches mode closure and every status-changing opcode against independent concrete CPU states", () => {
  const choices = [null, false, true] as const;
  const programs = [
    [0x18],
    [0x38],
    [0xfb],
    [0x28],
    [0x40],
    ...[0, 0x10, 0x20, 0x30, 0x31].flatMap((mask) => [
      [0xc2, mask],
      [0xe2, mask],
    ]),
  ];
  for (const e of choices)
    for (const m of choices)
      for (const x of choices)
        for (const c of choices) {
          const input = { e, m, x, c };
          const admitted = physicalModes.filter((state) =>
            (Object.keys(input) as (keyof typeof input)[]).every(
              (key) => input[key] === null || state[key] === input[key],
            ),
          );
          if (!admitted.length) continue;
          const expected = common(admitted);
          expect(initialSnesDecodeContext("caller", input)).toEqual(expected);
          expect(normalizeSnesDecodeContext(input)).toEqual(expected);
          expect(normalizeSnesDecodeContext(expected)).toBe(expected);
          expect(snesCpuDecodeContextSchema.safeParse(expected).success).toBe(
            true,
          );
          if (JSON.stringify(input) !== JSON.stringify(expected))
            expect(snesCpuDecodeContextSchema.safeParse(input).success).toBe(
              false,
            );
          for (const code of programs) {
            const decoded = decodeSnesInstruction(
              (address) =>
                ok({ value: code[address - 0x808000]!, file_offset: address }),
              0x808000,
              input,
            );
            if (!decoded.ok) throw new Error(decoded.error.message);
            const next = admitted.flatMap((state) => {
              const [op, mask = 0] = code;
              if (op === 0x28 || op === 0x40)
                return physicalModes.filter(
                  (candidate) => candidate.e === state.e,
                );
              if (op === 0xfb)
                return [
                  {
                    e: state.c,
                    c: state.e,
                    m: state.c || state.m,
                    x: state.c || state.x,
                  },
                ];
              if (op === 0x18 || op === 0x38)
                return [{ ...state, c: op === 0x38 }];
              const set = op === 0xe2;
              return [
                {
                  e: state.e,
                  m: state.e || (mask & 0x20 ? set : state.m),
                  x: state.e || (mask & 0x10 ? set : state.x),
                  c: mask & 1 ? set : state.c,
                },
              ];
            });
            expect(decoded.value.context_before).toEqual(expected);
            expect(decoded.value.context_after).toEqual(common(next));
          }
          expect(input).toEqual({ e, m, x, c });
        }
});

it("matches restored partial P with every native/emulation alternative without restoring source E", () => {
  for (const e of [null, false, true] as const)
    for (const mask of [0, 255, 0x30, 0x20, 0x10, 0xcf])
      for (let value = 0; value < 256; value++) {
        if ((value & ~mask) !== 0) continue;
        const context = { e, m: true, x: true, c: null };
        const expected = [];
        const statuses: number[] = [];
        for (const mode of e === null ? [false, true] : [e])
          for (let p = 0; p < 256; p++) {
            if ((p & mask) !== value) continue;
            expected.push({
              e: mode,
              m: mode || (p & 0x20) !== 0,
              x: mode || (p & 0x10) !== 0,
              c: (p & 1) !== 0,
            });
            statuses.push(p);
          }
        const restored = restoreSnesStatus(context, rawStatus(value, mask));
        expect(restored.context).toEqual(common(expected));
        const flag = (bit: number) => {
          const values = statuses.map((p) => (p & bit) !== 0);
          return values.every((item) => item === values[0]) ? values[0] : null;
        };
        expect(restored.condition_flags).toEqual({
          negative: flag(128),
          overflow: flag(64),
          zero: flag(2),
        });
        expect(restored.interrupt_disable).toBe(flag(4));
        expect(restored.decimal_mode).toBe(flag(8));
      }
  expect(
    restoreSnesStatus({ e: null, m: false, x: true, c: true }, rawStatus(0x30))
      .context,
  ).toEqual({ e: false, m: true, x: true, c: false });
  const savedNative: SnesStackValue = {
    ...rawStatus(0),
    status_context: { e: false, m: false, x: false, c: false },
    status_interrupt_disable: false,
    status_decimal_mode: false,
    status_condition_flags: { negative: false, zero: false, overflow: false },
  };
  expect(
    restoreSnesStatus({ e: null, m: true, x: true, c: true }, savedNative)
      .context,
  ).toEqual({ e: null, m: null, x: null, c: false });
});

it("encodes saved P as the common bits of possible modes and retains conditional emulation B", () => {
  const facts = {
    interrupt_disable: true,
    decimal_mode: true,
    condition_flags: { negative: true, zero: false, overflow: false },
  };
  for (const e of [null, false, true] as const)
    for (const m of [null, false, true] as const)
      for (const x of [null, false, true] as const) {
        if (
          (e === true && (m !== true || x !== true)) ||
          (e === null && (m === false || x === false))
        )
          continue;
        const context = { e, m, x, c: true };
        const admitted = physicalModes.filter(
          (state) =>
            state.c &&
            (e === null || state.e === e) &&
            (m === null || state.m === m) &&
            (x === null || state.x === x),
        );
        for (const source of ["php", "nmi", "irq", "brk", "cop"] as const) {
          const b = source !== "nmi" && source !== "irq";
          const values = admitted.map(
            (state) =>
              0x8d |
              (state.e
                ? 0x20 | (b ? 0x10 : 0)
                : (state.m ? 0x20 : 0) | (state.x ? 0x10 : 0)),
          );
          const first = values[0]!;
          const mask = values.reduce(
            (known, value) => known & ~(first ^ value),
            255,
          );
          expect(snesSavedStatusBreak(context, source)).toBe(
            e === false ? null : b,
          );
          expect(snesSavedStatusByte(context, facts, source)).toBe(
            mask === 255 ? first : null,
          );
          expect(
            snesStackValueBits({
              ...rawStatus(null),
              status_context: context,
              status_interrupt_disable: true,
              status_decimal_mode: true,
              status_condition_flags: facts.condition_flags,
              status_emulation_break: e === false ? null : b,
            }),
          ).toEqual({ known_mask: mask, value: first & mask });
        }
      }
});

it("uses either known word width to establish native E before RAM calls on page 01", async () => {
  for (const m of [false, true]) {
    const graph = await run(
      [0xa9, 0x6b, ...(m ? [] : [0]), 0x8f, 0, 4, 0x7e, 0x22, 0, 4, 0x7e, 0xdb],
      { context: { e: null, m, x: m ? false : true, c: false } },
    );
    expect(graph.states[0]!.context.e).toBe(false);
    matched(graph, "RTL");
  }
});

it("retains ambiguous E frames across unrelated RAM writes and nested long calls", async () => {
  const graph = await run([0x20, 0, 0x81, 0xdb], {}, [
    [0x808100, [...store(0x7e0400, 0x6b), 0x22, 0, 4, 0x7e, 0x60]],
  ]);
  expect(graph.states.every((state) => state.context.e === null)).toBe(true);
  expect(graph.call_frames).toHaveLength(2);
  expect(graph.call_frames.map((frame) => frame.model)).toEqual([
    "physical-wram",
    "physical-wram",
  ]);
  matched(graph, "RTL");
  matched(graph, "RTS");
});

it("qualifies E before PLP and retains correlated native and forced emulation widths from each raw P", async () => {
  for (const value of [0, 0x10, 0x20, 0x30]) {
    const graph = await run([...store(0x0001f1, value), 0x28, 0xea, 0xdb]);
    const pulls = graph.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    );
    expect(pulls.map((s) => s.context.e)).toEqual([false, true]);
    for (const pull of pulls) {
      if (pull.status !== "decoded") throw new Error("Missing PLP");
      expect(pull.data_reads).toMatchObject([{ cpu_address: 0x1f1, value }]);
      expect(pull.instruction.context_after).toEqual({
        e: pull.context.e,
        m: pull.context.e || (value & 0x20) !== 0,
        x: pull.context.e || (value & 0x10) !== 0,
        c: false,
      });
      expect(pull.facts_after.sp_value).toBe(0x1f1);
    }
    expect(graph.states).toContainEqual(
      expect.objectContaining({
        status: "mode-condition",
        cause: "stack-mode",
        context: { e: null, m: true, x: true, c: false },
        flag: "e",
      }),
    );
  }
});

it("retains shared stack geometry or qualifies both wrap modes before allocating their physical calls", async () => {
  for (const stack_pointer of [0x101, 0x102]) {
    const graph = await run([0x20, 0, 0x81, 0xdb], { stack_pointer }, [
      [0x808100, [0x60]],
    ]);
    expect(graph.call_frames).toHaveLength(stack_pointer === 0x101 ? 2 : 1);
    expect(
      graph.call_frames.map((f) => [
        graph.states[f.call_state]!.context.e,
        f.sp_before,
        f.sp_after,
        f.model,
        f.parent_frame,
      ]),
    ).toEqual(
      stack_pointer === 0x101
        ? [
            [false, 0x101, 0xff, "physical-wram", null],
            [true, 0x101, 0x1ff, "physical-wram", null],
          ]
        : [[null, 0x102, 0x100, "physical-wram", null]],
    );
    expect(
      graph.edges
        .filter((e) => e.kind === "return" && e.admission === "followed")
        .map((e) => [e.frame_index, e.target_address]),
    ).toEqual(
      stack_pointer === 0x101
        ? [
            [0, 0x808003],
            [1, 0x808003],
          ]
        : [[0, 0x808003]],
    );
  }
});

it("qualifies unknown E without a concrete SP, retaining only the emulation opaque call and unresolved native path", async () => {
  const graph = await run([0x20, 0, 0x81, 0xdb], { stack_pointer: undefined }, [
    [0x808100, [0x60]],
  ]);
  expect(graph.call_frames).toHaveLength(1);
  expect(graph.call_frames[0]).toMatchObject({
    model: "opaque-emulation",
    sp_before: null,
    sp_after: null,
    parent_frame: null,
  });
  expect(graph.states[graph.call_frames[0]!.call_state]!.context.e).toBe(true);
  expect(graph.stack_bytes).toHaveLength(2);
  expect(graph.stack_bytes.every((b) => b.physical_address === null)).toBe(
    true,
  );
  expect(
    graph.edges
      .filter((e) => e.kind === "return")
      .map((e) => [
        graph.states[e.from_state]!.context.e,
        e.frame_index,
        e.target_address,
        e.admission,
      ]),
  ).toEqual([
    [false, null, null, "unresolved"],
    [true, 0, 0x808003, "followed"],
  ]);
});

it("retires an ambiguous-E frame overwritten through a WRAM alias while retaining the constructed return", async () => {
  const graph = await run([0x20, 0, 0x81, 0xdb, 0xdb], {}, [
    [0x808100, [...store(0x7e01ef, 3), 0x60]],
  ]);
  const returned = named(graph, "RTS");
  expect(returned.data_reads.map((read) => read.cpu_address)).toEqual([
    0x1ef, 0x1f0,
  ]);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: returned.index,
      kind: "return",
      admission: "followed",
      target_address: 0x808004,
      frame_index: null,
    }),
  );
  expect(graph.states.every((state) => state.context.e === null)).toBe(true);
  expect(graph.states.some((state) => state.address === 0x808003)).toBe(false);
});
