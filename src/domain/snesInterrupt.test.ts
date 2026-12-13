import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";
import { planSnesInterruptEntry } from "./snesInterrupt.js";
import { validateSnesInterruptFlow } from "./snesInterruptValidation.js";

const fixture = (vector = true, budget = 100) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [0x60]],
    [0x9000, [0x20, 0, 0x91, 0x40]],
    [0x9100, [0x60]],
    [0xffea, vector ? [0, 0x90] : [0]],
  ] as const)
    code.forEach((value, offset) => bytes.set(address + offset, value));
  const reads: number[] = [];
  return discoverSnesCode(
    (address) => {
      reads.push(address);
      const value = bytes.get(address);
      return value === undefined
        ? err("Unmapped test ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x808000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: false },
        stack_pointer: 0x1ff0,
        interrupt_disable: false,
        interrupt_events: [{ before_address: 0x808100, kind: "nmi" }],
      },
    ],
    { maxWorkItems: budget },
  ).then((graph) => ({ graph, reads }));
};

const unknownIrqFixture = (budget = 100) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [
    [
      0x808000,
      [
        0xa9, 0x6b, 0x8f, 0, 4, 0x7e, 0xa9, 0x6b, 0x8f, 1, 4, 0x7e, 0x20, 0,
        0x81, 0xdb,
      ],
    ],
    [0x808100, [0x22, 0, 4, 0x7e, 0x60]],
    [0x9000, [0xa9, 0xea, 0x8f, 0, 4, 0x7e, 0x40]],
    [0xffee, [0, 0x90]],
  ] as const)
    code.forEach((value, offset) => bytes.set(address + offset, value));
  return discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      return value === undefined
        ? err("Outside literal ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x808000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: false },
        stack_pointer: 0x1f0,
        interrupt_disable: null,
        decimal_mode: false,
        interrupt_events: [{ before_address: 0x808100, kind: "irq" }],
        hdma_events: [],
      },
    ],
    { maxWorkItems: budget },
  ).then((graph) => snesCodeDiscoverySchema.parse(graph));
};

it("matches IRQ mask alternatives and every interrupt vector against a literal E/I table", () => {
  const rows = [
    ["irq", false, 0xffee, ["enter", "masked", "conditional"]],
    ["irq", true, 0xfffe, ["enter", "masked", "conditional"]],
    ["irq", null, null, ["mode", "masked", "conditional"]],
    ["nmi", false, 0xffea, ["enter", "enter", "enter"]],
    ["nmi", true, 0xfffa, ["enter", "enter", "enter"]],
    ["nmi", null, null, ["mode", "mode", "mode"]],
    ["brk", false, 0xffe6, ["enter", "enter", "enter"]],
    ["brk", true, 0xfffe, ["enter", "enter", "enter"]],
    ["brk", null, null, ["mode", "mode", "mode"]],
    ["cop", false, 0xffe4, ["enter", "enter", "enter"]],
    ["cop", true, 0xfff4, ["enter", "enter", "enter"]],
    ["cop", null, null, ["mode", "mode", "mode"]],
  ] as const;
  for (const [kind, e, vector, admissions] of rows)
    for (const [position, i] of ([false, true, null] as const).entries()) {
      const plan = planSnesInterruptEntry(
        kind,
        { e, m: true, x: true, c: false },
        i,
      );
      expect(plan.admission).toBe(admissions[position]);
      expect(plan.vector).toBe(plan.admission === "enter" ? vector : null);
    }
});

