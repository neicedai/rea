import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplaySource } from "./cartridgeGameplay.js";
import { gameplayValueNodeInputs } from "./gameplayValueProvenance.js";

const ref = (index: number) => `/code_trace/instructions/${index}`;
const corridors = [
  { name: "NOP", bytes: [0xea] },
  { name: "AND", bytes: [0x29, 1] },
  { name: "TAX/TXA", bytes: [0xaa, 0x8a] },
] as const;
function resolve(raw: unknown, pointer: string): unknown {
  let value = raw;
  for (const token of pointer.slice(1).split("/")) {
    expect(value !== null && typeof value === "object", pointer).toBe(true);
    expect(Object.hasOwn(value as object, token), pointer).toBe(true);
    value = Reflect.get(value as object, token);
  }
  return value;
}
function assertNumericBitRoot(
  source: GameplaySource,
  query: {
    bit: number;
    branch: number;
    oldRead: string | null;
    freshRead: string | null;
    fresh: boolean;
  },
) {
  const values = source.value_provenance!,
    test = values.memory_tests!.find(
      (test) => test.point_id === `nes-trace:${query.bit}`,
    )!;
  expect(test).toMatchObject({
    operator: "BIT",
    width_bits: 8,
    operand_reads: [
      { read_ref: `${ref(query.bit)}/data_reads/0`, byte_position: 0 },
    ],
  });
  expect(values.conditions).toMatchObject([
    {
      point_id: `nes-trace:${query.branch}`,
      flag: "z",
      memory_test_id: test.id,
    },
  ]);
  const operand = values.memory_register_operands!.find(
      (operand) => operand.point_id === test.point_id,
    )!,
    pending = [...operand.sources],
    nodes = new Map(values.nodes.map((node) => [node.id, node])),
    seen = new Set<string>(),
    reads: string[] = [];
  let unknown = false;
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current.node_id)) continue;
    seen.add(current.node_id);
    const node = nodes.get(current.node_id)!;
    expect(node).toBeDefined();
    if (node.kind === "read") reads.push(node.read_ref);
    if (node.kind === "unknown") unknown = true;
    pending.push(...gameplayValueNodeInputs(node));
  }
  if (query.oldRead !== null) expect(reads).not.toContain(query.oldRead);
  if (query.freshRead !== null) expect(reads).toContain(query.freshRead);
  if (!query.fresh) expect(unknown).toBe(true);
}
async function scenario(options: {
  corridor: readonly number[];
  branch?: number;
  fresh?: "input" | "constant";
  initial?: "input" | "constant";
}) {
  const program = [
      0xa2,
      0,
      ...(options.initial === "constant"
        ? [0xa9, 1]
        : [0xad, 0x16, 0x40, 0x29, 1]),
    ],
    phaseOffset = program.length;
  // STX starts real page-zero OAM DMA while retaining the original A value.
  program.push(0x8e, 0x14, 0x40, ...options.corridor);
  const freshOffset = program.length;
  if (options.fresh === "input") program.push(0xad, 0x16, 0x40, 0x29, 1);
  else if (options.fresh === "constant") program.push(0xa9, 1);
  // The older Boolean source is deliberately still written after the phase.
  const storeOffset = program.length;
  program.push(0x85, 4);
  const bitOffset = program.length;
  program.push(0x24, 3);
  const branchOffset = program.length;
  program.push(options.branch ?? 0xd0, 1, 2, 2);
  const rom = nesPpuFixture(program),
    path = "/synthetic/nes-bit-zero-phases.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, c: false, d: false },
        max_instructions: 64,
        initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }),
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [1, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
        branch_choices: [{ address: rom.entry + branchOffset, taken: true }],
      },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored native OAM phase; no physical play or verified game meaning.",
      ],
    }),
    snapshot = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    report = projectCartridgeGameplay(source, `ev_${"e".repeat(64)}`),
    at = (offset: number) => {
      const instruction = derived.trace.instructions.find(
        (instruction) => instruction.address === rom.entry + offset,
      );
      if (instruction === undefined)
        throw new Error(`Missing original offset ${offset}`);
      return instruction;
    },
    trigger = at(phaseOffset),
    phase = derived.trace.instructions.find(
      (instruction) => "oam_dma_reads" in instruction,
    ),
    bit = at(bitOffset),
    store = at(storeOffset),
    branch = at(branchOffset),
    firstInput = derived.trace.instructions.find(
      (instruction) =>
        instruction.mnemonic === "LDA" &&
        instruction.data_reads[0]?.address === 0x4016,
    ),
    transfer = source.transfers.find(
      (transfer) =>
        transfer.from === `nes-trace:${branch.index}` &&
        transfer.admission === "followed",
    );
  expect(trigger.mnemonic).toBe("STX");
  expect(trigger.writes).toMatchObject([{ address: 0x4014, value: 0 }]);
  expect(phase).toBeDefined();
  if (phase === undefined || !("oam_dma_reads" in phase))
    throw new Error("Missing original OAM phase");
  expect(phase.index).toBe(trigger.index + 1);
  expect(phase.address).toBe(trigger.next_address);
  expect(phase.oam_dma_reads).toHaveLength(256);
  expect(trigger.cpu_after.a).toBe(1);
  expect(bit.cpu_after.a).toBe(options.corridor[0] === 0x0a ? 2 : 1);
  expect(transfer?.condition).not.toBeNull();
  if (transfer?.condition == null)
    throw new Error("Missing original followed condition");
  const condition = transfer.condition;
  for (const pointer of [
    ...condition.producer_refs,
    ...condition.predicate_refs,
    ...condition.subjects.flatMap((subject) => subject.source_refs),
  ])
    expect(resolve(raw, pointer), pointer).not.toBeUndefined();
  expect(JSON.stringify(raw)).toBe(snapshot);
  expect(JSON.stringify(source)).not.toContain("local_continuity");
  expect(
    report.state_changes.some(
      (effect) => effect.point.id === `nes-trace:${bit.index}`,
    ),
  ).toBe(false);
  if (condition.flag === "z")
    assertNumericBitRoot(source, {
      bit: bit.index,
      branch: branch.index,
      oldRead:
        firstInput === undefined
          ? null
          : `${ref(firstInput.index)}/data_reads/0`,
      freshRead:
        options.fresh === "input"
          ? `${ref(at(freshOffset).index)}/data_reads/0`
          : null,
      fresh: options.fresh !== undefined,
    });
  else expect(source.value_provenance?.conditions ?? []).toEqual([]);
  return {
    ...derived,
    raw,
    source,
    report,
    condition,
    phase,
    bit,
    store,
    branch,
    firstInput,
    fresh: options.fresh === undefined ? null : at(freshOffset),
  };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function originalZero(sample: Sample) {
  expect(sample.bit.data_reads[0]!.value).toBeNull();
  expect(sample.bit.cpu_after.z).toBeNull();
  expect(sample.condition).toMatchObject({
    flag: "z",
    outcome_basis: "caller-branch-choice",
  });
  expect(sample.condition.producer_refs).toEqual([ref(sample.bit.index)]);
  expect(sample.condition.predicate_refs).toEqual(
    expect.arrayContaining([
      `${ref(sample.bit.index)}/cpu_after/z`,
      `${ref(sample.bit.index)}/data_reads/0`,
      `${ref(sample.branch.index)}/branch_assumption`,
    ]),
  );
  expect(
    resolve(sample.raw, `${ref(sample.bit.index)}/cpu_after/z`),
  ).toBeNull();
}
function legacyCopy(sample: Sample) {
  expect(sample.firstInput).toBeDefined();
  expect(sample.source.input_state_links).toContainEqual(
    expect.objectContaining({
      input_ref: `${ref(sample.firstInput!.index)}/data_reads/0`,
      input_point_id: `nes-trace:${sample.firstInput!.index}`,
      write_ref: `${ref(sample.store.index)}/writes/0`,
      write_point_id: `nes-trace:${sample.store.index}`,
      address: 4,
      relation: "local-masked-copy",
      mask: 1,
    }),
  );
}

