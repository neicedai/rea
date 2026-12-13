import { expect, it } from "vitest";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type {
  GameplayDraft,
  GameplayGameInput,
  GameplayRuleSummary,
  GameplayRuleSummaryPart,
} from "./gameplayExplanation.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import { gameplayUpdateChainFixture } from "./gameplayUpdateChain.fixture.js";
import {
  snesGameplayFixture,
  snesGameplayFixtureBytes,
} from "./snesGameplay.fixture.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

const evidence = `ev_${"e".repeat(64)}`;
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
function card(
  draft: GameplayDraft,
  edge: string,
  relation: GameplayRuleSummary["relation"],
) {
  const found = draft.rule_summaries.filter(
    (summary) =>
      summary.condition_ref === edge && summary.relation === relation,
  );
  expect(found).toHaveLength(1);
  return found[0]!;
}
const allParts = (summary: GameplayRuleSummary) => [
  ...summary.inputs_and_guards,
  ...summary.state_changes,
  summary.condition,
  ...summary.candidate_results,
];
const layoutParts = (summary: GameplayRuleSummary) =>
  summary.inputs_and_guards.filter(
    (part) => part.basis === "hardware-layout-hypothesis",
  );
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
function support(draft: GameplayDraft, part: GameplayRuleSummaryPart) {
  expect(part.statement_indices.length).toBeGreaterThan(0);
  for (const index of part.statement_indices) {
    const statement = draft.statements[index]!;
    expect(statement).toBeDefined();
    if (part.basis === "hardware-layout-hypothesis") {
      expect(statement.basis).toBe(part.basis);
      expect(statement.verification).toBe(part.verification);
    }
    for (const field of [
      "source_refs",
      "annotation_ids",
      "mechanic_node_ids",
    ] as const)
      expect(statement[field]).toEqual(expect.arrayContaining(part[field]));
  }
}
function controls(selected: GameplayGameInput, ref: string, prefix = "input") {
  selected.controls.push(
    {
      id: `${prefix}-128`,
      access_ref: ref,
      mask: 128,
      button: `${prefix}-jump`,
      description: "Caller proposes a meaning for bit seven",
    },
    {
      id: `${prefix}-64`,
      access_ref: ref,
      mask: 64,
      button: `${prefix}-run`,
      description: "A distinct caller meaning for bit six",
    },
    {
      id: `${prefix}-whole`,
      access_ref: ref,
      mask: null,
      button: `${prefix}-whole-byte`,
      description: "A distinct caller meaning for the complete byte",
    },
  );
}

it("names direct masked SFC conditions using the exact caller mask and keeps each layout excerpt tied to its own edge", async () => {
  for (const kind of ["input-mask", "input-mask-compare"] as const) {
    const literal = snesGameplayFixtureBytes(kind);
    literal.bytes[512 + 4] = 128;
    if (kind === "input-mask-compare") literal.bytes[512 + 6] = 128;
    const fixture = await snesDraftCoverageFixture(literal.bytes, [
        literal.root,
      ]),
      initial = project(fixture.source),
      input = initial.input_candidates[0]!,
      selected = game(fixture.source.entries[0]!.point_id!);
    controls(selected, input.access_ref);
    const report = project(fixture.source, [selected]),
      draft = report.game_drafts[0]!;
    expect(report.memory_accesses).toEqual(initial.memory_accesses);
    expect(report.input_candidates[0]!.button_mapping).toBeNull();
    for (const rule of report.conditional_rules.filter(
      (rule) => rule.admission === "followed",
    )) {
      const summary = card(draft, rule.edge_ref, "condition"),
        named = summary.inputs_and_guards.filter(
          (part) => part.basis === "caller-interpretation",
        ),
        layouts = layoutParts(summary);
      expect(named.length).toBeGreaterThan(0);
      expect(named.flatMap((part) => part.annotation_ids)).toEqual([
        "input-128",
      ]);
      expect(named.map((part) => part.text).join(" ")).toContain("input-jump");
      expect(named.map((part) => part.text).join(" ")).not.toMatch(
        /input-run|input-whole-byte/u,
      );
      expect(layouts).toHaveLength(1);
      const layout = layouts[0]!;
      expect(layout).toMatchObject({
        verification: "unverified-meaning",
        annotation_ids: [],
      });
      expect(layout.text).toContain("自动读取通道 1 低字节");
      expect(layout.text).toContain("A（$80）");
      expect(layout.text).not.toContain("X（$40）");
      expect(layout.text).not.toContain("input-jump");
      expect(layout.source_refs).toEqual(
        expect.arrayContaining([input.access_ref, rule.edge_ref]),
      );
      expect(layout.mechanic_node_ids).toContain(`condition:${rule.edge_ref}`);
      expect(
        layout.statement_indices.some((index) =>
          report.conditional_rules.some(
            (other) =>
              other.edge_ref !== rule.edge_ref &&
              draft.statements[index]!.source_refs.includes(other.edge_ref),
          ),
        ),
      ).toBe(true);
      for (const other of report.conditional_rules)
        if (other.edge_ref !== rule.edge_ref) {
          expect(layout.source_refs).not.toContain(other.edge_ref);
          expect(layout.mechanic_node_ids).not.toContain(
            `condition:${other.edge_ref}`,
          );
        }
      for (const part of allParts(summary)) {
        support(draft, part);
        references(fixture.raw, part.source_refs);
      }
      expect(summary.candidate_results).toEqual([]);
    }
  }
});

