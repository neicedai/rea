import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueByte,
  type GameplayValueNode,
} from "./gameplayValueProvenance.js";

async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-unary-value.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, d: false },
        max_instructions: 128,
        ...extra,
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored native CPU source; no observed play or gameplay meaning.",
      ],
    }),
    before = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    packet = gameplayValueProvenanceSchema.parse(source.value_provenance);
  expect(JSON.stringify(raw)).toBe(before);
  const nodes = new Map(packet.nodes.map((node) => [node.id, node]));
  for (const node of packet.nodes) {
    for (const ref of node.source_refs) resolve(raw, ref);
    for (const input of gameplayValueNodeInputs(node))
      expect(nodes.has(input.node_id)).toBe(true);
  }
  for (const store of packet.stores)
    for (const ref of store.source_refs) resolve(raw, ref);
  return { raw, source, packet, nodes, ...derived, entry: rom.entry };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;
function resolve(raw: unknown, ref: string) {
  let value: unknown = raw;
  for (const token of ref.slice(1).split("/")) {
    if (value === null || typeof value !== "object")
      throw new Error(`Missing original unary proof ${ref}`);
    value = Reflect.get(
      value,
      token.replaceAll("~1", "/").replaceAll("~0", "~"),
    );
  }
  expect(value, ref).not.toBeUndefined();
}
function ancestry(
  sample: Scenario,
  root?: GameplayValueByte,
): GameplayValueNode[] {
  const pending = [root ?? sample.packet.stores.at(-1)!.writes[0]!.source],
    result: GameplayValueNode[] = [],
    seen = new Set<string>();
  while (pending.length > 0) {
    const node = sample.nodes.get(pending.pop()!.node_id)!;
    expect(node).toBeDefined();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    result.push(node);
    for (const input of gameplayValueNodeInputs(node)) pending.push(input);
  }
  return result;
}
function unary(sample: Scenario) {
  const nodes = ancestry(sample).filter((node) => node.kind === "unary");
  expect(nodes).toHaveLength(1);
  const node = nodes[0]!;
  if (node.kind !== "unary")
    throw new Error("Missing native register unary operation");
  return node;
}

it.each([
  {
    operator: "ASL",
    register: "a",
    load: 0xa9,
    opcode: 0x0a,
    store: 0x85,
    result: 6,
    carry: null,
  },
  {
    operator: "LSR",
    register: "a",
    load: 0xa9,
    opcode: 0x4a,
    store: 0x85,
    result: 1,
    carry: null,
  },
  {
    operator: "ROL",
    register: "a",
    load: 0xa9,
    opcode: 0x2a,
    store: 0x85,
    result: 7,
    carry: true,
  },
  {
    operator: "ROR",
    register: "a",
    load: 0xa9,
    opcode: 0x6a,
    store: 0x85,
    result: 129,
    carry: true,
  },
  {
    operator: "INX",
    register: "x",
    load: 0xa2,
    opcode: 0xe8,
    store: 0x86,
    result: 4,
    carry: null,
  },
  {
    operator: "DEX",
    register: "x",
    load: 0xa2,
    opcode: 0xca,
    store: 0x86,
    result: 2,
    carry: null,
  },
  {
    operator: "INY",
    register: "y",
    load: 0xa0,
    opcode: 0xc8,
    store: 0x84,
    result: 4,
    carry: null,
  },
  {
    operator: "DEY",
    register: "y",
    load: 0xa0,
    opcode: 0x88,
    store: 0x84,
    result: 2,
    carry: null,
  },
] as const)(
  "retains native $operator facts and its original register without interpreting the later store as RMW",
  async ({ operator, register, load, opcode, store, result, carry }) => {
    const sample = await scenario([0x38, load, 3, opcode, store, 0]),
      node = unary(sample);
    expect(node).toMatchObject({
      operator,
      register,
      model: "nes-2a03",
      width_bits: 8,
      before: [{ value: 3, bits: null }],
      result: [{ value: result, bits: null }],
      carry_in: carry,
    });
    expect(node.sources).toHaveLength(1);
    expect(node.source_refs).toEqual(
      expect.arrayContaining([
        "/code_trace/instructions/2",
        "/code_trace/instructions/1/cpu_after",
        "/code_trace/instructions/2/cpu_after",
      ]),
    );
    expect(ancestry(sample, node.sources[0]!)).toContainEqual(
      expect.objectContaining({
        kind: "constant",
        point_id: "nes-trace:1",
        value: 3,
      }),
    );
    const effect = sample.source.state_change_facts!.find(
      (fact) => fact.point_id === "nes-trace:3",
    )!;
    expect(effect).toMatchObject({
      operand_reads: null,
      writes: [{ phase: "store", certainty: "definite", byte_position: 0 }],
    });
  },
);

