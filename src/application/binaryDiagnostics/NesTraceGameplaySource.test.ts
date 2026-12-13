import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  nesTraceGameplayCartridge,
  type NesTraceGameplayFixtureKind,
} from "../../../tests/fixtures/nesTraceGameplayCartridge.js";
import { nesGameplayInputStateProgram } from "../../../tests/fixtures/nesGameplayCartridge.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import {
  cartridgeGameplayReportSchema,
  type GameplaySource,
} from "../../domain/gameplay/cartridgeGameplay.js";
import { projectCartridgeGameplay } from "../../domain/gameplay/cartridgeGameplayProjection.js";
import {
  adaptNesTraceGameplaySource,
  validateNesTraceGameplaySource,
} from "../../domain/gameplay/nesTraceGameplaySource.js";
import { NesCartridgeProvider } from "../../native/nes/NesCartridgeProvider.js";
import { NesCodeTraceService } from "./NesCodeTraceService.js";

function resolve(value: unknown, reference: string): unknown {
  let current = value;
  for (const encoded of reference.slice(1).split("/")) {
    if (current === null || typeof current !== "object")
      throw new Error(`Invalid source reference ${reference}`);
    current = Reflect.get(
      current,
      encoded.replaceAll("~1", "/").replaceAll("~0", "~"),
    );
  }
  expect(current, reference).not.toBeUndefined();
  return current;
}
function references(source: GameplaySource, report: unknown): void {
  for (const node of source.nodes) {
    for (const reference of [
      node.point.analysis_ref,
      node.point.context_ref,
      node.point.instruction_ref,
    ])
      if (reference !== null) resolve(report, reference);
    for (const access of node.accesses) resolve(report, access.source_ref);
  }
  for (const edge of source.transfers) {
    resolve(report, edge.source_ref);
    for (const reference of [
      ...(edge.condition?.predicate_refs ?? []),
      ...(edge.condition?.producer_refs ?? []),
      ...(edge.condition?.subjects.flatMap((subject) => subject.source_refs) ??
        []),
    ])
      resolve(report, reference);
  }
  for (const record of [
    ...(source.input_bindings ?? []),
    ...(source.memory_flows ?? []),
    ...(source.input_state_links ?? []),
  ])
    for (const reference of record.source_refs) resolve(report, reference);
}
async function trace(
  kind: NesTraceGameplayFixtureKind = "held-a",
  variant?: {
    body: number[];
    choices?: { address: number; taken: boolean }[];
    address?: number;
  },
) {
  const fixture = nesTraceGameplayCartridge(kind);
  if (variant !== undefined) {
    const address = variant.address ?? 0x8020;
    fixture.bytes.fill(
      0x02,
      fixture.fileOffset(address),
      fixture.fileOffset(address + Math.max(0x20, variant.body.length)),
    );
    fixture.bytes.set(variant.body, fixture.fileOffset(address));
  }
  const workspace = await createTestTempDirectory("rea-nes-trace-gameplay-");
  const path = join(workspace, `${kind}.nes`);
  await writeFile(path, fixture.bytes);
  const service = new NesCodeTraceService(new NesCartridgeProvider());
  try {
    const result = await service.trace({
      ...fixture.request,
      ...(variant?.choices === undefined
        ? {}
        : { branch_choices: variant.choices }),
      path,
    });
    if (!result.ok) throw result.error;
    const report = nesCodeTraceReportSchema.parse(
      result.value.normalized_result,
    );
    const source = adaptNesTraceGameplaySource(report);
    return {
      fixture,
      report,
      source,
      evidence: result.value,
      projected: cartridgeGameplayReportSchema.parse(
        projectCartridgeGameplay(source, result.value.evidence_id),
      ),
    };
  } finally {
    await service.close();
  }
}

