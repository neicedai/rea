import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type {
  GameplayDraft,
  GameplayGameInput,
} from "./gameplayExplanation.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";
import { snesGameplayStateChangeFixtureBytes } from "./snesGameplayStateChange.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

const evidence = `ev_${"f".repeat(64)}`;
type State = GameplayDraft["state_summaries"][number];
function project(source: GameplaySource, games?: readonly GameplayGameInput[]) {
  return cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );
}
function game(entry: string, id = "selected"): GameplayGameInput {
  return {
    id,
    title: id,
    entry_point_ids: [entry],
    objective: null,
    controls: [],
    variables: [],
    outcomes: [],
  };
}
function state(draft: GameplayDraft, space: State["space"], address: number) {
  const found = draft.state_summaries.filter(
    (state) => state.space === space && state.address === address,
  );
  expect(found).toHaveLength(1);
  return found[0]!;
}
const overview = (draft: GameplayDraft, state: State) =>
  state.statement_indices
    .map((index) => draft.statements[index]!.text)
    .join(" ");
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
function assertOwnedStates(report: CartridgeGameplayReport, raw: unknown) {
  for (const draft of report.game_drafts) {
    const scope = new Set(draft.scope_point_ids),
      physical = report.memory_accesses.filter(
        (access) =>
          scope.has(access.point_id) &&
          access.purpose === "data" &&
          access.address !== null &&
          (access.space === "nes-ram" || access.space === "snes-wram"),
      );
    expect(
      new Set(draft.state_summaries.map((s) => `${s.space}:${s.address}`)).size,
    ).toBe(draft.state_summaries.length);
    expect(draft.state_summaries.map((s) => `${s.space}:${s.address}`)).toEqual(
      expect.arrayContaining([
        ...new Set(
          physical.map((access) => `${access.space}:${access.address}`),
        ),
      ]),
    );
    for (const summary of draft.state_summaries) {
      expect(summary.semantic_role).toBeNull();
      for (const [kind, refs] of [
        ["read", summary.read_refs],
        ["write", summary.write_refs],
      ] as const) {
        expect([...refs].sort()).toEqual(
          physical
            .filter(
              (access) =>
                access.kind === kind &&
                access.space === summary.space &&
                access.address === summary.address,
            )
            .map((access) => access.source_ref)
            .sort(),
        );
        references(raw, refs);
      }
      const events = new Set([...summary.read_refs, ...summary.write_refs]),
        operations = report.state_changes.filter(
          (change) =>
            scope.has(change.point.id) &&
            (change.writes.some((write) => events.has(write.source_ref)) ||
              change.operand_reads?.some((read) => events.has(read.read_ref))),
        );
      expect([...summary.operation_point_ids].sort()).toEqual(
        operations.map((change) => change.point.id).sort(),
      );
      for (const use of summary.condition_uses) {
        const rule = report.conditional_rules.find(
          (rule) => rule.edge_ref === use.condition_ref,
        )!;
        expect(rule).toBeDefined();
        expect(rule.admission).toBe("followed");
        expect(scope.has(rule.branch.id)).toBe(true);
        expect(scope.has(use.at_point_id)).toBe(true);
        expect(rule.condition.subjects).toContainEqual(
          expect.objectContaining({
            kind: "state-variable",
            space: summary.space,
            address: summary.address,
            at_point_id: use.at_point_id,
            access_ref: use.access_ref,
            relation: use.relation,
            role: use.role,
            mask: use.mask,
            byte_position: use.byte_position,
          }),
        );
        references(raw, use.source_refs);
      }
      for (const related of summary.related_rules) {
        const rule = draft.rule_summaries[related.rule_summary_index];
        expect(rule).toBeDefined();
        expect(related.roles.length).toBeGreaterThan(0);
        expect(new Set(related.roles).size).toBe(related.roles.length);
      }
      expect(summary.statement_indices.length).toBeGreaterThan(0);
      for (const index of summary.statement_indices) {
        const statement = draft.statements[index]!;
        expect(statement).toMatchObject({
          topic: "state",
          basis: "static-derivation",
          verification: "machine-evidence",
          annotation_ids: [],
        });
        expect(statement.mechanic_node_ids).toContain(
          `variable:${summary.space}:${summary.address}`,
        );
        references(raw, statement.source_refs);
      }
      expect(summary.boundaries.length).toBeGreaterThan(0);
    }
  }
}

