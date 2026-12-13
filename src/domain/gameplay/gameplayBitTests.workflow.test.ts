import { expect, it } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import {
  gameplayBitTestsFixture,
  type GameplayBitTestKind,
} from "./gameplayBitTests.fixture.js";
import {
  projectCartridgeGameplay,
  projectCartridgeGameplayClues,
} from "./cartridgeGameplayProjection.js";
import { projectGameplayConditionDecision } from "./gameplayConditionDecision.js";
import { projectGameplayConditionFormula } from "./gameplayConditionFormula.js";
import { gameplayStoredGateConnectionViews } from "./gameplayStoredGateConnection.fixture.js";
import { resolveComparisonMemorySource as resolve } from "./gameplayComparisonMemorySources.fixture.js";
import {
  gameplayValueMemoryTestSchema,
  gameplayValueConditionSchema,
  gameplayValueProvenanceSchema,
  type GameplayValueProvenance,
} from "./gameplayValueProvenance.js";
import { gameplayMemoryTestId } from "./gameplayValueProvenanceGraph.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

type Sample = Awaited<ReturnType<typeof gameplayBitTestsFixture>>;
const pending = new Map<GameplayBitTestKind, Promise<Sample>>();
function sample(kind: GameplayBitTestKind) {
  let value = pending.get(kind);
  if (value === undefined) {
    value = gameplayBitTestsFixture(kind);
    pending.set(kind, value);
  }
  return value;
}
function contexts(value: Sample) {
  const current = gameplayStoredGateConnectionViews(value.source),
    query = {
      ...current.query,
      clues: current.clues,
      owners: current.owners,
      statements: [],
      game: undefined,
    };
  return current.clues.conditional_rules
    .filter(
      (rule) =>
        rule.admission === "followed" &&
        rule.branch.address === value.addresses.branch,
    )
    .map((rule) => {
      const decision = projectGameplayConditionDecision({
        ...current.query,
        rule,
      });
      if (decision === null)
        throw new Error("Missing original BIT exit decision");
      return {
        ...current,
        query,
        decision,
        formula: projectGameplayConditionFormula(decision, query),
      };
    });
}
function tested(value: Sample) {
  const all = contexts(value);
  expect(all.length).toBeGreaterThan(0);
  for (const current of all) {
    expect(current.decision.native.kind).toBe("memory-test");
    expect(current.formula).not.toBeNull();
  }
  return all;
}
function immutable(value: Sample, run: () => void) {
  const before = JSON.stringify(value.source);
  run();
  expect(JSON.stringify(value.source)).toBe(before);
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
}
function mask(
  current: ReturnType<typeof contexts>[number],
  address: number,
  expected: readonly number[],
) {
  const formula = current.formula!,
    reads = formula.inputs.filter((read) => read.cpu_address === address);
  expect(reads.length).toBeGreaterThan(0);
  for (const read of reads) {
    const result = formula.functions.sensitivity(formula.root, read);
    expect([
      result.sensitive_mask,
      result.insensitive_mask,
      result.unknown_mask,
    ]).toEqual(expected);
    for (const witness of result.witnesses) {
      expect(witness.zero.value ^ witness.one.value).toBe(1 << witness.bit);
      expect(witness.zero.truth).not.toBe(witness.one.truth);
    }
  }
  return reads;
}
function root(current: ReturnType<typeof contexts>[number]) {
  const native = current.decision.native;
  if (native.kind !== "memory-test")
    throw new Error("Missing original BIT numeric root");
  expect(native.producer).toHaveProperty("operator", "BIT");
  return native;
}

