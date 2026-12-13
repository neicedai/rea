import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import { snesBlockMoveCounterBranches } from "./snesBlockMove.js";

const concreteBits = (values: readonly number[]) => {
  if (values.length === 0) return null;
  const first = values[0]!;
  const known_mask = values.reduce(
    (mask, value) => mask & ~(first ^ value),
    65535,
  );
  return { known_mask, value: first & known_mask };
};

it("matches repeat/completion counters against every compatible concrete 16-bit value", () => {
  const context = { e: false, m: null, x: false, c: true } as const;
  const condition_flags = { negative: false, zero: true, overflow: true };
  for (const mask of [0, 1, 3, 255, 0xff00, 0xfffc, 0xfffe, 65535])
    for (const value of new Set(
      [0, 1, 2, 255, 256, 0x8000, 65535].map((v) => v & mask),
    )) {
      const repeat: number[] = [],
        finish: number[] = [];
      for (let word = 0; word < 65536; word++)
        if ((word & mask) === value)
          (word === 0 ? finish : repeat).push((word - 1) & 65535);
      const actual = snesBlockMoveCounterBranches(
        { known_mask: mask, value },
        { condition_value: null, condition_compare: null, condition_flags },
        context,
      );
      for (const [kind, values] of [
        ["repeat", repeat],
        ["finish", finish],
      ] as const) {
        const expected = concreteBits(values);
        expect(actual[kind]).toEqual(
          expected === null
            ? null
            : { counter: expected, context, condition_flags },
        );
      }
    }
});

it("matches counter-qualified flags at fixed producer widths independently of current M", () => {
  for (const mask of [0, 255, 0xff00, 0xfffc, 65535])
    for (const value of new Set(
      [0, 0x100, 0x101, 0x8000, 65535].map((v) => v & mask),
    ))
      for (const [negative, operand, n, z] of [
        [true, 0, null, false],
        [true, 0, false, null],
        [true, 0, null, true],
        [false, 0x100, true, true],
        [false, 0x100, false, false],
      ] as const)
        for (const producerWidth of [true, false]) {
          const results: Record<
            "repeat" | "finish",
            { word: number; n: boolean; z: boolean }[]
          > = { repeat: [], finish: [] };
          for (let word = 0; word < 65536; word++) {
            if ((word & mask) !== value) continue;
            {
              const full = producerWidth ? 255 : 65535;
              const sign = (word & (producerWidth ? 128 : 32768)) !== 0;
              const equal = (word & full) === (operand & full);
              if (
                (negative && n !== null && sign !== n) ||
                (z !== null && equal !== z)
              )
                continue;
              results[word === 0 ? "finish" : "repeat"].push({
                word: (word - 1) & 65535,
                n: n ?? sign,
                z: z ?? equal,
              });
            }
          }
          const actual = snesBlockMoveCounterBranches(
            { known_mask: mask, value },
            {
              condition_flags: { negative: n, zero: z, overflow: true },
              condition_compare:
                operand === 0
                  ? null
                  : {
                      register: "a",
                      width: producerWidth,
                      origin_state: 0,
                      operand: { known_mask: 65535, value: operand },
                      active_flags: {
                        negative: false,
                        zero: true,
                        carry: false,
                      },
                    },
              condition_value:
                operand === 0
                  ? {
                      register: "a",
                      width: producerWidth,
                      origin_state: 0,
                      negative,
                      zero: { known_mask: 65535, value: 0 },
                    }
                  : null,
            },
            { e: false, m: null, x: false, c: true },
          );
          for (const kind of ["repeat", "finish"] as const) {
            const records = results[kind];
            const counter = concreteBits(records.map((record) => record.word));
            const common = (field: "n" | "z") =>
              records.every((record) => record[field] === records[0]![field])
                ? records[0]![field]
                : null;
            expect(actual[kind]).toEqual(
              counter === null
                ? null
                : {
                    counter,
                    context: { e: false, m: null, x: false, c: true },
                    condition_flags: {
                      negative: common("n"),
                      zero: common("z"),
                      overflow: true,
                    },
                  },
            );
          }
        }
});

const run = async (program: readonly number[], budget = 100) => {
  const rom = new Map<number, number>();
  for (const [address, bytes] of [
    [0x808000, program],
    [0x808200, [0xea, 0xea]],
  ] as const)
    bytes.forEach((value, offset) => rom.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = rom.get(address);
        return value === undefined
          ? err("Outside literal ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: false, x: false, c: true },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
        },
      ],
      { maxWorkItems: budget },
    ),
  );
};

it("rejects forged block counter values, producers and flags despite matching successor copies", async () => {
  const graph = await run([
    0xa2, 0, 0x82, 0xa0, 0, 6, 0xaf, 0, 9, 0x7e, 0x29, 2, 0, 0x09, 1, 0, 0x54,
    0x7e, 0x80, 0x49, 0x94, 0, 0xe2, 0x20, 0x8f, 0, 6, 0x7e, 0x22, 0, 6, 0x7e,
    0xdb,
  ]);
  expect(graph.termination).toBe("queue-exhausted");
  const first = graph.states.find(
    (state) =>
      state.status === "decoded" && state.instruction.mnemonic === "MVN",
  )!;
  const repeat = graph.edges.find(
    (edge) => edge.from_state === first.index && edge.kind === "block-repeat",
  )!;
  expect(
    graph.states[repeat.to_state!]!.facts.register_byte_facts?.a_low,
  ).toMatchObject({ known_mask: 0xfd, value: 0, origin_state: first.index });
  for (const producer of [false, true]) {
    const forged = structuredClone(graph);
    for (const state of forged.states)
      for (const facts of [
        state.facts,
        ...("facts_after" in state ? [state.facts_after] : []),
      ]) {
        const byte = facts.register_byte_facts?.a_low;
        if (byte?.origin_state === first.index) {
          if (producer) byte.origin_state = 0;
          else byte.value ^= 4;
        }
      }
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
  const finished = graph.edges.find(
    (edge) =>
      edge.kind === "fallthrough" &&
      graph.states[edge.from_state]?.status === "decoded" &&
      graph.states[edge.from_state]!.address === first.address,
  )!;
  const flags = structuredClone(graph);
  flags.states[finished.to_state!]!.facts.condition_flags.negative = true;
  expect(snesCodeDiscoverySchema.safeParse(flags).success).toBe(false);
});

it("rejects a completion edge contradicted by the retained full-counter nonzero predicate", async () => {
  const graph = await run(
    [
      0xa2, 0, 0x82, 0xa0, 0, 6, 0xaf, 0, 9, 0x7e, 0x29, 3, 0, 0xd0, 1, 0xdb,
      0x54, 0x7e, 0x80, 0xdb,
    ],
    20,
  );
  const first = graph.states.find(
    (state) => state.status === "decoded" && state.address === 0x808010,
  )!;
  expect(first.facts.condition_flags.zero).toBe(false);
  expect(
    graph.edges
      .filter((edge) => edge.from_state === first.index)
      .map((edge) => edge.kind),
  ).toEqual(["block-repeat"]);
  const finished = graph.edges.find(
    (edge) =>
      edge.kind === "fallthrough" &&
      edge.from_state !== first.index &&
      graph.states[edge.from_state]!.address === first.address,
  );
  if (finished === undefined)
    throw new Error("Missing later admissible completion");
  const forged = structuredClone(graph);
  forged.edges.push({
    ...finished,
    index: forged.edges.length,
    from_state: first.index,
  });
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});
