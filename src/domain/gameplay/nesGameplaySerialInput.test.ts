import { expect, it } from "vitest";
import type { NesCodePath } from "../nesCodeTrace.js";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "./cartridgeGameplay.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { GameplayCausalIndex } from "./gameplayCausalSlice.js";
import { controlKey, labelIndex } from "./gameplayDraftLabels.js";
import { gameplayInputBitConditionStatements } from "./gameplayInputBitStatements.js";
import {
  gameplayInputId,
  gameplayMemoryWriteId,
} from "./gameplayMechanicGraph.js";
import { nesGameplaySerialInputFixture } from "./nesGameplaySerialInput.fixture.js";

const evidence = `ev_${"b".repeat(64)}`,
  reference = (index: number, field: string) =>
    `/code_trace/instructions/${index}/${field}`;
const project = (source: GameplaySource) =>
  cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(source, evidence),
  );
function path(
  fixture: Awaited<ReturnType<typeof nesGameplaySerialInputFixture>>,
) {
  if (fixture.raw.code_trace.status !== "derived")
    throw new Error("Expected actual committed trace");
  return fixture.raw.code_trace;
}
function lastAt(trace: NesCodePath, address: number) {
  const instruction = trace.instructions.findLast(
    (entry) => entry.address === address,
  );
  if (instruction === undefined)
    throw new Error(`Missing instruction ${address}`);
  return instruction;
}
function references(raw: unknown, values: readonly string[]) {
  for (const ref of values) {
    let value: unknown = raw;
    for (const part of ref.slice(1).split("/"))
      value = (value as Record<string, unknown>)[part];
    expect(value, ref).not.toBeUndefined();
  }
}

