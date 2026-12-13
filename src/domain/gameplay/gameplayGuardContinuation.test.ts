import { beforeAll, expect, it } from "vitest";
import { z } from "zod";
import type {
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplayClues } from "./cartridgeGameplayProjection.js";
import {
  gameplayGuardContinuationSchema,
  gameplayGuardPathIdentityMatches,
} from "./gameplayGuardContinuation.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

let traceSource: GameplaySource;
beforeAll(async () => {
  const fixture = nesPpuFixture(),
    callee = fixture.entry + 0x20;
  fixture.bytes.set(
    [0xa5, 0x10, 0xd0, 1, 0xea, 0x20, callee & 255, callee >> 8, 0xa9, 0, 0x02],
    fixture.programOffset,
  );
  fixture.bytes.set(
    [0xad, 0x16, 0x40, 0x29, 1, 0xf0, 2, 0xe6, 0x11, 0x60],
    fixture.programOffset + 0x20,
  );
  const derived = await deriveNesFixtureTrace(
    fixture.bytes,
    fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
    {
      path: "/literal/status-input-call-corridor.nes",
      initial: { mapper: 0 },
      cpu: { sp: 255 },
      initial_ram: [
        { address: 0x10, value: 1 },
        { address: 0x11, value: 0 },
      ],
      initial_controllers: {
        model: "standard-controllers",
        strobe: true,
        buttons: [1, 0],
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
      max_instructions: 32,
    },
  );
  traceSource = adaptNesTraceGameplaySource(
    nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: "a".repeat(64),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: ["Literal source trace; no physical gameplay observation."],
    }),
  );
});

/** A normalized discovery graph isolates joins, roots and outcome alternatives. */
type DiscoveryFixture = Omit<
  GameplaySource,
  "entries" | "nodes" | "transfers" | "control_boundary_point_ids"
> & {
  entries: GameplaySource["entries"][number][];
  nodes: GameplayNode[];
  transfers: GameplayTransfer[];
  control_boundary_point_ids?: readonly string[];
};
function discovery(platform: "nes" | "snes" = "nes"): DiscoveryFixture {
  const ids = ["outer", "corridor", "inner", "left", "right"],
    nodes: GameplayNode[] = ids.map((id, index) => ({
      point: {
        id,
        kind: "instruction",
        address: 0x8000 + index,
        mnemonic: id === "outer" || id === "inner" ? "BNE" : "NOP",
        file_offsets: [16 + index],
        analysis_ref: `/states/${id}`,
        instruction_ref: `/states/${id}/instruction`,
        context_ref: `/states/${id}/context`,
      },
      width_bits: 8,
      accesses: [],
      input_candidates: [],
    }));
  function edge(
    from: string,
    to: string,
    kind: GameplayTransfer["kind"],
  ): GameplayTransfer {
    return {
      id: `${from}-${to}`,
      from,
      to,
      target_address: nodes.find((node) => node.point.id === to)!.point.address,
      kind,
      indirect: false,
      admission: "followed",
      unresolved_reason: null,
      source_ref: `/edges/${from}-${to}`,
      condition:
        kind === "sequential"
          ? null
          : {
              flag: "z",
              value: kind === "branch-taken",
              summary: "Original flag outcome",
              predicate: null,
              predicate_refs: [`/states/${from}/flags/z`],
              producer_refs: [`/states/${from}/producer`],
              subjects: [],
              outcome_basis: "source-condition",
            },
    };
  }
  return {
    platform,
    operation: platform === "nes" ? "discover_nes_code" : "discover_snes_code",
    artifact: { path: "/literal/corridor.rom", sha256: "b".repeat(64) },
    status: "derived",
    termination: "frontier",
    entries: [{ point_id: "outer", address: 0x8000, source_ref: "/roots/0" }],
    nodes,
    transfers: [
      edge("outer", "corridor", "branch-not-taken"),
      edge("corridor", "inner", "sequential"),
      edge("inner", "left", "branch-taken"),
      edge("inner", "right", "branch-not-taken"),
    ],
    frontier_refs: [],
    pending_refs: [],
    limitations: [],
  };
}
function outerPackets(source: GameplaySource) {
  return (
    projectCartridgeGameplayClues(source).guard_continuations?.filter(
      (packet) => packet.from_edge_ref === "/edges/outer-corridor",
    ) ?? []
  );
}

