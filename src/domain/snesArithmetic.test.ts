import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { ok, err } from "./result.js";

const run = (
  program: readonly number[],
  root: Partial<SnesDiscoveryRoot> = {},
  pieces: readonly (readonly [number, readonly number[]])[] = [],
) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [[0x8000, program] as const, ...pieces])
    code.forEach((value, offset) => bytes.set(address + offset, value));
  return discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      return value === undefined
        ? err("Outside authored source")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        direct_page: 0,
        data_bank: 0,
        ...root,
      },
    ],
    { maxWorkItems: 100 },
  );
};
const decoded = (graph: SnesCodeDiscovery, mnemonic: string) => {
  const state = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return state;
};

it("proves nonzero binary results even when no result bit is always one", async () => {
  for (const [mnemonic, preparation, operation] of [
    ["ADC", [0x29, 0x0f, 0x18], [0x69, 1]],
    ["SBC", [0x29, 0x0f, 0x09, 0x10, 0x38], [0xe9, 1]],
    ["INC", [0x29, 0x0f, 0x8d, 0, 4], [0xee, 0, 4]],
    ["DEC", [0x29, 0x0f, 0x09, 0x10, 0x8d, 0, 4], [0xce, 0, 4]],
  ] as const) {
    const graph = snesCodeDiscoverySchema.parse(
      await run(
        [
          0xaf,
          0,
          9,
          0x7e,
          ...preparation,
          ...operation,
          0xf0,
          2,
          0xdb,
          0xea,
          0xdb,
        ],
        { decimal_mode: false },
      ),
    );
    expect(decoded(graph, mnemonic).facts_after.condition_flags.zero).toBe(
      false,
    );
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        from_state: decoded(graph, "BEQ").index,
        kind: "branch-taken",
        admission: "excluded",
      }),
    );
    const stop = decoded(graph, "STP");
    expect(
      graph.states.some((state) => state.address === stop.address + 2),
    ).toBe(false);
  }
});

it("keeps nonzero index-step flags in byte and word modes", async () => {
  for (const x of [true, false])
    for (const [mnemonic, preparation, operation] of [
      ["INX", [0x29, 0x0f, 0xaa], 0xe8],
      ["DEX", [0x29, 0x0f, 0x09, 0x10, 0xaa], 0xca],
      ["INY", [0x29, 0x0f, 0xa8], 0xc8],
      ["DEY", [0x29, 0x0f, 0x09, 0x10, 0xa8], 0x88],
    ] as const) {
      const graph = snesCodeDiscoverySchema.parse(
        await run(
          [
            0xaf,
            0,
            9,
            0x7e,
            ...preparation,
            operation,
            0xf0,
            2,
            0xdb,
            0xea,
            0xdb,
          ],
          { context: { e: false, m: true, x, c: true } },
        ),
      );
      expect(decoded(graph, mnemonic).facts_after.condition_flags.zero).toBe(
        false,
      );
      expect(decoded(graph, mnemonic).instruction.context_after.c).toBe(true);
      expect(graph.edges).toContainEqual(
        expect.objectContaining({
          from_state: decoded(graph, "BEQ").index,
          kind: "branch-taken",
          admission: "excluded",
        }),
      );
    }
});

it("keeps decimal low-nibble facts and excludes an impossible zero branch", async () => {
  const graph = snesCodeDiscoverySchema.parse(
    await run([
      0xaf, 0, 9, 0x7e, 0x29, 0xf0, 0xf8, 0x18, 0x69, 1, 0xf0, 2, 0xdb, 0xea,
      0xdb,
    ]),
  );
  const adc = decoded(graph, "ADC");
  expect(adc.facts_after.register_byte_facts?.a_low).toMatchObject({
    known_mask: 0x0f,
    value: 1,
  });
  expect(adc.facts_after.condition_flags.zero).toBe(false);
  expect(graph.edges).toContainEqual(
    expect.objectContaining({
      from_state: decoded(graph, "BEQ").index,
      kind: "branch-taken",
      admission: "excluded",
    }),
  );
  expect(graph.states.some((state) => state.address === 0x800e)).toBe(false);
});

it("retains independent word-byte facts after a partially known decimal carry", async () => {
  const graph = snesCodeDiscoverySchema.parse(
    await run([0xaf, 0, 9, 0x7e, 0x29, 0xf0, 0, 0xf8, 0x18, 0x69, 1, 0, 0xdb], {
      context: { e: false, m: false, x: true, c: null },
    }),
  );
  const adc = decoded(graph, "ADC");
  expect(adc.facts_after.register_byte_facts?.a_low).toMatchObject({
    known_mask: 0x0f,
    value: 1,
  });
  expect(adc.facts_after.register_byte_facts?.a_high).toMatchObject({
    known_mask: 0xfe,
    value: 0,
  });
  expect(adc.instruction.context_after.c).toBe(false);
  expect(adc.facts_after.condition_flags).toEqual({
    negative: false,
    zero: false,
    overflow: false,
  });
});