it("connects one actual held-A trace sample to counter and threshold effects without adding an unexecuted branch", async () => {
  const { fixture, report, source, projected } = await trace();
  if (report.code_trace.status !== "derived")
    throw new Error(report.code_trace.reason);
  const path = report.code_trace;
  const original = structuredClone(report);
  expect(source.operation).toBe("trace_nes_code");
  expect(
    source.nodes.filter((node) => node.point.kind === "instruction"),
  ).toHaveLength(path.instructions.length);
  expect(source.nodes.flatMap((node) => node.accesses)).toHaveLength(
    path.instructions.reduce(
      (count, instruction) =>
        count + instruction.data_reads.length + instruction.writes.length,
      0,
    ),
  );
  references(source, report);
  const input = projected.input_candidates[0]!;
  expect(input.button_mapping).toMatchObject({
    port: 1,
    button: "A",
    mask: 1,
    qualification: "conditional-trace-sample",
  });
  expect(
    projected.memory_accesses.find(
      (access) => access.source_ref === input.access_ref,
    ),
  ).toMatchObject({ value: null, bits: { known_mask: 1, value: 1 } });
  const guarded = projected.conditional_rules.filter(
    (rule) => rule.branch.address === fixture.addresses.input_branch,
  );
  expect(guarded).toHaveLength(1);
  expect(guarded[0]).toMatchObject({
    outcome: "branch-not-taken",
    condition: {
      flag: "z",
      value: false,
      outcome_basis: "source-condition",
      predicate: {
        kind: "zero-test",
        width_bits: 8,
        operation_width_bits: 8,
        expression: "masked-value",
        mask: 1,
        equals_zero: false,
      },
      subjects: [
        expect.objectContaining({
          kind: "input-read",
          mask: 1,
          access_ref: input.access_ref,
        }),
      ],
    },
  });
  const increment = guarded[0]!.effects.find(
    (effect) => effect.operation === "increment",
  )!;
  expect(increment.writes.map((write) => write.value)).toEqual([2, 3]);
  expect(increment.writes.every((write) => write.address === 0)).toBe(true);
  const rmw = path.instructions.find(
    (instruction) => instruction.address === fixture.addresses.increment,
  )!;
  const counterRead = path.instructions.find(
    (instruction) =>
      instruction.address === fixture.addresses.threshold_compare - 2,
  )!;
  expect(projected.memory_flows).toContainEqual({
    space: "nes-ram",
    address: 0,
    write_ref: `/code_trace/instructions/${rmw.index}/writes/1`,
    write_point_id: `nes-trace:${rmw.index}`,
    read_ref: `/code_trace/instructions/${counterRead.index}/data_reads/0`,
    read_point_id: `nes-trace:${counterRead.index}`,
    qualification: "conditional-trace-last-writer",
    source_refs: [
      `/code_trace/instructions/${rmw.index}/writes/1`,
      `/code_trace/instructions/${counterRead.index}/data_reads/0`,
      `/code_trace/instructions/${counterRead.index}/data_reads/0/ram_origins/0`,
    ],
  });
  const threshold = projected.conditional_rules.find(
    (rule) => rule.branch.address === fixture.addresses.threshold_branch,
  )!;
  expect(threshold.condition).toMatchObject({
    flag: "c",
    value: true,
    predicate: {
      kind: "comparison",
      width_bits: 8,
      operator: "unsigned-ge",
      operand: { origin: "immediate", known_mask: 255, value: 3 },
    },
    subjects: [
      expect.objectContaining({
        kind: "state-variable",
        address: 0,
        role: "lhs",
        relation: "actual-read",
      }),
    ],
  });
  expect(threshold.effects).toContainEqual(
    expect.objectContaining({
      operation: "store",
      writes: [expect.objectContaining({ address: 1, value: 1 })],
    }),
  );
  expect(
    projected.state_variables.every(
      (variable) => variable.semantic_role === null && variable.address < 0x100,
    ),
  ).toBe(true);
  expect(source.frontier_refs).toContain("/code_trace/stop");
  expect(source.transfers.some((edge) => edge.kind === "call")).toBe(true);
  expect(source.transfers.some((edge) => edge.kind === "return")).toBe(true);
  expect(report).toEqual(original);
  const malformed = structuredClone(report);
  if (malformed.code_trace.status !== "derived")
    throw new Error("missing trace");
  malformed.code_trace.instructions[1]!.index = 0;
  expect(validateNesTraceGameplaySource(malformed)).toMatchObject([
    { path: ["code_trace", "instructions", 1, "index"] },
  ]);
});