it("collects exact FC and SFC state events, updates and tested rules without assigning gameplay meanings", async () => {
  for (const kind of ["nes-two-updates", "sfc-two-updates"] as const) {
    const fixture = await gameplayUpdateChainFixture(kind),
      original = JSON.stringify(fixture.source),
      report = project(fixture.source),
      draft = report.game_drafts[0]!,
      summary = state(
        draft,
        kind.startsWith("nes") ? "nes-ram" : "snes-wram",
        kind.startsWith("nes") ? 2 : 0x900,
      ),
      updates = report.state_changes.filter(
        (change) =>
          change.operation === "increment" || change.operation === "decrement",
      ),
      rule = report.conditional_rules.find(
        (rule) =>
          rule.branch.address === fixture.terminal_branch &&
          rule.admission === "followed",
      )!,
      related = summary.related_rules.find((related) => {
        const card = draft.rule_summaries[related.rule_summary_index]!;
        return (
          card.relation === "state-update-chain" &&
          card.condition_ref === rule.edge_ref
        );
      })!;
    assertOwnedStates(report, fixture.raw);
    expect(updates).toHaveLength(2);
    expect(summary.operation_point_ids).toEqual(
      expect.arrayContaining(updates.map((change) => change.point.id)),
    );
    expect(related.roles).toEqual(
      expect.arrayContaining([
        "tested-value",
        "write-target",
        "update-operand",
      ]),
    );
    expect(summary.condition_uses.map((use) => use.condition_ref)).toContain(
      rule.edge_ref,
    );
    expect(overview(draft, summary)).toContain("递增");
    expect(overview(draft, summary)).toContain("递减");
    if (kind.startsWith("nes")) {
      expect(
        updates.every(
          (change) =>
            change.write_facts.map((write) => write.phase).join(",") ===
            "rmw-dummy,rmw-result",
        ),
      ).toBe(true);
      expect(overview(draft, summary)).toContain("总线中间写入");
    }
    expect(summary.meanings).toEqual([]);
    expect(JSON.stringify(fixture.source)).toBe(original);
  }
});

it("keeps each physical word byte and the high-first write coordinates in its own state overview", async () => {
  const fixture = snesGameplayStateChangeFixtureBytes(),
    coordinates = fixture.state_changes,
    derived = await snesStateChangeFixture(coordinates.program, {
      bytes: fixture.bytes,
      address: coordinates.root,
    }),
    report = project(derived.source),
    draft = report.game_drafts[0]!,
    increment = report.state_changes.find(
      (change) => change.point.address === coordinates.word_increment,
    )!;
  assertOwnedStates(report, derived.raw);
  expect(increment.writes.map((write) => write.address)).toEqual([
    coordinates.word_high,
    coordinates.word_low,
  ]);
  for (const [address, position] of [
    [coordinates.word_low, "低字节"],
    [coordinates.word_high, "高字节"],
  ] as const) {
    const summary = state(draft, "snes-wram", address),
      text = overview(draft, summary);
    expect(summary.operation_point_ids).toContain(increment.point.id);
    expect(text).toContain("16 位");
    expect(text).toContain(position);
    expect(summary.write_refs).toContain(
      increment.writes.find((write) => write.address === address)!.source_ref,
    );
    expect(summary.write_refs).not.toContain(
      increment.writes.find((write) => write.address !== address)!.source_ref,
    );
    expect(summary.semantic_role).toBeNull();
  }
});

it("keeps the WRAM-port update operand distinct from the physical state it writes and later tests", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-port"),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    operand = state(draft, "snes-wram", 0x900),
    target = state(draft, "snes-wram", 0x901),
    increment = report.state_changes.find(
      (change) => change.operation === "increment",
    )!,
    terminal = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.terminal_branch &&
        rule.admission === "followed",
    )!;
  assertOwnedStates(report, fixture.raw);
  for (const summary of [operand, target])
    expect(summary.operation_point_ids).toContain(increment.point.id);
  expect(operand.read_refs).toContain(increment.operand_reads![0]!.read_ref);
  expect(target.read_refs).not.toContain(increment.operand_reads![0]!.read_ref);
  expect(target.write_refs).toContain(increment.writes[0]!.source_ref);
  expect(operand.write_refs).not.toContain(increment.writes[0]!.source_ref);
  const roles = (summary: State) =>
    summary.related_rules.find((related) => {
      const card = draft.rule_summaries[related.rule_summary_index]!;
      return (
        card.relation === "state-update-chain" &&
        card.condition_ref === terminal.edge_ref
      );
    })!.roles;
  expect(roles(operand)).toContain("update-operand");
  expect(roles(operand)).not.toContain("tested-value");
  expect(roles(target)).toEqual(
    expect.arrayContaining(["write-target", "tested-value"]),
  );
  expect(roles(target)).not.toContain("update-operand");
});

