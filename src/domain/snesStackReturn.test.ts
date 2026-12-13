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
  pieces: readonly (readonly [number, readonly number[]])[],
  extra: Partial<SnesDiscoveryRoot> = {},
) => {
  const bytes = new Map<number, number>();
  for (const [address, code] of pieces)
    code.forEach((value, offset) =>
      bytes.set((address & 0xff0000) | ((address + offset) & 65535), value),
    );
  return snesCodeDiscoverySchema.parse(
    await discoverSnesCode(
      (address) => {
        const value = bytes.get(address);
        return value === undefined
          ? err("Outside authored ROM")
          : ok({ value, file_offset: address });
      },
      [
        {
          address: 0x808000,
          entry_source: "caller",
          context: { e: false, m: true, x: true, c: null },
          stack_pointer: 0x1ff0,
          ...extra,
        },
      ],
      { maxWorkItems: 100 },
    ),
  );
};
const at = (graph: SnesCodeDiscovery, address: number) => {
  const state = graph.states.find(
    (state) => state.status === "decoded" && state.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(`Missing decoded ${address.toString(16)}`);
  return state;
};

it("binds a frame-free RTS target to actual pulls and rejects forged or missing alternatives", async () => {
  const graph = await run([
    [0x808000, [0xf4, 0xff, 0x80, 0x60]],
    [0x808100, [0xdb]],
  ]);
  const returned = graph.edges.find((edge) => edge.kind === "return")!;
  expect(returned).toMatchObject({
    admission: "followed",
    target_address: 0x808100,
    frame_index: null,
    stack_reads: [1, 0],
  });
  for (const edit of [
    (graph: SnesCodeDiscovery) => {
      graph.edges[returned.index]!.stack_reads.reverse();
    },
    (graph: SnesCodeDiscovery) => {
      graph.edges[returned.index]!.target_address = 0x8080ff;
    },
    (graph: SnesCodeDiscovery) => {
      graph.edges[returned.index]!.admission = "excluded";
      graph.edges[returned.index]!.to_state = null;
      graph.edges[returned.index]!.reason = "Invented exclusion";
      graph.coverage.excluded_edges++;
    },
    (graph: SnesCodeDiscovery) => {
      graph.edges.splice(returned.index, 1);
      graph.edges.forEach((edge, index) => {
        edge.index = index;
      });
    },
  ]) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
  }
});

it("preserves an untouched caller underneath a stack trampoline without fulfilling it early", async () => {
  const graph = await run([
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [0xf4, 0xff, 0x81, 0x60]],
    [0x808200, [0x60]],
  ]);
  const returns = graph.edges.filter((edge) => edge.kind === "return");
  expect(
    returns.map((edge) => [edge.target_address, edge.frame_index]),
  ).toEqual([
    [0x808200, null],
    [0x808003, 0],
  ]);
  expect(at(graph, 0x808103).facts_after.frame_index).toBe(0);
  const forged = structuredClone(graph);
  forged.edges[returns[0]!.index]!.frame_index = 0;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("derives raw RTI PC without increment while restoring partial saved status", async () => {
  const graph = await run([
    [0x808000, [0x4b, 0xf4, 0xa0, 0x81, 0x08, 0x40]],
    [0x8081a0, [0xdb]],
  ]);
  expect(graph.stack_bytes.at(-1)!.value).toBeNull();
  const returned = graph.edges.find((edge) => edge.kind === "return")!;
  expect(returned).toMatchObject({
    admission: "followed",
    target_address: 0x8081a0,
    frame_index: null,
    stack_reads: [3, 2, 1, 0],
  });
  expect(at(graph, 0x8081a0).context).toEqual({
    e: false,
    m: true,
    x: true,
    c: null,
  });
  const forged = structuredClone(graph);
  forged.edges[returned.index]!.target_address = 0x8081a1;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("retires a call frame as soon as an ordinary pull consumes its protected byte", async () => {
  const graph = await run([
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [0x68, 0x68, 0xf4, 0x2f, 0x81, 0x60]],
    [0x808130, [0xdb]],
  ]);
  expect(at(graph, 0x808100).facts_after.frame_index).toBeNull();
  expect(at(graph, 0x808130).facts.frame_index).toBeNull();
  expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
    admission: "followed",
    frame_index: null,
    target_address: 0x808130,
  });
  expect(
    graph.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  ).toBe(true);
  const forged = structuredClone(graph);
  at(forged, 0x808100).facts_after.frame_index = 0;
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});

it("consumes unknown target bytes without losing the untouched caller below them", async () => {
  const graph = await run([
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [0x48, 0x48, 0x60]],
  ]);
  const state = at(graph, 0x808102);
  expect(state.facts_after).toMatchObject({
    frame_index: 0,
    stack_height: 2,
    stack_index: 1,
    sp_value: 0x1fee,
  });
  expect(graph.edges.find((edge) => edge.kind === "return")).toMatchObject({
    admission: "unresolved",
    target_address: null,
    frame_index: null,
    stack_reads: [3, 2],
  });
  const forged = structuredClone(graph);
  forged.edges.find((edge) => edge.kind === "return")!.stack_reads = [];
  expect(snesCodeDiscoverySchema.safeParse(forged).success).toBe(false);
});