it("retains a whole-byte actual RHS input as an operand without borrowing a narrower button meaning", async () => {
  const fixture = await snesGameplayFixture("subject-input-rhs"),
    source = adaptSnesGameplaySource(fixture.report),
    initial = project(source),
    input = initial.input_candidates[0]!,
    selected = game(source.entries[0]!.point_id!);
  controls(selected, input.access_ref, "rhs");
  const report = project(source, [selected]),
    draft = report.game_drafts[0]!;
  for (const rule of report.conditional_rules.filter(
    (rule) => rule.admission === "followed",
  )) {
    expect(rule.condition.subjects).toContainEqual(
      expect.objectContaining({
        kind: "input-read",
        role: "rhs",
        access_ref: input.access_ref,
        mask: null,
      }),
    );
    const summary = card(draft, rule.edge_ref, "condition"),
      named = summary.inputs_and_guards.filter(
        (part) => part.basis === "caller-interpretation",
      );
    expect(named.flatMap((part) => part.annotation_ids)).toEqual(["rhs-whole"]);
    const text = named.map((part) => part.text).join(" ");
    expect(text).toContain("rhs-whole-byte");
    expect(text).toContain("右侧");
    expect(text).not.toMatch(/rhs-jump|rhs-run/u);
    expect(layoutParts(summary)).toHaveLength(1);
    expect(layoutParts(summary)[0]!.text).toContain("整字节");
    expect(layoutParts(summary)[0]!.annotation_ids).toEqual([]);
    for (const part of allParts(summary)) support(draft, part);
  }
});

it("names a direct guard input along the actual counter update and later threshold instead of showing only an input count", async () => {
  const literal = snesGameplayFixtureBytes("threshold");
  literal.bytes.set(
    [
      0x9c, 0x10, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 3, 0xee, 0x10, 9, 0xad,
      0x10, 9, 0xc9, 1, 0xd0, 6, 0xa9, 1, 0x8d, 0x11, 9, 0xdb, 0xdb,
    ],
    512,
  );
  const fixture = await snesDraftCoverageFixture(literal.bytes, [literal.root]),
    initial = project(fixture.source),
    input = initial.input_candidates[0]!,
    selected = game(fixture.source.entries[0]!.point_id!);
  controls(selected, input.access_ref, "guard");
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === literal.root + 8 &&
        rule.effects.some((effect) => effect.operation === "increment"),
    )!,
    threshold = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === literal.root + 18 &&
        rule.effects.some(
          (effect) => effect.point.address === literal.root + 22,
        ),
    )!,
    summary = card(draft, threshold.edge_ref, "state-update-chain");
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).toContain("guard-jump");
  expect(
    summary.inputs_and_guards.map((part) => part.text).join(" "),
  ).not.toMatch(/guard-run|guard-whole-byte/u);
  expect(
    summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
  ).toContain("guard-128");
  expect(summary.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining([input.access_ref, guard.edge_ref]),
  );
  expect(summary.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(summary.condition.source_refs).toContain(threshold.edge_ref);
  expect(summary.candidate_results).toEqual([]);
  expect(layoutParts(summary)).toHaveLength(1);
  expect(layoutParts(summary)[0]!.text).toContain("A（$80）");
  for (const part of allParts(summary)) {
    support(draft, part);
    references(fixture.raw, part.source_refs);
  }
});