it("preserves actual-read and value-equivalent condition identities without manufacturing a RAM read", async () => {
  const fixture = await snesGameplayFixture("subject-operands"),
    report = project(adaptSnesGameplaySource(fixture.report)),
    draft = report.game_drafts[0]!,
    lhs = state(draft, "snes-wram", 0x900),
    rhs = state(draft, "snes-wram", 0x901);
  assertOwnedStates(report, fixture.report);
  expect(lhs.condition_uses.length).toBeGreaterThan(0);
  expect(
    lhs.condition_uses.some(
      (use) =>
        use.relation === "value-equivalent" &&
        use.access_ref === null &&
        use.role === "lhs",
    ),
  ).toBe(true);
  for (const use of lhs.condition_uses) {
    if (use.relation === "value-equivalent") expect(use.access_ref).toBeNull();
    else {
      expect(use.relation).toBe("actual-read");
      expect(lhs.read_refs).toContain(use.access_ref);
    }
  }
  expect(rhs.condition_uses.length).toBeGreaterThan(0);
  expect(
    rhs.condition_uses.every(
      (use) =>
        use.relation === "actual-read" &&
        use.access_ref !== null &&
        use.role === "rhs" &&
        rhs.read_refs.includes(use.access_ref),
    ),
  ).toBe(true);
  expect(overview(draft, lhs)).toMatch(/同值|等价/u);
  expect(overview(draft, rhs)).toContain("实际读取");
});

it("lists a later state overwrite separately while the retained condition still tests its historical actual read", async () => {
  const fixture = await snesGameplayFixture("flag-cell-history"),
    report = project(adaptSnesGameplaySource(fixture.report)),
    draft = report.game_drafts[0]!,
    summary = state(draft, "snes-wram", 0x900),
    writes = report.memory_accesses.filter(
      (access) =>
        access.kind === "write" &&
        access.address === 0x900 &&
        access.space === "snes-wram",
    ),
    old = writes.find((write) => write.value === 5)!,
    newer = writes.find((write) => write.value === 0)!;
  assertOwnedStates(report, fixture.report);
  expect(summary.write_refs).toEqual(
    expect.arrayContaining([old.source_ref, newer.source_ref]),
  );
  expect(summary.condition_uses.length).toBeGreaterThan(0);
  const actualReads = summary.condition_uses.filter(
    (use) => use.relation === "actual-read",
  );
  expect(actualReads.length).toBeGreaterThan(0);
  for (const use of actualReads) {
    const flow = report.memory_flows.find(
      (flow) => flow.read_ref === use.access_ref,
    )!;
    expect(flow.write_ref).toBe(old.source_ref);
    expect(flow.write_ref).not.toBe(newer.source_ref);
  }
  for (const use of summary.condition_uses) {
    expect(use.at_point_id).not.toBe(newer.point_id);
    if (use.relation === "value-equivalent") expect(use.access_ref).toBeNull();
  }
  const flows = summary.related_rules
    .map((related) => draft.rule_summaries[related.rule_summary_index]!)
    .filter((card) => card.relation === "memory-flow");
  expect(flows.length).toBeGreaterThan(0);
  for (const card of flows) {
    expect(card.state_changes.flatMap((part) => part.source_refs)).toContain(
      old.source_ref,
    );
    expect(
      card.state_changes.flatMap((part) => part.source_refs),
    ).not.toContain(newer.source_ref);
  }
});

