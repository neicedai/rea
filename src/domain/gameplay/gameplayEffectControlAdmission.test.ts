import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { z } from "zod";
import type {
  GameplayAccess,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import {
  gameplayEffectControlIdentityMatches,
  gameplayEffectControlSchema,
  type GameplayEffectControl,
} from "./gameplayEffectControl.js";
import { gameplayControlTargetFrontierSchema } from "./gameplayControlTarget.js";
import { gameplayEffectControlsNativeFixture } from "./gameplayEffectControlsNative.fixture.js";

/** A normalized boundary fixture, not a substitute for the native ROM goldens. */
function fixture() {
  const write: GameplayAccess = {
      id: "write",
      point_id: "effect",
      kind: "write",
      space: "snes-wram",
      address: 0x900,
      cpu_address: 0x900,
      value: null,
      bits: { known_mask: 0xf0, value: 0xa0 },
      purpose: "data",
      source_ref: "/states/effect/writes/0",
    },
    entries = [
      ["guard", 0x8000, "BNE", 2],
      ["effect", 0x8002, "INC", 3],
      ["jump", 0x8005, "JMP", 3],
      ["right", 0x8008, "NOP", 1],
      ["shared", 0x8009, "JMP", 3],
    ] as const,
    nodes: GameplayNode[] = entries.map(([id, address, mnemonic, size]) => ({
      point: {
        id,
        address,
        kind: "instruction",
        mnemonic,
        file_offsets: Array.from(
          { length: size },
          (_, i) => address - 0x8000 + 16 + i,
        ),
        analysis_ref: `/states/${id}`,
        context_ref: `/states/${id}/context`,
        instruction_ref: `/states/${id}/instruction`,
      },
      width_bits: 8,
      accesses: id === "effect" ? [write] : [],
      input_candidates: [],
    }));
  const edge = (
    from: string,
    to: string,
    kind: GameplayTransfer["kind"],
  ): GameplayTransfer => ({
    id: `${from}-${to}`,
    from,
    to,
    kind,
    target_address: nodes.find((node) => node.point.id === to)!.point.address,
    source_ref: `/edges/${from}-${to}`,
    indirect: false,
    admission: "followed",
    unresolved_reason: null,
    condition: kind.startsWith("branch-")
      ? {
          flag: "z",
          value: kind === "branch-not-taken",
          summary: "Original source condition; no player observation.",
          predicate: null,
          producer_refs: ["/states/guard/producer"],
          predicate_refs: ["/states/guard/flags/z"],
          subjects: [],
          outcome_basis: "source-condition",
        }
      : null,
  });
  return {
    platform: "snes",
    operation: "discover_snes_code",
    artifact: { path: "/normalized/control.sfc", sha256: "a".repeat(64) },
    status: "derived",
    termination: "queue-exhausted",
    entries: [{ address: 0x8000, point_id: "guard", source_ref: "/roots/0" }],
    nodes,
    transfers: [
      edge("guard", "effect", "branch-not-taken"),
      edge("guard", "right", "branch-taken"),
      edge("effect", "jump", "sequential"),
      edge("jump", "shared", "jump"),
      edge("right", "shared", "sequential"),
      edge("shared", "shared", "jump"),
    ],
    state_change_facts: [
      {
        point_id: "effect",
        operand_reads: null,
        writes: [
          {
            write_ref: "/states/effect/writes/0",
            byte_position: 0,
            phase: "rmw-result",
            certainty: "possible",
          },
        ],
        source_refs: ["/states/effect/writes/0"],
      },
    ],
    frontier_refs: [],
    pending_refs: [],
    limitations: ["Boundary ownership fixture, not observed execution."],
  } satisfies GameplaySource;
}
type Fixture = ReturnType<typeof fixture>;
const controls = (source: GameplaySource) =>
  projectCartridgeGameplayClues(source).guard_effect_controls ?? [];
function packet(): GameplayEffectControl {
  const values = controls(fixture());
  expect(values).toHaveLength(1);
  return values[0]!;
}

let nativeCodeBoundary: Promise<GameplaySource> | undefined;
function codeBoundaryFixture() {
  return (nativeCodeBoundary ??= gameplayEffectControlsNativeFixture(
    "nes",
    "nes-frontier",
  ).then((fixture) => fixture.source));
}

it("keeps a local instruction gate separate from possible physical writes and unchanged direct ownership", () => {
  const source = fixture(),
    snapshot = structuredClone(source),
    report = projectCartridgeGameplayClues(source),
    [gate] = report.guard_effect_controls ?? [];
  expect(gate).toMatchObject({
    guard_edge_ref: "/edges/guard-effect",
    opposite_edge_ref: "/edges/guard-right",
    effect_point_id: "effect",
    qualification: "local-discovery-rom-outcome-gate",
    region_point_ids: expect.arrayContaining(["effect", "jump", "right"]),
    boundary_point_ids: ["shared"],
    witness_point_ids: ["effect"],
    witness_transfer_refs: ["/edges/guard-effect"],
  });
  expect(gate!.region_point_ids).not.toContain("shared");
  expect(report.state_changes[0]!.writes[0]!).toMatchObject({
    value: null,
    bits: { known_mask: 0xf0, value: 0xa0 },
  });
  expect(report.state_changes[0]!.write_facts[0]!.certainty).toBe("possible");
  expect(report.conditional_rules[0]!.effects).toHaveLength(1);
  expect(report.conditional_rules[0]!.region.stop_reason).toBe(
    "control-transfer",
  );
  expect(source).toEqual(snapshot);
  expect(gameplayEffectControlSchema.parse(gate)).toEqual(gate);
});

function structuralVariants(value: GameplayEffectControl) {
  return [
    { ...value, qualification: "conditional-trace-path-order" },
    { ...value, inferred: true },
    { ...value, effect_point_id: "" },
    { ...value, guard_edge_ref: "not-a-reference" },
    ...(
      [
        "region_point_ids",
        "boundary_point_ids",
        "witness_point_ids",
        "witness_transfer_refs",
        "transfer_refs",
        "source_refs",
      ] as const
    ).map((field) => ({ ...value, [field]: [] })),
    ...Object.keys(value).map((field) => {
      const changed: Record<string, unknown> = { ...value };
      delete changed[field];
      return changed;
    }),
  ];
}

it("retains the strict required gate shape through the actual MCP SDK conversion", async () => {
  const value = packet(),
    schema = z.strictObject({
      gate: gameplayEffectControlSchema,
      target: gameplayControlTargetFrontierSchema.optional(),
    }),
    server = new McpServer({ name: "effect-control-contract", version: "0" }),
    client = new Client({ name: "effect-control-contract-test", version: "0" });
  server.registerTool(
    "effect_control_contract",
    { inputSchema: schema.shape, outputSchema: schema.shape },
    async () => ({ content: [], structuredContent: { gate: value } }),
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const advertised = (await client.listTools()).tools.find(
      (tool) => tool.name === "effect_control_contract",
    );
    if (advertised === undefined)
      throw new Error("Missing converted gate schema");
    if (advertised.outputSchema === undefined)
      throw new Error("Missing converted gate output schema");
    const ajv = new Ajv2020({ strict: false });
    for (const wire of [advertised.inputSchema, advertised.outputSchema]) {
      const document = z.record(z.string(), z.unknown()).parse(wire),
        validate = ajv.compile(document);
      expect(document).toEqual(wire);
      expect(ajv.validateSchema(document)).toBe(true);
      expect(validate({ gate: value }), JSON.stringify(validate.errors)).toBe(
        true,
      );
      for (const invalid of structuralVariants(value)) {
        expect(schema.safeParse({ gate: invalid }).success).toBe(false);
        expect(validate({ gate: invalid })).toBe(false);
      }
      const source = await codeBoundaryFixture(),
        gate = controls(source)[0]!,
        target = source.control_target_frontiers![0]!;
      expect(gate.boundary_point_ids).toEqual([]);
      expect(schema.safeParse({ gate, target }).success).toBe(true);
      expect(validate({ gate, target }), JSON.stringify(validate.errors)).toBe(
        true,
      );
      expect(
        validate({ gate: { ...gate, boundary_transfer_refs: [] }, target }),
      ).toBe(false);
      expect(validate({ gate: { ...value, boundary_point_ids: [] } })).toBe(
        false,
      );
      for (const invalid of [
        { ...target, model: "snes-65c816" },
        { ...target, qualification: "local-discovery-rom-outcome-gate" },
        { ...target, candidate_point_ids: ["shared"] },
        { ...target, file_offsets: [null] },
        { ...target, file_offsets: [] },
        { ...target, actual_successor: "shared" },
      ]) {
        expect(schema.safeParse({ gate, target: invalid }).success).toBe(false);
        expect(validate({ gate, target: invalid })).toBe(false);
      }
    }
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
});

it("rejects inconsistent witness membership and proof identities at runtime without inventing a schema solver", () => {
  const value = packet(),
    invalid = [
      { ...value, opposite_edge_ref: value.guard_edge_ref },
      { ...value, effect_point_id: "outside" },
      { ...value, witness_point_ids: ["right"] },
      { ...value, witness_transfer_refs: [value.opposite_edge_ref] },
      { ...value, region_point_ids: [...value.region_point_ids, "shared"] },
      { ...value, boundary_point_ids: ["effect"] },
      { ...value, transfer_refs: [value.guard_edge_ref, "/unrelated"] },
      {
        ...value,
        source_refs: [value.guard_edge_ref, value.opposite_edge_ref],
      },
      ...(
        [
          "region_point_ids",
          "boundary_point_ids",
          "witness_point_ids",
          "witness_transfer_refs",
          "transfer_refs",
          "source_refs",
        ] as const
      ).map((field) => ({
        ...value,
        [field]: [...value[field], value[field][0]],
      })),
    ];
  for (const changed of invalid)
    expect(gameplayEffectControlSchema.safeParse(changed).success).toBe(false);
  expect(gameplayEffectControlIdentityMatches(value, { ...value })).toBe(true);
  expect(gameplayEffectControlIdentityMatches()).toBe(true);
  expect(gameplayEffectControlIdentityMatches(value)).toBe(false);
  expect(
    gameplayEffectControlIdentityMatches(value, {
      ...value,
      effect_point_id: "other",
    }),
  ).toBe(false);
});

it("does not upgrade trace, missing-operation, unavailable or caller-chosen paths into local CFG proof", () => {
  const { operation, ...missingOperation } = fixture();
  expect(operation).toBe("discover_snes_code");
  for (const source of [
    {
      ...fixture(),
      operation: "trace_nes_code" as const,
      platform: "nes" as const,
    },
    { ...fixture(), operation: "discover_nes_code" as const },
    missingOperation,
    { ...fixture(), status: "unavailable" as const },
  ])
    expect(controls(source)).toEqual([]);
  const source = fixture();
  for (const edge of source.transfers.slice(0, 2))
    edge.condition!.outcome_basis = "caller-branch-choice";
  expect(controls(source)).toEqual([]);
});

it("requires complete original interior events, source ROM coordinates and both exact outcomes", () => {
  const edits: ((source: Fixture) => void)[] = [
    (s) => {
      s.nodes[1]!.point.file_offsets = [null];
    },
    (s) => {
      s.nodes[1]!.point.file_offsets = [];
    },
    (s) => {
      s.nodes[1]!.point.instruction_ref = null;
    },
    (s) => {
      s.transfers[2]!.target_address!++;
    },
    (s) => {
      s.transfers[2]!.indirect = true;
    },
    (s) => {
      s.transfers[2]!.kind = "call";
    },
    (s) => {
      s.transfers.splice(2, 1);
    },
    (s) => {
      s.transfers[2]!.admission = "unresolved";
      s.transfers[2]!.to = null;
    },
    (s) => {
      s.transfers[1]!.condition!.value = s.transfers[0]!.condition!.value;
    },
    (s) => {
      s.transfers[1]!.condition!.flag = "n";
    },
    (s) => {
      s.entries.push({
        address: 0x8002,
        point_id: "effect",
        source_ref: "/roots/1",
      });
    },
  ];
  for (const edit of edits) {
    const source = fixture();
    edit(source);
    expect(controls(source)).toEqual([]);
  }
  const invalidNativeRole = fixture();
  invalidNativeRole.nodes[1]!.point.kind = "transfer";
  expect(() => controls(invalidNativeRole)).toThrow(
    "Inconsistent gameplay write role",
  );
});

it("treats unowned coverage as unknown, interior owned gaps as cuts, and shared boundary gaps as outside the decision prefix", () => {
  const original = fixture();
  for (const field of ["frontier_refs", "pending_refs"] as const) {
    expect(controls({ ...original, [field]: ["/gaps/0"] })).toEqual([]);
    expect(
      controls({
        ...original,
        [field]: ["/gaps/0"],
        coverage_ownership: [{ source_ref: "/gaps/0", point_ids: ["effect"] }],
      }),
    ).toEqual([]);
    expect(
      controls({
        ...original,
        [field]: ["/gaps/0"],
        coverage_ownership: [{ source_ref: "/gaps/0", point_ids: ["shared"] }],
      }),
    ).toHaveLength(1);
  }
  expect(
    controls({ ...original, control_boundary_point_ids: ["effect"] }),
  ).toEqual([]);
  expect(
    controls({ ...original, control_boundary_point_ids: ["shared"] }),
  ).toHaveLength(1);
});

it("unions every original coverage association independently of duplicate owner row order", () => {
  const owners = [
    { source_ref: "/gap", point_ids: ["effect"] },
    { source_ref: "/gap", point_ids: ["shared"] },
  ];
  for (const field of ["frontier_refs", "pending_refs"] as const) {
    for (const rows of [owners, [...owners].reverse()]) {
      const source = {
          ...fixture(),
          [field]: ["/gap"],
          coverage_ownership: structuredClone(rows),
        },
        snapshot = structuredClone(source);
      expect(controls(source)).toEqual([]);
      expect(source).toEqual(snapshot);
      expect(source.coverage_ownership).toHaveLength(2);
      expect(
        source.coverage_ownership.flatMap((owner) => owner.point_ids).sort(),
      ).toEqual(["effect", "shared"]);
    }
    for (const rows of [[], [{ source_ref: "/gap", point_ids: [] }]]) {
      const source = {
          ...fixture(),
          [field]: ["/gap"],
          coverage_ownership: rows,
        },
        snapshot = structuredClone(source);
      expect(controls(source)).toEqual([]);
      expect(source).toEqual(snapshot);
    }
  }
});

it("rejects external incoming bypasses and cycles before the frontier without mistaking the shared tail loop for a prefix cycle", () => {
  const bypassed = fixture(),
    source = bypassed.nodes[3]!;
  bypassed.nodes.push({
    ...source,
    point: {
      ...source.point,
      id: "external",
      address: 0x8100,
      file_offsets: [272],
      analysis_ref: "/states/external",
      instruction_ref: "/states/external/instruction",
    },
  });
  bypassed.transfers.push({
    ...bypassed.transfers[2]!,
    id: "external-effect",
    from: "external",
    to: "effect",
    target_address: 0x8002,
    source_ref: "/edges/external-effect",
  });
  expect(controls(bypassed)).toEqual([]);
  const cyclic = fixture();
  cyclic.transfers[3]!.to = "effect";
  cyclic.transfers[3]!.target_address = 0x8002;
  expect(controls(cyclic)).toEqual([]);
  expect(controls(fixture())).toHaveLength(1);
});

it("allows a shared source-entry frontier only as a cut before that entry executes", () => {
  const source = fixture(),
    snapshot = structuredClone(source);
  source.entries.push({
    address: 0x8009,
    point_id: "shared",
    source_ref: "/roots/1",
  });
  const values = controls(source);
  expect(values).toHaveLength(1);
  expect(values[0]!.boundary_point_ids).toEqual(["shared"]);
  expect(values[0]!.region_point_ids).not.toContain("shared");
  expect(values[0]!.witness_point_ids).toEqual(["effect"]);
  expect(values[0]!.transfer_refs).not.toContain("/edges/shared-shared");
  expect(source.nodes).toEqual(snapshot.nodes);
  expect(source.transfers).toEqual(snapshot.transfers);
});

it("propagates allocation rejection at the original witness boundary without mutating retained facts", () => {
  const source = fixture(),
    snapshot = structuredClone(source),
    stopped = new Error("allocation owner rejected native witness"),
    phases: string[] = [];
  expect(() =>
    projectCartridgeGameplayClues(source, {
      reserve(bytes, phase) {
        expect(Number.isFinite(bytes) && bytes >= 0).toBe(true);
        phases.push(phase);
        if (phase === "gameplay-control-native-witness") throw stopped;
      },
    }),
  ).toThrow(stopped);
  expect(phases).toContain("gameplay-control-native-witness");
  expect(source).toEqual(snapshot);
});

it("retains code-only boundary proof without selecting or traversing any successor event", async () => {
  const source = await codeBoundaryFixture(),
    snapshot = structuredClone(source),
    report = projectCartridgeGameplayClues(source),
    [gate] = report.guard_effect_controls ?? [];
  expect(report.guard_effect_controls).toHaveLength(2);
  expect(gate!.boundary_point_ids).toEqual([]);
  expect(gate!.boundary_transfer_refs).toHaveLength(2);
  expect(report.control_target_frontiers).toEqual(
    source.control_target_frontiers,
  );
  for (const ref of gate!.boundary_transfer_refs) {
    const target = report.control_target_frontiers!.find(
      (target) => target.edge_ref === ref,
    )!;
    expect(gate!.boundary_transfer_refs).toContain(target.edge_ref);
    expect(gate!.witness_transfer_refs).not.toContain(target.edge_ref);
    expect(gate!.transfer_refs).toContain(target.edge_ref);
    for (const id of target.candidate_point_ids) {
      expect(gate!.region_point_ids).not.toContain(id);
      expect(gate!.witness_point_ids).not.toContain(id);
    }
    expect(
      source.transfers.find((edge) => edge.source_ref === target.edge_ref),
    ).toMatchObject({ to: null, admission: "unresolved" });
  }
  expect(source).toEqual(snapshot);
  const refused = {
    ...source,
    transfers: source.transfers.map((edge) =>
      edge.source_ref === gate!.guard_edge_ref
        ? {
            ...edge,
            to: null,
            admission: "unresolved" as const,
            unresolved_reason: "The guard itself has no actual selected event.",
          }
        : edge,
    ),
  };
  expect(controls(refused)).toEqual([]);
  expect(
    controls({
      ...source,
      control_target_frontiers: source.control_target_frontiers!.slice(0, 1),
    }),
  ).toEqual([]);
});

it("rejects inconsistent native code-target ownership, incomplete coordinates and duplicate certificates", async () => {
  const source = await codeBoundaryFixture(),
    target = source.control_target_frontiers![0]!,
    candidates: unknown[] = [
      { ...target, edge_ref: "/missing-edge" },
      { ...target, from_point_id: "guard" },
      { ...target, cpu_address: target.cpu_address + 1 },
      { ...target, file_offsets: [99] },
      {
        ...target,
        candidate_point_ids: [target.candidate_point_ids[0], "missing"],
      },
      {
        ...target,
        candidate_point_ids: [
          target.candidate_point_ids[0],
          target.from_point_id,
        ],
      },
      {
        ...target,
        candidate_point_ids: [
          target.candidate_point_ids[0],
          target.candidate_point_ids[0],
        ],
      },
      { ...target, source_refs: [target.edge_ref, "/unknown/1", "/unknown/2"] },
    ];
  for (const invalid of candidates)
    expect(() =>
      controls({
        ...source,
        control_target_frontiers: [
          gameplayControlTargetFrontierSchema.parse(invalid),
          source.control_target_frontiers![1]!,
        ],
      }),
    ).toThrow();
  expect(() =>
    controls({ ...source, control_target_frontiers: [target, target] }),
  ).toThrow("Inconsistent original code-only frontier");
  expect(() => controls({ ...source, operation: "trace_nes_code" })).toThrow(
    "Code-only frontiers require their original qualified discovery source",
  );
  for (const edit of [
    (edge: GameplayTransfer) => ({
      ...edge,
      admission: "followed" as const,
      to: target.candidate_point_ids[0]!,
    }),
    (edge: GameplayTransfer) => ({ ...edge, indirect: true }),
    (edge: GameplayTransfer) => ({ ...edge, kind: "call" as const }),
  ])
    expect(() =>
      controls({
        ...source,
        transfers: source.transfers.map((edge) =>
          edge.source_ref === target.edge_ref ? edit(edge) : edge,
        ),
      }),
    ).toThrow("Inconsistent original code-only frontier");
});

it("charges native code-target admission before cloning its candidate packet", async () => {
  const source = await codeBoundaryFixture(),
    snapshot = structuredClone(source),
    stopped = new Error("allocation owner rejected code-target admission"),
    phases: string[] = [];
  expect(() =>
    projectCartridgeGameplayClues(source, {
      reserve(bytes, phase) {
        expect(Number.isFinite(bytes) && bytes >= 0).toBe(true);
        phases.push(phase);
        if (phase === "gameplay-control-target-admission") throw stopped;
      },
    }),
  ).toThrow(stopped);
  expect(phases).toContain("gameplay-control-target-admission");
  expect(source).toEqual(snapshot);
});