it("rejects premature IRQ input consumption, invented branch effects and forged I continuations", async () => {
  const graph = await unknownIrqFixture(6);
  const conditional = graph.states.find(
    (state) =>
      state.status === "interrupt-entry" &&
      state.interrupt_outcome === "conditional",
  );
  if (conditional?.status !== "interrupt-entry")
    throw new Error("Missing conditional IRQ");
  expect(conditional.data_reads).toEqual([]);
  expect(
    graph.states.filter((state) => state.status === "pending"),
  ).toHaveLength(2);
  for (const kind of [
    "event",
    "read",
    "frame",
    "mask",
    "duplicate",
    "excluded",
    "child-mask",
    "caller",
    "message",
    "effect",
  ]) {
    const changed = structuredClone(graph);
    const state = changed.states[conditional.index]!;
    if (state.status !== "interrupt-entry") throw new Error("Missing IRQ");
    const edges = changed.edges.filter(
      (edge) => edge.from_state === state.index,
    );
    if (kind === "event") {
      state.facts_after.interrupt_event_index++;
      for (const edge of edges)
        changed.states[edge.to_state!]!.facts.interrupt_event_index++;
    } else if (kind === "read")
      state.data_reads.push({
        source: "rom",
        cpu_address: 0x808100,
        file_offset: 0x808100,
        value: 0x22,
      });
    else if (kind === "frame") state.interrupt_frame = 0;
    else if (kind === "mask") state.facts_after.interrupt_disable = false;
    else if (kind === "duplicate") edges[1]!.kind = "interrupt-i-clear";
    else if (kind === "excluded")
      Object.assign(edges[1]!, {
        admission: "excluded",
        to_state: null,
        reason: "Invented exclusion",
      });
    else if (kind === "child-mask")
      changed.states[edges[0]!.to_state!]!.facts.interrupt_disable = true;
    else if (kind === "caller")
      Object.assign(changed.states[edges[0]!.to_state!]!.facts, {
        frame_index: null,
        stack_index: null,
        stack_height: 0,
      });
    else if (kind === "message") state.message = "Invented failure";
    else state.effects.push("Invented entry effect");
    expect(snesCodeDiscoverySchema.safeParse(changed).success, kind).toBe(
      false,
    );
  }
});

it("rejects forged interrupt schedules, frames, saved status, vectors, RTI bank/PC and resumption proofs without throwing", async () => {
  const { graph } = await fixture();
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const entry = (g: SnesCodeDiscovery) => {
    const state = g.states.find((state) => state.status === "interrupt-entry");
    if (state?.status !== "interrupt-entry")
      throw new Error("Missing interrupt");
    return state;
  };
  const rti = (g: SnesCodeDiscovery) => {
    const state = g.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "RTI",
    );
    if (state?.status !== "decoded") throw new Error("Missing RTI");
    return state;
  };
  const edits: ((g: SnesCodeDiscovery) => void)[] = [
    (g) => {
      g.interrupt_schedules[0]!.index = 2;
    },
    (g) => {
      g.interrupt_schedules[0]!.root_input_index = 999;
    },
    (g) => {
      g.interrupt_schedules[0]!.events[0]!.before_address++;
    },
    (g) => {
      entry(g).facts.interrupt_schedule = 999;
    },
    (g) => {
      entry(g).facts.interrupt_event_index = 999;
    },
    (g) => {
      entry(g).facts_after.interrupt_event_index = 0;
    },
    (g) => {
      entry(g).facts_after.a_low = 2;
    },
    (g) => {
      entry(g).facts_after.interrupt_disable = false;
    },
    (g) => {
      entry(g).interrupt_kind = "irq";
    },
    (g) => {
      entry(g).interrupt_outcome = "masked";
    },
    (g) => {
      entry(g).vector_address = 0xfffa;
    },
    (g) => {
      entry(g).handler_address = 0x809000;
    },
    (g) => {
      const byte = entry(g).data_reads[1]!;
      if (byte.cpu_address === null)
        throw new Error("Expected addressed vector");
      byte.cpu_address++;
    },
    (g) => {
      entry(g).data_reads.pop();
    },
    (g) => {
      entry(g).interrupt_frame = null;
    },
    (g) => {
      g.call_frames[1]!.kind = "rtl";
    },
    (g) => {
      g.call_frames[1]!.return_address++;
    },
    (g) => {
      g.call_frames[1]!.parent_frame = null;
    },
    (g) => {
      g.stack_bytes[5]!.status_interrupt_disable = true;
    },
    (g) => {
      g.stack_bytes[5]!.status_context!.m = false;
    },
    (g) => {
      g.stack_bytes[5]!.physical_address = 0x1fea;
    },
    (g) => {
      g.stack_bytes[5]!.parent_index = 999;
    },
    (g) => {
      rti(g).instruction.context_after.c = true;
    },
    (g) => {
      rti(g).facts_after.interrupt_disable = true;
    },
    (g) => {
      g.edges.find((edge) => edge.from_state === rti(g).index)!.target_address =
        0x8101;
    },
    (g) => {
      g.edges
        .find((edge) => edge.from_state === rti(g).index)!
        .stack_reads.reverse();
    },
    (g) => {
      g.edges.find((edge) => edge.from_state === rti(g).index)!.stack_reads[0] =
        999;
    },
    (g) => {
      g.coverage.interrupt_states = 0;
    },
  ];
  for (const [index, edit] of edits.entries()) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(
      snesCodeDiscoverySchema.safeParse(forged).success,
      `forgery ${index}`,
    ).toBe(false);
  }
});

