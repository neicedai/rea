import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { z } from "zod";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  gameplayAddressSelectionSchema,
  type GameplayIndirectAddressSelection,
} from "./gameplayValueProvenance.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

const store = (values: readonly number[]) =>
  values.flatMap((value, position) => [0xa9, value, 0x85, 0x20 + position]);
async function snes(long: boolean, word: boolean) {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes.set([0x40, 0x80], 512 + 0x100);
  return (
    await snesStateChangeFixture(
      [
        ...store(long ? [0, 0x81, 0x80] : [0xff, 0x80]),
        ...(long ? [] : [0xc2, 0x10, 0xa0, 1, 0]),
        ...(word ? [0xc2, 0x20] : []),
        long ? 0xa7 : 0xb1,
        0x20,
        0x8d,
        2,
        9,
        0xdb,
      ],
      { bytes },
    )
  ).source;
}
let cached:
  | Promise<{
      nes: GameplaySource;
      direct: GameplaySource;
      short: GameplaySource;
      long: GameplaySource;
    }>
  | undefined;
function samples() {
  return (cached ??= Promise.all([
    nesStateChangeFixture(
      [...store([0, 0xc2]), 0xa0, 0, 0xb1, 0x20, 0x85, 3, 2],
      "trace",
    ),
    nesStateChangeFixture([0xa2, 0, 0xbd, 0, 0xc2, 0x85, 3, 2], "trace"),
    snes(false, false),
    snes(true, true),
  ]).then(([nes, direct, short, long]) => ({
    nes: nes.source,
    direct: direct.source,
    short,
    long,
  })));
}
function packet(source: GameplaySource): GameplayIndirectAddressSelection {
  const selection = source.value_provenance?.address_selections?.[0];
  if (selection?.addressing_mode !== "indirect")
    throw new Error("Missing original pointer selection");
  return selection;
}
function admit(
  source: GameplaySource,
  allocation?: { reserve(bytes: number, phase: string): void },
) {
  return admitGameplayValueProvenance(
    source,
    gameplayStateChanges(source),
    allocation,
  );
}
function replace(source: GameplaySource, value: unknown): GameplaySource {
  return {
    ...source,
    value_provenance: {
      ...source.value_provenance!,
      address_selections: [gameplayAddressSelectionSchema.parse(value)],
    },
  };
}
function rawVariants(selection: GameplayIndirectAddressSelection) {
  const pointer = selection.pointer,
    index = selection.index;
  return [
    { ...selection, pointer: { ...pointer, reads: pointer.reads.slice(1) } },
    {
      ...selection,
      pointer: { ...pointer, reads: [...pointer.reads, pointer.reads[0]] },
    },
    { ...selection, pointer: { ...pointer, width_bits: 8 } },
    { ...selection, sources: [] },
    { ...selection, pointer: { ...pointer, sources: [] } },
    { ...selection, reads: [] },
    {
      ...selection,
      reads: [...selection.reads, ...selection.reads, ...selection.reads],
    },
    ...(index === null
      ? []
      : [
          { ...selection, index: { ...index, stage: "value" } },
          { ...selection, index: { ...index, sources: [] } },
          { ...selection, index: { ...index, before: [] } },
        ]),
  ];
}

it("admits native pointer events as separate address dependencies without numeric leaves or top-level flows", async () => {
  const { nes, short, long } = await samples();
  for (const source of [nes, short, long]) {
    const snapshot = structuredClone(source),
      value = admit(source)!,
      selection = packet(source);
    expect(value.address_selections).toEqual([selection]);
    for (const slot of selection.pointer.reads) {
      expect(slot.flow).not.toBeNull();
      expect(
        value.nodes.some(
          (node) => node.kind === "read" && node.read_ref === slot.read_ref,
        ),
      ).toBe(false);
      expect(
        (source.memory_flows ?? []).some(
          (flow) => flow.read_ref === slot.read_ref,
        ),
      ).toBe(false);
    }
    expect(source).toEqual(snapshot);
  }
  expect(packet(short)).toMatchObject({
    pointer: { width_bits: 16 },
    index: { width_bits: 16, stage: "data-address" },
  });
  expect(packet(short).reads).toHaveLength(1);
  expect(packet(long)).toMatchObject({
    pointer: { width_bits: 24 },
    index: null,
  });
  expect(packet(long).reads).toHaveLength(2);
});