it("carries exact named guard inputs through the real INC and terminal threshold while keeping victory a separate caller candidate", async () => {
  const fixture = await snesGameplayInputPairFixture("press"),
    initial = project(fixture.source),
    guard = initial.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.input_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.increment,
        ),
    )!,
    threshold = initial.conditional_rules.find(
      (rule) =>
        rule.branch.address === fixture.threshold_branch &&
        rule.admission === "followed" &&
        rule.effects.some(
          (effect) => effect.point.address === fixture.outcome_write,
        ),
    )!,
    selected = game(fixture.source.entries[0]!.point_id!);
  const inputRefs = [fixture.earlier_input, fixture.later_input].map(
    (address) =>
      initial.input_candidates.find(
        (input) =>
          initial.points.find((point) => point.id === input.point_id)
            ?.address === address,
      )!.access_ref,
  );
  inputRefs.forEach((ref, index) => controls(selected, ref, `sample-${index}`));
  selected.outcomes.push({
    id: "candidate-win",
    kind: "win",
    edge_ref: threshold.edge_ref,
    description: "Caller proposes a win at the counter threshold",
  });
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!;
  for (const summary of [
    card(draft, guard.edge_ref, "memory-flow"),
    card(draft, threshold.edge_ref, "state-update-chain"),
  ]) {
    const text = summary.inputs_and_guards.map((part) => part.text).join(" ");
    expect(text).toContain("sample-0-jump");
    expect(text).toContain("sample-1-jump");
    expect(text).toContain("0→1");
    expect(text).not.toMatch(/sample-[01]-(?:run|whole-byte)/u);
    expect(layoutParts(summary).length).toBeGreaterThan(0);
    expect(
      layoutParts(summary).every(
        (part) =>
          part.text.includes("A（$80）") &&
          !part.text.includes("X（$40）") &&
          part.annotation_ids.length === 0,
      ),
    ).toBe(true);
    for (const part of allParts(summary)) {
      support(draft, part);
      references(fixture.raw, part.source_refs);
    }
  }
  const terminal = card(draft, threshold.edge_ref, "state-update-chain");
  expect(terminal.state_changes.map((part) => part.text).join(" ")).toContain(
    "递增",
  );
  expect(terminal.condition.text).toContain("1");
  expect(terminal.candidate_results).toEqual([
    expect.objectContaining({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: ["candidate-win"],
    }),
  ]);
  expect(card(draft, guard.edge_ref, "memory-flow").candidate_results).toEqual(
    [],
  );
});

it("retains exact caller names in copied and inverted single-input bit summaries without naming the unused earlier sample", async () => {
  for (const kind of ["single", "inverted"] as const) {
    const fixture = await snesGameplayInputPairFixture(kind),
      initial = project(fixture.source),
      selected = game(fixture.source.entries[0]!.point_id!),
      inputAt = (address: number) =>
        initial.input_candidates.find(
          (input) =>
            initial.points.find((point) => point.id === input.point_id)
              ?.address === address,
        )!,
      earlier = inputAt(fixture.earlier_input),
      later = inputAt(fixture.later_input);
    controls(selected, earlier.access_ref, "unused");
    controls(selected, later.access_ref, "retained");
    const report = project(fixture.source, [selected]),
      draft = report.game_drafts[0]!,
      guard = report.conditional_rules.find(
        (rule) =>
          rule.branch.address === fixture.input_branch &&
          rule.effects.some(
            (effect) => effect.point.address === fixture.increment,
          ),
      )!,
      threshold = report.conditional_rules.find(
        (rule) =>
          rule.branch.address === fixture.threshold_branch &&
          rule.effects.some(
            (effect) => effect.point.address === fixture.outcome_write,
          ),
      )!;
    for (const summary of [
      card(draft, guard.edge_ref, "memory-flow"),
      card(draft, threshold.edge_ref, "state-update-chain"),
    ]) {
      const text = summary.inputs_and_guards.map((part) => part.text).join(" "),
        annotations = summary.inputs_and_guards.flatMap(
          (part) => part.annotation_ids,
        );
      expect(text).toContain("retained-jump");
      expect(text).not.toMatch(/retained-run|retained-whole-byte|unused-jump/u);
      expect(annotations).toContain("retained-128");
      for (const forbidden of ["retained-64", "retained-whole", "unused-128"])
        expect(annotations).not.toContain(forbidden);
      expect(text).toContain(kind === "inverted" ? "取反" : "相同");
      const layouts = layoutParts(summary);
      expect(layouts).toHaveLength(1);
      expect(layouts[0]!.text).toContain("A（$80）");
      expect(layouts[0]!.mechanic_node_ids).toContain(
        `input:${later.access_ref}`,
      );
      expect(layouts[0]!.mechanic_node_ids).not.toContain(
        `input:${earlier.access_ref}`,
      );
      for (const part of allParts(summary)) {
        support(draft, part);
        references(fixture.raw, part.source_refs);
      }
    }
  }
});

