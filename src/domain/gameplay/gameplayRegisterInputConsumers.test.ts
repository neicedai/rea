import { expect, it } from "vitest";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  buildGameplayMechanicGraph,
  gameplayEffectId,
  gameplayInputId,
  gameplayMemoryReadId,
  gameplayMemoryWriteId,
  gameplayRuleId,
} from "./gameplayMechanicGraph.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";

const evidence = `ev_${"a".repeat(64)}`;
const project = (
  source: Parameters<typeof projectCartridgeGameplay>[0],
  games?: Parameters<typeof projectCartridgeGameplay>[2],
) =>
  cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence, games),
  );

it("connects actual input accumulator operands to their updates, exact result writes and later condition reads without fabricating copies", async () => {
  for (const kind of ["tsb-byte", "trb-byte"] as const) {
    const fixture = await snesGameplayRegisterInputFixture(kind),
      report = project(fixture.source),
      change = report.state_changes.find(
        (item) => item.point.address === fixture.update_address,
      )!,
      input = change.register_inputs[0]!,
      result = change.write_facts.find((fact) => fact.phase === "rmw-result")!,
      flow = report.memory_flows.find(
        (item) => item.write_ref === result.write_ref,
      )!,
      condition = report.conditional_rules.find(
        (rule) =>
          rule.branch.address === fixture.branch_address &&
          rule.admission === "followed",
      )!;
    expect(report.input_state_links).toEqual([]);
    expect(input).toMatchObject({
      register: "a",
      byte_position: 0,
      mask: 128,
      relation: "local-register-input",
    });
    expect(report.mechanic_graph.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: gameplayInputId(input.input_ref),
          to: gameplayEffectId(change.point.id),
          kind: "input-effect",
          relation: "local-register-input",
          role: "bit-operand",
          byte_position: 0,
          mask: 128,
          at_point_id: change.point.id,
          source_refs: input.source_refs,
        }),
        expect.objectContaining({
          from: gameplayEffectId(change.point.id),
          to: gameplayMemoryWriteId(result.write_ref),
          kind: "effect-memory-write",
          relation: "physical-write",
        }),
        expect.objectContaining({
          from: gameplayMemoryWriteId(result.write_ref),
          to: gameplayMemoryReadId(flow.read_ref),
          kind: "reaching-write",
        }),
        expect.objectContaining({
          from: gameplayMemoryReadId(flow.read_ref),
          to: gameplayRuleId(condition.edge_ref),
          kind: "read-condition",
        }),
      ]),
    );
    const withoutProof = buildGameplayMechanicGraph({
      ...report,
      state_changes: report.state_changes.map((effect) => ({
        ...effect,
        register_inputs: [],
      })),
    });
    expect(
      withoutProof.links.some((link) => link.kind === "input-effect"),
    ).toBe(false);
    expect(
      withoutProof.links.some((link) => link.kind === "reaching-write"),
    ).toBe(true);
  }
});

it("retains used-bit layout assumptions for input operands even when the update output is constant, without naming a pressed button", async () => {
  const fixture = await snesGameplayRegisterInputFixture("tsb-constant"),
    report = project(fixture.source),
    change = report.state_changes.find(
      (item) => item.point.address === fixture.update_address,
    )!,
    input = change.register_inputs[0]!,
    access = report.memory_accesses.find(
      (item) => item.source_ref === input.input_ref,
    )!,
    layout = report.game_drafts[0]!.statements.filter(
      (statement) =>
        statement.basis === "hardware-layout-hypothesis" &&
        statement.mechanic_node_ids.includes(gameplayEffectId(change.point.id)),
    );
  expect(access.value).toBeNull();
  expect(access.bits).toBeNull();
  expect(change.writes.every((write) => write.value === 255)).toBe(true);
  expect(layout).toHaveLength(1);
  expect(layout[0]!.text).toContain("A（$80）");
  expect(layout[0]!.text).not.toContain("X（$40）");
  expect(layout[0]!.text).toContain("不表示这些键同时被按下或任何键已按下");
  expect(layout[0]!.verification).toBe("unverified-meaning");
  expect(layout[0]!.source_refs).toEqual(
    expect.arrayContaining([input.input_ref, change.point.instruction_ref!]),
  );
  expect(layout[0]!.mechanic_node_ids).toContain(
    gameplayEffectId(change.point.id),
  );
  const complete = report.game_drafts[0]!.statements.filter(
    (statement) =>
      statement.basis === "hardware-layout-hypothesis" &&
      statement.input_layout?.access_ref === input.input_ref &&
      statement.input_layout.mask === null,
  );
  expect(complete).toHaveLength(1);
  expect(complete[0]!.verification).toBe("unverified-meaning");
  expect(complete[0]!.source_refs).toContain(input.input_ref);
  expect(complete[0]!.mechanic_node_ids).not.toContain(
    gameplayEffectId(change.point.id),
  );
  const late = project(fixture.source, [
    {
      id: "late",
      title: "Later scope only",
      entry_point_ids: [change.point.id],
      controls: [],
      variables: [],
      outcomes: [],
      objective: null,
    },
  ]).game_drafts[0]!;
  expect(late.scope_point_ids).not.toContain(input.input_point_id);
  expect(
    late.statements.some(
      (statement) => statement.basis === "hardware-layout-hypothesis",
    ),
  ).toBe(false);
});

it("keeps input-byte masks separate from word operation byte positions after XBA", async () => {
  const fixture = await snesGameplayRegisterInputFixture("tsb-word-xba"),
    report = project(fixture.source),
    change = report.state_changes.find(
      (item) => item.point.address === fixture.update_address,
    )!,
    source = change.register_inputs.find((input) => input.byte_position === 1)!,
    access = report.memory_accesses.find(
      (item) => item.source_ref === source.input_ref,
    )!,
    link = report.mechanic_graph.links.find(
      (item) =>
        item.kind === "input-effect" &&
        item.from === gameplayInputId(source.input_ref) &&
        item.to === gameplayEffectId(change.point.id),
    )!,
    layout = report.game_drafts[0]!.statements.find(
      (statement) =>
        statement.basis === "hardware-layout-hypothesis" &&
        statement.input_layout?.access_ref === source.input_ref &&
        statement.input_layout.mask === source.mask,
    )!;
  expect(change.width_bits).toBe(16);
  expect(access.cpu_address).toBe(0x4218);
  expect(link.byte_position).toBe(1);
  expect(link.mask).toBe(source.mask);
  expect(layout.input_layout).toEqual({
    layout: "snes-standard-controller-auto",
    access_ref: source.input_ref,
    mask: source.mask,
  });
  expect(layout.text).toContain("自动读取通道 1 低字节");
  expect(layout.text).toContain("A（$80）");
  expect(layout.text).not.toContain("自动读取通道 1 高字节");
  expect(layout.text).not.toContain("Up（$8）");
  expect(layout.mechanic_node_ids).toContain(gameplayEffectId(change.point.id));
});