it("keeps eight independent serial reads through the real sentinel loop, carry transfers and final physical RMW write", async () => {
  const fixture = await nesGameplaySerialInputFixture(),
    trace = path(fixture),
    reads = trace.instructions.filter(
      (entry) => entry.address === fixture.addresses.input_read,
    ),
    rotations = trace.instructions.filter(
      (entry) => entry.address === fixture.addresses.rotate,
    ),
    branches = trace.instructions.filter(
      (entry) => entry.address === fixture.addresses.loop_branch,
    );
  expect(reads).toHaveLength(8);
  expect(rotations).toHaveLength(8);
  expect(new Set(reads.map((read) => read.index)).size).toBe(8);
  for (const [position, instruction] of reads.entries()) {
    const read = instruction.data_reads[0]!;
    expect(read).toMatchObject({
      address: 0x4016,
      value: null,
      file_offset: null,
      ram_origins: [],
      known_bits: { mask: 1, value: (0x69 >>> position) & 1 },
      mapper_origins: [
        {
          kind: "standard-controller",
          port: 1,
          strobe: false,
          serial_reports: [{ position, buttons: 0x69 }],
        },
      ],
    });
    const shift = trace.instructions[instruction.index + 1]!;
    expect(shift).toMatchObject({
      mnemonic: "LSR",
      addressing_mode: "acc",
      cpu_after: { c: ((0x69 >>> position) & 1) !== 0 },
      writes: [],
    });
    expect(rotations[position]!.writes).toHaveLength(2);
    expect(
      rotations[position]!.writes.every((write) => write.address === 0),
    ).toBe(true);
    if (position > 0)
      expect(rotations[position]!.data_reads[0]!.ram_origins).toMatchObject([
        { instruction_index: rotations[position - 1]!.index, write_index: 1 },
      ]);
  }
  expect(branches.map((entry) => entry.cpu_after.c)).toEqual([
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
  expect(branches.every((entry) => entry.branch_assumption === null)).toBe(
    true,
  );
  const final = rotations.at(-1)!,
    write_ref = reference(final.index, "writes/1"),
    links = fixture.source.input_bit_links!.filter(
      (link) => link.write_ref === write_ref,
    );
  expect(final.writes[1]!.value).toBe(0x96);
  expect(links).toHaveLength(8);
  expect(
    links
      .map((link) => [link.input_ref, link.source_bit, link.target_bit])
      .sort(),
  ).toEqual(
    reads
      .map((read, position) => [
        reference(read.index, "data_reads/0"),
        0,
        7 - position,
      ])
      .sort(),
  );
  for (const link of links) {
    expect(link).toMatchObject({
      space: "nes-ram",
      address: 0,
      write_point_id: `nes-trace:${final.index}`,
      relation: "conditional-trace-bit-copy",
    });
    references(fixture.raw, link.source_refs);
    expect(link.source_refs).toEqual(
      expect.arrayContaining([link.input_ref, write_ref]),
    );
    expect(
      link.source_refs.some((ref) => ref.includes("/branch_assumption")),
    ).toBe(false);
  }
  expect(fixture.source.input_state_links).toEqual([]);
  expect(
    fixture.source.input_bindings!.map((binding) => binding.button),
  ).toEqual(["A", "B", "Select", "Start", "Up", "Down", "Left", "Right"]);
  expect(trace.stop.reason).toBe("unsupported-opcode");
  expect(trace.instructions.length).toBeLessThan(128);
});

it("projects packed target bit7 back to source D0 A and carries its guard into actual counter and threshold evidence", async () => {
  const fixture = await nesGameplaySerialInputFixture(),
    trace = path(fixture),
    report = project(fixture.source),
    first = trace.instructions.find(
      (entry) => entry.address === fixture.addresses.input_read,
    )!,
    input_ref = reference(first.index, "data_reads/0"),
    final = lastAt(trace, fixture.addresses.rotate),
    write_ref = reference(final.index, "writes/1"),
    guard = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!,
    threshold = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.threshold_branch,
    )!,
    increment = lastAt(trace, fixture.addresses.increment),
    packet = lastAt(trace, fixture.addresses.packet_read);
  expect(report.mechanic_graph.links).toContainEqual(
    expect.objectContaining({
      kind: "input-bit-write",
      from: gameplayInputId(input_ref),
      to: gameplayMemoryWriteId(write_ref),
      relation: "conditional-trace-bit-copy",
      role: "bit-input",
      mask: 128,
      bit_mapping: { source_bit: 0, target_bit: 7 },
    }),
  );
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref,
      read_ref: reference(packet.index, "data_reads/0"),
    }),
  );
  expect(guard.condition).toMatchObject({
    outcome_basis: "source-condition",
    subjects: [
      expect.objectContaining({
        kind: "state-variable",
        relation: "actual-read",
        mask: 128,
      }),
    ],
  });
  expect(
    guard.effects.some(
      (effect) => effect.point.address === fixture.addresses.increment,
    ),
  ).toBe(true);
  expect(threshold.condition.predicate).toMatchObject({
    kind: "comparison",
    operator: "eq",
    operand: { value: 1, known_mask: 255 },
  });
  expect(report.memory_flows).toContainEqual(
    expect.objectContaining({
      write_ref: reference(increment.index, "writes/1"),
      read_ref: reference(
        lastAt(trace, fixture.addresses.threshold_read).index,
        "data_reads/0",
      ),
    }),
  );
  const conditions = gameplayInputBitConditionStatements({
    rule: guard,
    flows: report.memory_flows,
    links: new GameplayCausalIndex(report).bitLinks,
    accesses: new Map(
      report.memory_accesses.map((access) => [access.source_ref, access]),
    ),
    labels: labelIndex(
      undefined,
      new Map(
        fixture.source.input_bindings!.map((binding) => [
          controlKey(binding.access_ref, binding.mask),
          binding,
        ]),
      ),
    ),
    scope: new Set(report.points.map((point) => point.id)),
  });
  expect(conditions).toHaveLength(1);
  const condition = conditions[0]!.statement;
  expect(condition).toBeDefined();
  expect(
    condition.mechanic_node_ids.filter((id) => id.startsWith("input:")),
  ).toEqual([gameplayInputId(input_ref)]);
  expect(condition.text).toContain("A（标准手柄端口 1");
  expect(condition.text).toContain("非实机观察");
  expect(report.game_drafts[0]!.draft_text).toContain(condition.text);
  const chain = report.game_drafts[0]!.statements.find(
    (statement) =>
      statement.text.startsWith("输入来源与状态更新链") &&
      statement.source_refs.includes(threshold.edge_ref),
  )!;
  expect(chain).toBeDefined();
  expect(chain.source_refs).toEqual(
    expect.arrayContaining([guard.edge_ref, input_ref, write_ref]),
  );
  expect(
    threshold.effects.some((effect) =>
      effect.writes.some(
        (write) => write.address === 0x11 && write.value === 1,
      ),
    ),
  ).toBe(true);
});