it("retains actual NES status-to-input path order through a proved call without expanding either effect region", () => {
  const clues = projectCartridgeGameplayClues(traceSource),
    [packet] = clues.guard_continuations ?? [],
    from = clues.conditional_rules.find(
      (rule) => rule.edge_ref === packet!.from_edge_ref,
    )!,
    to = clues.conditional_rules.find(
      (rule) => rule.edge_ref === packet!.to_edge_ref,
    )!;
  expect(clues.guard_continuations).toHaveLength(1);
  expect(packet).toMatchObject({
    from_edge_ref: "/code_trace/instructions/1",
    to_edge_ref: "/code_trace/instructions/5",
    qualification: "conditional-trace-path-order",
    corridor_point_ids: ["nes-trace:2", "nes-trace:3", "nes-trace:4"],
    transfer_refs: [1, 2, 3, 4].map(
      (index) => `/code_trace/instructions/${index}`,
    ),
  });
  expect(packet!.corridor_point_ids).toBe(from.region.point_ids);
  expect(packet!.call_contexts).toBe(from.region.call_contexts);
  expect(packet!.call_contexts).toMatchObject([
    { call_point_id: "nes-trace:2", return_point_id: "nes-trace:7" },
  ]);
  expect(packet!.source_refs).toEqual(
    expect.arrayContaining([
      from.edge_ref,
      to.edge_ref,
      ...from.condition.producer_refs,
      ...to.condition.predicate_refs,
      ...packet!.call_contexts![0]!.source_refs,
    ]),
  );
  expect(from.effects).toEqual([]);
  expect(from.region.stop_reason).toBe("branch");
  expect(to.effects.map((effect) => effect.point.id)).toEqual(["nes-trace:6"]);
  expect(gameplayGuardContinuationSchema.parse(packet)).toEqual(packet);
});

it("keeps NES and SFC discovery outcome alternatives separate and supports an empty adjacent corridor", () => {
  for (const platform of ["nes", "snes"] as const) {
    const source = discovery(platform),
      packets = outerPackets(source);
    expect(packets.map((packet) => packet.to_edge_ref)).toEqual([
      "/edges/inner-left",
      "/edges/inner-right",
    ]);
    for (const packet of packets) {
      expect(packet.qualification).toBe("local-discovery-path-order");
      expect(packet.corridor_point_ids).toEqual(["corridor"]);
      expect(packet.transfer_refs).toEqual([
        "/edges/outer-corridor",
        "/edges/corridor-inner",
      ]);
      expect(packet.source_refs).toContain("/states/inner/flags/z");
      expect(gameplayGuardContinuationSchema.parse(packet)).toEqual(packet);
    }
    source.transfers[0]!.to = "inner";
    source.transfers[0]!.target_address = source.nodes[2]!.point.address;
    source.transfers.splice(1, 1);
    const adjacent = outerPackets(source);
    expect(adjacent).toHaveLength(2);
    expect(adjacent[0]!.corridor_point_ids).toEqual([]);
    expect(adjacent[0]!.transfer_refs).toEqual(["/edges/outer-corridor"]);
    expect(gameplayGuardContinuationSchema.parse(adjacent[0])).toEqual(
      adjacent[0],
    );
  }
});

it("stops the original region before an independent root and suppresses its path-order packet", () => {
  for (const id of ["corridor", "inner"]) {
    const source = discovery(),
      before = projectCartridgeGameplayClues(source).conditional_rules;
    source.entries.push({
      point_id: id,
      address: source.nodes.find((node) => node.point.id === id)!.point.address,
      source_ref: "/roots/1",
    });
    const after = projectCartridgeGameplayClues(source);
    const outer = before.find((rule) => rule.branch.id === "outer")!;
    expect(
      after.conditional_rules.find((rule) => rule.edge_ref === outer.edge_ref),
    ).toEqual({
      ...outer,
      region: {
        point_ids: id === "corridor" ? [] : ["corridor"],
        stop_reason: "control-transfer",
      },
    });
    expect(
      after.conditional_rules.filter((rule) => rule.branch.id !== "outer"),
    ).toEqual(before.filter((rule) => rule.branch.id !== "outer"));
    expect(outerPackets(source)).toEqual([]);
  }
});

