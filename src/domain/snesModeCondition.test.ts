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
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { snesModeContinuation } from "./snesModeCondition.js";

const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const run = async (
  main: readonly number[],
  extra: Partial<SnesDiscoveryRoot> = {},
  pieces: readonly (readonly [number, readonly number[]])[] = [],
  budget = 128,
) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [[0x808000, main] as const, ...pieces])
    code.forEach((value, offset) => bytes.set(address + offset, value));
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value =
          bytes.get(address) ??
          (address >>> 16 === 0 ? bytes.get(address | 0x800000) : undefined);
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
          interrupt_disable: false,
          decimal_mode: false,
          hdma_events: [],
          interrupt_events: [],
          ...extra,
        },
      ],
      { maxWorkItems: budget },
    ),
  );
};

it("qualifies E against concrete page-01 possibilities without executing XCE or retiring identities", () => {
  for (const m of [null, false, true] as const)
    for (const x of [null, false, true] as const)
      for (const [mask, value] of [
        [0, 0],
        [255, 0x7f],
        [0xfeff, 0x7f],
        [0xdfff, 0x17f],
        [0xff00, 0x100],
        [65535, 0x1ff],
        [65535, 0x217f],
        [0x2000, 0x2000],
      ] as const)
        for (const high of [null, "x", "y"] as const) {
          if (x === true && high !== null) continue;
          const facts = {
            ...initialSnesFlowFacts(),
            interrupt_disable: false,
            decimal_mode: true,
            frame_index: 4,
            stack_index: 8,
            stack_height: 3,
            sp_value: mask === 65535 ? value : null,
            sp_bits:
              mask === 0 || mask === 65535
                ? null
                : { known_mask: mask, value, origin_state: 0 },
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
          const context = { e: null, m, x, c: false };
          const page: number[] = [];
          for (let candidate = 256; candidate < 512; candidate++)
            if ((candidate & mask) === value) page.push(candidate);
          for (const kind of ["mode-native", "mode-emulation"] as const) {
            const result = snesModeContinuation(facts, context, "e", kind)!;
            const e = kind === "mode-emulation";
            const possible =
              !e ||
              (m !== false &&
                x !== false &&
                high === null &&
                page.length !== 0);
            expect(result.possible).toBe(possible);
            if (!possible) continue;
            expect(result.context.e).toBe(e);
            expect(result.context.c).toBe(false);
            for (const field of [
              "frame_index",
              "stack_index",
              "stack_height",
              "interrupt_disable",
              "decimal_mode",
            ] as const)
              expect(result.facts[field]).toBe(facts[field]);
            if (e) {
              expect([result.context.m, result.context.x]).toEqual([
                true,
                true,
              ]);
              let common = 65535;
              for (const candidate of page) common &= ~(candidate ^ page[0]!);
              const retained =
                result.facts.sp_value === null
                  ? result.facts.sp_bits
                  : { known_mask: 65535, value: result.facts.sp_value };
              expect({
                known_mask: (retained?.known_mask ?? 0) | 65280,
                value: ((retained?.value ?? 0) & 255) | 256,
              }).toEqual({ known_mask: common, value: page[0]! & common });
            } else {
              expect(result.facts.sp_value).toBe(facts.sp_value);
              expect(result.facts.sp_bits).toEqual(facts.sp_bits);
            }
          }
          expect(facts).toEqual(before);
          expect(
            snesModeContinuation(
              facts,
              { ...context, e: false },
              "e",
              "mode-emulation",
            ),
          ).toBe(null);
          expect(snesModeContinuation(facts, context, "e", "fallthrough")).toBe(
            null,
          );
        }
});

const mode = (graph: SnesCodeDiscovery) => {
  const state = graph.states.find((item) => item.status === "mode-condition");
  if (state?.status !== "mode-condition")
    throw new Error("Missing authored E checkpoint");
  return state;
};

const modeForgeries = (
  cause: "nmi" | "irq" | "brk" | "cop" | "rti",
): readonly (readonly [string, (changed: SnesCodeDiscovery) => void])[] => {
  const hardware = cause === "nmi" || cause === "irq";
  return [
    [
      "cause",
      (g) => {
        mode(g).cause = cause === "nmi" ? "irq" : "nmi";
      },
    ],
    [
      "source",
      (g) => {
        if (hardware)
          mode(g).source_bytes = [
            {
              cpu_address: mode(g).address,
              file_offset: 0x8100,
              value: 0x40,
            },
          ];
        else mode(g).source_bytes.pop();
      },
    ],
    [
      "source-address",
      (g) => {
        if (!hardware) mode(g).source_bytes[0]!.cpu_address++;
        else mode(g).cause = "rti";
      },
    ],
    [
      "read",
      (g) => {
        mode(g).data_reads.push({
          source: "ram",
          cpu_address: 0x1f0,
          ram_offset: 0x1f0,
          value: null,
          write_index: null,
        });
      },
    ],
    [
      "entry-progress",
      (g) => {
        mode(g).facts_after.interrupt_event_index++;
        for (const edge of g.edges.filter(
          (edge) => edge.from_state === mode(g).index,
        ))
          g.states[edge.to_state!]!.facts.interrupt_event_index++;
      },
    ],
    [
      "status",
      (g) => {
        mode(g).facts_after.decimal_mode = true;
      },
    ],
    [
      "effects",
      (g) => {
        mode(g).effects.push("Invented E transition");
      },
    ],
    [
      "writes",
      (g) => {
        mode(g).ram_writes = [0];
      },
    ],
    [
      "changed-caller",
      (g) => {
        const frame = mode(g).facts.frame_index === null ? 0 : null;
        mode(g).facts_after.frame_index = frame;
        for (const edge of g.edges.filter(
          (edge) => edge.from_state === mode(g).index,
        ))
          g.states[edge.to_state!]!.facts.frame_index = frame;
      },
    ],
    [
      "child-mode",
      (g) => {
        const edge = g.edges.find((edge) => edge.from_state === mode(g).index)!;
        g.states[edge.to_state!]!.context.e = true;
      },
    ],
    [
      "child-facts",
      (g) => {
        const edge = g.edges.find((edge) => edge.from_state === mode(g).index)!;
        g.states[edge.to_state!]!.facts.interrupt_disable = true;
      },
    ],
    [
      "duplicate-edge",
      (g) => {
        const edges = g.edges.filter(
          (edge) => edge.from_state === mode(g).index,
        );
        edges[1]!.kind = edges[0]!.kind;
      },
    ],
    [
      "invented-exclusion",
      (g) => {
        const edge = g.edges.find((edge) => edge.from_state === mode(g).index)!;
        edge.admission = "excluded";
        edge.to_state = null;
        edge.reason = "Invented exclusion";
      },
    ],
    [
      "frame-proof",
      (g) => {
        g.edges.find((edge) => edge.from_state === mode(g).index)!.frame_index =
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
      "device-priority",
      (g) => {
        const state = mode(g);
        state.facts.dma_cursor = 0;
        state.facts_after.dma_cursor = 0;
      },
    ],
    [
      "hdma-priority",
      (g) => {
        const state = mode(g);
        g.hdma_schedules[state.facts.hdma_schedule!]!.events.push({
          before_address: state.address,
          kind: "scanline",
        });
      },
    ],
  ];
};

it("rejects forged mode triggers, source bytes, child assumptions, premature effects and discarded caller identities", async () => {
  for (const cause of ["nmi", "irq", "brk", "cop", "rti"] as const) {
    const hardware = cause === "nmi" || cause === "irq";
    const body =
      cause === "rti"
        ? [
            ...store(0x1ef, 0x30),
            ...store(0x1f0, 0),
            ...store(0x1f1, 0x82),
            ...store(0x1f2, 0x80),
            0x40,
          ]
        : hardware
          ? [0x60]
          : [cause === "brk" ? 0 : 2, 0xa5, 0x60];
    const graph = await run(
      [0x20, 0, 0x81, 0xdb],
      {
        interrupt_events: hardware
          ? [{ before_address: 0x808100, kind: cause }]
          : [],
      },
      [
        [0x808100, body],
        [0x808200, [0xdb]],
        ...[0xffea, 0xfffa, 0xffee, 0xfffe, 0xffe6, 0xffe4, 0xfff4].map(
          (address) => [address, [0, 0x90]] as const,
        ),
        [0x9000, [0x40]],
      ],
    );
    const edits = modeForgeries(cause);
    for (const [name, edit] of edits) {
      const changed = structuredClone(graph);
      edit(changed);
      expect(
        snesCodeDiscoverySchema.safeParse(changed).success,
        `${cause}:${name}`,
      ).toBe(false);
    }
    if (cause === "brk" || cause === "cop") {
      const changed = structuredClone(graph);
      mode(changed).source_bytes.reverse();
      expect(
        snesCodeDiscoverySchema.safeParse(changed).success,
        `${cause}:source-order`,
      ).toBe(false);
    }
  }
});