it("keeps historical FC discovery RAM reads outside a branch-only scope while preserving the detailed condition and local update", async () => {
  const fixture = await nesStateChangeFixture(
      [0xa5, 2, 0xc9, 1, 0xd0, 2, 0xe6, 2, 2],
      "discovery",
    ),
    original = JSON.stringify(fixture.source),
    initial = project(fixture.source),
    rule = initial.conditional_rules.find(
      (rule) =>
        rule.admission === "followed" &&
        rule.effects.some((effect) => effect.operation === "increment"),
    )!,
    increment = rule.effects.find(
      (effect) => effect.operation === "increment",
    )!,
    read = initial.memory_accesses.find(
      (access) =>
        access.kind === "read" &&
        initial.points.find((point) => point.id === access.point_id)
          ?.mnemonic === "LDA",
    )!,
    subject = rule.condition.subjects.find(
      (subject) =>
        subject.kind === "state-variable" &&
        subject.access_ref === read.source_ref,
    )!;
  expect(subject).toMatchObject({
    kind: "state-variable",
    relation: "actual-read",
    space: "nes-ram",
    address: 2,
    at_point_id: rule.branch.id,
  });
  expect(read.point_id).not.toBe(subject.at_point_id);
  const report = project(fixture.source, [game(rule.branch.id, "branch-only")]),
    draft = report.game_drafts[0]!,
    summary = state(draft, "nes-ram", 2);
  assertOwnedStates(report, fixture.raw);
  expect(draft.scope_point_ids).toContain(rule.branch.id);
  expect(draft.scope_point_ids).toContain(increment.point.id);
  expect(draft.scope_point_ids).not.toContain(read.point_id);
  expect(summary.read_refs).not.toContain(read.source_ref);
  expect(summary.read_refs).toEqual(
    increment.operand_reads!.map((read) => read.read_ref),
  );
  expect(summary.write_refs).toEqual(
    increment.writes.map((write) => write.source_ref),
  );
  expect(summary.operation_point_ids).toEqual([increment.point.id]);
  expect(summary.condition_uses).toEqual([]);
  expect(summary.related_rules.length).toBeGreaterThan(0);
  for (const related of summary.related_rules) {
    expect(related.roles).not.toContain("tested-value");
    expect(related.roles).not.toContain("guard-value");
  }
  expect(summary.related_rules.flatMap((related) => related.roles)).toEqual(
    expect.arrayContaining(["write-target", "update-operand"]),
  );
  expect(
    report.conditional_rules.find(
      (candidate) => candidate.edge_ref === rule.edge_ref,
    ),
  ).toEqual(rule);
  expect(report.state_variables).toEqual(initial.state_variables);
  expect(
    report.state_variables.find(
      (variable) => variable.space === "nes-ram" && variable.address === 2,
    )!.read_refs,
  ).toContain(read.source_ref);
  references(fixture.raw, subject.source_refs);
  expect(JSON.stringify(fixture.source)).toBe(original);
});

it("retains a stack transit's input update and tested state without inventing a variable meaning", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-stack-transit"),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    summary = state(draft, "snes-wram", 0x900),
    input = report.input_state_links[0]!,
    rule = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.terminal_branch &&
        rule.admission === "followed",
    )!,
    related = summary.related_rules
      .map((related) => draft.rule_summaries[related.rule_summary_index]!)
      .find(
        (card) =>
          card.condition_ref === rule.edge_ref &&
          card.relation === "state-update-chain",
      )!;
  assertOwnedStates(report, fixture.raw);
  expect(related).toBeDefined();
  expect(
    related.inputs_and_guards.flatMap((part) => part.source_refs),
  ).toContain(input.input_ref);
  expect(
    summary.condition_uses.some((use) => use.condition_ref === rule.edge_ref),
  ).toBe(true);
  expect(summary.semantic_role).toBeNull();
  expect(summary.meanings).toEqual([]);
  expect(draft.state_summaries.map((state) => state.address)).toEqual([0x900]);
});

it("does not resurrect an old input through same-value writers, conflicting-writer joins or DMA boundaries", async () => {
  for (const kind of ["sfc-overwrite", "sfc-conflicting-join"] as const) {
    const fixture = await gameplayUpdateChainFixture(kind),
      report = project(fixture.source),
      draft = report.game_drafts[0]!,
      summary = state(draft, "snes-wram", 0x900),
      oldInput = report.input_state_links[0]!.input_ref;
    assertOwnedStates(report, fixture.raw);
    const related = summary.related_rules
      .map((related) => draft.rule_summaries[related.rule_summary_index]!)
      .filter(
        (card) =>
          card.condition_ref ===
          report.conditional_rules.find(
            (rule) =>
              rule.branch.address === fixture.terminal_branch &&
              rule.admission === "followed",
          )!.edge_ref,
      );
    expect(related.length).toBeGreaterThan(0);
    for (const card of related)
      expect(
        card.inputs_and_guards.flatMap((part) => part.source_refs),
      ).not.toContain(oldInput);
  }
  const fixture = await snesGameplayFixture("flow-phase"),
    report = project(adaptSnesGameplaySource(fixture.report)),
    summary = state(report.game_drafts[0]!, "snes-wram", 0x900);
  assertOwnedStates(report, fixture.report);
  expect(summary.read_refs.length).toBeGreaterThan(0);
  expect(summary.write_refs.length).toBeGreaterThan(0);
  expect(report.memory_flows.filter((flow) => flow.address === 0x900)).toEqual(
    [],
  );
  expect(summary.related_rules).toEqual([]);
});