it("connects exact mirrored last writes, including final RMW, without retroactively changing historical reads", async () => {
  const { report, source, projected } = await trace("memory-flow");
  if (report.code_trace.status !== "derived")
    throw new Error(report.code_trace.reason);
  const path = report.code_trace;
  references(source, report);
  const at = (address: number) => {
    const instruction = path.instructions.find(
      (item) => item.address === address,
    );
    if (instruction === undefined)
      throw new Error(`Missing instruction ${address}`);
    return instruction;
  };
  const reference = (address: number, suffix: string) =>
    `/code_trace/instructions/${at(address).index}/${suffix}`;
  expect(
    projected.memory_flows.map((flow) => [flow.write_ref, flow.read_ref]),
  ).toEqual([
    [reference(0x8002, "writes/0"), reference(0x8005, "data_reads/0")],
    [reference(0x8007, "writes/0"), reference(0x800a, "data_reads/0")],
    [reference(0x800f, "writes/0"), reference(0x8015, "data_reads/0")],
    [reference(0x800f, "writes/0"), reference(0x8018, "data_reads/0")],
    [reference(0x8018, "writes/1"), reference(0x801a, "data_reads/0")],
    [reference(0x801d, "writes/0"), reference(0x801f, "data_reads/0")],
  ]);
  expect(at(0x8002).writes[0]).toMatchObject({ address: 0x0800, value: 2 });
  expect(at(0x8007).writes[0]).toMatchObject({ address: 0x1000, value: 2 });
  expect(at(0x800a).data_reads[0]).toMatchObject({ address: 0x1800, value: 2 });
  expect(at(0x8018).writes.map((write) => write.value)).toEqual([7, 8]);
  const condition = source.transfers.find(
    (edge) => edge.from === `nes-trace:${at(0x8013).index}`,
  )!.condition!;
  expect(condition.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      at_point_id: `nes-trace:${at(0x800a).index}`,
      access_ref: reference(0x800a, "data_reads/0"),
    }),
  );
  const reloaded = source.transfers.find(
    (edge) => edge.from === `nes-trace:${at(0x8024).index}`,
  )!.condition!;
  expect(reloaded.subjects).toContainEqual(
    expect.objectContaining({
      kind: "state-variable",
      address: 1,
      access_ref: reference(0x801f, "data_reads/0"),
      at_point_id: `nes-trace:${at(0x801f).index}`,
    }),
  );
  const copySubject = reloaded.subjects.find(
    (item) => item.kind === "state-variable",
  )!;
  expect(copySubject.source_refs).toContain(reference(0x801a, "data_reads/0"));
  expect(copySubject.source_refs).toContain(reference(0x801d, "writes/0"));
  expect(at(0x8026).data_reads[0]).toMatchObject({
    value: null,
    ram_origins: [],
  });
  const pushed = path.instructions.find(
    (instruction) => instruction.mnemonic === "PHA",
  )!;
  const stackRead = path.instructions.find(
    (instruction) => instruction.index === pushed.index + 1,
  )!;
  expect(stackRead.data_reads[0]!.ram_origins[0]).toMatchObject({
    instruction_index: pushed.index,
    write_index: 0,
  });
  expect(
    projected.memory_flows.some(
      (flow) => flow.read_point_id === `nes-trace:${stackRead.index}`,
    ),
  ).toBe(false);
  expect(path.stop.reason).toBe("unknown-write-address");
  expect(path.stop.data_reads).toHaveLength(2);
  expect(
    path.stop.data_reads.every((read) => read.ram_origins.length === 1),
  ).toBe(true);
  expect(
    projected.memory_flows.every((flow) => !flow.read_ref.includes("/stop/")),
  ).toBe(true);
});