it.each(["nes-zp", "snes-memory8", "snes-immediate8"] as const)(
  "binds native BIT Z for %s without inventing an AND result, read or RAM effect",
  async (kind) => {
    const value = await sample(kind),
      all = tested(value);
    for (const current of all) {
      const native = root(current),
        record = native.producer,
        node = value.source.nodes.find(
          (node) => node.point.id === record.point_id,
        )!;
      expect(node.point.address).toBe(value.addresses.bit);
      expect(record.width_bits).toBe(8);
      expect(native.native).toBe(record.flags_after.z);
      expect(native.native.value).toBeNull();
      expect(resolve(value.raw, native.native.source_ref)).toBeNull();
      expect(current.decision.rule.condition.memory_result).toBeUndefined();
      expect(Object.keys(record.flags_after)).toEqual(["z"]);
      expect(
        current.clues.state_changes.some(
          (effect) => effect.point.id === record.point_id,
        ),
      ).toBe(false);
      expect(
        current.clues.value_provenance!.nodes.some(
          (value) => value.point_id === record.point_id && "operator" in value,
        ),
      ).toBe(false);
      if ("operand_sources" in record) {
        expect(record).not.toHaveProperty("operand_reads");
        expect(node.accesses).toEqual([]);
        expect(record.operand_sources).toHaveLength(1);
        const source = record.operand_sources[0],
          literal = current.clues.value_provenance!.nodes.find(
            (node) => node.id === source.node_id,
          )!;
        expect(source.byte_position).toBe(0);
        expect(literal).toMatchObject({
          kind: "constant",
          width_bits: 8,
          value: 128,
          point_id: record.point_id,
        });
      } else {
        expect(record.operand_reads).toHaveLength(1);
        expect(record.operand_reads[0]).toEqual({
          read_ref: `${node.point.analysis_ref}/data_reads/0`,
          byte_position: 0,
        });
      }
      mask(
        current,
        value.platform === "nes" ? 0x4016 : 0x4218,
        value.platform === "nes" ? [1, 254, 0] : [128, 127, 0],
      );
      immutable(value, () => {
        for (const ref of [
          ...record.source_refs,
          ...current.formula!.source_refs,
        ])
          expect(resolve(value.raw, ref)).toBeDefined();
      });
    }
    const report = projectCartridgeGameplay(
        value.source,
        `ev_${"a".repeat(64)}`,
      ),
      ids = new Set(report.mechanic_graph.nodes.map((node) => node.id));
    expect(report.game_drafts[0]!.draft_text).toContain("原输入条件筛选分析：");
    for (const link of report.mechanic_graph.links) {
      expect(ids.has(link.from)).toBe(true);
      expect(ids.has(link.to)).toBe(true);
    }
  },
);

it.each([
  { kind: "nes-abs", address: 0x4016, bits: 1 },
  { kind: "nes-zero", address: 0x4016, bits: 0 },
  { kind: "snes-immediate-zero", address: 0x4218, bits: 0 },
  { kind: "snes-memory16", address: 0x4218, bits: 128 },
  { kind: "snes-immediate16", address: 0x4218, bits: 128 },
  { kind: "snes-word-sep", address: 0x4218, bits: 128 },
  { kind: "snes-xba", address: 0x4219, bits: 16 },
] as const)(
  "preserves the real byte coordinates and literal annihilator for $kind",
  async ({ kind, address, bits }) => {
    const value = await sample(kind);
    for (const current of tested(value)) {
      const record = root(current).producer;
      mask(current, address, [bits, 255 ^ bits, 0]);
      if (kind === "snes-xba") {
        expect(record.width_bits).toBe(8);
        mask(current, 0x4218, [0, 255, 0]);
      } else if (
        ["snes-memory16", "snes-immediate16", "snes-word-sep"].includes(kind)
      ) {
        expect(record.width_bits).toBe(16);
        mask(current, 0x4219, [16, 239, 0]);
        if ("operand_sources" in record) {
          expect(
            new Set(record.operand_sources.map((source) => source.node_id))
              .size,
          ).toBe(2);
          expect(
            record.operand_sources.map((source) => source.byte_position),
          ).toEqual([0, 0]);
        }
      }
    }
    immutable(value, () => expect(contexts(value).length).toBeGreaterThan(0));
  },
);

it.each([
  "nes-dual",
  "snes-dual",
  "nes-same-address",
  "snes-same-address",
] as const)(
  "keeps both actual input event parameters independent for %s",
  async (kind) => {
    const value = await sample(kind);
    for (const current of tested(value)) {
      const formula = current.formula!,
        reads = formula.inputs;
      expect(reads).toHaveLength(2);
      expect(new Set(reads.map((read) => read.source_ref)).size).toBe(2);
      if (kind.endsWith("same-address"))
        expect(new Set(reads.map((read) => read.cpu_address)).size).toBe(1);
      const bit = value.platform === "nes" ? 1 : 128;
      for (const read of reads) {
        const result = formula.functions.sensitivity(formula.root, read);
        expect([
          result.sensitive_mask,
          result.insensitive_mask,
          result.unknown_mask,
        ]).toEqual([bit, 255 ^ bit, 0]);
        expect(
          result.witnesses[0]!.other_values.some(
            (other) =>
              other.parameter.access ===
              reads.find((candidate) => candidate !== read),
          ),
        ).toBe(true);
      }
    }
    immutable(value, () => expect(tested(value).length).toBeGreaterThan(0));
  },
);

