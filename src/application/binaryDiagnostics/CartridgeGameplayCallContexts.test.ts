import { createHash } from "node:crypto";
import { beforeAll, expect, it } from "vitest";
import { machineGameplayEffects } from "../../../tests/support/cartridgeGameplayDraftAssertions.js";

import {
  nesGameplayCallCartridge,
  type NesGameplayCallFixtureKind,
} from "../../../tests/fixtures/nesGameplayCallCartridge.js";
import { createEvidence } from "../../domain/evidence.js";
import {
  cartridgeGameplayReportSchema,
  type CartridgeGameplayReport,
} from "../../domain/gameplay/cartridgeGameplay.js";
import type {
  GameplayDraft,
  GameplayGameInput,
} from "../../domain/gameplay/gameplayExplanation.js";
import { adaptNesTraceGameplaySource } from "../../domain/gameplay/nesTraceGameplaySource.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";
import { analyzeCartridgeGameplayValidated } from "./CartridgeGameplayService.js";

async function scenario(
  kind: NesGameplayCallFixtureKind = "repeated-poll",
  buttons: number | null = 1,
  budget = 64,
) {
  const fixture = nesGameplayCallCartridge(kind),
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(16, 16 + 16384),
      {
        ...fixture.request,
        path: `/literal-calls-${kind}.nes`,
        max_instructions: budget,
        initial_controllers: {
          ...fixture.request.initial_controllers,
          buttons: [buttons, null],
        },
        branch_choices:
          buttons === null
            ? [
                { address: fixture.addresses.input_branch, taken: false },
                { address: fixture.addresses.input_branch, taken: false },
              ]
            : [],
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path: derived.input.path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored modeled polling calls; no physical gameplay was observed.",
      ],
    }),
    parent = createEvidence(
      {
        path: raw.artifact.path,
        sha256: raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: raw,
        confidence: "derived",
        limitations: raw.limitations,
      },
    );
  return { fixture, raw, parent, trace: derived.trace };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;