it("invalidates a prior data writer when an actual interrupt stack write replaces the same physical cell", async () => {
  const { report, source, projected } = await trace("memory-flow-irq");
  if (
    report.code_trace.status !== "derived" ||
    !("interrupts" in report.code_trace)
  )
    throw new Error("Missing interrupt trace");
  const path = report.code_trace;
  expect(path.interrupts.entries).toHaveLength(1);
  expect(
    path.instructions.find((instruction) => instruction.address === 0x8002)!
      .writes[0],
  ).toMatchObject({ address: 0x1fd, value: 2 });
  const read = path.instructions.find(
    (instruction) => instruction.address === 0x8050,
  )!;
  expect(read.data_reads[0]!.ram_origins).toEqual([
    {
      byte_index: 0,
      region: "internal-ram",
      ram_address: 0x1fd,
      interrupt_index: 0,
      interrupt_write_index: 2,
    },
  ]);
  references(source, report);
  expect(projected.memory_flows).toEqual([]);
});

it("keeps serial identity, ambiguity, tail bits and caller branch assumptions scoped to the exact read", async () => {
  for (const kind of [
    "serial-start",
    "ambiguous",
    "tail",
    "released-a",
    "unknown-choice",
  ] as const) {
    const { fixture, report, source, projected } = await trace(kind);
    references(source, report);
    const input = projected.input_candidates[0]!;
    if (fixture.expected.input_button === null)
      expect(input.button_mapping, kind).toBeNull();
    else
      expect(input.button_mapping, kind).toMatchObject({
        button: fixture.expected.input_button,
        qualification: "conditional-trace-sample",
      });
    const rules = projected.conditional_rules.filter(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    );
    expect(rules).toHaveLength(1);
    expect(rules[0]!.outcome).toBe(
      kind === "released-a" ? "branch-taken" : "branch-not-taken",
    );
    expect(
      rules[0]!.effects.some((effect) => effect.operation === "increment"),
    ).toBe(kind !== "released-a");
    if (kind === "unknown-choice") {
      expect(rules[0]!.condition.outcome_basis).toBe("caller-branch-choice");
      expect(rules[0]!.condition.summary).toContain(
        "explicit caller branch assumption",
      );
      expect(
        rules[0]!.condition.predicate_refs.some((reference) =>
          reference.endsWith("/branch_assumption"),
        ),
      ).toBe(true);
    }
  }
});

it("retains typed trace comparisons, partial operands and wrapped signs without upgrading caller choices", async () => {
  const models = [
    {
      name: "partial evaluated operand",
      body: [
        0xad, 0x16, 0x40, 0x85, 2, 0xa9, 3, 0xc5, 2, 0xd0, 2, 0xea, 0xea, 0x60,
      ],
      choices: [{ address: 0x8029, taken: false }],
      basis: "caller-branch-choice",
      predicate: {
        kind: "comparison",
        width_bits: 8,
        operator: "eq",
        operand: { origin: "evaluated-operand", known_mask: 1, value: 1 },
      },
    },
    {
      name: "unknown evaluated operand",
      body: [0xa9, 3, 0xc5, 2, 0xd0, 2, 0xea, 0xea, 0x60],
      choices: [{ address: 0x8024, taken: false }],
      basis: "caller-branch-choice",
      predicate: {
        kind: "comparison",
        width_bits: 8,
        operator: "eq",
        operand: null,
      },
    },
    {
      name: "wrapped subtraction sign",
      body: [0xa9, 1, 0xc9, 0x80, 0x30, 0, 0x60],
      basis: "source-condition",
      predicate: {
        kind: "wrapped-subtraction-sign",
        width_bits: 8,
        operand: { origin: "immediate", known_mask: 255, value: 128 },
        is_set: true,
      },
    },
    {
      name: "unmasked zero result",
      body: [0xa9, 0, 0xf0, 0, 0x60],
      basis: "source-condition",
      predicate: {
        kind: "zero-test",
        width_bits: 8,
        operation_width_bits: 8,
        expression: "result",
        mask: null,
        equals_zero: true,
      },
    },
    {
      name: "result sign bit",
      body: [0xa9, 128, 0x30, 0, 0x60],
      basis: "source-condition",
      predicate: {
        kind: "bit-test",
        width_bits: 8,
        expression: "result",
        bit_index: 7,
        is_set: true,
      },
    },
    {
      name: "flag without value owner",
      body: [0x38, 0xb0, 0, 0x60],
      basis: "source-condition",
      predicate: null,
    },
  ];
  for (const model of models) {
    const result = await trace("held-a", {
      body: model.body,
      ...(model.choices === undefined ? {} : { choices: model.choices }),
    });
    references(result.source, result.report);
    const conditions = result.source.transfers.flatMap((edge) =>
      edge.condition === null ? [] : [edge.condition],
    );
    expect(
      conditions,
      `${model.name}: ${result.report.code_trace.status === "derived" ? result.report.code_trace.stop.reason : result.report.code_trace.reason}`,
    ).toHaveLength(1);
    expect(conditions[0]!.predicate, model.name).toEqual(model.predicate);
    expect(conditions[0]!.outcome_basis, model.name).toBe(model.basis);
    if (model.basis === "caller-branch-choice") {
      expect(
        result.report.code_trace.status === "derived" &&
          result.report.code_trace.branch_choices_used,
      ).toBe(1);
      expect(
        conditions[0]!.predicate_refs.some((reference) =>
          reference.endsWith("/branch_assumption"),
        ),
      ).toBe(true);
      expect(conditions[0]!.summary).toContain(
        "explicit caller branch assumption",
      );
    }
  }
});