it("uses the physical SFC input byte for layout candidates after XBA, separately from the register operation byte", async () => {
  const fixture = await snesGameplayRegisterInputFixture("tsb-word-xba"),
    report = project(fixture.source),
    draft = report.game_drafts[0]!,
    update = report.state_changes.find(
      (change) => change.point.address === fixture.update_address,
    )!,
    lowInput = report.input_candidates.find(
      (input) => input.cpu_address === 0x4218,
    )!,
    highInput = report.input_candidates.find(
      (input) => input.cpu_address === 0x4219,
    )!;
  expect(update.register_inputs).toContainEqual(
    expect.objectContaining({
      input_ref: lowInput.access_ref,
      byte_position: 1,
      mask: 0xf0,
    }),
  );
  for (const rule of report.conditional_rules.filter(
    (rule) => rule.branch.address === fixture.branch_address,
  )) {
    const summary = card(draft, rule.edge_ref, "state-update-chain"),
      allLayouts = layoutParts(summary),
      layouts = allLayouts.filter((part) =>
        part.mechanic_node_ids.includes(`effect:${update.point.id}`),
      ),
      low = layouts.filter((part) =>
        part.mechanic_node_ids.includes(`input:${lowInput.access_ref}`),
      ),
      high = layouts.filter((part) =>
        part.mechanic_node_ids.includes(`input:${highInput.access_ref}`),
      );
    expect(layouts).toHaveLength(4);
    expect(low).toHaveLength(2);
    expect(high).toHaveLength(2);
    const complete = allLayouts.filter(
      (part) => part.input_layout?.mask === null,
    );
    expect(complete).toHaveLength(2);
    for (const part of complete) {
      expect(part.verification).toBe("unverified-meaning");
      expect(part.mechanic_node_ids).not.toContain(`effect:${update.point.id}`);
      const access = part.input_layout!.access_ref;
      expect([lowInput.access_ref, highInput.access_ref]).toContain(access);
      expect(part.source_refs).toContain(access);
      expect(part.mechanic_node_ids).toEqual([`input:${access}`]);
    }
    for (const part of low) {
      expect(part.text).toContain("自动读取通道 1 低字节");
      for (const name of ["A（$80）", "X（$40）", "L（$20）", "R（$10）"])
        expect(part.text).toContain(name);
      expect(part.text).not.toContain("B（$80）");
      expect(part.mechanic_node_ids).not.toContain(
        `input:${highInput.access_ref}`,
      );
    }
    for (const part of high) {
      expect(part.text).toContain("自动读取通道 1 高字节");
      expect(part.text).toContain("B（$80）");
      expect(part.text).not.toContain("A（$80）");
      expect(part.mechanic_node_ids).not.toContain(
        `input:${lowInput.access_ref}`,
      );
    }
    for (const [own, foreign] of [
      [lowInput, highInput],
      [highInput, lowInput],
    ] as const) {
      const registerLayout = layouts.filter(
        (part) =>
          part.mechanic_node_ids.includes(`input:${own.access_ref}`) &&
          part.mechanic_node_ids.length === 2,
      );
      expect(registerLayout).toHaveLength(1);
      expect(registerLayout[0]!.source_refs).not.toContain(foreign.access_ref);
    }
    const registerParts = summary.inputs_and_guards.filter((part) =>
      part.text.startsWith("寄存器操作数来源"),
    );
    expect(registerParts).toHaveLength(2);
    expect(
      registerParts.find((part) =>
        part.source_refs.includes(lowInput.access_ref),
      )!.text,
    ).toContain("A 逻辑高字节");
    for (const part of allParts(summary)) {
      support(draft, part);
      references(fixture.raw, part.source_refs);
    }
  }
});