it("keeps sample values and serial identity separate for unknown buttons and unobserved clocks", async () => {
  for (const kind of ["unknown-buttons", "unobserved"] as const) {
    const fixture = await nesGameplaySerialInputFixture(kind),
      trace = path(fixture),
      final = lastAt(trace, fixture.addresses.rotate),
      report = project(fixture.source),
      links = report.input_bit_links.filter(
        (link) => link.write_ref === reference(final.index, "writes/1"),
      );
    expect(links).toHaveLength(8);
    expect(
      trace.instructions.filter(
        (entry) => entry.address === fixture.addresses.input_read,
      ),
    ).toHaveLength(8);
    expect(trace.branch_choices_used).toBe(1);
    const guard = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!;
    expect(guard.condition.outcome_basis).toBe("caller-branch-choice");
    if (kind === "unknown-buttons") {
      expect(
        report.input_candidates.map((input) => input.button_mapping?.button),
      ).toEqual(["A", "B", "Select", "Start", "Up", "Down", "Left", "Right"]);
      expect(
        trace.instructions
          .filter((entry) => entry.address === fixture.addresses.input_read)
          .every((entry) => !("known_bits" in entry.data_reads[0]!)),
      ).toBe(true);
    } else
      expect(
        report.input_candidates.every((input) => input.button_mapping === null),
      ).toBe(true);
  }
});

it("retains packed write events but breaks their later condition use at a same-value constant overwrite", async () => {
  const fixture = await nesGameplaySerialInputFixture("overwrite"),
    trace = path(fixture),
    report = project(fixture.source),
    final = lastAt(trace, fixture.addresses.rotate),
    overwrite = lastAt(trace, fixture.addresses.overwrite! + 2),
    packet = lastAt(trace, fixture.addresses.packet_read),
    guard = report.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!;
  expect(final.writes[1]!.value).toBe(0x96);
  expect(overwrite.writes[0]!.value).toBe(0x96);
  expect(
    report.input_bit_links.filter(
      (link) => link.write_ref === reference(final.index, "writes/1"),
    ),
  ).toHaveLength(8);
  expect(
    report.input_bit_links.some(
      (link) => link.write_ref === reference(overwrite.index, "writes/0"),
    ),
  ).toBe(false);
  expect(
    report.memory_flows.find(
      (flow) => flow.read_ref === reference(packet.index, "data_reads/0"),
    )!.write_ref,
  ).toBe(reference(overwrite.index, "writes/0"));
  expect(
    report.game_drafts[0]!.statements.some((statement) =>
      statement.text.startsWith("输入位打包："),
    ),
  ).toBe(true);
  expect(
    report.game_drafts[0]!.statements.some(
      (statement) =>
        statement.text.includes("以上目标位经此后的实际读取用于条件") &&
        statement.source_refs.includes(guard.edge_ref),
    ),
  ).toBe(false);
});

it("retires input carry identity at same-numeric CLC writes rather than borrowing final values", async () => {
  const fixture = await nesGameplaySerialInputFixture("carry-clobber"),
    trace = path(fixture),
    shifts = trace.instructions.filter(
      (entry) => entry.address === fixture.addresses.shift,
    ),
    final = lastAt(trace, fixture.addresses.rotate);
  expect(shifts).toHaveLength(8);
  for (const shift of shifts) {
    expect(shift.cpu_after.c).toBe(false);
    expect(trace.instructions[shift.index + 1]).toMatchObject({
      mnemonic: "CLC",
      cpu_after: { c: false },
    });
  }
  expect(final.writes[1]!.value).toBe(0);
  expect(fixture.source.input_bit_links).toEqual([]);
  expect(fixture.source.input_bindings).toHaveLength(8);
});

it("does not recover an input carry across an actual IRQ entry even when the preserved carry value is true", async () => {
  const fixture = await nesGameplaySerialInputFixture("interrupt"),
    trace = path(fixture);
  if (!("interrupts" in trace)) throw new Error("Expected actual IRQ entry");
  expect(trace.interrupts.entries).toHaveLength(1);
  const shift = lastAt(trace, fixture.addresses.shift),
    rotation = lastAt(trace, fixture.addresses.rotate);
  expect(shift.cpu_after.c).toBe(true);
  expect(trace.interrupts.entries[0]!.cpu_after.c).toBe(true);
  expect(rotation.writes.map((write) => write.value)).toEqual([1, 3]);
  expect(
    fixture.source.nodes.some((node) => node.point.kind === "boundary"),
  ).toBe(true);
  expect(fixture.source.input_bit_links).toEqual([]);
  expect(fixture.source.input_bindings).toHaveLength(1);
});