it("does not invent a condition when an unknown zero-offset branch did not consume the requested choice", async () => {
  for (const model of [
    {
      body: [0xad, 0x16, 0x40, 0x85, 2, 0xa9, 3, 0xc5, 2, 0xd0, 0, 0x60],
      choices: [{ address: 0x8029, taken: false }],
    },
    {
      body: [0xa9, 3, 0xc5, 2, 0xd0, 0, 0x60],
      choices: [{ address: 0x8024, taken: false }],
    },
  ]) {
    const result = await trace("held-a", model);
    expect(result.evidence.parameters).toMatchObject({
      branch_choices: model.choices,
    });
    if (result.report.code_trace.status !== "derived")
      throw new Error(result.report.code_trace.reason);
    expect(result.report.code_trace.branch_choices_used).toBe(0);
    const branch = result.report.code_trace.instructions.find(
      (instruction) => instruction.address === model.choices[0]!.address,
    )!;
    expect(branch).toMatchObject({
      mnemonic: "BNE",
      branch_assumption: null,
      cpu_after: { z: null },
    });
    const edge = result.source.transfers.find(
      (item) => item.from === `nes-trace:${branch.index}`,
    )!;
    expect(edge).toMatchObject({
      kind: "other",
      admission: "followed",
      condition: null,
    });
    expect(result.projected.conditional_rules).toEqual([]);
    references(result.source, result.report);
  }
});

it("classifies a zero-offset branch from its actual flag and preserves a physical store/load input chain", async () => {
  const zero = await trace("zero-offset");
  const branch = zero.projected.conditional_rules.find(
    (rule) => rule.branch.address === zero.fixture.addresses.input_branch,
  )!;
  expect(branch.outcome).toBe("branch-not-taken");
  expect(branch.condition).toMatchObject({ flag: "z", value: false });
  expect(
    zero.source.transfers.find((edge) => edge.from === branch.branch.id)
      ?.target_address,
  ).toBe(branch.branch.address + 2);
  const copied = await trace("store-load");
  const condition = copied.projected.conditional_rules.find(
    (rule) => rule.branch.address === copied.fixture.addresses.input_branch,
  )!.condition;
  const input = condition.subjects.find(
    (subject) => subject.kind === "input-read",
  )!;
  expect(input).toMatchObject({
    mask: 1,
    relation: "local-dataflow",
    access_ref: copied.projected.input_candidates[0]!.access_ref,
  });
  expect(
    input.source_refs.some((reference) => reference.includes("/writes/")),
  ).toBe(true);
  expect(
    input.source_refs.filter((reference) => reference.includes("/data_reads/"))
      .length,
  ).toBeGreaterThanOrEqual(2);
});