it("keeps condition-card register inputs and shared-WRAM roots attached to their actual operation and game scope", async () => {
  const fixture = await snesGameplayRegisterInputFixture("public"),
    initial = project(fixture.source),
    games = fixture.profiles.map((profile, index) => {
      const entry = fixture.source.entries.find(
          (entry) => entry.address === profile.root,
        )!.point_id!,
        selected = game(entry, `game-${index}`),
        input = initial.input_candidates.find(
          (input) =>
            initial.points.find((point) => point.id === input.point_id)
              ?.address === profile.input_address,
        )!;
      controls(selected, input.access_ref, `root-${index}`);
      return selected;
    }),
    report = project(fixture.source, games);
  for (const [index, draft] of report.game_drafts.entries()) {
    const profile = fixture.profiles[index]!,
      update = report.state_changes.find(
        (change) => change.point.address === profile.update_address,
      )!,
      ownInput = update.register_inputs[0]!,
      foreignInputs = report.input_candidates.filter(
        (input) => !draft.scope_point_ids.includes(input.point_id),
      );
    for (const rule of report.conditional_rules.filter(
      (rule) =>
        rule.branch.address === profile.branch_address &&
        rule.admission === "followed",
    )) {
      const summary = card(draft, rule.edge_ref, "state-update-chain");
      expect(
        summary.inputs_and_guards.map((part) => part.text).join(" "),
      ).toContain(`root-${index}-jump`);
      for (const part of allParts(summary)) {
        support(draft, part);
        references(fixture.raw, part.source_refs);
        for (const foreign of foreignInputs) {
          expect(part.source_refs).not.toContain(foreign.access_ref);
          expect(part.mechanic_node_ids).not.toContain(
            `input:${foreign.access_ref}`,
          );
        }
      }
      const layouts = layoutParts(summary);
      const registerLayout = layouts.filter(
        (part) => part.mechanic_node_ids.length === 2,
      );
      expect(registerLayout).toHaveLength(1);
      expect(registerLayout[0]!.source_refs).toContain(ownInput.input_ref);
      expect(registerLayout[0]!.source_refs).toContain(
        update.point.instruction_ref,
      );
    }
  }
});

it("includes actual register operands of effects in condition cards without borrowing the other branch's inputs", async () => {
  const literal = snesGameplayFixtureBytes("threshold");
  literal.bytes.set(
    [
      0xad, 0x19, 0x42, 0x29, 0x40, 0xf0, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0x0c,
      0, 9, 0xdb, 0xdb,
    ],
    512,
  );
  const fixture = await snesDraftCoverageFixture(literal.bytes, [literal.root]),
    initial = project(fixture.source),
    selected = game(fixture.source.entries[0]!.point_id!),
    input = initial.input_candidates.find(
      (input) => input.cpu_address === 0x4218,
    )!;
  controls(selected, input.access_ref, "operand");
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!,
    change = report.state_changes.find(
      (change) => change.operation === "bit-set",
    )!;
  expect(change.register_inputs).toHaveLength(1);
  const admitted = report.conditional_rules.find((rule) =>
      rule.effects.some((effect) => effect.point.id === change.point.id),
    )!,
    summary = card(draft, admitted.edge_ref, "condition"),
    register = summary.inputs_and_guards.filter((part) =>
      part.text.startsWith("寄存器操作数来源"),
    );
  expect(register).toHaveLength(1);
  expect(register[0]!.text).toContain("operand-jump");
  expect(register[0]!.annotation_ids).toEqual(["operand-128"]);
  expect(register[0]!.mechanic_node_ids).toContain(`effect:${change.point.id}`);
  const layout = layoutParts(summary).filter((part) =>
    part.source_refs.includes(input.access_ref),
  );
  expect(layout).toHaveLength(1);
  expect(layout[0]!.text).toContain("A（$80）");
  for (const part of allParts(summary)) {
    support(draft, part);
    references(fixture.raw, part.source_refs);
  }
  for (const other of report.conditional_rules.filter(
    (rule) => rule.edge_ref !== admitted.edge_ref,
  )) {
    const otherCard = card(draft, other.edge_ref, "condition");
    expect(
      otherCard.inputs_and_guards.flatMap((part) => part.annotation_ids),
    ).not.toContain("operand-128");
    expect(
      otherCard.inputs_and_guards.some((part) =>
        part.mechanic_node_ids.includes(`effect:${change.point.id}`),
      ),
    ).toBe(false);
  }
});