it("recomputes arithmetic bytes and carry despite matching forged successors", async () => {
  const graph = await run([0xd8, 0x18, 0xa9, 9, 0x69, 1, 0xea, 0xdb]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const bytes = structuredClone(graph);
  decoded(bytes, "ADC").facts_after.a_low = 0x10;
  for (const mnemonic of ["NOP", "STP"])
    decoded(bytes, mnemonic).facts.a_low = decoded(
      bytes,
      mnemonic,
    ).facts_after.a_low = 0x10;
  expect(snesCodeDiscoverySchema.safeParse(bytes).success).toBe(false);
  const flags = structuredClone(graph);
  const adc = decoded(flags, "ADC");
  adc.instruction.context_after = { ...adc.instruction.context_after, c: true };
  for (const mnemonic of ["NOP", "STP"]) {
    const state = decoded(flags, mnemonic);
    state.context.c = true;
    state.instruction.context_before = {
      ...state.instruction.context_before,
      c: true,
    };
    state.instruction.context_after = {
      ...state.instruction.context_after,
      c: true,
    };
  }
  expect(snesCodeDiscoverySchema.safeParse(flags).success).toBe(false);
});

it("rejects dropping a proven nonzero result despite matching successor flags", async () => {
  const graph = snesCodeDiscoverySchema.parse(
    await run([0xaf, 0, 9, 0x7e, 0x29, 15, 0x69, 1, 0xea, 0xdb], {
      decimal_mode: false,
      context: { e: false, m: true, x: true, c: false },
    }),
  );
  expect(decoded(graph, "ADC").facts_after.condition_flags.zero).toBe(false);
  const forged = structuredClone(graph);
  decoded(forged, "ADC").facts_after.condition_flags.zero = null;
  for (const mnemonic of ["NOP", "STP"]) {
    decoded(forged, mnemonic).facts.condition_flags.zero = null;
    decoded(forged, mnemonic).facts_after.condition_flags.zero = null;
  }
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("rejects borrowing another qualified decimal or carry path", async () => {
  for (const program of [
    [0x18, 0xa9, 9, 0x69, 1, 0xdb],
    [0xa9, 7, 0x69, 1, 0xdb],
  ]) {
    const graph = await run(program);
    expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
    const ops = graph.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "ADC",
    );
    expect(ops.map((s) => [s.facts.decimal_mode, s.context.c])).toEqual(
      program[0] === 0x18
        ? [
            [false, false],
            [true, false],
          ]
        : [
            [false, false],
            [false, true],
            [true, false],
            [true, true],
          ],
    );
    expect(
      ops.map((s) => (s.status === "decoded" ? s.facts_after.a_low : null)),
    ).toEqual(program[0] === 0x18 ? [10, 16] : [8, 9, 8, 9]);
    const forged = structuredClone(graph);
    const borrowed = program[0] === 0x18 ? 16 : 9;
    decoded(forged, "ADC").facts_after.a_low = borrowed;
    decoded(forged, "STP").facts.a_low = decoded(
      forged,
      "STP",
    ).facts_after.a_low = borrowed;
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("binds decimal restoration to partial PHP status or the actual raw P byte", async () => {
  const graph = await run([0xf8, 8, 0xd8, 0x28, 0xdb]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  expect(decoded(graph, "PLP").facts_after.decimal_mode).toBe(true);
  const saved = structuredClone(graph);
  saved.stack_bytes[0]!.status_decimal_mode = false;
  decoded(saved, "PLP").facts_after.decimal_mode = false;
  decoded(saved, "STP").facts.decimal_mode = decoded(
    saved,
    "STP",
  ).facts_after.decimal_mode = false;
  expect(snesCodeDiscoverySchema.safeParse(saved).success).toBe(false);
  const cleared = structuredClone(graph);
  decoded(cleared, "CLD").facts_after.decimal_mode = true;
  decoded(cleared, "PLP").facts.decimal_mode = true;
  expect(snesCodeDiscoverySchema.safeParse(cleared).success).toBe(false);
  const raw = await run([0xa9, 0x29, 0x48, 0x28, 0xdb]);
  expect(snesCodeDiscoverySchema.parse(raw)).toEqual(raw);
  expect(decoded(raw, "PLP").facts_after.decimal_mode).toBe(true);
  const role = structuredClone(raw);
  role.stack_bytes[0]!.status_decimal_mode = true;
  expect(snesCodeDiscoverySchema.safeParse(role).success).toBe(false);
  const restored = structuredClone(raw);
  decoded(restored, "PLP").facts_after.decimal_mode = false;
  decoded(restored, "STP").facts.decimal_mode = decoded(
    restored,
    "STP",
  ).facts_after.decimal_mode = false;
  expect(snesCodeDiscoverySchema.safeParse(restored).success).toBe(false);
});

it("proves interrupt decimal clearing and RTI restoration without retaining unproven status", async () => {
  const graph = await run([0xf8, 0, 0xaa, 0xdb], {}, [
    [0xffe6, [0, 0x90]],
    [0x9000, [0x40]],
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  expect(decoded(graph, "BRK").facts_after.decimal_mode).toBe(false);
  expect(decoded(graph, "RTI").facts_after.decimal_mode).toBe(true);
  const entry = structuredClone(graph);
  decoded(entry, "BRK").facts_after.decimal_mode = true;
  decoded(entry, "RTI").facts.decimal_mode = true;
  expect(snesCodeDiscoverySchema.safeParse(entry).success).toBe(false);
  const restored = structuredClone(graph);
  decoded(restored, "RTI").facts_after.decimal_mode = false;
  decoded(restored, "STP").facts.decimal_mode = decoded(
    restored,
    "STP",
  ).facts_after.decimal_mode = false;
  expect(snesCodeDiscoverySchema.safeParse(restored).success).toBe(false);
  const unmatched = await run([0x40], { decimal_mode: true });
  expect(snesCodeDiscoverySchema.parse(unmatched)).toEqual(unmatched);
  expect(decoded(unmatched, "RTI").facts_after.decimal_mode).toBe(null);
});
