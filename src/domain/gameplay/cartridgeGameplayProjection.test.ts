import { describe, expect, it } from "vitest";

import type {
  GameplayAccess,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";

const evidenceId = `ev_${"a".repeat(64)}`;
const node = (
  id: string,
  mnemonic: string,
  accesses: GameplayAccess[] = [],
  kind: GameplayNode["point"]["kind"] = "instruction",
): GameplayNode => ({
  point: {
    id,
    kind,
    address: 0x8000,
    mnemonic,
    file_offsets: [16],
    analysis_ref: `/states/${id}`,
    context_ref: `/states/${id}/context`,
    instruction_ref: `/states/${id}/instruction`,
  },
  accesses,
  width_bits: 8,
  input_candidates: [],
});
const write = (
  id: string,
  point_id: string,
  value: number,
): GameplayAccess => ({
  id,
  point_id,
  kind: "write",
  space: "nes-ram",
  address: 0,
  cpu_address: 0x800,
  value,
  bits: { known_mask: 255, value },
  purpose: "data",
  source_ref: `/writes/${id}`,
});
const edge = (
  from: string,
  to: string | null,
  kind: GameplayTransfer["kind"] = "sequential",
  admission: GameplayTransfer["admission"] = "followed",
): GameplayTransfer => ({
  id: `${from}:${to}:${kind}`,
  from,
  to,
  target_address: to === null ? null : 0x8000,
  kind,
  indirect: false,
  admission,
  condition:
    kind === "branch-taken" || kind === "branch-not-taken"
      ? {
          flag: "z",
          value: kind === "branch-taken",
          summary: "Result is zero",
          producer_refs: ["/states/load"],
          predicate_refs: ["/states/branch/flags/z"],
          predicate: null,
          outcome_basis: "source-condition",
          subjects: [],
        }
      : null,
  source_ref: `/edges/${from}-${to}-${kind}`,
  unresolved_reason: admission === "unresolved" ? "Unexamined" : null,
});
const project = (nodes: GameplayNode[], transfers: GameplayTransfer[]) => {
  const source: GameplaySource = {
    platform: "nes",
    artifact: { path: "/game.nes", sha256: "b".repeat(64) },
    status: "derived",
    termination: "frontier",
    entries: [
      { address: 0x8000, point_id: "branch", source_ref: "/entries/0" },
    ],
    nodes,
    transfers,
    frontier_refs: ["/frontiers/0"],
    pending_refs: ["/pending/0"],
    limitations: [],
  };
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidenceId),
  );
};

describe("cartridge gameplay conditional regions", () => {
  it("groups a read-modify-write instruction once while preserving both bus writes", () => {
    const writes = [write("old", "inc", 2), write("new", "inc", 3)];
    const report = project(
      [node("branch", "BEQ"), node("inc", "INC", writes)],
      [edge("branch", "inc", "branch-not-taken")],
    );
    expect(report.conditional_rules[0]?.effects).toMatchObject([
      { operation: "increment", width_bits: 8, writes },
    ]);
    expect(report.state_variables).toEqual([
      {
        space: "nes-ram",
        address: 0,
        name: "RAM[$0000]",
        semantic_role: null,
        read_refs: [],
        write_refs: ["/writes/old", "/writes/new"],
        condition_refs: [],
      },
    ]);
    expect(report.coverage).toMatchObject({
      whole_game_rules_complete: false,
      frontier_refs: ["/frontiers/0"],
      pending_refs: ["/pending/0"],
    });
  });

  it("ends attribution before a shared successor or a nested branch", () => {
    const report = project(
      [
        node("branch", "BEQ"),
        node("other", "NOP"),
        node("joined", "INC", [write("shared", "joined", 4)]),
        node("nested", "BCC"),
      ],
      [
        edge("branch", "joined", "branch-taken"),
        edge("other", "joined"),
        edge("branch", "nested", "branch-not-taken"),
        edge("nested", null, "branch-taken", "unresolved"),
      ],
    );
    expect(
      report.conditional_rules.map((rule) => rule.region.stop_reason),
    ).toEqual(["join", "branch", "unresolved"]);
    expect(
      report.conditional_rules.every((rule) => rule.effects.length === 0),
    ).toBe(true);
  });

  it.each(["transfer", "boundary"] as const)(
    "keeps %s writes visible without attributing them to the CPU branch",
    (kind) => {
      const report = project(
        [
          node("branch", "BNE"),
          node("phase", "DMA", [write("dma", "phase", 7)], kind),
        ],
        [edge("branch", "phase", "branch-taken")],
      );
      expect(report.memory_accesses).toHaveLength(1);
      expect(report.coverage.examined_instruction_points).toBe(1);
      expect(report.conditional_rules[0]).toMatchObject({
        effects: [],
        region: { stop_reason: "control-transfer" },
      });
    },
  );

  it("preserves excluded outcomes and stops before following calls", () => {
    const call = { ...edge("call", "callee", "call"), indirect: true };
    const report = project(
      [
        node("branch", "BEQ"),
        node("call", "JSR"),
        node("callee", "INC", [write("called", "callee", 9)]),
      ],
      [
        edge("branch", "callee", "branch-taken", "excluded"),
        edge("branch", "call", "branch-not-taken"),
        call,
      ],
    );
    expect(
      report.conditional_rules.map((rule) => rule.region.stop_reason),
    ).toEqual(["excluded", "control-transfer"]);
    expect(
      report.conditional_rules.every((rule) => rule.effects.length === 0),
    ).toBe(true);
    expect(report.dispatch_candidates).toEqual([
      {
        point_id: "call",
        kind: "call",
        target_address: 0x8000,
        admission: "followed",
        unresolved_reason: null,
        source_ref: call.source_ref,
      },
    ]);
  });
});