it("retains strict pointer and index tuples after the actual MCP SDK schema conversion", async () => {
  const { nes, direct, short, long } = await samples(),
    schema = z.strictObject({ selection: gameplayAddressSelectionSchema }),
    server = new McpServer({ name: "pointer-contract", version: "0" }),
    client = new Client({ name: "pointer-contract-test", version: "0" });
  server.registerTool(
    "pointer_contract",
    { inputSchema: schema.shape },
    async () => ({ content: [] }),
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const advertised = (await client.listTools()).tools.find(
      (tool) => tool.name === "pointer_contract",
    );
    if (advertised === undefined)
      throw new Error("Missing SDK-converted pointer contract");
    const validate = new Ajv2020({ strict: false }).compile(
      advertised.inputSchema,
    );
    for (const source of [nes, direct, short, long]) {
      const selection = source.value_provenance!.address_selections![0]!;
      expect(schema.safeParse({ selection }).success).toBe(true);
      expect(validate({ selection }), JSON.stringify(validate.errors)).toBe(
        true,
      );
    }
    for (const selection of [packet(nes), packet(short), packet(long)])
      for (const invalid of rawVariants(selection)) {
        expect(schema.safeParse({ selection: invalid }).success).toBe(false);
        expect(validate({ selection: invalid })).toBe(false);
      }
    expect(validate({ selection: { ...packet(nes), index: null } })).toBe(
      false,
    );
    expect(
      validate({
        selection: { ...packet(nes), pointer: packet(long).pointer },
      }),
    ).toBe(false);
    expect(
      validate({
        selection: {
          ...direct.value_provenance!.address_selections![0],
          pointer: packet(nes).pointer,
        },
      }),
    ).toBe(false);
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
});

it("retains explicit unknown pointer flows and nullable index identities without inventing sources", async () => {
  const { nes, short } = await samples();
  for (const source of [nes, short]) {
    const selection = packet(source),
      changed = structuredClone(selection);
    for (const slot of changed.pointer.reads) slot.flow = null;
    if (changed.index !== null) changed.index.sources.fill(null);
    expect(admit(replace(source, changed))?.address_selections).toEqual([
      changed,
    ]);
  }
});

it("rejects malformed physical writer bindings and missing original access ownership", async () => {
  const { nes, short } = await samples();
  for (const source of [nes, short]) {
    const selection = packet(source),
      slot = selection.pointer.reads[0],
      flow = slot.flow!;
    for (const invalid of [
      { ...flow, address: flow.address + 1 },
      { ...flow, read_ref: selection.reads[0]!.read_ref },
      { ...flow, read_point_id: source.nodes[0]!.point.id },
      { ...flow, write_point_id: selection.point_id },
      { ...flow, write_ref: selection.reads[0]!.read_ref },
      { ...flow, source_refs: [flow.read_ref] },
      {
        ...flow,
        qualification:
          source.platform === "nes"
            ? "local-path-last-writer"
            : "conditional-trace-last-writer",
      },
    ]) {
      const changed = {
        ...selection,
        pointer: {
          ...selection.pointer,
          reads: selection.pointer.reads.map((read, position) =>
            position === 0 ? { ...read, flow: invalid } : read,
          ),
        },
      };
      expect(() => admit(replace(source, changed))).toThrow();
    }
  }
});

it("rejects duplicate slots, forged refs, wrong points and unsupported index or bank coordinates", async () => {
  const { nes, short, long } = await samples();
  for (const source of [nes, short]) {
    const selection = packet(source);
    for (const invalid of [
      { ...selection, point_id: source.nodes[0]!.point.id },
      {
        ...selection,
        pointer: {
          ...selection.pointer,
          reads: [selection.pointer.reads[0], selection.pointer.reads[0]],
        },
      },
      {
        ...selection,
        pointer: {
          ...selection.pointer,
          reads: [
            {
              ...selection.pointer.reads[0],
              read_ref: selection.reads[0]!.read_ref,
            },
            selection.pointer.reads[1],
          ],
        },
      },
      {
        ...selection,
        pointer: {
          ...selection.pointer,
          reads: [
            { ...selection.pointer.reads[0], cpu_address: 0x100 },
            selection.pointer.reads[1],
          ],
        },
      },
      {
        ...selection,
        source_refs: selection.source_refs.filter(
          (ref) => ref !== selection.pointer.reads[0].read_ref,
        ),
      },
      {
        ...selection,
        index: { ...selection.index, stage: "pointer-address", register: "y" },
      },
    ])
      expect(() => admit(replace(source, invalid))).toThrow();
  }
  const selection = packet(long);
  expect(() =>
    admit(
      replace(long, {
        ...selection,
        index: {
          ...packet(short).index,
          stage: "pointer-address",
          register: "x",
        },
      }),
    ),
  ).toThrow(TypeError);
  const selected = packet(nes);
  expect(() =>
    admit(
      replace(nes, {
        ...selected,
        reads: [{ ...selected.reads[0], cpu_address: 0x10000 }],
      }),
    ),
  ).toThrow(TypeError);
});

it("rejects a physical flow whose original pointer read has no selected CPU address", async () => {
  const { short } = await samples(),
    changed = structuredClone(short),
    selection = packet(changed),
    slot = selection.pointer.reads[0];
  slot.cpu_address = null;
  changed.nodes
    .flatMap((node) => node.accesses)
    .find((access) => access.source_ref === slot.read_ref)!.cpu_address = null;
  expect(() => admit(changed)).toThrow(TypeError);
});

it("requires the pointer writer's original non-dummy write to be definite even without an optional value-store binding", async () => {
  const { nes, short } = await samples();
  for (const source of [nes, short]) {
    const snapshot = structuredClone(source),
      writeRef = packet(source).pointer.reads[0].flow!.write_ref,
      withoutStore = () => {
        const changed = structuredClone(source),
          values = changed.value_provenance!;
        values.stores = values.stores.filter(
          (store) =>
            !store.writes.some((write) => write.write_ref === writeRef),
        );
        const write = changed
          .state_change_facts!.flatMap((fact) => fact.writes)
          .find((fact) => fact.write_ref === writeRef)!;
        expect(write).toMatchObject({ phase: "store", certainty: "definite" });
        expect(
          values.stores
            .flatMap((store) => store.writes)
            .some((item) => item.write_ref === writeRef),
        ).toBe(false);
        return { changed, write };
      };
    expect(admit(withoutStore().changed)).toBeDefined();
    for (const [phase, certainty] of [
      ["store", "possible"],
      ["store", "unknown"],
      ["rmw-dummy", "definite"],
    ] as const) {
      const { changed, write } = withoutStore();
      write.phase = phase;
      write.certainty = certainty;
      expect(() => admit(changed)).toThrow(TypeError);
    }
    const unclassified = withoutStore();
    unclassified.write.phase = "unclassified";
    expect(admit(unclassified.changed)).toBeDefined();
    expect(source).toEqual(snapshot);
  }
});

it("rejects a mixed pointer-writer store cycle through the selected ROM result", async () => {
  const { short } = await samples(),
    changed = structuredClone(short),
    selection = packet(changed),
    flow = selection.pointer.reads[0].flow!,
    values = changed.value_provenance!,
    result = values.nodes.find(
      (node) =>
        node.kind === "read" && node.read_ref === selection.reads[0]!.read_ref,
    )!;
  const write = values.stores
    .flatMap((store) => store.writes)
    .find((store) => store.write_ref === flow.write_ref)!;
  expect(write).toBeDefined();
  write.source = { node_id: result.id, byte_position: 0 };
  expect(() => admit(changed)).toThrow(/Cyclic original/u);
});

it("rejects a mixed cycle through a real RMW operand flow and its earlier stored value", async () => {
  const original = (
    await nesStateChangeFixture(
      [...store([0, 0xc2]), 0xe6, 0x20, 0xa0, 0, 0xb1, 0x20, 0x85, 3, 2],
      "trace",
    )
  ).source;
  expect(admit(original)).toBeDefined();
  const snapshot = structuredClone(original),
    changed = structuredClone(original),
    selection = packet(changed),
    flow = selection.pointer.reads[0].flow!,
    effect = [...gameplayStateChanges(changed).values()].find(
      (item) => item.point.id === flow.write_point_id,
    )!;
  expect(effect.write_facts).toContainEqual(
    expect.objectContaining({ phase: "rmw-result", write_ref: flow.write_ref }),
  );
  expect(effect.operand_reads).toHaveLength(1);
  const operandFlow = changed.memory_flows?.find(
    (item) => item.read_ref === effect.operand_reads![0]!.read_ref,
  );
  if (operandFlow === undefined)
    throw new Error("Missing original RMW operand flow");
  const values = changed.value_provenance!,
    storeWrite = values.stores
      .flatMap((item) => item.writes)
      .find((item) => item.write_ref === operandFlow.write_ref)!,
    result = values.nodes.find(
      (node) =>
        node.kind === "read" && node.read_ref === selection.reads[0]!.read_ref,
    )!;
  expect(storeWrite).toBeDefined();
  expect(operandFlow.write_point_id).not.toBe(flow.write_point_id);
  storeWrite.source = { node_id: result.id, byte_position: 0 };
  expect(() => admit(changed)).toThrow(/Cyclic original/u);
  expect(original).toEqual(snapshot);
});

it("charges nested pointer fields and physical proofs before parsing and preserves input on capacity rejection", async () => {
  const { short } = await samples(),
    snapshot = structuredClone(short);
  for (const phase of [
    "gameplay-pointer-fields",
    "gameplay-pointer-read-reference",
    "gameplay-pointer-flow",
    "gameplay-pointer-flow-reference",
  ]) {
    expect(() =>
      admit(short, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(`trip:${phase}`);
        },
      }),
    ).toThrow(`trip:${phase}`);
    expect(short).toEqual(snapshot);
  }
});