it("keeps partial interrupt vectors and pending handlers at exact work boundaries", async () => {
  const { graph: partial } = await fixture(false);
  expect(partial.states.at(-1)).toMatchObject({
    status: "interrupt-entry",
    handler_address: null,
    interrupt_outcome: "unresolved",
  });
  expect(partial.frontiers.map((frontier) => frontier.reason)).toEqual([
    "interrupt-target",
    "call-return-context",
    "return-target",
  ]);
  expect(snesCodeDiscoverySchema.parse(partial)).toEqual(partial);
  const interrupt = partial.states.find(
    (state) => state.status === "interrupt-entry",
  )!;
  for (const kind of [
    "missing",
    "duplicate",
    "entry-byte",
    "return-byte",
  ] as const) {
    const forged = structuredClone(partial);
    const boundary = forged.frontiers.find(
      (frontier) =>
        frontier.state_index === interrupt.index &&
        frontier.reason ===
          (kind === "return-byte" ? "return-target" : "interrupt-target"),
    )!;
    if (kind === "missing")
      forged.frontiers = forged.frontiers.filter((f) => f !== boundary);
    else if (kind === "duplicate")
      forged.frontiers.push(structuredClone(boundary));
    else
      boundary.source_bytes = [
        { value: 0x20, cpu_address: 0x808000, file_offset: 0x808000 },
      ];
    const parsed = snesCodeDiscoverySchema.safeParse(forged);
    expect(parsed.success, kind).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
      ).toBe(true);
  }
  const reordered = structuredClone(partial);
  reordered.frontiers.reverse();
  expect(snesCodeDiscoverySchema.parse(reordered)).toEqual(reordered);
  const { graph, reads } = await fixture(true, 2);
  expect(graph.states.at(-1)).toMatchObject({
    address: 0x9000,
    status: "pending",
  });
  expect(reads).not.toContain(0x9000);
  expect(graph.coverage).toMatchObject({
    examined_states: 2,
    interrupt_states: 1,
    pending_states: 1,
  });
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
});

it("retains an unproven interrupt continuation even when its handler is pending and the native stack has no backing proof", async () => {
  const bytes = new Map([
    [0x8000, 0xdb],
    [0xffea, 0],
    [0xffeb, 0x90],
  ]);
  const graph = await discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      if (address === 0x9000) throw new Error("Fetched a pending handler");
      return value === undefined
        ? err("Not ROM")
        : ok({ file_offset: address, value });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        interrupt_events: [{ before_address: 0x8000, kind: "nmi" }],
      },
    ],
    { maxWorkItems: 1 },
  );
  expect(graph.call_frames).toEqual([]);
  expect(graph.states.at(-1)).toMatchObject({
    status: "pending",
    address: 0x9000,
  });
  expect(graph.edges.map((edge) => [edge.kind, edge.admission])).toEqual([
    ["interrupt", "followed"],
    ["interrupt-continuation", "unresolved"],
  ]);
  expect(graph.frontiers[0]).toMatchObject({
    reason: "return-target",
    address: 0x8000,
  });
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
});

it("keeps boundary validation linear across growing nested NMI graphs", async () => {
  for (const count of [128, 256, 512]) {
    const bytes = new Map([
      [0x808000, 0xdb],
      [0x9000, 0xdb],
      [0xffea, 0],
      [0xffeb, 0x90],
    ]);
    const graph = snesCodeDiscoverySchema.parse(
      await discoverSnesCode(
        (address) => {
          const value = bytes.get(address);
          return value === undefined
            ? err("Outside literal ROM")
            : ok({ value, file_offset: address });
        },
        [
          {
            address: 0x808000,
            entry_source: "caller",
            context: { e: false, m: true, x: true, c: false },
            stack_pointer: 0x1ff0,
            interrupt_events: Array.from({ length: count }, (_, index) => ({
              before_address: index === 0 ? 0x808000 : 0x9000,
              kind: "nmi" as const,
            })),
          },
        ],
        { maxWorkItems: count + 1 },
      ),
    );
    expect(graph.call_frames).toHaveLength(count);
    expect(graph.frontiers).toHaveLength(count);
    let visits = 0;
    graph.frontiers.forEach((frontier, index) =>
      Object.defineProperty(graph.frontiers, index, {
        get: () => {
          visits++;
          return frontier;
        },
      }),
    );
    const issues: string[] = [];
    validateSnesInterruptFlow(graph, (_path, message) => {
      issues.push(message);
    });
    expect(issues).toEqual([]);
    expect(visits).toBeLessThanOrEqual(count * 2);
  }
});