it("does not derive order across joins, cycles, phases, unresolved transfers, unproved calls or a false target address", () => {
  const edits: ((source: DiscoveryFixture) => void)[] = [
    (source) => {
      source.transfers.push({
        ...source.transfers[1]!,
        id: "join",
        from: "right",
        source_ref: "/edges/join",
      });
    },
    (source) => {
      source.transfers[1]!.to = "corridor";
      source.transfers[1]!.target_address = source.nodes[1]!.point.address;
    },
    (source) => {
      source.nodes[1]!.point.kind = "transfer";
    },
    (source) => {
      source.control_boundary_point_ids = ["inner"];
    },
    (source) => {
      source.transfers[1]!.admission = "unresolved";
      source.transfers[1]!.to = null;
    },
    (source) => {
      source.nodes[1]!.point.mnemonic = "JSR";
      source.transfers[1]!.kind = "call";
    },
    (source) => {
      source.transfers[1]!.target_address!++;
    },
    (source) => {
      source.transfers[1]!.to = "outer";
      source.transfers[1]!.target_address = source.nodes[0]!.point.address;
    },
  ];
  for (const edit of edits) {
    const source = discovery();
    edit(source);
    expect(outerPackets(source)).toEqual([]);
  }
  const source = discovery();
  source.transfers[2]!.admission = "excluded";
  expect(outerPackets(source).map((packet) => packet.to_edge_ref)).toEqual([
    "/edges/inner-right",
  ]);
});

it("requires exact structural guard identity and packet-owned corridor/call proof, with no schema defaults", () => {
  const packet =
      projectCartridgeGameplayClues(traceSource).guard_continuations![0]!,
    identity = {
      from_edge_ref: packet.from_edge_ref,
      to_edge_ref: packet.to_edge_ref,
      qualification: packet.qualification,
    };
  expect(gameplayGuardPathIdentityMatches()).toBe(true);
  expect(gameplayGuardPathIdentityMatches(identity)).toBe(false);
  expect(gameplayGuardPathIdentityMatches(identity, { ...identity })).toBe(
    true,
  );
  for (const changed of [
    { ...identity, from_edge_ref: "/other/from" },
    { ...identity, to_edge_ref: "/other/to" },
    { ...identity, qualification: "local-discovery-path-order" as const },
  ])
    expect(gameplayGuardPathIdentityMatches(identity, changed)).toBe(false);
  const invalid = [
    {
      ...packet,
      source_refs: packet.source_refs.filter(
        (ref) => ref !== packet.to_edge_ref,
      ),
    },
    { ...packet, transfer_refs: packet.transfer_refs.slice(1) },
    {
      ...packet,
      corridor_point_ids: [
        ...packet.corridor_point_ids,
        packet.corridor_point_ids[0]!,
      ],
    },
    {
      ...packet,
      call_contexts: [
        { ...packet.call_contexts![0]!, call_point_id: "foreign" },
      ],
    },
    { ...packet, qualification: "exclusive-gameplay-enabling" },
    { ...packet, observed: true },
    { ...packet, call_contexts: undefined },
  ];
  for (const value of invalid)
    expect(gameplayGuardContinuationSchema.safeParse(value).success).toBe(
      false,
    );
  expect(z.toJSONSchema(gameplayGuardContinuationSchema)).toMatchObject({
    type: "object",
    additionalProperties: false,
  });
  const empty = discovery();
  empty.transfers = empty.transfers.slice(0, 1);
  expect(projectCartridgeGameplayClues(empty)).not.toHaveProperty(
    "guard_continuations",
  );
  const optionalReport = cartridgeGameplayReportSchema.pick({
    guard_continuations: true,
  });
  expect(optionalReport.parse({})).toEqual({});
  expect(
    optionalReport.safeParse({ guard_continuations: undefined }).success,
  ).toBe(false);
});

it("admits continuation indices, cached corridors, packets and expanded proof before growth", () => {
  for (const rejected of [
    "gameplay-guard-continuation-index",
    "gameplay-guard-continuation-corridor",
    "gameplay-guard-continuation",
    "gameplay-guard-continuation-proof",
  ]) {
    const failure = new Error(rejected),
      reached: string[] = [];
    expect(() =>
      projectCartridgeGameplayClues(discovery(), {
        reserve(_bytes, phase) {
          reached.push(phase);
          if (phase === rejected) throw failure;
        },
      }),
    ).toThrow(failure);
    expect(reached.at(-1)).toBe(rejected);
  }
});