it("retains a matched call's physical state flow without inventing a tested condition or gameplay meaning", async () => {
  const fixture = await snesGameplayFixture("flow-call"),
    source = adaptSnesGameplaySource(fixture.report),
    original = JSON.stringify(source),
    report = project(source),
    summary = state(report.game_drafts[0]!, "snes-wram", 0x900),
    flows = report.memory_flows.filter((flow) => flow.address === 0x900);
  assertOwnedStates(report, fixture.report);
  expect(flows).toHaveLength(1);
  const flow = flows[0]!;
  expect(flow.qualification).toBe("local-path-last-writer");
  expect(flow.source_refs).toContain("/discovery/call_frames/0");
  expect(summary.read_refs).toEqual([flow.read_ref]);
  expect(summary.write_refs).toEqual([flow.write_ref]);
  expect(summary.condition_uses).toEqual([]);
  expect(summary.related_rules).toEqual([]);
  expect(summary.meanings).toEqual([]);
  expect(summary.semantic_role).toBeNull();
  references(fixture.report, flow.source_refs);
  expect(JSON.stringify(source)).toBe(original);
});

it("retains each unknown branch history's common physical writer without inventing input-to-state meanings or rule ownership", async () => {
  const fixture = await snesGameplayFixture("flow-branch"),
    source = adaptSnesGameplaySource(fixture.report),
    original = JSON.stringify(source),
    report = project(source),
    draft = report.game_drafts[0]!,
    summary = state(draft, "snes-wram", 0x900),
    flows = report.memory_flows.filter((flow) => flow.address === 0x900),
    write = report.state_changes.find((change) =>
      change.writes.some(
        (access) => access.space === "snes-wram" && access.address === 0x900,
      ),
    )!;
  assertOwnedStates(report, fixture.report);
  expect(
    report.conditional_rules
      .filter((rule) => rule.admission === "followed")
      .map((rule) => rule.condition.value)
      .sort(),
  ).toEqual([false, true]);
  expect(flows.map((flow) => flow.read_ref).sort()).toEqual(
    [...summary.read_refs].sort(),
  );
  expect(flows.length).toBeGreaterThan(0);
  for (const flow of flows) {
    expect(flow).toMatchObject({
      space: "snes-wram",
      write_ref: write.writes[0]!.source_ref,
      write_point_id: write.point.id,
      qualification: "local-path-last-writer",
    });
    expect(summary.write_refs).toContain(flow.write_ref);
    references(fixture.report, flow.source_refs);
  }
  expect(new Set(flows.map((flow) => flow.read_point_id)).size).toBe(
    flows.length,
  );
  expect(report.input_candidates.length).toBeGreaterThan(0);
  expect(report.input_state_links).toEqual([]);
  expect(report.input_bit_links).toEqual([]);
  expect(report.input_pair_links).toEqual([]);
  expect(report.input_result_links).toEqual([]);
  expect(summary.condition_uses).toEqual([]);
  expect(summary.related_rules).toEqual([]);
  expect(summary.meanings).toEqual([]);
  expect(summary.semantic_role).toBeNull();
  expect(JSON.stringify(source)).toBe(original);
});

