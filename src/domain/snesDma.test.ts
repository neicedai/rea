import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoverySchema,
  type SnesCodeDiscovery,
} from "./snesCodeDiscovery.js";
import { err, ok } from "./result.js";

const fixture = (hdmaDisabled: boolean) => {
  const store = (address: number, value: number) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const program = [
    ...(hdmaDisabled ? store(0x420c, 0) : []),
    ...store(0x2181, 0),
    ...store(0x2182, 0x30),
    ...store(0x2183, 0),
    ...[0, 0x80, 0, 0xc0, 0, 2, 0].flatMap((value, offset) =>
      store(0x4300 + offset, value),
    ),
    ...store(0x420b, 1),
    0xad,
    2,
    0x43,
    0x22,
    0,
    0x30,
    0x7e,
    0xdb,
  ];
  const bytes = new Map(
    program.map((value, offset) => [0x8000 + offset, value]),
  );
  bytes.set(0xc000, 0x6b);
  bytes.set(0xc001, 0xea);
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
        data_bank: 0,
        stack_pointer: 0x1ff0,
      },
    ],
    { maxWorkItems: 100 },
  );
};

it("rejects forged DMA configuration, cursors, transfers and byte witnesses without throwing", async () => {
  const graph = await fixture(true);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const selected = graph.states.findIndex(
    (state) => state.status === "dma-transfer",
  );
  const transfer = (graph: SnesCodeDiscovery) => {
    const state = graph.states[selected]!;
    if (state.status !== "dma-transfer") throw new Error("Missing DMA fixture");
    return state;
  };
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      graph.dma_register_writes[0]!.state_index = selected;
    },
    (graph) => {
      graph.dma_register_writes[0]!.register_offset = 16;
    },
    (graph) => {
      graph.dma_register_writes[0]!.value = 128;
    },
    (graph) => {
      graph.dma_versions[0]!.parent_index = 0;
    },
    (graph) => {
      graph.dma_cursors[0]!.channel = 7;
    },
    (graph) => {
      graph.dma_cursors[0]!.phase = 1;
    },
    (graph) => {
      graph.dma_cursors[0]!.mask = 128;
    },
    (graph) => {
      graph.dma_cursors[0]!.parent_index = 9999;
    },
    (graph) => {
      graph.dma_cursors[0]!.trigger_index = 9999;
    },
    (graph) => {
      graph.dma_triggers[0]!.write.value = 0;
    },
    (graph) => {
      transfer(graph).facts.dma_version = 9999;
    },
    (graph) => {
      transfer(graph).facts.dma_cursor = 9999;
    },
    (graph) => {
      transfer(graph).facts.dma_cursor = null;
    },
    (graph) => {
      transfer(graph).transfer.a_address++;
    },
    (graph) => {
      transfer(graph).transfer.b_valid = false;
    },
    (graph) => {
      transfer(graph).transfer.count_after = 0;
    },
    (graph) => {
      transfer(graph).transfer.source_after = 0xc000;
    },
    (graph) => {
      transfer(graph).transfer.fixed = true;
    },
    (graph) => {
      transfer(graph).data_reads[0] = {
        source: "dma-blocked",
        cpu_address: 0xc000,
        value: 0,
        reason: "a-bus-register",
      };
    },
    (graph) => {
      transfer(graph).facts_after.a_low = 99;
    },
    (graph) => {
      transfer(graph).facts_after.wram_address_low = 2;
    },
    (graph) => {
      graph.edges.find((edge) => edge.from_state === selected)!.kind =
        "fallthrough";
    },
    (graph) => {
      const edge = graph.edges.find((edge) => edge.from_state === selected)!;
      edge.target_address = (edge.target_address ?? 0) + 1;
    },
    (graph) => {
      graph.dma_cursors.push({
        ...graph.dma_cursors[0]!,
        index: graph.dma_cursors.length,
      });
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("rejects forged unresolved DMA continuation, missing context and surviving RAM proof", async () => {
  const graph = await fixture(false);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const index = graph.states.findIndex(
    (state) => state.status === "dma-unresolved",
  );
  const span = (graph: SnesCodeDiscovery) => {
    const state = graph.states[index]!;
    if (state.status !== "dma-unresolved")
      throw new Error("Missing unresolved DMA fixture");
    return state;
  };
  const edits: ((graph: SnesCodeDiscovery) => void)[] = [
    (graph) => {
      span(graph).missing_registers = [0];
    },
    (graph) => {
      span(graph).message = "Guessed transfer";
    },
    (graph) => {
      span(graph).ram_invalidations = [];
    },
    (graph) => {
      span(graph).facts_after.wram_address_mid = 0x30;
    },
    (graph) => {
      span(graph).dma_register_writes = [];
    },
    (graph) => {
      graph.edges.find(
        (edge) => edge.from_state === index && edge.kind === "dma-resume",
      )!.kind = "dma-step";
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});