it.each(["nes-rom", "snes-rom"] as const)(
  "retains %s memory bytes as actual read parameters rather than immediate code constants",
  async (kind) => {
    const value = await sample(kind);
    for (const current of tested(value)) {
      const record = root(current).producer;
      if (!("operand_reads" in record))
        throw new Error("Missing original ROM read");
      const access = current.query.index.accesses.get(
        record.operand_reads[0].read_ref,
      )!;
      expect(access.space).not.toBe("snes-wram");
      expect(access.space).not.toBe("nes-ram");
      expect(
        current.formula!.functions.parameters.some(
          (parameter) => parameter.key === access,
        ),
      ).toBe(true);
      expect(record).not.toHaveProperty("operand_sources");
      expect(
        current.clues.state_changes.some(
          (effect) => effect.point.id === record.point_id,
        ),
      ).toBe(false);
      for (const read of current.formula!.inputs) {
        const result = current.formula!.functions.sensitivity(
          current.formula!.root,
          read,
        );
        expect(result.unknown_mask).toBe(0);
        expect(
          result.witnesses.some((witness) =>
            witness.other_values.some(
              (other) => other.parameter.access === access,
            ),
          ),
        ).toBe(true);
      }
    }
    immutable(value, () => expect(tested(value).length).toBeGreaterThan(0));
  },
);

it("keeps the original BIT operand identity after a later same-cell write", async () => {
  const value = await sample("nes-late-write");
  for (const current of tested(value)) {
    const record = root(current).producer;
    if (!("operand_reads" in record))
      throw new Error("Missing original memory read");
    const supplier = current.formula!.suppliers.find(
      (supplier) => supplier.flow.read_ref === record.operand_reads[0].read_ref,
    )!;
    expect(supplier.effect.point.address).toBe(value.addresses.seed);
    expect(supplier.effect.point.address).not.toBe(value.addresses.later);
    mask(current, 0x4016, [1, 254, 0]);
  }
});

it.each([
  "nes-call",
  "nes-phase",
  "snes-call",
  "snes-phase",
  "snes-partial-high",
] as const)(
  "keeps missing numeric before-A identity opaque for %s without borrowing scalar or Boolean facts",
  async (kind) => {
    const value = await sample(kind);
    for (const current of tested(value)) {
      root(current);
      if (kind === "snes-partial-high") mask(current, 0x4218, [0, 0, 255]);
      else expect(current.formula!.inputs).toEqual([]);
      expect(current.formula!.reasons.length).toBeGreaterThan(0);
    }
    immutable(value, () => expect(tested(value).length).toBeGreaterThan(0));
  },
);

it.each(["snes-replace-z", "snes-preserve-nv", "snes-carry"] as const)(
  "does not retain an unused or retired BIT Z test for %s",
  async (kind) => {
    const value = await sample(kind),
      current = contexts(value);
    expect(current.length).toBeGreaterThan(0);
    expect(value.source.value_provenance?.memory_tests ?? []).toEqual([]);
    expect(
      value.source.value_provenance?.memory_register_operands ?? [],
    ).toEqual([]);
    if (kind === "snes-preserve-nv") {
      for (const item of current) {
        expect(item.decision.rule.condition).toMatchObject({
          flag: "v",
          predicate: { kind: "bit-test", expression: "operand", bit_index: 6 },
        });
        expect(item.decision.rule.condition.producer_refs).toContain(
          value.source.nodes.find(
            (node) => node.point.address === value.addresses.bit,
          )!.point.instruction_ref,
        );
        expect(item.decision.native.kind).toBe("unavailable");
      }
    } else if (kind === "snes-replace-z")
      expect(current[0]!.decision.native.kind).toBe("register-result");
    else expect(current[0]!.decision.rule.condition.flag).toBe("c");
  },
);

