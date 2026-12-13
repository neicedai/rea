import { expect, it } from "vitest";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import type { SnesCodeDiscoveryReport } from "../snesCodeDiscovery.js";

const evidenceId = `ev_${"a".repeat(64)}`;
function referencesExist(
  source: GameplaySource,
  report: SnesCodeDiscoveryReport,
) {
  const references = [
    ...source.entries.map((entry) => entry.source_ref),
    ...source.frontier_refs,
    ...source.pending_refs,
    ...source.nodes.flatMap((node) => [
      node.point.analysis_ref,
      node.point.context_ref,
      ...(node.point.instruction_ref === null
        ? []
        : [node.point.instruction_ref]),
      ...node.accesses.map((access) => access.source_ref),
    ]),
    ...source.transfers.flatMap((edge) => [
      edge.source_ref,
      ...(edge.condition?.producer_refs ?? []),
      ...(edge.condition?.predicate_refs ?? []),
      ...(edge.condition?.subjects.flatMap((subject) => [
        ...subject.source_refs,
        ...(subject.access_ref === null ? [] : [subject.access_ref]),
      ]) ?? []),
    ]),
    ...(source.input_state_links ?? []).flatMap((link) => [
      link.input_ref,
      link.write_ref,
      ...link.source_refs,
    ]),
    ...(source.memory_flows ?? []).flatMap((flow) => [
      flow.write_ref,
      flow.read_ref,
      ...flow.source_refs,
    ]),
  ];
  for (const reference of references) {
    let value: unknown = report;
    for (const part of reference.slice(1).split("/")) {
      expect(value, reference).not.toBeNull();
      expect(typeof value, reference).toBe("object");
      value = (value as Record<string, unknown>)[
        part.replaceAll("~1", "/").replaceAll("~0", "~")
      ];
    }
    expect(value, reference).not.toBeUndefined();
  }
}
it("extracts a literal input/counter threshold and its local alternatives without inventing game meaning", async () => {
  const { report, expected } = await snesGameplayFixture(),
    source = adaptSnesGameplaySource(report),
    projected = projectCartridgeGameplay(source, evidenceId);
  referencesExist(source, report);
  expect(projected.input_candidates).toHaveLength(1);
  expect(projected.input_candidates[0]).toMatchObject({
    cpu_address: 0x4218,
    button_mapping: null,
    interpretation: "controller-register-read-candidate",
  });
  expect(projected.state_variables.map((variable) => variable.address)).toEqual(
    [0x900, 0x901],
  );
  expect(
    projected.state_variables.every(
      (variable) => variable.semantic_role === null,
    ),
  ).toBe(true);
  const rules = projected.conditional_rules.filter(
      (rule) => rule.branch.address === expected.branch,
    ),
    taken = rules.find((rule) => rule.outcome === "branch-taken"),
    notTaken = rules.find((rule) => rule.outcome === "branch-not-taken");
  expect(rules).toHaveLength(2);
  expect(taken?.condition).toMatchObject({ flag: "c", value: false });
  expect(taken?.condition.summary).toContain("unsigned A input < 0x05");
  expect(taken?.condition.summary).toContain(
    "value-equivalent to WRAM[0x000900]",
  );
  expect(taken?.effects).toHaveLength(1);
  expect(taken?.effects[0]).toMatchObject({
    operation: "increment",
    width_bits: 8,
    point: { address: expected.low_write },
    writes: [{ address: 0x900, purpose: "data" }],
  });
  expect(notTaken?.condition).toMatchObject({ flag: "c", value: true });
  expect(notTaken?.effects).toHaveLength(1);
  expect(notTaken?.effects[0]).toMatchObject({
    operation: "store",
    writes: [{ address: 0x901, value: 1 }],
  });
  expect(projected.coverage.whole_game_rules_complete).toBe(false);
  expect(
    projected.unresolved_questions.map((question) => question.topic),
  ).toEqual(
    expect.arrayContaining([
      "game-inventory",
      "controls",
      "state-meaning",
      "objective",
      "progression",
      "win-loss",
      "coverage",
    ]),
  );
});
it("keeps one word INC effect with its actual high-first writes instead of claiming two independent increments", async () => {
  const { report, expected } = await snesGameplayFixture("word-step"),
    source = adaptSnesGameplaySource(report),
    projected = projectCartridgeGameplay(source, evidenceId);
  referencesExist(source, report);
  const taken = projected.conditional_rules.find(
    (rule) =>
      rule.branch.address === expected.branch &&
      rule.outcome === "branch-taken",
  );
  expect(taken?.effects).toHaveLength(1);
  expect(taken?.effects[0]).toMatchObject({
    operation: "increment",
    width_bits: 16,
  });
  expect(taken?.effects[0]?.writes.map((write) => write.address)).toEqual([
    0x903, 0x902,
  ]);
  expect(taken?.effects[0]?.read_refs).toHaveLength(2);
});
it("keeps stack accesses distinct from gameplay variables and identifies only the actual controller-register read candidate", async () => {
  const { report } = await snesGameplayFixture("stack-input"),
    source = adaptSnesGameplaySource(report),
    projected = projectCartridgeGameplay(source, evidenceId);
  referencesExist(source, report);
  expect(projected.input_candidates).toMatchObject([
    { cpu_address: 0x4016, button_mapping: null },
  ]);
  const stack = projected.memory_accesses.filter(
    (access) => access.purpose === "stack",
  );
  expect(stack.some((access) => access.kind === "write")).toBe(true);
  expect(stack.some((access) => access.kind === "read")).toBe(true);
  expect(projected.state_variables.map((variable) => variable.address)).toEqual(
    [0x904],
  );
});
it("retains DMA writes as their own transfer phase without a fabricated CPU opcode or branch effect", async () => {
  const { report } = await snesGameplayFixture("dma-byte"),
    source = adaptSnesGameplaySource(report),
    projected = projectCartridgeGameplay(source, evidenceId);
  referencesExist(source, report);
  const transfer = source.nodes.find(
    (node) =>
      node.point.kind === "transfer" &&
      node.accesses.some(
        (access) =>
          access.kind === "write" &&
          access.space === "snes-wram" &&
          access.address === 0x905,
      ),
  );
  expect(transfer?.point).toMatchObject({
    kind: "transfer",
    mnemonic: null,
    instruction_ref: null,
    file_offsets: [],
  });
  expect(
    transfer?.accesses.find(
      (access) => access.space === "snes-wram" && access.kind === "write",
    ),
  ).toMatchObject({ address: 0x905, value: 7, purpose: "transfer" });
  expect(projected.conditional_rules).toEqual([]);
  expect(projected.coverage.examined_instruction_points).toBe(
    source.nodes.filter((node) => node.point.kind === "instruction").length,
  );
});
it("preserves source context identities, copier offsets and null file offsets for actual RAM instructions", async () => {
  const contexts = await snesGameplayFixture("overlapping-contexts"),
    source = adaptSnesGameplaySource(contexts.report);
  referencesExist(source, contexts.report);
  const roots = source.nodes.filter(
    (node) =>
      node.point.address === 0x808000 && node.point.kind === "instruction",
  );
  expect(roots).toHaveLength(2);
  expect(new Set(roots.map((node) => node.point.id)).size).toBe(2);
  expect(roots.map((node) => node.point.file_offsets.length).sort()).toEqual([
    2, 3,
  ]);
  expect(roots.every((node) => node.point.file_offsets[0] === 512)).toBe(true);
  const ram = await snesGameplayFixture("ram-code"),
    ramSource = adaptSnesGameplaySource(ram.report);
  referencesExist(ramSource, ram.report);
  expect(
    ramSource.nodes.find((node) => node.point.address === 0x7e0c00)?.point,
  ).toMatchObject({
    kind: "instruction",
    mnemonic: "STP",
    file_offsets: [null],
  });
});
it("keeps raw unknown scalars separate from partial known-bit witnesses and never calls subtraction N a signed threshold", async () => {
  const partial = await snesGameplayFixture("partial-bits"),
    partialSource = adaptSnesGameplaySource(partial.report);
  referencesExist(partialSource, partial.report);
  const reads = partialSource.nodes
    .flatMap((node) => node.accesses)
    .filter(
      (access) =>
        access.kind === "read" &&
        access.space === "snes-wram" &&
        access.address === 0x906,
    );
  expect(reads).toHaveLength(1);
  expect(reads[0]).toMatchObject({
    value: null,
    bits: { known_mask: 0xa0, value: 0xa0 },
  });
  const sign = await snesGameplayFixture("wrapped-sign"),
    signSource = adaptSnesGameplaySource(sign.report);
  referencesExist(signSource, sign.report);
  const test = signSource.transfers.find(
    (edge) => edge.kind === "branch-taken",
  )?.condition;
  expect(test?.flag).toBe("n");
  expect(test?.summary).toContain("wrapped subtraction sign");
  expect(test?.summary).not.toContain("unsigned A input <");
  expect(test?.summary).not.toContain("signed <");
});
it("retains source unavailability and pending work without claiming absent or complete game rules", async () => {
  const { report } = await snesGameplayFixture("threshold", 3),
    source = adaptSnesGameplaySource(report),
    projected = projectCartridgeGameplay(source, evidenceId);
  referencesExist(source, report);
  expect(source.pending_refs.length).toBeGreaterThan(0);
  expect(projected.coverage).toMatchObject({
    source_status: "derived",
    source_termination: "work-limit",
    whole_game_rules_complete: false,
  });
  const unavailableReport: SnesCodeDiscoveryReport = {
      ...report,
      discovery: {
        status: "unavailable",
        reason: "Caller selected a special board whose CPU mapping is unknown.",
      },
    },
    unavailable = adaptSnesGameplaySource(unavailableReport);
  referencesExist(unavailable, unavailableReport);
  expect(unavailable).toMatchObject({
    status: "unavailable",
    nodes: [],
    transfers: [],
    input_state_links: [],
    memory_flows: [],
    frontier_refs: ["/discovery"],
  });
  expect(
    projectCartridgeGameplay(unavailable, evidenceId).coverage,
  ).toMatchObject({
    source_status: "unavailable",
    whole_game_rules_complete: false,
  });
});