it("connects the actual RAM read and earlier INC through an accumulator shift, arithmetic, store and threshold", async () => {
  const sample = await scenario([
      0xd8, 0xa9, 2, 0x85, 0, 0xe6, 0, 0xa5, 0, 0x0a, 0x18, 0x69, 1, 0x85, 1,
      0xa5, 1, 0xc9, 7, 0xd0, 1, 2, 2,
    ]),
    node = unary(sample),
    report = projectCartridgeGameplay(sample.source, `ev_${"b".repeat(64)}`),
    rule = report.conditional_rules.find(
      (item) => item.branch.mnemonic === "BNE" && item.admission === "followed",
    )!,
    scope = new Set(report.points.map((point) => point.id)),
    slice = new GameplayCausalIndex(report).slice(rule, scope);
  expect(node).toMatchObject({
    operator: "ASL",
    before: [{ value: 3 }],
    result: [{ value: 6 }],
  });
  expect(ancestry(sample, node.sources[0]!)).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/4/data_reads/0",
    }),
  );
  expect(slice.changes.map((change) => change.point.mnemonic)).toContain("INC");
  expect(slice.value_nodes).toContainEqual(node);
  expect(slice.stops.some((stop) => stop.reason === "unknown-value")).toBe(
    false,
  );
  scope.delete(node.point_id);
  const cut = new GameplayCausalIndex(report).slice(rule, scope);
  expect(cut.stops.map((stop) => stop.reason)).toContain("out-of-scope");
  expect(
    cut.value_nodes.some((value) => value.point_id === node.point_id),
  ).toBe(false);
  expect(cut.changes.some((change) => change.point.mnemonic === "INC")).toBe(
    false,
  );
});

it("keeps unknown incoming rotate carry and missing initial snapshots distinct from native after facts", async () => {
  for (const [opcode, operator, mask, value] of [
    [0x2a, "ROL", 0xfe, 4],
    [0x6a, "ROR", 0x7f, 1],
  ] as const) {
    const sample = await scenario([0xa9, 2, opcode, 0x85, 0]),
      node = unary(sample);
    expect(node).toMatchObject({
      operator,
      before: [{ value: 2 }],
      carry_in: null,
      result: [{ value: null, bits: { known_mask: mask, value } }],
    });
    expect(sample.trace.instructions[1]!.cpu_after.c).toBe(false);
  }
  const initial = await scenario([0x2a, 0x85, 0], {
      cpu: { a: 2, c: false, d: false },
    }),
    node = unary(initial);
  expect(node).toMatchObject({
    before: [{ value: null, bits: null }],
    carry_in: null,
    result: [{ value: 4 }],
  });
  expect(ancestry(initial, node.sources[0]!)).toMatchObject([
    { kind: "unknown", value: { value: null, bits: null } },
  ]);
});

it("retires a unary source after a same-value immediate replacement", async () => {
  const sample = await scenario([0xa9, 3, 0x0a, 0xa9, 6, 0x85, 0]);
  expect(sample.trace.instructions[1]!.cpu_after.a).toBe(6);
  expect(sample.trace.instructions[2]!.cpu_after.a).toBe(6);
  expect(sample.packet.nodes.some((node) => node.kind === "unary")).toBe(false);
  expect(ancestry(sample)).toContainEqual(
    expect.objectContaining({
      kind: "constant",
      point_id: "nes-trace:2",
      value: 6,
    }),
  );
});

it("uses the already loaded actual read even when a later same-value write replaces that RAM cell", async () => {
  const sample = await scenario([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0xa2, 2, 0x86, 0, 0x0a, 0x85, 1,
    ]),
    node = unary(sample);
  expect(node).toMatchObject({
    before: [{ value: 2 }],
    result: [{ value: 4 }],
  });
  expect(
    ancestry(sample, node.sources[0]!).filter((value) => value.kind === "read"),
  ).toMatchObject([{ read_ref: "/code_trace/instructions/2/data_reads/0" }]);
  expect(
    sample.trace.instructions[2]!.data_reads[0]!.ram_origins,
  ).toContainEqual(
    expect.objectContaining({ instruction_index: 1, write_index: 0 }),
  );
  expect(sample.trace.instructions[4]!.writes[0]).toMatchObject({
    address: 0,
    value: 2,
  });
});