it("rejects a mixed pointer cycle bridged by a real ordinary RAM read and its separate physical store", async () => {
  const original = (
    await nesStateChangeFixture(
      [
        ...store([0, 0xc2]),
        0xa9,
        0,
        0x85,
        0x30,
        0xa5,
        0x30,
        0x85,
        0x20,
        0xa0,
        0,
        0xb1,
        0x20,
        0x85,
        3,
        2,
      ],
      "trace",
    )
  ).source;
  expect(admit(original)).toBeDefined();
  const snapshot = structuredClone(original),
    changed = structuredClone(original),
    selection = packet(changed),
    pointerFlow = selection.pointer.reads[0].flow!,
    bridge = changed.memory_flows!.find((flow) => flow.address === 0x30)!,
    values = changed.value_provenance!,
    bridgeRead = values.nodes.find(
      (node) => node.kind === "read" && node.read_ref === bridge.read_ref,
    )!,
    result = values.nodes.find(
      (node) =>
        node.kind === "read" && node.read_ref === selection.reads[0]!.read_ref,
    )!,
    stored = values.stores
      .flatMap((store) => store.writes)
      .find((write) => write.write_ref === bridge.write_ref)!;
  expect(bridgeRead).toMatchObject({
    kind: "read",
    point_id: bridge.read_point_id,
  });
  expect(bridge.read_point_id).not.toBe(selection.point_id);
  expect(bridge.write_point_id).not.toBe(pointerFlow.write_point_id);
  expect(
    values.address_selections!.some((packet) =>
      packet.reads.some((read) => read.read_ref === bridge.read_ref),
    ),
  ).toBe(false);
  expect(
    values.stores
      .flatMap((store) => store.writes)
      .some((write) => write.write_ref === pointerFlow.write_ref),
  ).toBe(true);
  expect(stored).toBeDefined();
  stored.source = { node_id: result.id, byte_position: 0 };
  expect(() => admit(changed)).toThrow(/Cyclic original/u);
  expect(original).toEqual(snapshot);
});