it("keeps a historical RAM read at its actual producer point after the same RAM cell is overwritten", async () => {
  const { report, source, projected, fixture } =
    await trace("historical-state");
  references(source, report);
  const condition = projected.conditional_rules.find(
    (rule) => rule.branch.address === fixture.addresses.input_branch,
  )!.condition;
  const state = condition.subjects.find(
    (subject) => subject.kind === "state-variable" && subject.address === 0,
  )!;
  expect(state).toMatchObject({ relation: "actual-read", role: "lhs" });
  const read = resolve(report, state.access_ref!);
  expect(read).toMatchObject({ address: 0, value: 2 });
  expect(
    source.nodes.find((node) => node.point.id === state.at_point_id)?.point
      .address,
  ).toBe(0x8020);
  expect(
    source.nodes
      .flatMap((node) => node.accesses)
      .some(
        (access) =>
          access.kind === "write" && access.address === 0 && access.value === 7,
      ),
  ).toBe(true);
  expect(state.at_point_id).not.toBe(
    projected.conditional_rules.find(
      (rule) => rule.branch.address === fixture.addresses.input_branch,
    )!.branch.id,
  );
});

it("retains actual automatic interrupt stack writes as a boundary and stops prior input attribution", async () => {
  const { report, source, projected, fixture } =
    await trace("interrupt-barrier");
  if (
    report.code_trace.status !== "derived" ||
    !("interrupts" in report.code_trace)
  )
    throw new Error("missing actual interrupt trace");
  const entries = report.code_trace.interrupts.entries;
  expect(entries).toHaveLength(1);
  expect(entries[0]!.before_instruction_index).toBeGreaterThan(0);
  references(source, report);
  const boundary = source.nodes.find(
    (node) => node.point.id === "nes-trace:interrupt:0",
  )!;
  expect(boundary.accesses).toHaveLength(3);
  expect(boundary.accesses.every((access) => access.purpose === "stack")).toBe(
    true,
  );
  expect(boundary.accesses.map((access) => access.value)).toEqual(
    entries[0]!.writes.map((write) => write.value),
  );
  expect(
    projected.state_variables.some(
      (variable) => variable.address >= 0x100 && variable.address < 0x200,
    ),
  ).toBe(false);
  const condition = projected.conditional_rules.find(
    (rule) => rule.branch.address === fixture.addresses.input_branch,
  )!.condition;
  expect(
    condition.subjects.filter((subject) => subject.kind === "input-read"),
  ).toEqual([]);
  const interrupted = source.transfers.find(
    (edge) => edge.to === boundary.point.id,
  )!;
  expect(interrupted).toMatchObject({ kind: "other", admission: "followed" });
});

it("exports a masked input-to-state link even when the actual source path has no conditional branch", async () => {
  const { report, source, projected, fixture } = await trace("masked-store");
  if (report.code_trace.status !== "derived")
    throw new Error(report.code_trace.reason);
  const input = report.code_trace.instructions.find(
    (item) => item.address === fixture.addresses.input_read,
  )!;
  const store = report.code_trace.instructions.find(
    (item) => item.address === fixture.addresses.masked_store,
  )!;
  references(source, report);
  expect(projected.conditional_rules).toEqual([]);
  expect(projected.input_state_links).toEqual([
    {
      input_ref: `/code_trace/instructions/${input.index}/data_reads/0`,
      input_point_id: `nes-trace:${input.index}`,
      write_ref: `/code_trace/instructions/${store.index}/writes/0`,
      write_point_id: `nes-trace:${store.index}`,
      space: "nes-ram",
      address: 2,
      relation: "local-masked-copy",
      mask: 1,
      source_refs: expect.arrayContaining([
        `/code_trace/instructions/${input.index}/data_reads/0`,
        `/code_trace/instructions/${store.index}/writes/0`,
      ]),
    },
  ]);
  expect(store.writes[0]).toMatchObject({ address: 0x0802, value: 1 });
});

