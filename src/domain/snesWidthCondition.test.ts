import { expect, it } from "vitest";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { snesModeContinuation } from "./snesModeCondition.js";
import { err, ok } from "./result.js";

const run = async (
  main: readonly number[],
  context: SnesDiscoveryRoot["context"],
  pieces: readonly (readonly [number, readonly number[]])[] = [],
  budget = 100,
) => {
  const rom = new Map<number, number>();
  for (const [address, code] of [[0x808000, main] as const, ...pieces])
    code.forEach((value, index) => rom.set(address + index, value));
  const reads: number[] = [];
  const graph = snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        reads.push(address);
        const value = rom.get(address);
        return value === undefined
          ? err("Outside authored ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context,
          stack_pointer: 0x1f0,
          interrupt_disable: false,
          decimal_mode: false,
          hdma_events: [],
          interrupt_events: [],
        },
      ],
      { maxWorkItems: budget },
    ),
  );
  return { graph, reads };
};

it("matches width hypotheses with concrete architectural modes and preserves caller/stack facts without REP/SEP", () => {
  for (const flag of ["m", "x"] as const)
    for (const e of [false, null] as const)
      for (const other of [true, null] as const)
        for (const high of [null, "x", "y"] as const) {
          const context = {
            e,
            m: flag === "m" ? null : other,
            x: flag === "x" ? null : other,
            c: false,
          };
          if (context.x === true && high !== null) continue;
          const facts = {
            ...initialSnesFlowFacts(),
            frame_index: 4,
            stack_index: 8,
            stack_height: 2,
            sp_value: 0x1f0,
            interrupt_disable: true,
            decimal_mode: false,
            register_byte_facts:
              high === null
                ? null
                : {
                    a_low: null,
                    a_high: null,
                    d_low: null,
                    d_high: null,
                    dbr: null,
                    x_low: null,
                    y_low: null,
                    x_high:
                      high === "x"
                        ? {
                            known_mask: 1,
                            value: 1,
                            origin_state: 0,
                            origin_byte: 1,
                          }
                        : null,
                    y_high:
                      high === "y"
                        ? {
                            known_mask: 1,
                            value: 1,
                            origin_state: 0,
                            origin_byte: 1,
                          }
                        : null,
                  },
          };
          const before = structuredClone(facts);
          for (const byte of [true, false]) {
            const modes: { e: boolean; m: boolean; x: boolean }[] = [];
            for (const actualE of [false, true])
              for (const actualM of [false, true])
                for (const actualX of [false, true]) {
                  const actual = { e: actualE, m: actualM, x: actualX };
                  if (actualE && (!actualM || !actualX)) continue;
                  if (high !== null && actualX) continue;
                  if (
                    (["e", "m", "x"] as const).some(
                      (key) =>
                        context[key] !== null && context[key] !== actual[key],
                    )
                  )
                    continue;
                  if (actual[flag] === byte) modes.push(actual);
                }
            const result = snesModeContinuation(
              facts,
              context,
              flag,
              byte ? "width-byte" : "width-word",
            )!;
            expect(result.possible).toBe(modes.length !== 0);
            if (result.possible) {
              const expected = Object.fromEntries(
                (["e", "m", "x"] as const).map((key) => [
                  key,
                  modes.every((mode) => mode[key] === modes[0]![key])
                    ? modes[0]![key]
                    : null,
                ]),
              );
              expect(result.context).toEqual({ ...expected, c: false });
              for (const field of [
                "frame_index",
                "stack_index",
                "stack_height",
                "sp_value",
                "interrupt_disable",
                "decimal_mode",
              ] as const)
                expect(result.facts[field]).toBe(facts[field]);
              expect(result.facts.condition_flags).toEqual(
                facts.condition_flags,
              );
            }
          }
          expect(facts).toEqual(before);
          expect(
            snesModeContinuation(facts, context, flag, "mode-native"),
          ).toBe(null);
          expect(
            snesModeContinuation(
              facts,
              { ...context, [flag]: true },
              flag,
              "width-word",
            ),
          ).toBe(null);
        }
});

