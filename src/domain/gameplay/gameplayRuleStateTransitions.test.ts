import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
  type GameplayEffect,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type {
  GameplayDraft,
  GameplayGameInput,
  GameplayRuleSummary,
} from "./gameplayExplanation.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { snesGameplayStateChangeFixtureBytes } from "./snesGameplayStateChange.fixture.js";

const evidence = `ev_${"b".repeat(64)}`;
function project(source: GameplaySource, games?: readonly GameplayGameInput[]) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
function effect(
  report: CartridgeGameplayReport,
  operation: GameplayEffect["operation"],
) {
  const result = report.state_changes.filter(
    (change) => change.operation === operation,
  );
  expect(result).toHaveLength(1);
  return result[0]!;
}
function card(
  draft: GameplayDraft,
  change: GameplayEffect,
  relation: GameplayRuleSummary["relation"],
) {
  const result = draft.rule_summaries.filter(
    (summary) =>
      summary.relation === relation &&
      summary.state_changes.some((part) =>
        part.mechanic_node_ids.includes(`effect:${change.point.id}`),
      ),
  );
  expect(result.length).toBeGreaterThan(0);
  return result[0]!;
}
function machine(
  draft: GameplayDraft,
  summary: GameplayRuleSummary,
  change: GameplayEffect,
) {
  const result = summary.state_changes.filter(
    (part) =>
      part.basis === "static-derivation" &&
      part.mechanic_node_ids.includes(`effect:${change.point.id}`) &&
      change.write_facts.some((fact) =>
        part.source_refs.includes(fact.write_ref),
      ),
  );
  expect(result).toHaveLength(1);
  const part = result[0]!;
  expect(part).toMatchObject({
    verification: "machine-evidence",
    annotation_ids: [],
  });
  expect(part.source_refs).toEqual(expect.arrayContaining(change.source_refs));
  for (const index of part.statement_indices) {
    const canonical = draft.statements[index]!;
    expect(canonical).toBeDefined();
    expect(canonical.source_refs).toEqual(
      expect.arrayContaining(part.source_refs),
    );
    expect(canonical.mechanic_node_ids).toEqual(
      expect.arrayContaining(part.mechanic_node_ids),
    );
  }
  return part;
}
function references(raw: unknown, refs: readonly string[]) {
  for (const ref of refs) {
    const value = ref
      .slice(1)
      .split("/")
      .reduce<unknown>((parent, part) => {
        const key = part.replace(/~1/gu, "/").replace(/~0/gu, "~");
        return parent !== null &&
          typeof parent === "object" &&
          Object.hasOwn(parent, key)
          ? (parent as Record<string, unknown>)[key]
          : undefined;
      }, raw);
    expect(value, ref).not.toBeUndefined();
  }
}