const point = (index: number) => `nes-trace:${index}`;
const ref = (index: number) => `/code_trace/instructions/${index}`;
const readRef = (index: number) => `${ref(index)}/data_reads/0`;
function at(source: Scenario, address: number) {
  return source.trace.instructions.filter(
    (instruction) => instruction.address === address,
  );
}
function game(source: Scenario): GameplayGameInput {
  const inputs = at(source, source.fixture.addresses.input_read),
    updates = at(source, source.fixture.addresses.increment),
    terminal = at(source, source.fixture.addresses.threshold_branch)[0];
  return {
    id: "call-loop",
    title: "Caller-described repeated polling loop",
    entry_point_ids: [point(0)],
    controls: inputs.map((input, index) => ({
      id: `action-${index}`,
      access_ref: readRef(input.index),
      mask: 1,
      button: `Poll${index + 1}Action`,
      description: `Caller action for original poll ${index + 1}`,
    })),
    variables: [
      {
        id: "counter",
        space: "nes-ram",
        address: 0,
        label: "CallerCounter",
        description: "Unverified counter meaning",
        at_point_ids:
          updates.length === 0
            ? [
                point(
                  at(
                    source,
                    source.fixture.addresses.counter_initialization,
                  )[0]!.index,
                ),
              ]
            : updates.map((instruction) => point(instruction.index)),
      },
    ],
    outcomes:
      terminal === undefined
        ? []
        : [
            {
              id: "threshold-candidate",
              edge_ref: ref(terminal.index),
              kind: "win",
              description: "CallerThreshold remains an unverified candidate",
            },
          ],
    objective: null,
  };
}
function analyze(source: Scenario, selected = game(source)) {
  const result = analyzeCartridgeGameplayValidated({
    source: source.parent,
    games: [selected],
  });
  if (!result.ok) throw result.error;
  return {
    evidence: result.value,
    report: cartridgeGameplayReportSchema.parse(result.value.normalized_result),
  };
}
function terminalChain(report: CartridgeGameplayReport, source: Scenario) {
  const terminal = at(source, source.fixture.addresses.threshold_branch)[0]!;
  const chain = report.game_drafts[0]!.rule_summaries.find(
    (summary) =>
      summary.condition_ref === ref(terminal.index) &&
      summary.relation === "state-update-chain",
  );
  expect(chain).toBeDefined();
  return chain!;
}
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((current, token) => {
      expect(current !== null && typeof current === "object", reference).toBe(
        true,
      );
      const value = Reflect.get(
        current as object,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function assertCanonical(draft: GameplayDraft, raw: unknown) {
  for (const statement of draft.statements) {
    for (const reference of statement.source_refs) resolve(raw, reference);
    if (statement.basis === "caller-interpretation")
      expect(statement.verification).toBe("unverified-meaning");
  }
  for (const summary of draft.rule_summaries)
    for (const part of [
      summary.condition,
      ...summary.inputs_and_guards,
      ...summary.state_changes,
      ...summary.candidate_results,
    ])
      for (const index of part.statement_indices) {
        expect(draft.statements[index]!.source_refs).toEqual(
          expect.arrayContaining(part.source_refs),
        );
        expect(draft.statements[index]!.annotation_ids).toEqual(
          expect.arrayContaining(part.annotation_ids),
        );
      }
}
let held: Scenario, released: Scenario;
beforeAll(async () => {
  [held, released] = await Promise.all([
    scenario(),
    scenario("repeated-poll", 0),
  ]);
});

it("connects two distinct nested-call input guards to exact repeated updates and the caller's candidate threshold", () => {
  const original = JSON.stringify(held.parent),
    { report, evidence } = analyze(held),
    draft = report.game_drafts[0]!,
    increments = report.state_changes.filter(
      (change) => change.operation === "increment",
    ),
    guards = report.conditional_rules.filter(
      (rule) => rule.branch.address === held.fixture.addresses.input_branch,
    ),
    chain = terminalChain(report, held),
    inputRefs = at(held, held.fixture.addresses.input_read).map((input) =>
      readRef(input.index),
    );
  expect(increments.map((change) => change.point.id)).toEqual([
    point(10),
    point(20),
  ]);
  expect(
    increments.map((change) => change.writes.map((write) => write.value)),
  ).toEqual([
    [2, 3],
    [3, 4],
  ]);
  expect(increments.map((change) => change.operand_reads)).toEqual([
    [{ read_ref: readRef(10), byte_position: 0 }],
    [{ read_ref: readRef(20), byte_position: 0 }],
  ]);
  expect(
    guards.map((guard) => guard.effects.map((effect) => effect.point.id)),
  ).toEqual([[point(10)], [point(20)]]);
  for (const [index, guard] of guards.entries()) {
    expect(guard.region.call_contexts).toContainEqual(
      expect.objectContaining({
        qualification: "conditional-trace-call-return",
        call_point_id: point(index === 0 ? 9 : 19),
        return_point_id: point(index === 0 ? 11 : 21),
        continuation_point_id: point(index === 0 ? 12 : 22),
      }),
    );
    expect(guard.condition.subjects).toContainEqual(
      expect.objectContaining({
        kind: "input-read",
        access_ref: inputRefs[index],
      }),
    );
    const excerpt = chain.inputs_and_guards.find(
      (part) =>
        part.basis === "static-derivation" &&
        part.mechanic_node_ids.includes(`condition:${guard.edge_ref}`),
    );
    expect(excerpt).toBeDefined();
    expect(excerpt!.text).toContain("两字节栈写入");
    for (const context of guard.region.call_contexts ?? [])
      expect(excerpt!.source_refs).toEqual(
        expect.arrayContaining(context.source_refs),
      );
  }
  expect(chain.qualification).toBe("conditional-trace-last-writer");
  expect(chain.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining([...inputRefs, ref(8), ref(18)]),
  );
  const namedInputs = chain.inputs_and_guards
    .map((part) => part.text)
    .join(" ");
  expect(namedInputs).toContain("Poll1Action");
  expect(namedInputs).toContain("Poll2Action");
  for (const [index, change] of increments.entries()) {
    const machine = chain.state_changes.find(
      (part) =>
        part.basis === "static-derivation" &&
        part.mechanic_node_ids.includes(`effect:${change.point.id}`),
    );
    expect(machine).toBeDefined();
    expect(machine!.text).toContain(
      index === 0
        ? "实际操作前值 $02 → 写入值 $03"
        : "实际操作前值 $03 → 写入值 $04",
    );
    expect(machine!.source_refs).toEqual(
      expect.arrayContaining(change.source_refs),
    );
  }
  expect(chain.candidate_results).toContainEqual(
    expect.objectContaining({
      basis: "caller-interpretation",
      verification: "unverified-meaning",
      annotation_ids: ["threshold-candidate"],
    }),
  );
  expect(draft.whole_game_rules_complete).toBe(false);
  expect(evidence.evidence_links).toEqual([held.parent.evidence_id]);
  expect(evidence.subject).toEqual(held.parent.subject);
  expect(JSON.stringify(held.parent)).toBe(original);
  assertCanonical(draft, held.raw);
});

it("retains actual physical return-byte writers for both nested call levels rather than pairing CPU addresses", () => {
  const source = adaptNesTraceGameplaySource(held.raw),
    contexts = source.call_contexts ?? [];
  expect(contexts.map((context) => context.call_point_id).sort()).toEqual(
    [point(5), point(9), point(15), point(19)].sort(),
  );
  for (const context of contexts) {
    const callIndex = Number(context.call_point_id.split(":").at(-1)),
      returnIndex = Number(context.return_point_id.split(":").at(-1));
    expect(held.trace.instructions[callIndex]!.mnemonic).toBe("JSR");
    expect(held.trace.instructions[returnIndex]!.mnemonic).toBe("RTS");
    expect(context.stack_pairs.map((pair) => pair.byte_position)).toEqual([
      0, 1,
    ]);
    for (const pair of context.stack_pairs) {
      const write = resolve(held.raw, pair.write_ref),
        read = resolve(held.raw, pair.read_ref);
      expect(write).toMatchObject({ address: pair.address });
      expect(read).toMatchObject({ address: pair.address });
      expect(resolve(held.raw, pair.origin_ref)).toMatchObject({
        instruction_index: callIndex,
        write_index: pair.byte_position === 0 ? 1 : 0,
      });
      expect(pair.write_ref).toBe(
        `${ref(callIndex)}/writes/${pair.byte_position === 0 ? 1 : 0}`,
      );
      expect(pair.read_ref).toMatch(
        new RegExp(`^${ref(returnIndex)}/data_reads/`),
      );
      expect(context.source_refs).toEqual(
        expect.arrayContaining([
          pair.write_ref,
          pair.read_ref,
          pair.origin_ref,
        ]),
      );
    }
  }
});

it("keeps each conditional effect's proof within the visited prefix of two sequential calls under one guard", async () => {
  const source = await scenario("sequential-updates"),
    { report } = analyze(source),
    guards = report.conditional_rules.filter(
      (rule) => rule.branch.address === source.fixture.addresses.input_branch,
    );
  expect(
    report.state_changes
      .filter((change) => change.operation === "increment")
      .map((change) => change.writes.map((write) => write.value)),
  ).toEqual([
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
  ]);
  expect(guards).toHaveLength(2);
  for (const guard of guards) {
    const contexts = guard.region.call_contexts ?? [];
    expect(contexts).toHaveLength(2);
    expect(guard.effects).toHaveLength(2);
    for (const [index, effect] of guard.effects.entries()) {
      const link = report.mechanic_graph.links.find(
        (item) =>
          item.kind === "conditional-effect" &&
          item.from === `condition:${guard.edge_ref}` &&
          item.to === `effect:${effect.point.id}`,
      );
      expect(link).toBeDefined();
      const expected = new Set([
        guard.edge_ref,
        effect.point.analysis_ref,
        ...contexts
          .slice(0, index + 1)
          .flatMap((context) => context.source_refs),
      ]);
      expect(new Set(link!.source_refs)).toEqual(expected);
      for (const reference of link!.source_refs) resolve(source.raw, reference);
      if (index === 0)
        for (const futureReference of contexts[1]!.source_refs.filter(
          (reference) => !contexts[0]!.source_refs.includes(reference),
        ))
          expect(link!.source_refs).not.toContain(futureReference);
    }
  }
});

it("keeps released input and explicit unknown-input branch assumptions distinct from physically observed play", async () => {
  const quiet = analyze(released).report,
    assumed = await scenario("repeated-poll", null),
    selected = analyze(assumed).report,
    chain = terminalChain(selected, assumed),
    guards = selected.conditional_rules.filter(
      (rule) => rule.branch.address === assumed.fixture.addresses.input_branch,
    );
  expect(
    quiet.state_changes.filter((change) => change.operation === "increment"),
  ).toEqual([]);
  const loopBranches = at(released, released.fixture.addresses.loop_branch),
    loopChains = quiet.game_drafts[0]!.rule_summaries.filter(
      (summary) => summary.relation === "state-update-chain",
    );
  expect(loopChains.map((summary) => summary.condition_ref)).toEqual(
    loopBranches.map((branch) => ref(branch.index)),
  );
  for (const [index, summary] of loopChains.entries()) {
    const producer =
        released.trace.instructions[loopBranches[index]!.index - 1]!,
      value = quiet.value_provenance!.nodes.find(
        (node) =>
          node.kind === "unary" && node.point_id === point(producer.index),
      );
    expect(producer.mnemonic).toBe("DEX");
    expect(value).toMatchObject({ kind: "unary", operator: "DEX" });
    expect(
      summary.state_changes.flatMap((part) => part.mechanic_node_ids),
    ).toContain(`value:${value!.id}`);
    expect(machineGameplayEffects(quiet, summary.state_changes)).toEqual([]);
    expect(summary.inputs_and_guards).toEqual([]);
    expect(summary.candidate_results).toEqual([]);
    expect(
      summary.state_changes.flatMap((part) => part.annotation_ids),
    ).toEqual([]);
  }
  expect(loopChains.map((summary) => summary.condition_ref)).not.toContain(
    ref(at(released, released.fixture.addresses.threshold_branch)[0]!.index),
  );
  assertCanonical(quiet.game_drafts[0]!, released.raw);
  expect(at(released, released.fixture.addresses.candidate_write)).toEqual([]);
  expect(guards.map((guard) => guard.condition.outcome_basis)).toEqual([
    "caller-branch-choice",
    "caller-branch-choice",
  ]);
  expect(chain.inputs_and_guards.flatMap((part) => part.source_refs)).toEqual(
    expect.arrayContaining(guards.map((guard) => guard.edge_ref)),
  );
  expect(selected.game_drafts[0]!.draft_text).toMatch(
    /调用者.*分支|分支.*调用者/u,
  );
  expect(
    chain.candidate_results.every(
      (part) => part.verification === "unverified-meaning",
    ),
  ).toBe(true);
  expect(
    assumed.trace.instructions.filter(
      (instruction) => instruction.branch_assumption !== null,
    ),
  ).toHaveLength(2);
});

it("breaks historical update ancestry when a same-value constant store replaces the final counter writer", async () => {
  const source = await scenario("same-value-overwrite"),
    { report } = analyze(source),
    threshold = at(source, source.fixture.addresses.threshold_branch)[0]!,
    overwrite = at(source, source.fixture.addresses.counter_overwrite!)[0]!,
    finalRead = at(source, source.fixture.addresses.threshold_read)[0]!;
  expect(
    report.state_changes.filter((change) => change.operation === "increment"),
  ).toHaveLength(2);
  expect(overwrite.writes[0]!.value).toBe(4);
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: `${ref(overwrite.index)}/writes/0`,
      read_ref: readRef(finalRead.index),
    }),
  );
  const cards = report.game_drafts[0]!.rule_summaries.filter(
    (summary) => summary.condition_ref === ref(threshold.index),
  );
  expect(cards.length).toBeGreaterThan(0);
  expect(
    cards.some((summary) => summary.relation === "state-update-chain"),
  ).toBe(false);
  expect(
    cards
      .flatMap((summary) => summary.inputs_and_guards)
      .map((part) => part.text)
      .join(" "),
  ).not.toMatch(/Poll[12]Action/u);
});