const check = (graph: SnesCodeDiscovery) => {
  const state = graph.states.find(
    (state) =>
      state.status === "mode-condition" && state.cause === "instruction-width",
  );
  if (state?.status !== "mode-condition")
    throw new Error("Missing authored width check");
  return state;
};
type Edit = readonly [string, (graph: SnesCodeDiscovery) => void];
const edits: readonly Edit[] = [
  [
    "cause",
    (g) => {
      check(g).cause = "rti";
    },
  ],
  [
    "flag",
    (g) => {
      check(g).flag = check(g).flag === "m" ? "x" : "m";
    },
  ],
  [
    "missing-opcode",
    (g) => {
      check(g).source_bytes = [];
    },
  ],
  [
    "extra-operand",
    (g) => {
      const state = check(g);
      state.source_bytes.push({
        cpu_address: state.address + 1,
        file_offset: state.address + 1,
        value: 0x6b,
      });
    },
  ],
  [
    "wrong-opcode",
    (g) => {
      check(g).source_bytes[0]!.value = 0xea;
    },
  ],
  [
    "writer",
    (g) => {
      const byte = check(g).source_bytes[0]!;
      if ("source" in byte && byte.source === "ram") byte.write_index = 99999;
      else byte.cpu_address++;
    },
  ],
  [
    "read",
    (g) => {
      check(g).data_reads.push({
        source: "ram",
        cpu_address: 0x1f0,
        ram_offset: 0x1f0,
        value: null,
        write_index: null,
      });
    },
  ],
  [
    "write",
    (g) => {
      check(g).ram_writes = [0];
    },
  ],
  [
    "effect",
    (g) => {
      check(g).effects = ["Invented REP/SEP"];
    },
  ],
  [
    "event-progress",
    (g) => {
      const state = check(g);
      state.facts_after.interrupt_event_index++;
      for (const edge of g.edges.filter(
        (edge) => edge.from_state === state.index,
      ))
        g.states[edge.to_state!]!.facts.interrupt_event_index++;
    },
  ],
  [
    "discarded-caller",
    (g) => {
      const state = check(g);
      state.facts_after.frame_index = null;
      for (const edge of g.edges.filter(
        (edge) => edge.from_state === state.index,
      ))
        g.states[edge.to_state!]!.facts.frame_index = null;
    },
  ],
  [
    "child-width",
    (g) => {
      const state = check(g);
      const edge = g.edges.find((edge) => edge.from_state === state.index)!;
      if (state.flag !== "m" && state.flag !== "x")
        throw new Error("Missing M/X width flag");
      g.states[edge.to_state!]!.context[state.flag] = false;
    },
  ],
  [
    "child-flags",
    (g) => {
      const edge = g.edges.find((edge) => edge.from_state === check(g).index)!;
      g.states[edge.to_state!]!.facts.interrupt_disable = true;
    },
  ],
  [
    "edge-kind",
    (g) => {
      g.edges.find((edge) => edge.from_state === check(g).index)!.kind =
        "mode-native";
    },
  ],
  [
    "duplicate",
    (g) => {
      const edge = g.edges.find(
        (edge) =>
          edge.from_state === check(g).index && edge.kind === "width-word",
      )!;
      edge.kind = "width-byte";
    },
  ],
  [
    "exclusion",
    (g) => {
      const edge = g.edges.find((edge) => edge.from_state === check(g).index)!;
      edge.to_state = null;
      edge.admission = "excluded";
      edge.reason = "Invented width exclusion";
    },
  ],
  [
    "return-proof",
    (g) => {
      g.edges.find((edge) => edge.from_state === check(g).index)!.frame_index =
        0;
    },
  ],
  [
    "coverage",
    (g) => {
      g.coverage.mode_states = 0;
    },
  ],
  [
    "interrupt-priority",
    (g) => {
      const state = check(g);
      g.interrupt_schedules[state.facts.interrupt_schedule!]!.events.push({
        kind: "nmi",
        before_address: state.address,
      });
    },
  ],
  [
    "hdma-priority",
    (g) => {
      const state = check(g);
      g.hdma_schedules[state.facts.hdma_schedule!]!.events.push({
        kind: "scanline",
        before_address: state.address,
      });
    },
  ],
];
const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];

it("rejects forged ROM/RAM width evidence and premature effects while reading no operands before pending width children", async () => {
  for (const flag of ["m", "x"] as const) {
    const opcode = flag === "m" ? 0xa9 : 0xa2;
    const body = [
      opcode,
      0x6b,
      0xea,
      0xe2,
      0x30,
      ...store(0x7e0400, 0x6b),
      0x22,
      0,
      4,
      0x7e,
    ];
    const context = {
      e: false,
      m: flag === "m" ? null : true,
      x: flag === "x" ? null : true,
      c: false,
    };
    const pending = await run(
      [0x20, 0, 0x81, 0xdb],
      context,
      [[0x808100, [...body, 0x60]]],
      2,
    );
    expect(pending.reads).toEqual([0x808000, 0x808001, 0x808002, 0x808100]);
    expect(
      pending.graph.states.filter((state) => state.status === "pending"),
    ).toHaveLength(2);
    const rom = await run([0x20, 0, 0x81, 0xdb], context, [
      [0x808100, [...body, 0x60]],
    ]);
    const ramCode = [...body, 0x6b];
    const ram = await run(
      [
        ...ramCode.flatMap((value, index) => store(0x7e0700 + index, value)),
        0xaf,
        0,
        9,
        0x7e,
        0x09,
        flag === "m" ? 0x10 : 0x20,
        0x48,
        0x28,
        0x22,
        0,
        7,
        0x7e,
        0xdb,
      ],
      { e: false, m: true, x: true, c: false },
    );
    for (const { graph } of [rom, ram]) {
      expect(check(graph).facts.frame_index).toBe(0);
      for (const [name, edit] of edits) {
        const changed = structuredClone(graph);
        edit(changed);
        expect(
          snesCodeDiscoverySchema.safeParse(changed).success,
          `${flag}:${name}`,
        ).toBe(false);
      }
    }
  }
});