it("does not lend incremented index identity to the existing Boolean or input-copy owners", async () => {
  const sample = await scenario([0xae, 0x16, 0x40, 0xe8, 0x86, 0]),
    node = unary(sample);
  expect(node).toMatchObject({ operator: "INX", register: "x" });
  expect(ancestry(sample, node.sources[0]!)).toContainEqual(
    expect.objectContaining({
      kind: "read",
      read_ref: "/code_trace/instructions/0/data_reads/0",
    }),
  );
  expect(sample.source.input_state_links).toEqual([]);
  expect(sample.source.input_bit_links).toEqual([]);
  expect(sample.source.input_pair_links).toEqual([]);
});

it("keeps memory RMW shifts under their original operand and dummy/result write owner", async () => {
  const sample = await scenario([0xa9, 3, 0x85, 0, 0x06, 0, 0xa5, 0, 0x85, 1]),
    effect = sample.source.state_change_facts!.find(
      (fact) => fact.point_id === "nes-trace:2",
    )!;
  expect(sample.packet.nodes.some((node) => node.kind === "unary")).toBe(false);
  expect(effect.operand_reads).toHaveLength(1);
  expect(effect.writes.map((write) => write.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(
    sample.trace.instructions[2]!.writes.map((write) => write.value),
  ).toEqual([3, 6]);
});

it("retains call and committed OAM phase boundaries instead of reconstructing older unary sources from equal values", async () => {
  const { entry } = nesPpuFixture([]),
    target = entry + 9,
    called = await scenario([
      0xa9,
      2,
      0x0a,
      0x20,
      target & 255,
      target >>> 8,
      0x85,
      0,
      2,
      0xea,
      0x60,
    ]);
  expect(
    called.trace.instructions.some(
      (instruction) => instruction.mnemonic === "RTS",
    ),
  ).toBe(true);
  expect(called.packet.nodes.some((node) => node.kind === "unary")).toBe(false);
  expect(ancestry(called)).toContainEqual(
    expect.objectContaining({
      kind: "unknown",
      value: { value: 4, bits: null },
    }),
  );
  const phased = await scenario(
      [0xa9, 2, 0x85, 0, 0xa5, 0, 0x8d, 0x14, 0x40, 0x0a, 0x85, 1],
      { initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }) },
    ),
    node = unary(phased);
  expect(
    phased.trace.instructions.some(
      (instruction) => "oam_dma_reads" in instruction,
    ),
  ).toBe(true);
  expect(
    ancestry(phased, node.sources[0]!).some((value) => value.kind === "read"),
  ).toBe(false);
  expect(node).toMatchObject({
    before: [{ value: null, bits: null }],
    result: [{ value: 4 }],
  });
});

it("rejects unary representation growth before retaining nodes and preserves the original source after refusal", async () => {
  const sample = await scenario([0xa9, 2, 0x0a, 0x85, 0]),
    original = JSON.stringify(sample.raw),
    failure = new Error("unary capacity");
  expect(() =>
    adaptNesTraceGameplaySource(sample.raw, {
      reserve(_bytes, phase) {
        if (phase === "nes-value-unary") throw failure;
      },
    }),
  ).toThrow(failure);
  expect(JSON.stringify(sample.raw)).toBe(original);
});

it("ends a malformed accumulator opcode at its existing boundary instead of emitting a unary node", async () => {
  const sample = await scenario([0xa9, 2, 0x0a, 0x85, 0]),
    raw = structuredClone(sample.raw);
  if (raw.code_trace.status !== "derived")
    throw new Error("Missing original trace");
  raw.code_trace.instructions[1]!.bytes_hex = "0a00";
  raw.limitations.push(
    "Schema-boundary mutation only; not a second CPU derivation.",
  );
  const source = adaptNesTraceGameplaySource(
      nesCodeTraceReportSchema.parse(raw),
    ),
    packet = gameplayValueProvenanceSchema.parse(source.value_provenance);
  expect(packet.nodes.some((node) => node.kind === "unary")).toBe(false);
  expect(packet.nodes).toContainEqual(
    expect.objectContaining({
      kind: "unknown",
      value: { value: 4, bits: null },
    }),
  );
});