it.each(
  corridors.flatMap((corridor) => [
    { ...corridor, branch: 0xf0, equals_zero: true },
    { ...corridor, branch: 0xd0, equals_zero: false },
  ]),
)(
  "does not revive pre-DMA A through $name when the selected Z outcome is $equals_zero",
  async ({ bytes, branch, equals_zero }) => {
    const sample = await scenario({ corridor: bytes, branch });
    originalZero(sample);
    legacyCopy(sample);
    expect(sample.condition.value).toBe(equals_zero);
    expect(sample.condition.predicate).toEqual({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "retained-expression",
      mask: null,
      equals_zero,
    });
    expect(
      sample.condition.subjects.some((subject) => subject.role === "bit-input"),
    ).toBe(false);
    expect(sample.condition.subjects).toMatchObject([
      {
        kind: "state-variable",
        role: "bit-operand",
        relation: "actual-read",
        address: 3,
        access_ref: `${ref(sample.bit.index)}/data_reads/0`,
        mask: null,
      },
    ]);
    const input = `${ref(sample.firstInput!.index)}/data_reads/0`;
    expect(sample.condition.predicate_refs).not.toContain(input);
    expect(
      sample.condition.subjects.flatMap((subject) => subject.source_refs),
    ).not.toContain(input);
    expect(
      sample.source.value_provenance?.nodes.some(
        (node) => node.kind === "read" && node.read_ref === input,
      ) ?? false,
    ).toBe(false);
  },
);