it("keeps exact caller and hardware hypotheses through physical stack transit without promoting them to verified meanings", async () => {
  const fixture = await gameplayUpdateChainFixture("sfc-stack-transit"),
    initial = project(fixture.source),
    input = initial.input_state_links[0]!,
    selected = game(fixture.source.entries[0]!.point_id!);
  controls(selected, input.input_ref);
  const report = project(fixture.source, [selected]),
    draft = report.game_drafts[0]!;
  for (const rule of report.conditional_rules.filter(
    (rule) =>
      rule.branch.address === fixture.terminal_branch &&
      rule.admission === "followed",
  )) {
    const summary = card(draft, rule.edge_ref, "state-update-chain"),
      layouts = layoutParts(summary),
      meanings = summary.inputs_and_guards.filter(
        (part) => part.basis === "caller-interpretation",
      );
    expect(layouts).toHaveLength(1);
    expect(layouts[0]!).toMatchObject({ verification: "unverified-meaning" });
    expect(layouts[0]!.source_refs).toContain(input.input_ref);
    expect(layouts[0]!.text).toContain("A（$80）");
    expect(meanings.flatMap((part) => part.annotation_ids)).toEqual([
      "input-128",
    ]);
    expect(
      meanings.every((part) => part.verification === "unverified-meaning"),
    ).toBe(true);
    expect(meanings.map((part) => part.text).join(" ")).not.toMatch(
      /input-run|input-whole-byte/u,
    );
    for (const part of allParts(summary)) {
      support(draft, part);
      references(fixture.raw, part.source_refs);
    }
  }
});

it("does not reconstruct stale input meanings or layouts beyond overwrite, conflicting-writer joins and phase boundaries", async () => {
  for (const kind of ["sfc-overwrite", "sfc-conflicting-join"] as const) {
    const fixture = await gameplayUpdateChainFixture(kind),
      report = project(fixture.source),
      draft = report.game_drafts[0]!,
      oldInput = report.input_state_links[0]!.input_ref;
    for (const rule of report.conditional_rules.filter(
      (rule) =>
        rule.branch.address === fixture.terminal_branch &&
        rule.admission === "followed",
    )) {
      const summary = card(draft, rule.edge_ref, "state-update-chain");
      for (const layout of layoutParts(summary)) {
        expect(layout.source_refs).not.toContain(oldInput);
        expect(layout.mechanic_node_ids).not.toContain(`input:${oldInput}`);
      }
      if (kind !== "sfc-conflicting-join")
        expect(layoutParts(summary)).toEqual([]);
      expect(
        summary.inputs_and_guards.flatMap((part) => part.source_refs),
      ).not.toContain(oldInput);
    }
  }
  for (const kind of [
    "input-register-overwrite",
    "input-phase-boundary",
  ] as const) {
    const fixture = await snesGameplayFixture(kind),
      report = project(adaptSnesGameplaySource(fixture.report));
    expect(report.input_candidates.length).toBeGreaterThan(0);
    expect(report.game_drafts[0]!.rule_summaries.flatMap(layoutParts)).toEqual(
      [],
    );
  }
  const zero = snesGameplayFixtureBytes("input-mask");
  zero.bytes[512 + 4] = 0;
  const fixture = await snesDraftCoverageFixture(zero.bytes, [zero.root]),
    report = project(fixture.source);
  expect(report.input_candidates).toHaveLength(1);
  expect(report.conditional_rules.length).toBeGreaterThan(0);
  expect(report.game_drafts[0]!.rule_summaries.flatMap(layoutParts)).toEqual(
    [],
  );
});

it("omits input labels and hardware meaning when the actual read lies outside the selected condition scope", async () => {
  const fixture = await snesGameplayFixture("input-mask"),
    source = adaptSnesGameplaySource(fixture.report),
    initial = project(source),
    rule = initial.conditional_rules.find(
      (rule) => rule.admission === "followed",
    )!,
    input = initial.input_candidates[0]!,
    selected = game(rule.branch.id, "branch-only");
  controls(selected, input.access_ref);
  const report = project(source, [selected]),
    draft = report.game_drafts[0]!;
  expect(draft.scope_point_ids).not.toContain(input.point_id);
  expect(draft.rule_summaries.length).toBeGreaterThan(0);
  for (const summary of draft.rule_summaries) {
    expect(layoutParts(summary)).toEqual([]);
    expect(
      summary.inputs_and_guards.flatMap((part) => part.annotation_ids),
    ).toEqual([]);
    expect(
      summary.inputs_and_guards.map((part) => part.text).join(" "),
    ).not.toMatch(/input-jump|input-run|input-whole-byte/u);
  }
});
