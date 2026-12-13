import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const fixture = async (vector = true, signature = true) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of [
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, signature ? [2, 0x71, 0x60] : [2]],
    [0xffe4, vector ? [0, 0x91] : [0]],
    [0x9100, [0x40]],
  ] as const)
    code.forEach((value, offset) => bytes.set(address + offset, value));
  return discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      return value === undefined
        ? err("Unmapped fixture source")
        : ok({ file_offset: address, value });
    },
    [
      {
        address: 0x808000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: false },
        stack_pointer: 0x1ff0,
        interrupt_disable: true,
        interrupt_events: [],
      },
    ],
    { maxWorkItems: 100 },
  );
};

it("rejects forged BRK/COP entry, signatures, saved PCs, vectors, status and RTI proof without throwing", async () => {
  const graph = await fixture();
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const entry = (g: SnesCodeDiscovery) => {
    const state = g.states.find(
      (state) =>
        state.status === "decoded" && state.software_interrupt !== null,
    );
    if (state?.status !== "decoded" || state.software_interrupt === null)
      throw new Error("Missing COP");
    return state;
  };
  const edits: ((g: SnesCodeDiscovery) => void)[] = [
    (g) => {
      entry(g).software_interrupt = null;
    },
    (g) => {
      entry(g).software_interrupt!.vector_address = 0xffe6;
    },
    (g) => {
      entry(g).software_interrupt!.handler_address = 0x809100;
    },
    (g) => {
      entry(g).software_interrupt!.interrupt_frame = 999;
    },
    (g) => {
      entry(g).software_interrupt!.message = "Invented failure";
    },
    (g) => {
      entry(g).instruction.source_bytes.pop();
    },
    (g) => {
      entry(g).instruction.context_after.c = true;
    },
    (g) => {
      entry(g).instruction.mnemonic = "BRK";
    },
    (g) => {
      entry(g).instruction.next_address--;
    },
    (g) => {
      const byte = entry(g).data_reads[0]!;
      if (byte.cpu_address === null)
        throw new Error("Expected addressed vector");
      byte.cpu_address++;
    },
    (g) => {
      entry(g).data_reads.reverse();
    },
    (g) => {
      entry(g).data_reads.pop();
    },
    (g) => {
      entry(g).facts_after.interrupt_event_index++;
    },
    (g) => {
      entry(g).facts_after.interrupt_disable = false;
    },
    (g) => {
      entry(g).data_pointer = {
        base_address: 0,
        source_bytes: [],
        value: 0,
        data_address: 0,
        reason: null,
      };
    },
    (g) => {
      g.call_frames[1]!.return_address--;
    },
    (g) => {
      g.call_frames[1]!.parent_frame = null;
    },
    (g) => {
      g.stack_bytes[3]!.value = 0x80;
    },
    (g) => {
      g.stack_bytes[5]!.status_interrupt_disable = false;
    },
    (g) => {
      g.edges.find((edge) => edge.kind === "return")!.target_address = 0x808103;
    },
    (g) => {
      g.edges.find((edge) => edge.kind === "return")!.stack_reads[0] = 999;
    },
    (g) => {
      const state = g.states.find(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === "STP",
      );
      if (state?.status !== "decoded") throw new Error("Missing stop");
      state.software_interrupt = { ...entry(g).software_interrupt! };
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

it("preserves both partial vector results without selecting a fabricated handler", async () => {
  const graph = await fixture(false);
  const state = graph.states.find(
    (state) => state.status === "decoded" && state.software_interrupt !== null,
  );
  expect(state).toMatchObject({
    software_interrupt: {
      vector_address: 0xffe4,
      handler_address: null,
      interrupt_frame: 1,
    },
    data_reads: [
      { cpu_address: 0xffe4, value: 0 },
      { cpu_address: 0xffe5, value: null, source: "unavailable" },
    ],
  });
  expect(graph.frontiers.map((frontier) => frontier.reason)).toEqual([
    "interrupt-target",
    "call-return-context",
    "return-target",
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
});

it("keeps an unavailable signature as a partial fetch before performing software stack or vector work", async () => {
  const graph = await fixture(true, false);
  expect(graph.states.at(-1)).toMatchObject({
    status: "frontier",
    reason: "unmapped-source",
    address: 0x808100,
    source_bytes: [{ value: 2, cpu_address: 0x808100 }],
  });
  expect(graph.call_frames).toHaveLength(1);
  expect(graph.stack_bytes).toHaveLength(2);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
});