it.each(corridors)(
  "does not revive a pre-DMA structural A constant through $name",
  async ({ bytes }) => {
    const sample = await scenario({ initial: "constant", corridor: bytes });
    originalZero(sample);
    expect(sample.condition.predicate).toMatchObject({
      expression: "retained-expression",
      mask: null,
    });
    expect(
      sample.condition.subjects.some((subject) => subject.role === "bit-input"),
    ).toBe(false);
    expect(sample.condition.subjects).toMatchObject([
      { role: "bit-operand", mask: null },
    ]);
  },
);

it("admits a fresh post-DMA input read with its own identity", async () => {
  const sample = await scenario({ corridor: [0xea], fresh: "input" });
  originalZero(sample);
  expect(sample.condition.predicate).toMatchObject({
    expression: "retained-expression",
    mask: null,
  });
  expect(sample.condition.subjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "input-read",
        role: "bit-input",
        access_ref: `${ref(sample.fresh!.index)}/data_reads/0`,
        at_point_id: `nes-trace:${sample.fresh!.index}`,
        mask: 1,
      }),
      expect.objectContaining({
        kind: "state-variable",
        role: "bit-operand",
        address: 3,
        access_ref: `${ref(sample.bit.index)}/data_reads/0`,
        mask: 1,
      }),
    ]),
  );
  expect(
    sample.condition.subjects
      .filter((subject) => subject.kind === "input-read")
      .every(
        (subject) =>
          subject.access_ref !==
          `${ref(sample.firstInput!.index)}/data_reads/0`,
      ),
  ).toBe(true);
});

it("admits a fresh post-DMA literal A mask without borrowing an earlier source", async () => {
  const sample = await scenario({ corridor: [0xea], fresh: "constant" });
  originalZero(sample);
  expect(sample.condition.predicate).toMatchObject({
    expression: "masked-operand",
    mask: 1,
  });
  expect(sample.condition.subjects).toMatchObject([
    { kind: "state-variable", role: "bit-operand", address: 3, mask: 1 },
  ]);
  expect(sample.condition.subjects).toHaveLength(1);
  expect(sample.condition.predicate_refs).toContain(ref(sample.fresh!.index));
  expect(sample.condition.predicate_refs).not.toContain(
    `${ref(sample.firstInput!.index)}/data_reads/0`,
  );
});

it("preserves the original Boolean shifted-bit channel across DMA while the new A identity stays cut", async () => {
  const sample = await scenario({ corridor: [0x0a] });
  originalZero(sample);
  expect(
    sample.condition.subjects.some((subject) => subject.role === "bit-input"),
  ).toBe(false);
  expect(sample.condition.predicate).toMatchObject({
    expression: "retained-expression",
    mask: null,
  });
  expect(sample.source.input_bit_links).toContainEqual(
    expect.objectContaining({
      input_ref: `${ref(sample.firstInput!.index)}/data_reads/0`,
      input_point_id: `nes-trace:${sample.firstInput!.index}`,
      write_ref: `${ref(sample.store.index)}/writes/0`,
      write_point_id: `nes-trace:${sample.store.index}`,
      source_bit: 0,
      target_bit: 1,
      relation: "conditional-trace-bit-copy",
    }),
  );
});

it.each([
  { branch: 0x10, flag: "n", bit_index: 7, mask: 128 },
  { branch: 0x50, flag: "v", bit_index: 6, mask: 64 },
] as const)(
  "keeps a new post-DMA BIT $flag owner independent of missing A history",
  async ({ branch, flag, bit_index, mask }) => {
    const sample = await scenario({ corridor: [0xea], branch });
    expect(sample.bit.cpu_after[flag]).toBeNull();
    expect(sample.condition).toMatchObject({
      flag,
      value: false,
      outcome_basis: "caller-branch-choice",
      predicate: {
        kind: "bit-test",
        expression: "operand",
        width_bits: 8,
        bit_index,
        is_set: false,
      },
    });
    expect(sample.condition.producer_refs).toEqual([ref(sample.bit.index)]);
    expect(sample.condition.predicate_refs).toContain(
      `${ref(sample.bit.index)}/cpu_after/${flag}`,
    );
    expect(sample.condition.subjects).toMatchObject([
      { role: "bit-operand", relation: "actual-read", address: 3, mask },
    ]);
    expect(sample.condition.subjects).toHaveLength(1);
    legacyCopy(sample);
  },
);
