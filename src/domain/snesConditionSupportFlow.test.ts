import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const run = async (
  program: readonly number[],
  root: Partial<SnesDiscoveryRoot>,
  handler: readonly number[],
) => {
  const bytes = new Map<number, number>();
  for (const [base, code] of [
    [0x8000, program],
    [0xffea, [0, 0x90]],
    [0x9000, handler],
    [0x9200, [0x60]],
  ] as const)
    code.forEach((value, position) => bytes.set(base + position, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = bytes.get(address);
        return value === undefined
          ? err("Outside independent condition-support flow source")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x8000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: true },
          stack_pointer: 0x1ff0,
          direct_page: 0,
          data_bank: 0,
          decimal_mode: false,
          condition_flags: { overflow: true },
          interrupt_disable: false,
          hdma_events: [],
          ...root,
        },
      ],
      { maxWorkItems: 100 },
    ),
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
const indexProgram = async (
  width: 8 | 16,
  register: "x" | "y",
  decrement: boolean,
  zeroOrOne = false,
) => {
  const mask = zeroOrOne
      ? [1, 0]
      : decrement
        ? width === 8
          ? [0x7f]
          : [0xff, 0x7f]
        : width === 8
          ? [0x80]
          : [0, 0x80],
    prefix = [
      0xaf,
      0x40,
      0x21,
      0,
      decrement ? 0x29 : 0x09,
      ...mask,
      register === "x" ? 0xaa : 0xa8,
      register === "x" ? (decrement ? 0xca : 0xe8) : decrement ? 0x88 : 0xc8,
    ],
    program = [
      ...prefix,
      0xea,
      0x10,
      1,
      0xdb,
      0xd0,
      1,
      0xdb,
      0x20,
      0,
      0x92,
      0xdb,
    ],
    graph = await run(
      program,
      {
        context: { e: false, m: width === 8, x: width === 8, c: true },
        interrupt_events: [
          { before_address: 0x8000 + prefix.length, kind: "nmi" },
        ],
      },
      [
        register === "x" ? 0xa2 : 0xa0,
        0x40,
        ...(width === 16 ? [0x40] : []),
        0x40,
      ],
    ),
    mnemonic =
      register === "x"
        ? decrement
          ? "DEX"
          : "INX"
        : decrement
          ? "DEY"
          : "INY",
    step = decoded(graph, mnemonic),
    restored = decoded(graph, "RTI"),
    branch = decoded(graph, "BNE");
  expect(graph.termination).toBe("queue-exhausted");
  for (const state of [step, restored]) {
    // The internal addition/subtraction carry and overflow never replace P.C/V.
    expect(state.instruction.context_after.c).toBe(true);
    expect(state.facts_after.condition_flags.overflow).toBe(true);
  }
  expect(step.facts_after.condition_support).toEqual({
    origin_state: step.index,
    allowed_mask: !decrement || zeroOrOne ? 0x2800 : 0x2a00,
  });
  expect(restored.facts_after.condition_support).toEqual(
    step.facts_after.condition_support,
  );
  expect(restored.facts_after.condition_value).toBe(null);
  expect(restored.facts_after.condition_compare).toBe(null);
  expect(restored.facts_after[`${register}_value`]).toBe(
    width === 8 ? 0x40 : 0x4040,
  );
  expect(
    graph.edges.find(
      (edge) => edge.from_state === restored.index && edge.kind === "return",
    )?.frame_index,
  ).not.toBe(null);
  return { graph, branch };
};

it("carries the final RTI status context onto its return edge after handler qualification retires the saved support", async () => {
  const graph = await run(
      [
        0xaf, 0x40, 0x21, 0, 0xc9, 0x80, 0xea, 0x90, 1, 0xdb, 0x20, 0, 0x92,
        0xdb,
      ],
      {
        context: { e: false, m: true, x: true, c: false },
        condition_flags: { overflow: false },
        interrupt_events: [{ before_address: 0x8006, kind: "nmi" }],
      },
      [0x10, 1, 0xdb, 0x40],
    ),
    restored = decoded(graph, "RTI"),
    resumed = decoded(graph, "NOP"),
    branch = decoded(graph, "BCC"),
    returned = graph.edges.find(
      (edge) => edge.from_state === restored.index && edge.kind === "return",
    );
  expect(restored.instruction.context_after.c).toBe(true);
  expect(restored.facts_after.condition_support).toBe(undefined);
  expect(restored.facts_after.condition_compare?.active_flags.carry).toBe(
    false,
  );
  expect(restored.facts_after.condition_flags).toEqual({
    negative: false,
    zero: null,
    overflow: false,
  });
  expect(returned?.to_state).toBe(resumed.index);
  expect(returned?.frame_index).not.toBe(null);
  expect(resumed.context.c).toBe(restored.instruction.context_after.c);
  expect(resumed.context.c).toBe(true);
  expect(branch.context.c).toBe(true);
  expect(
    graph.edges.find(
      (edge) =>
        edge.from_state === branch.index && edge.kind === "branch-taken",
    )?.admission,
  ).toBe("excluded");
  expect(graph.states.some((state) => state.address === 0x9200)).toBe(false);
});

it("retains exact zero-or-negative index results after INX/INY and word DEY lose every current result carrier", async () => {
  let examined = 0;
  for (const width of [8, 16] as const)
    for (const register of ["x", "y"] as const) {
      const { graph, branch } = await indexProgram(width, register, false);
      // All original inputs are negative: increment yields only zero or negative.
      expect(
        graph.edges.find(
          (edge) =>
            edge.from_state === branch.index && edge.kind === "branch-taken",
        )?.admission,
      ).toBe("excluded");
      expect(graph.states.some((state) => state.address === 0x9200)).toBe(
        false,
      );
      examined++;
    }
  const { graph, branch } = await indexProgram(16, "y", true, true);
  // Independently, {0,1}-1 is exactly {FFFF,0}; neither branch may borrow replacement Y.
  expect(
    graph.edges.find(
      (edge) =>
        edge.from_state === branch.index && edge.kind === "branch-taken",
    )?.admission,
  ).toBe("excluded");
  expect(graph.states.some((state) => state.address === 0x9200)).toBe(false);
  expect(examined + 1).toBe(5);
});

it("retains valid positive nonzero DEX/DEY paths while preserving external C/V across byte and word internal arithmetic", async () => {
  let examined = 0;
  for (const width of [8, 16] as const)
    for (const register of ["x", "y"] as const) {
      const { graph, branch } = await indexProgram(width, register, true);
      // For example, original index 2 becomes 1, so BPL then BNE remains possible.
      expect(
        graph.edges.find(
          (edge) =>
            edge.from_state === branch.index && edge.kind === "branch-taken",
        )?.admission,
      ).toBe("followed");
      expect(
        graph.states.some(
          (state) => state.status === "decoded" && state.address === 0x9200,
        ),
      ).toBe(true);
      examined++;
    }
  expect(examined).toBe(4);
});