function provenance(
  value: Sample,
  change: (value: GameplayValueProvenance) => unknown,
) {
  const parsed = gameplayValueProvenanceSchema.parse(
    change(structuredClone(value.source.value_provenance!)),
  );
  return { ...value.source, value_provenance: parsed };
}

it("requires exact root, full before-A, operation width, code/data identity and complete proof", async () => {
  const value = await sample("snes-memory8"),
    current = tested(value)[0]!,
    native = root(current),
    record = native.producer;
  if (!("operand_reads" in record))
    throw new Error("Missing original memory reads");
  const withoutOperator = {
    id: record.id,
    point_id: record.point_id,
    width_bits: record.width_bits,
    operand_reads: record.operand_reads,
    flags_after: record.flags_after,
    source_refs: record.source_refs,
  };
  for (const changed of [
    withoutOperator,
    { ...record, point_id: current.decision.rule.branch.id },
    {
      ...record,
      operand_reads: [
        { ...record.operand_reads[0], read_ref: "/discovery/roots/0" },
      ],
    },
    {
      ...record,
      source_refs: record.source_refs.filter(
        (ref) => ref !== native.native.source_ref,
      ),
    },
  ]) {
    expect(() =>
      projectCartridgeGameplayClues(
        provenance(value, (vp) => ({ ...vp, memory_tests: [changed] })),
      ),
    ).toThrow();
  }
  expect(() =>
    projectCartridgeGameplayClues(
      provenance(value, (vp) => ({ ...vp, memory_register_operands: [] })),
    ),
  ).toThrow();
  expect(() =>
    projectCartridgeGameplayClues({
      ...value.source,
      nodes: value.source.nodes.map((node) =>
        node.point.id === record.point_id
          ? { ...node, point: { ...node.point, mnemonic: "TSB" } }
          : node,
      ),
    }),
  ).toThrow();
  const scope = new Set(current.scope);
  scope.delete(record.point_id);
  expect(
    projectGameplayConditionDecision({
      ...current.query,
      scope,
      rule: current.decision.rule,
    })?.native,
  ).toEqual({ kind: "unavailable", reason: "unscoped" });
  const tests = new Map(current.query.index.memory_tests);
  tests.set(gameplayMemoryTestId(record.id), { ...record });
  expect(
    projectGameplayConditionFormula(current.decision, {
      ...current.query,
      index: { ...current.query.index, memory_tests: tests },
    }),
  ).toBeNull();
  immutable(value, () => expect(tested(value).length).toBeGreaterThan(0));
});

it("rejects mixed memory/immediate wire variants without changing the strict111 old record arm", async () => {
  const memory = root(tested(await sample("snes-memory8"))[0]!).producer,
    immediate = root(tested(await sample("snes-immediate8"))[0]!).producer;
  if (!("operand_reads" in memory) || !("operand_sources" in immediate))
    throw new Error("Missing distinct BIT operands");
  expect(gameplayValueMemoryTestSchema.safeParse(memory).success).toBe(true);
  expect(gameplayValueMemoryTestSchema.safeParse(immediate).success).toBe(true);
  for (const malformed of [
    { ...memory, operand_sources: immediate.operand_sources },
    { ...immediate, operand_reads: memory.operand_reads },
    { ...immediate, operand_sources: [] },
    {
      ...memory,
      flags_after: { ...memory.flags_after, n: memory.flags_after.z },
    },
    { ...memory, operator: "TSB" },
  ])
    expect(gameplayValueMemoryTestSchema.safeParse(malformed).success).toBe(
      false,
    );
});

it("keeps immediate encoding slots qualified when ROM file offsets are explicitly unavailable", async () => {
  const value = await sample("snes-immediate16"),
    original = root(tested(value)[0]!).producer,
    source = {
      ...value.source,
      nodes: value.source.nodes.map((node) =>
        node.point.id !== original.point_id
          ? node
          : {
              ...node,
              point: {
                ...node.point,
                file_offsets: node.point.file_offsets.map(() => null),
              },
            },
      ),
    };
  // This is a normalized source-boundary variant, not a claim that native RAM code ran.
  const clues = projectCartridgeGameplayClues(source);
  expect(
    clues.value_provenance!.memory_tests!.some(
      (test) => test.id === original.id,
    ),
  ).toBe(true);
  expect(
    value.source.nodes
      .find((node) => node.point.id === original.point_id)!
      .point.file_offsets.every((offset) => offset !== null),
  ).toBe(true);
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});