it("rejects a same-value replacement of the physical return byte even though both RTS targets remain correct", async () => {
  const source = await scenario("same-value-return-overwrite"),
    adapted = adaptNesTraceGameplaySource(source.raw),
    { report } = analyze(source),
    returns = at(source, source.fixture.addresses.update_return),
    overwrites = at(source, source.fixture.addresses.return_overwrite!),
    chain = terminalChain(report, source);
  expect(returns).toHaveLength(2);
  for (const [index, instruction] of returns.entries()) {
    expect(instruction.next_address).toBe(source.fixture.addresses.poll_return);
    expect(
      instruction.data_reads.find((read) => read.address === 0x1fc),
    ).toMatchObject({
      value: 0x29,
      ram_origins: [
        expect.objectContaining({
          instruction_index: overwrites[index]!.index,
        }),
      ],
    });
  }
  expect(
    (adapted.call_contexts ?? []).some((context) =>
      at(source, source.fixture.addresses.inner_call).some(
        (call) => context.call_point_id === point(call.index),
      ),
    ),
  ).toBe(false);
  expect(
    report.conditional_rules
      .filter(
        (rule) => rule.branch.address === source.fixture.addresses.input_branch,
      )
      .every((rule) => rule.effects.length === 0),
  ).toBe(true);
  for (const increment of report.state_changes.filter(
    (change) => change.operation === "increment",
  ))
    expect(
      chain.state_changes.filter(
        (part) =>
          part.basis === "static-derivation" &&
          part.mechanic_node_ids.includes(`effect:${increment.point.id}`),
      ),
    ).toHaveLength(1);
  expect(
    chain.inputs_and_guards.map((part) => part.text).join(" "),
  ).not.toMatch(/Poll[12]Action/u);
  expect(
    chain.inputs_and_guards.flatMap((part) => part.source_refs),
  ).not.toContain(
    readRef(at(source, source.fixture.addresses.input_read)[0]!.index),
  );
});