it("retains only proven input stores across register and physical RAM copies, not clobbers or control boundaries", async () => {
  for (const kind of ["copies", "branch", "call"] as const) {
    const { report, source, projected } = await trace("held-a", {
      body: nesGameplayInputStateProgram(kind),
    });
    references(source, report);
    const links = projected.input_state_links;
    if (kind !== "copies") {
      expect(links, kind).toEqual([]);
      continue;
    }
    expect(
      links.map((link) => [link.address, link.mask, link.relation]),
    ).toEqual([
      [2, null, "local-copy"],
      [3, null, "local-copy"],
      [4, 1, "local-masked-copy"],
      [5, 1, "local-masked-copy"],
      [9, 255, "local-masked-copy"],
    ]);
    expect(projected.conditional_rules).toEqual([]);
    for (const link of links) {
      const input = projected.memory_accesses.find(
        (item) => item.source_ref === link.input_ref,
      )!;
      expect(input.point_id).toBe(link.input_point_id);
      expect(
        projected.input_candidates.some(
          (item) => item.access_ref === link.input_ref,
        ),
      ).toBe(true);
    }
    expect(links[2]!.input_ref).toBe(links[0]!.input_ref);
    expect(links[2]!.source_refs).toContain(links[0]!.write_ref);
    expect(
      links[2]!.source_refs.filter((reference) =>
        reference.includes("/data_reads/"),
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(links.every((link) => ![6, 7, 8, 10].includes(link.address))).toBe(
      true,
    );
  }
  const interrupted = await trace("interrupt-barrier", {
    address: 0x8050,
    body: [0x85, 3, 0x02],
  });
  if (
    interrupted.report.code_trace.status !== "derived" ||
    !("interrupts" in interrupted.report.code_trace)
  )
    throw new Error("Missing actual IRQ entry");
  expect(interrupted.report.code_trace.interrupts.entries).toHaveLength(1);
  expect(
    interrupted.report.code_trace.instructions.find(
      (item) => item.address === 0x8050,
    )!.writes[0],
  ).toMatchObject({ address: 3, value: 1 });
  expect(interrupted.projected.input_state_links).toEqual([]);
  references(interrupted.source, interrupted.report);
});

it("joins the same actual input write and reload condition while a same-value replacement breaks that input chain", async () => {
  for (const kind of [
    "stored-input-condition",
    "stored-input-overwritten",
  ] as const) {
    const result = await trace(kind);
    if (result.report.code_trace.status !== "derived")
      throw new Error(result.report.code_trace.reason);
    const addresses = result.fixture.stored_input_condition!;
    const path = result.report.code_trace;
    const at = (address: number) =>
      path.instructions.find((item) => item.address === address)!;
    const link = result.projected.input_state_links[0]!;
    const read_ref = `/code_trace/instructions/${at(addresses.reload).index}/data_reads/0`;
    const flow = result.projected.memory_flows.find(
      (item) => item.read_ref === read_ref,
    )!;
    expect(result.projected.input_state_links).toHaveLength(1);
    expect(link).toMatchObject({
      address: 2,
      mask: 1,
      relation: "local-masked-copy",
    });
    expect(flow).toMatchObject({
      address: 2,
      read_point_id: `nes-trace:${at(addresses.reload).index}`,
    });
    const rule = result.projected.conditional_rules.find(
      (item) => item.branch.address === addresses.branch,
    )!;
    expect(rule.condition.predicate).toEqual({
      kind: "comparison",
      width_bits: 8,
      operator: "eq",
      operand: { origin: "immediate", known_mask: 255, value: 1 },
    });
    expect(rule.condition.subjects).toContainEqual(
      expect.objectContaining({
        kind: "state-variable",
        space: "nes-ram",
        address: 2,
        access_ref: read_ref,
        at_point_id: flow.read_point_id,
        relation: "actual-read",
        mask: null,
      }),
    );
    expect(rule.effects).toContainEqual(
      expect.objectContaining({
        operation: "store",
        point: expect.objectContaining({ address: addresses.outcome_write }),
        writes: [expect.objectContaining({ address: 3, value: 1 })],
      }),
    );
    if (kind === "stored-input-condition") {
      expect(flow.write_ref).toBe(link.write_ref);
      expect(rule.condition.subjects).toContainEqual(
        expect.objectContaining({
          kind: "input-read",
          access_ref: link.input_ref,
          at_point_id: link.input_point_id,
        }),
      );
    } else {
      expect(flow.write_ref).not.toBe(link.write_ref);
      expect(at(addresses.input_store).writes[0]!.value).toBe(1);
      expect(at(addresses.overwrite!).writes[0]).toMatchObject({
        address: 0x1002,
        value: 1,
      });
      expect(flow.write_ref).toBe(
        `/code_trace/instructions/${at(addresses.overwrite!).index}/writes/0`,
      );
      expect(
        rule.condition.subjects.filter((item) => item.kind === "input-read"),
      ).toEqual([]);
    }
    references(result.source, result.report);
  }
});

it("keeps the input identity separate from the current RAM-read coordinate through masks, copies and later writes", async () => {
  const models = [
    {
      name: "RAM mask then register copy",
      body: [
        0xad, 0x16, 0x40, 0x29, 3, 0x8d, 2, 8, 0xa5, 2, 0x29, 1, 0xaa, 0xa9, 7,
        0xe0, 1, 0xd0, 4, 0xa9, 1, 0x85, 3, 0x60,
      ],
      branch: 0x8031,
      read: 0x8028,
      cell: 2,
      mask: 1,
      input: true,
    },
    {
      name: "held read after cell overwrite",
      body: [
        0xad, 0x16, 0x40, 0x29, 1, 0x8d, 2, 8, 0xa5, 2, 0xa2, 0, 0x86, 2, 0xc9,
        1, 0xd0, 4, 0xa9, 1, 0x85, 3, 0x60,
      ],
      branch: 0x8030,
      read: 0x8028,
      cell: 2,
      mask: null,
      input: true,
    },
    {
      name: "next actual RAM reload replaces the coordinate",
      body: [
        0xad, 0x16, 0x40, 0x29, 1, 0x8d, 2, 8, 0xa5, 2, 0x85, 3, 0xa5, 3, 0xc9,
        1, 0xd0, 4, 0xa9, 1, 0x85, 4, 0x60,
      ],
      branch: 0x8030,
      read: 0x802c,
      cell: 3,
      mask: null,
      input: true,
    },
    {
      name: "RAM sign bit does not depend on the old D0-only input",
      body: [
        0xad, 0x16, 0x40, 0x29, 1, 0x8d, 2, 8, 0xa5, 2, 0x30, 4, 0xa9, 1, 0x85,
        3, 0x60,
      ],
      branch: 0x802a,
      read: 0x8028,
      cell: 2,
      mask: 128,
      input: false,
    },
    {
      name: "masking to RAM bit7 retires input D0 but retains the RAM read",
      body: [
        0xad, 0x16, 0x40, 0x29, 1, 0x8d, 2, 8, 0xa5, 2, 0x29, 0x80, 0xf0, 4,
        0xa9, 1, 0x85, 3, 0x60,
      ],
      branch: 0x802c,
      read: 0x8028,
      cell: 2,
      mask: 128,
      input: false,
    },
  ];
  for (const model of models) {
    const result = await trace("held-a", { body: model.body });
    if (result.report.code_trace.status !== "derived")
      throw new Error(result.report.code_trace.reason);
    const path = result.report.code_trace;
    const read = path.instructions.find((item) => item.address === model.read)!;
    const rule = result.projected.conditional_rules.find(
      (item) => item.branch.address === model.branch,
    )!;
    const state = rule.condition.subjects.filter(
      (item) => item.kind === "state-variable",
    );
    expect(state, model.name).toHaveLength(1);
    expect(state[0], model.name).toMatchObject({
      address: model.cell,
      mask: model.mask,
      access_ref: `/code_trace/instructions/${read.index}/data_reads/0`,
      at_point_id: `nes-trace:${read.index}`,
      relation: "actual-read",
    });
    expect(
      rule.condition.subjects.some((item) => item.kind === "input-read"),
      model.name,
    ).toBe(model.input);
    if (model.name === "held read after cell overwrite") {
      const overwrite = path.instructions.find(
        (item) => item.address === 0x802c,
      )!;
      expect(overwrite.writes[0]).toMatchObject({ address: 2, value: 0 });
      expect(read.data_reads[0]!.value).toBe(1);
    }
    if (!model.input) {
      const link = result.projected.input_state_links[0]!;
      const flow = result.projected.memory_flows.find(
        (item) => item.read_ref === state[0]!.access_ref,
      )!;
      expect(link.mask).toBe(1);
      expect(flow.write_ref).toBe(link.write_ref);
      expect((link.mask ?? 255) & (state[0]!.mask ?? 255)).toBe(0);
    }
    references(result.source, result.report);
  }
});