it("propagates explicit proof-capacity rejection without changing either source", async () => {
  const value = await sample("snes-immediate8"),
    before = JSON.stringify(value.source);
  const failure = new Error("Refuse BIT proof expansion");
  expect(() =>
    projectCartridgeGameplay(value.source, `ev_${"b".repeat(64)}`, undefined, {
      reserve(_bytes, phase) {
        if (
          phase === "gameplay-memory-test-read" ||
          phase === "gameplay-value-admission-proof"
        )
          throw failure;
      },
    }),
  ).toThrow(failure);
  expect(JSON.stringify(value.source)).toBe(before);
  expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot);
});

it("keeps native unknown M children and historical byte/word BIT records distinct", async () => {
  const value = await sample("snes-unknown-width"),
    all = tested(value),
    records = all[0]!.clues.value_provenance!.memory_tests!;
  expect(new Set(records.map((record) => record.width_bits))).toEqual(
    new Set([8, 16]),
  );
  expect(new Set(records.map((record) => record.point_id)).size).toBe(2);
  for (const current of all) {
    const native = root(current),
      record = native.producer;
    if (!("operand_reads" in record))
      throw new Error("Missing actual memory reads");
    expect(record.operand_reads).toHaveLength(record.width_bits / 8);
    expect(native.native.value).toBeNull();
    expect(record.operand_reads.map((read) => read.byte_position)).toEqual(
      record.width_bits === 8 ? [0] : [0, 1],
    );
  }
  immutable(value, () => expect(records).toHaveLength(2));
});

it("separates the before-A source frontier from retirement of the later BIT flag owner", async () => {
  const value = await sample("snes-memory8");
  if (value.platform !== "snes" || value.raw.discovery.status !== "derived")
    throw new Error("Missing original SFC discovery");
  for (const [address, before] of [
    [value.addresses.mask, true],
    [value.addresses.branch, false],
  ] as const) {
    const discovery = structuredClone(value.raw.discovery),
      state = discovery.states.find((state) => state.address === address)!;
    discovery.frontiers.push({
      state_index: state.index,
      address: state.address,
      reason: "dma-context",
      message: "Normalized BIT continuity boundary",
      source_bytes: [],
    });
    const raw = { ...value.raw, discovery },
      bounded = {
        ...value,
        raw,
        rawSnapshot: JSON.stringify(raw),
        source: adaptSnesGameplaySource(raw),
      };
    for (const current of contexts(bounded)) {
      if (before) {
        root(current);
        expect(current.formula?.inputs).toEqual([]);
        expect(current.formula?.reasons.length).toBeGreaterThan(0);
      } else {
        expect(current.decision.native.kind).toBe("unavailable");
        expect(current.formula).toBeNull();
      }
    }
    expect(contexts(bounded).length).toBeGreaterThan(0);
    immutable(bounded, () =>
      expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot),
    );
  }
});

it("rejects a self-dependent before-A tuple without borrowing a native known result", async () => {
  const value = await sample("snes-memory8"),
    current = tested(value)[0]!,
    record = root(current).producer,
    operand = value.source.value_provenance!.memory_register_operands!.find(
      (operand) => operand.point_id === record.point_id,
    )!,
    original = value.source.value_provenance!.nodes.find(
      (node) => node.id === operand.sources[0]!.node_id,
    )!;
  if (original.kind !== "transport")
    throw new Error("Missing original before-A transport");
  expect(() =>
    projectCartridgeGameplayClues(
      provenance(value, (vp) => ({
        ...vp,
        nodes: vp.nodes.map((node) =>
          node.id === original.id
            ? { ...original, source: operand.sources[0]! }
            : node,
        ),
      })),
    ),
  ).toThrow(/Cyclic original value provenance/);
  immutable(value, () =>
    expect(
      current.query.index.memory_tests?.get(gameplayMemoryTestId(record.id)),
    ).toBe(record),
  );
});