it("keeps an executed update standalone when the instruction budget ends before its return is proved", async () => {
  const source = await scenario("repeated-poll", 1, 11),
    { report } = analyze(source),
    increment = report.state_changes.find(
      (change) => change.operation === "increment",
    )!;
  expect(source.trace.instructions.at(-1)).toMatchObject({
    address: source.fixture.addresses.increment,
  });
  expect(source.trace.stop.reason).toBe("instruction-budget");
  expect(increment.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(adaptNesTraceGameplaySource(source.raw).call_contexts ?? []).toEqual(
    [],
  );
  expect(
    report.conditional_rules.find(
      (rule) => rule.branch.address === source.fixture.addresses.input_branch,
    )!.effects,
  ).toEqual([]);
  expect(
    report.game_drafts[0]!.rule_summaries.some(
      (summary) => summary.relation === "state-update-chain",
    ),
  ).toBe(false);
  expect(report.coverage.frontier_refs.length).toBeGreaterThan(0);
  assertCanonical(report.game_drafts[0]!, source.raw);
});

it("does not borrow either prior input guard when the game scope starts at the second callee update", () => {
  const selected = game(held),
    second = at(held, held.fixture.addresses.increment)[1]!;
  selected.entry_point_ids = [point(second.index)];
  selected.controls = [];
  selected.variables[0]!.at_point_ids = [point(second.index)];
  const { report } = analyze(held, selected),
    draft = report.game_drafts[0]!,
    chain = terminalChain(report, held);
  expect(draft.scope_point_ids).toContain(point(second.index));
  expect(draft.scope_point_ids).not.toContain(point(18));
  expect(
    machineGameplayEffects(report, chain.state_changes).map(
      (part) => part.mechanic_node_ids,
    ),
  ).toEqual([[`effect:${point(second.index)}`]]);
  expect(
    chain.inputs_and_guards.flatMap((part) => part.source_refs),
  ).not.toContain(readRef(6));
  expect(
    chain.inputs_and_guards.flatMap((part) => part.source_refs),
  ).not.toContain(readRef(16));
  expect(
    chain.inputs_and_guards.map((part) => part.text).join(" "),
  ).not.toMatch(/Poll[12]Action/u);
  expect(chain.boundaries.join(" ")).toContain("超出此游戏草稿范围");
  assertCanonical(draft, held.raw);
});
