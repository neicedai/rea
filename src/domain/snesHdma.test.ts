import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const fixture = (frame = true) => {
  const store = (address: number, value: number) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [
    ...store(0x2181, 0),
    ...store(0x2182, 0x30),
    ...store(0x2183, 0),
    ...store(0x4300, 0x42),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0xc0),
    ...store(0x4304, 0),
    ...store(0x4307, 0),
    ...store(0x420c, 1),
  ];
  const code = [...prefix, 0x22, 0, 0x30, 0x7e, 0xdb];
  const bytes = new Map(code.map((value, offset) => [0x8000 + offset, value]));
  [0x81, 0, 0xc1, 0, 0x99].forEach((value, offset) =>
    bytes.set(0xc000 + offset, value),
  );
  bytes.set(0xc100, 0xea);
  bytes.set(0xc101, 0x6b);
  const kinds = frame
    ? (["frame-start", "scanline"] as const)
    : (["scanline"] as const);
  return discoverSnesCode(
    (address) => {
      const value = bytes.get(address);
      return value === undefined
        ? err("Not ROM")
        : ok({ value, file_offset: address });
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        hdma_events: kinds.map((kind) => ({
          kind,
          before_address: 0x8000 + prefix.length,
        })),
      },
    ],
    { maxWorkItems: 100 },
  );
};

it("rejects forged HDMA assumptions, table reads, internal flags, byte cursors and graph transitions without throwing", async () => {
  const graph = await fixture();
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const selected = graph.states.findIndex(
    (state) =>
      state.status === "hdma-step" && state.hdma_step.kind === "transfer",
  );
  const transfer = (graph: SnesCodeDiscovery) => {
    const state = graph.states[selected]!;
    if (state.status !== "hdma-step" || state.hdma_step.transfer === null)
      throw new Error("Missing HDMA fixture");
    return state;
  };
  const descriptorIndex = graph.states.findIndex(
    (state) =>
      state.status === "hdma-step" && state.hdma_step.kind === "descriptor",
  );
  const descriptor = (graph: SnesCodeDiscovery) => {
    const state = graph.states[descriptorIndex]!;
    if (state.status !== "hdma-step")
      throw new Error("Missing HDMA descriptor");
    return state;
  };
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      graph.hdma_schedules[0]!.root_input_index = 9999;
    },
    (graph) => {
      graph.hdma_schedules[0]!.events[0]!.before_address++;
    },
    (graph) => {
      graph.hdma_versions[0]!.initialized_mask = 0;
    },
    (graph) => {
      graph.hdma_versions[0]!.completed_mask = 1;
    },
    (graph) => {
      graph.hdma_versions[0]!.transfer_mask = 0;
    },
    (graph) => {
      graph.hdma_versions[0]!.parent_index = 0;
    },
    (graph) => {
      graph.hdma_cursors[0]!.parent_index = 9999;
    },
    (graph) => {
      graph.hdma_cursors[0]!.event_index = 99;
    },
    (graph) => {
      graph.hdma_cursors[0]!.channel = 2;
    },
    (graph) => {
      graph.hdma_cursors[0]!.stage = "transfer";
    },
    (graph) => {
      transfer(graph).facts.hdma_cursor = 9999;
    },
    (graph) => {
      transfer(graph).facts.hdma_version = 9999;
    },
    (graph) => {
      transfer(graph).facts.hdma_schedule = 9999;
    },
    (graph) => {
      transfer(graph).facts_after.hdma_event_index++;
    },
    (graph) => {
      transfer(graph).facts_after.a_low = 99;
    },
    (graph) => {
      transfer(graph).hdma_step.transfer!.a_address++;
    },
    (graph) => {
      transfer(graph).hdma_step.transfer!.b_valid = false;
    },
    (graph) => {
      transfer(graph).hdma_step.channel = 1;
    },
    (graph) => {
      transfer(graph).hdma_outcome = "complete";
    },
    (graph) => {
      transfer(graph).ram_writes = [];
    },
    (graph) => {
      descriptor(graph).data_reads[0]!.value = 0;
    },
    (graph) => {
      descriptor(graph).hdma_step.table_address = 0xc001;
    },
    (graph) => {
      descriptor(graph).data_reads[0] = {
        source: "dma-blocked",
        cpu_address: 0xc000,
        value: 0,
        reason: "a-bus-register",
      };
    },
    (graph) => {
      graph.dma_register_writes.find(
        (write) => write.source.kind === "hdma",
      )!.value = 99;
    },
    (graph) => {
      graph.edges.find((edge) => edge.from_state === selected)!.kind =
        "fallthrough";
    },
    (graph) => {
      graph.hdma_cursors.push({
        ...graph.hdma_cursors[0]!,
        index: graph.hdma_cursors.length,
      });
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("rejects invented progress or surviving RAM facts after an unqualified HDMA frame", async () => {
  const graph = await fixture(false);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const index = graph.states.findIndex(
    (state) =>
      state.status === "hdma-step" && state.hdma_outcome === "unresolved",
  );
  for (const field of [
    "ram_invalidations",
    "dma_invalidation",
    "hdma_outcome",
    "message",
    "missing_registers",
    "facts_after",
  ] as const) {
    const forged = structuredClone(graph),
      state = forged.states[index]!;
    if (state.status !== "hdma-step") throw new Error("Missing HDMA boundary");
    if (field === "ram_invalidations") state.ram_invalidations = [];
    else if (field === "dma_invalidation") state.dma_invalidation = null;
    else if (field === "hdma_outcome") state.hdma_outcome = "complete";
    else if (field === "message") state.message = "Guessed frame";
    else if (field === "missing_registers") state.missing_registers = [0];
    else state.facts_after.wram_address_mid = 0x30;
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});