it("does not turn a known BIT zero into the opposite caller exit fact", async () => {
  const value = await sample("snes-immediate-zero"),
    current = tested(value)[0]!,
    native = root(current);
  expect(native.native.value).toBe(true);
  expect(current.decision.rule.condition.value).toBe(true);
  const rule = {
      ...current.decision.rule,
      condition: { ...current.decision.rule.condition, value: false },
    },
    rules = new Map(current.query.index.rules);
  rules.set(rule.edge_ref, rule);
  expect(
    projectGameplayConditionDecision({
      ...current.query,
      index: { ...current.query.index, rules },
      rule,
    })?.native,
  ).toEqual({ kind: "unavailable", reason: "invalid" });
  immutable(value, () =>
    expect(resolve(value.raw, native.native.source_ref)).toBe(true),
  );
});

it("preserves all new BIT wire arms and Z-only roots through actual SDK conversion", async () => {
  const payloads = await Promise.all(
      (["nes-zp", "snes-memory16", "snes-immediate16"] as const).map(
        async (kind) => {
          const current = tested(await sample(kind))[0]!,
            native = root(current);
          return { test: native.producer, condition: native.root };
        },
      ),
    ),
    schema = z.strictObject({
      test: gameplayValueMemoryTestSchema,
      condition: gameplayValueConditionSchema,
    }),
    server = new McpServer({ name: "bit-test-contract", version: "0" }),
    client = new Client({ name: "bit-test-contract-test", version: "0" });
  server.registerTool(
    "bit_test_contract",
    { inputSchema: schema.shape, outputSchema: schema.shape },
    async () => ({ content: [], structuredContent: payloads[0]! }),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(b);
    await client.connect(a);
    const tool = (await client.listTools()).tools.find(
      (tool) => tool.name === "bit_test_contract",
    )!;
    if (tool.outputSchema === undefined)
      throw new Error("Missing converted BIT output schema");
    const ajv = new Ajv2020({ strict: false });
    for (const wire of [tool.inputSchema, tool.outputSchema]) {
      const document = z.record(z.string(), z.unknown()).parse(wire),
        validate = ajv.compile(document);
      expect(ajv.validateSchema(document)).toBe(true);
      for (const payload of payloads) {
        expect(validate(payload)).toBe(true);
        expect(
          validate({ ...payload, test: { ...payload.test, width_bits: 32 } }),
        ).toBe(false);
        expect(
          validate({
            ...payload,
            condition: { ...payload.condition, flag: "n" },
          }),
        ).toBe(false);
      }
      expect(
        validate({
          ...payloads[0],
          test: { ...payloads[0]!.test, operand_sources: [] },
        }),
      ).toBe(false);
    }
    expect(
      (
        await client.callTool({
          name: "bit_test_contract",
          arguments: payloads[0],
        })
      ).structuredContent,
    ).toEqual(payloads[0]);
  } finally {
    await client.close();
    await server.close();
  }
});

it("keeps a real memory operand read independent when its original RAM writer witness is missing", async () => {
  const value = await sample("nes-abs");
  if (value.platform !== "nes" || value.raw.code_trace.status !== "derived")
    throw new Error("Missing actual NES trace");
  const raw = structuredClone(value.raw),
    trace = raw.code_trace;
  if (trace.status !== "derived") throw new Error("Missing original trace");
  const instruction = trace.instructions.find(
      (instruction) => instruction.address === value.addresses.bit,
    )!,
    operand = instruction.data_reads[0]!;
  expect(operand.ram_origins).toHaveLength(1);
  expect(operand.value).toBe(1);
  operand.ram_origins = [];
  const bounded = {
    ...value,
    raw,
    rawSnapshot: JSON.stringify(raw),
    source: adaptNesTraceGameplaySource(raw),
  };
  for (const current of tested(bounded)) {
    const record = root(current).producer;
    if (!("operand_reads" in record))
      throw new Error("Missing original actual read");
    const read = current.query.index.accesses.get(
      record.operand_reads[0].read_ref,
    )!;
    expect(
      current.formula!.functions.parameters.some(
        (parameter) => parameter.key === read,
      ),
    ).toBe(true);
    expect(
      current.formula!.suppliers.some(
        (supplier) => supplier.flow.read_ref === read.source_ref,
      ),
    ).toBe(false);
    mask(current, 0x4016, [1, 254, 0]);
  }
  immutable(bounded, () =>
    expect(JSON.stringify(value.raw)).toBe(value.rawSnapshot),
  );
});