it("shows actual FC increment values and ordered dummy/result writes in a retained rule", async () => {
  const fixture = await nesStateChangeFixture(
      [0xa9, 2, 0x85, 2, 0xe6, 2, 0xa5, 2, 0xc9, 3, 0xd0, 1, 2, 2],
      "trace",
    ),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    change = effect(report, "increment"),
    summary = card(draft, change, "state-update-chain"),
    part = machine(draft, summary, change);
  expect(change.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(change.write_facts.map((write) => write.phase)).toEqual([
    "rmw-dummy",
    "rmw-result",
  ]);
  expect(part.text).toContain("总线中间写入 RAM[$2] ← $02");
  expect(part.text).toContain("实际操作前值 $02 → 写入值 $03");
  expect(part.text.indexOf("总线中间写入")).toBeLessThan(
    part.text.indexOf("实际操作前值"),
  );
  expect(part.text).not.toMatch(/胜利|失败|生命|分数/u);
  references(fixture.raw, part.source_refs);
});

it("retains real SFC bit-set and bit-clear values in their shared update-chain rule", async () => {
  const fixture = snesGameplayStateChangeFixtureBytes(),
    derived = await snesStateChangeFixture(fixture.state_changes.program, {
      bytes: fixture.bytes,
      address: fixture.state_changes.root,
    }),
    report = project(derived.source),
    draft = report.game_drafts[0]!;
  for (const [operation, before, after] of [
    ["bit-set", "$0F", "$8F"],
    ["bit-clear", "$8F", "$8B"],
  ] as const) {
    const change = effect(report, operation),
      summary = card(draft, change, "state-update-chain"),
      part = machine(draft, summary, change);
    const operands = summary.state_changes.filter(
      (item) =>
        item.mechanic_node_ids.includes(`effect:${change.point.id}`) &&
        item.mechanic_node_ids.some((id) => id.startsWith("value:")),
    );
    expect(operands).toHaveLength(1);
    expect(operands[0]!.verification).toBe("machine-evidence");
    expect(operands[0]!.source_refs).toContain(change.point.instruction_ref);
    expect(
      change.write_facts.some((fact) =>
        operands[0]!.source_refs.includes(fact.write_ref),
      ),
    ).toBe(false);
    expect(part.text).toContain(`实际操作前值 ${before} → 写入值 ${after}`);
    expect(part.text).toContain("WRAM[$912]");
    expect(part.text).not.toMatch(/胜利|阶段|分数|生命/u);
    references(derived.raw, part.source_refs);
  }
});

it("keeps a known word's logical before/write bytes and high-first physical write order in a real threshold rule", async () => {
  const fixture = await snesStateChangeFixture([
      0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xc9,
      0x35, 0x12, 0xd0, 1, 0xdb, 0xdb,
    ]),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    change = effect(report, "increment"),
    summary = card(draft, change, "state-update-chain"),
    part = machine(draft, summary, change);
  expect(change.width_bits).toBe(16);
  expect(change.write_facts.map((write) => write.byte_position)).toEqual([
    1, 0,
  ]);
  expect(change.writes.map((write) => [write.address, write.value])).toEqual([
    [0x901, 0x12],
    [0x900, 0x35],
  ]);
  expect(part.text).toContain("16 位操作");
  expect(part.text).toContain("写入结果为 $1235");
  expect(part.text).toMatch(/WRAM\[\$901\].*高字节[^；]*\$12 → 写入值 \$12/u);
  expect(part.text).toMatch(/WRAM\[\$900\].*低字节[^；]*\$34 → 写入值 \$35/u);
  expect(part.text.indexOf("WRAM[$901] 的高字节")).toBeLessThan(
    part.text.indexOf("WRAM[$900] 的低字节"),
  );
  references(fixture.raw, part.source_refs);
});

it("distinguishes a real WRAM-port operand from the target's old value and keeps both point-qualified caller meanings separate", async () => {
  const fixture = await snesStateChangeFixture([
      0xa9, 5, 0x8d, 0, 9, 0xa9, 0, 0x8d, 0x81, 0x21, 0xa9, 9, 0x8d, 0x82, 0x21,
      0xa9, 0, 0x8d, 0x83, 0x21, 0xee, 0x80, 0x21, 0xad, 1, 9, 0xc9, 6, 0xd0, 1,
      0xdb, 0xdb,
    ]),
    initial = project(fixture.source),
    change = effect(initial, "increment"),
    selected: GameplayGameInput = {
      id: "caller",
      title: "Caller meanings",
      entry_point_ids: [fixture.source.entries[0]!.point_id!],
      objective: null,
      controls: [],
      outcomes: [],
      variables: [
        {
          id: "source",
          space: "snes-wram",
          address: 0x900,
          label: "SourceMeaning",
          description: "Caller names the actual source operand",
          at_point_ids: [change.point.id],
        },
        {
          id: "target",
          space: "snes-wram",
          address: 0x901,
          label: "TargetMeaning",
          description: "Caller names the distinct write target",
          at_point_ids: [change.point.id],
        },
      ],
    },
    report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    summary = card(draft, change, "state-update-chain"),
    part = machine(draft, summary, change),
    read = change.operand_reads![0]!.read_ref,
    write = change.writes[0]!.source_ref;
  expect(part.text).toContain(
    "以 WRAM[$900] 的实际操作数 $05 生成写入 WRAM[$901] 的值 $06",
  );
  expect(part.text).not.toContain("WRAM[$901] 的实际操作前值");
  expect(part.text).not.toMatch(/SourceMeaning|TargetMeaning/u);
  const source = summary.state_changes.filter(
      (part) =>
        part.basis === "caller-interpretation" &&
        part.annotation_ids.includes("source"),
    ),
    target = summary.state_changes.filter(
      (part) =>
        part.basis === "caller-interpretation" &&
        part.annotation_ids.includes("target"),
    );
  expect(source).toHaveLength(1);
  expect(target).toHaveLength(1);
  expect(source[0]!.text).toContain("SourceMeaning");
  expect(source[0]!.text).toContain("操作数");
  expect(source[0]!.source_refs).toEqual([read]);
  expect(target[0]!.text).toContain("TargetMeaning");
  expect(target[0]!.source_refs).toEqual([write]);
  for (const meaning of [...source, ...target]) {
    expect(meaning.verification).toBe("unverified-meaning");
    expect(meaning.mechanic_node_ids).toContain(`effect:${change.point.id}`);
    references(fixture.raw, meaning.source_refs);
  }
  expect(report.memory_accesses).toEqual(initial.memory_accesses);
  expect(report.state_changes).toEqual(initial.state_changes);
});

it("shows zero-to-FF decrement and a following zero assignment without inferring loss or reset", async () => {
  const fixture = await nesStateChangeFixture(
      [
        0xa9, 0, 0x85, 2, 0xc6, 2, 0xa5, 2, 0xc9, 255, 0xd0, 4, 0xa9, 0, 0x85,
        3, 2,
      ],
      "trace",
    ),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    decrement = effect(report, "decrement"),
    transition = machine(
      draft,
      card(draft, decrement, "state-update-chain"),
      decrement,
    ),
    zero = report.state_changes.find((change) =>
      change.writes.some((write) => write.address === 3),
    )!,
    assignment = machine(draft, card(draft, zero, "condition"), zero);
  expect(transition.text).toContain("总线中间写入 RAM[$2] ← $00");
  expect(transition.text).toContain("实际操作前值 $00 → 写入值 $FF");
  expect(assignment.text).toContain("写入 RAM[$3] ← $00");
  expect(assignment.text).not.toContain("实际操作前值");
  for (const part of [transition, assignment]) {
    expect(part.text).not.toMatch(/失败|生命|胜利|重置|初始化/u);
    references(fixture.raw, part.source_refs);
  }
  expect(
    draft.rule_summaries.flatMap((summary) => summary.candidate_results),
  ).toEqual([]);
});

it("retains partially known actual store values without inventing a complete result or destination-before value", async () => {
  const fixture = await snesStateChangeFixture([
      0xad, 0x18, 0x42, 0x09, 0xa0, 0x8d, 6, 9, 0xad, 6, 9, 0xc9, 0xa1, 0xd0, 1,
      0xdb, 0xdb,
    ]),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    change = effect(report, "store"),
    part = machine(draft, card(draft, change, "memory-flow"), change);
  expect(change.operand_reads).toBeNull();
  expect(change.writes[0]).toMatchObject({
    value: null,
    bits: { known_mask: 0xa0, value: 0xa0 },
  });
  expect(part.text).toContain("原始值未知（已知位掩码 $A0，位值 $A0）");
  expect(part.text).not.toContain("← $A0");
  expect(part.text).not.toContain("实际操作前值");
  expect(part.text).not.toContain("写入结果为");
  references(fixture.raw, part.source_refs);
});

it("preserves definite low-byte and possible unclassified writes without fabricating a complete word or old value", async () => {
  const fixture = await snesStateChangeFixture([
      0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 9, 0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d,
      0xff, 0x1f, 0xdb, 0xdb,
    ]),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    change = effect(report, "store"),
    part = machine(draft, card(draft, change, "condition"), change);
  expect(change.width_bits).toBe(16);
  expect(change.write_facts).toContainEqual(
    expect.objectContaining({
      byte_position: 0,
      phase: "store",
      certainty: "definite",
    }),
  );
  expect(change.write_facts).toContainEqual(
    expect.objectContaining({
      byte_position: null,
      phase: "unclassified",
      certainty: "possible",
    }),
  );
  expect(part.text).toContain("低字节");
  expect(part.text).toContain("$34");
  expect(part.text).toContain("可能写入");
  expect(part.text).toContain("未选定的内存目标");
  expect(part.text).not.toContain("写入结果为 $1234");
  expect(part.text).not.toContain("实际操作前值");
  references(fixture.raw, part.source_refs);
});