it("contains independent shared-address roots, caller labels and candidate wins within their exact game and points", async () => {
  const fixture = await snesGameplayRegisterInputFixture("public"),
    initial = project(fixture.source),
    selected = fixture.profiles.map((profile, index) => {
      const entry = fixture.source.entries.find(
          (entry) => entry.address === profile.root,
        )!.point_id!,
        result = game(entry, `game-${index}`),
        update = initial.state_changes.find(
          (change) => change.point.address === profile.update_address,
        )!,
        rule = initial.conditional_rules.find(
          (rule) =>
            rule.branch.address === profile.branch_address &&
            rule.admission === "followed",
        )!;
      result.variables.push({
        id: `meaning-${index}`,
        space: "snes-wram",
        address: 0x900,
        label: `CallerState${index}`,
        description: "Point-qualified caller meaning",
        at_point_ids: [update.point.id],
      });
      if (index === 0)
        result.outcomes.push({
          id: "candidate-win",
          kind: "win",
          edge_ref: rule.edge_ref,
          description: "Caller proposes a win only in the first root",
        });
      return result;
    }),
    report = project(fixture.source, selected);
  assertOwnedStates(report, fixture.raw);
  expect(
    report.state_variables.filter(
      (variable) =>
        variable.space === "snes-wram" && variable.address === 0x900,
    ),
  ).toHaveLength(1);
  for (const [index, draft] of report.game_drafts.entries()) {
    const summary = state(draft, "snes-wram", 0x900),
      update = report.state_changes.find(
        (change) =>
          change.point.address === fixture.profiles[index]!.update_address,
      )!;
    expect(summary.meanings).toEqual([
      {
        annotation_id: `meaning-${index}`,
        at_point_ids: [update.point.id],
        statement_index: expect.any(Number),
      },
    ]);
    const meaning = draft.statements[summary.meanings[0]!.statement_index]!;
    expect(meaning).toMatchObject({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: [`meaning-${index}`],
    });
    expect(meaning.text).toContain(`CallerState${index}`);
    expect(overview(draft, summary)).not.toContain("CallerState");
    expect(summary.semantic_role).toBeNull();
    const candidates = summary.related_rules.flatMap(
      (related) =>
        draft.rule_summaries[related.rule_summary_index]!.candidate_results,
    );
    if (index === 0)
      expect(
        candidates.some((part) =>
          part.annotation_ids.includes("candidate-win"),
        ),
      ).toBe(true);
    else expect(candidates).toEqual([]);
    const foreign = report.memory_accesses.filter(
      (access) =>
        access.address === 0x900 &&
        !draft.scope_point_ids.includes(access.point_id),
    );
    for (const access of foreign)
      expect([...summary.read_refs, ...summary.write_refs]).not.toContain(
        access.source_ref,
      );
  }
});

it("retains wrapped decrements and zero stores without inferring loss, lives or reset roles", async () => {
  for (const kind of ["discovery", "trace"] as const) {
    const fixture = await nesStateChangeFixture(
        [0xa9, 0, 0x85, 2, 0xc6, 2, 0xa9, 0, 0x85, 3, 2],
        kind,
      ),
      report = project(fixture.source),
      draft = report.game_drafts[0]!,
      counter = state(draft, "nes-ram", 2),
      zero = state(draft, "nes-ram", 3);
    assertOwnedStates(report, fixture.raw);
    expect(overview(draft, counter)).toContain("递减");
    expect(overview(draft, counter)).toContain("$FF");
    for (const summary of [counter, zero]) {
      expect(summary.semantic_role).toBeNull();
      expect(summary.meanings).toEqual([]);
      expect(summary.condition_uses).toEqual([]);
      expect(summary.related_rules).toEqual([]);
    }
  }
});

it("keeps uncertain invalidations and qualified alternate operation widths separate from definite physical bytes", async () => {
  const partial = await snesStateChangeFixture([
      0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0xff, 0x1f,
    ]),
    report = project(partial.source),
    draft = report.game_drafts[0]!,
    summary = state(draft, "snes-wram", 0x1fff);
  assertOwnedStates(report, partial.raw);
  expect(overview(draft, summary)).toContain("低字节");
  for (const access of report.memory_accesses.filter(
    (access) => access.address === null,
  ))
    expect(
      draft.state_summaries.some((state) =>
        [...state.read_refs, ...state.write_refs].includes(access.source_ref),
      ),
    ).toBe(false);
  const alternate = await snesStateChangeFixture([0xee, 0, 9], { m: null }),
    qualified = project(alternate.source),
    qualifiedDraft = qualified.game_drafts[0]!,
    low = state(qualifiedDraft, "snes-wram", 0x900),
    high = state(qualifiedDraft, "snes-wram", 0x901),
    increments = qualified.state_changes.filter(
      (change) => change.operation === "increment",
    );
  assertOwnedStates(qualified, alternate.raw);
  expect(
    increments
      .map((change) => change.width_bits)
      .sort((left, right) => (left ?? 0) - (right ?? 0)),
  ).toEqual([8, 16]);
  expect(low.operation_point_ids).toEqual(
    expect.arrayContaining(increments.map((change) => change.point.id)),
  );
  const word = increments.find((change) => change.width_bits === 16)!;
  expect(high.operation_point_ids).toContain(word.point.id);
  expect(high.operation_point_ids).not.toContain(
    increments.find((change) => change.width_bits === 8)!.point.id,
  );
});
