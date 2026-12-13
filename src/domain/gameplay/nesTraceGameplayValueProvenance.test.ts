import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import {
  nesPpuFixture,
  nesPpuFixtureOam,
  nesPpuFixtureState,
} from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { cartridgeGameplayReportSchema } from "./cartridgeGameplay.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueByte,
  type GameplayValueNode,
} from "./gameplayValueProvenance.js";

async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-register-value-source.nes",
    derived = await deriveNesFixtureTrace(
      rom.bytes,
      rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
      {
        path,
        initial: { mapper: 0 },
        cpu: { sp: 255, d: false },
        max_instructions: 128,
        ...extra,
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
        "Literal CPU evidence; no physical play or variable meaning observed.",
      ],
    }),
    original = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw),
    packet = gameplayValueProvenanceSchema.parse(source.value_provenance);
  expect(JSON.stringify(raw)).toBe(original);
  expect(packet.qualification).toBe("conditional-trace-register-value");
  const nodes = new Map(packet.nodes.map((node) => [node.id, node]));
  for (const node of packet.nodes) {
    for (const reference of node.source_refs) resolve(raw, reference);
    for (const input of gameplayValueNodeInputs(node))
      expect(nodes.has(input.node_id)).toBe(true);
  }
  for (const store of packet.stores)
    for (const reference of store.source_refs) resolve(raw, reference);
  return { ...derived, raw, source, packet, nodes, entry: rom.entry };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;
function resolve(raw: unknown, reference: string): unknown {
  return reference
    .slice(1)
    .split("/")
    .reduce<unknown>((parent, token) => {
      if (parent === null || typeof parent !== "object")
        throw new Error(`Invalid original value proof ${reference}`);
      const value = Reflect.get(
        parent,
        token.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      expect(value, reference).not.toBeUndefined();
      return value;
    }, raw);
}
function stored(
  sample: Scenario,
  ordinal = sample.trace.instructions.findLast((instruction) =>
    ["STA", "STX", "STY"].includes(instruction.mnemonic),
  )!.index,
) {
  const store = sample.packet.stores.find(
    (store) => store.point_id === `nes-trace:${ordinal}`,
  );
  expect(store).toBeDefined();
  if (store === undefined || "source_kind" in store)
    throw new Error("Missing original NES register store");
  expect(store!.writes).toHaveLength(1);
  return store;
}
function ancestry(
  sample: Scenario,
  root: GameplayValueByte,
): GameplayValueNode[] {
  const result: GameplayValueNode[] = [],
    pending = [root],
    seen = new Set<string>();
  while (pending.length > 0) {
    const value = pending.pop()!,
      node = sample.nodes.get(value.node_id)!;
    expect(node).toBeDefined();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    result.push(node);
    for (const input of gameplayValueNodeInputs(node)) pending.push(input);
  }
  return result;
}
function operation(sample: Scenario) {
  const nodes = ancestry(sample, stored(sample).writes[0]!.source).filter(
    (node) => node.kind === "arithmetic",
  );
  expect(nodes).toHaveLength(1);
  const node = nodes[0]!;
  if (node.kind !== "arithmetic")
    throw new Error("Missing real arithmetic operation");
  return node;
}

it.each([
  { operator: "ADC", flag: 0x18, opcode: 0x69, result: 3, carry: false },
  { operator: "SBC", flag: 0x38, opcode: 0xe9, result: 1, carry: true },
] as const)(
  "retains the actual load, $operator operation, original carry-in and exact store without relabeling a store as RMW",
  async ({ operator, flag, opcode, result, carry }) => {
    const sample = await scenario([
        0xa9,
        2,
        0x85,
        0,
        0xa5,
        0,
        flag,
        opcode,
        1,
        0x85,
        0,
      ]),
      node = operation(sample),
      read = sample.trace.instructions[2]!,
      arithmetic = sample.trace.instructions[4]!,
      store = stored(sample);
    expect(node).toMatchObject({
      operator,
      width_bits: 8,
      before: [{ value: 2, bits: null }],
      operand: [{ value: 1, bits: null }],
      result: [{ value: result, bits: null }],
      carry_in: carry,
      decimal_mode: false,
      model: "nes-2a03",
    });
    expect(node.source_refs).toContain("/code_trace/instructions/3/cpu_after");
    expect(node.source_refs).toContain(
      `/code_trace/instructions/${arithmetic.index}/cpu_after`,
    );
    expect(ancestry(sample, node.left[0]!)).toContainEqual(
      expect.objectContaining({
        kind: "read",
        read_ref: `/code_trace/instructions/${read.index}/data_reads/0`,
      }),
    );
    expect(
      ancestry(sample, node.left[0]!).some(
        (node) => node.point_id === "nes-trace:1",
      ),
    ).toBe(false);
    expect(store.writes[0]!.write_ref).toBe(
      "/code_trace/instructions/5/writes/0",
    );
    expect(
      sample.source.state_change_facts!.find(
        (fact) => fact.point_id === store.point_id,
      ),
    ).toMatchObject({
      operand_reads: null,
      writes: [{ phase: "store", certainty: "definite", byte_position: 0 }],
    });
    expect(sample.source.input_state_links).toEqual([]);
    expect(sample.source.input_bit_links).toEqual([]);
  },
);

it("retains both ordered actual RAM operands when arithmetic writes a different cell", async () => {
  const sample = await scenario([
      0xa9, 2, 0x85, 0, 0xa9, 1, 0x85, 1, 0xa5, 0, 0x18, 0x65, 1, 0x85, 2,
    ]),
    node = operation(sample);
  expect(node.before).toEqual([{ value: 2, bits: null }]);
  expect(node.operand).toEqual([{ value: 1, bits: null }]);
  expect(node.result).toEqual([{ value: 3, bits: null }]);
  expect(
    ancestry(sample, node.left[0]!)
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref),
  ).toEqual(["/code_trace/instructions/4/data_reads/0"]);
  expect(
    ancestry(sample, node.right[0]!)
      .filter((node) => node.kind === "read")
      .map((node) => node.read_ref),
  ).toEqual(["/code_trace/instructions/6/data_reads/0"]);
  expect(sample.trace.instructions[7]!.writes[0]).toMatchObject({
    address: 2,
    value: 3,
  });
});

it("keeps unknown carry and the raw partial result instead of using ADC's after-carry or inventing an initial CPU snapshot", async () => {
  const sample = await scenario([0xa9, 2, 0x85, 0, 0xa5, 0, 0x69, 1, 0x85, 0]),
    node = operation(sample);
  expect(sample.trace.instructions[3]!.cpu_after.c).toBe(false);
  expect(node.carry_in).toBeNull();
  expect(node.result).toEqual([
    { value: null, bits: { known_mask: 0xf8, value: 0 } },
  ]);
  expect(sample.trace.instructions[4]!.writes[0]).toMatchObject({
    value: null,
    known_bits: { mask: 0xf8, value: 0 },
  });
  const first = await scenario([0x69, 1, 0x85, 0], {
      cpu: { a: 2, c: false, d: false },
    }),
    initial = operation(first);
  expect(initial.before).toEqual([{ value: null, bits: null }]);
  expect(initial.carry_in).toBeNull();
  expect(initial.decimal_mode).toBeNull();
  expect(initial.result).toEqual([{ value: 3, bits: null }]);
});

it("uses the preceding SEC carry and retains the actual 2A03 binary result even with D set", async () => {
  const sample = await scenario([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0x38, 0x69, 1, 0x85, 0,
    ]),
    node = operation(sample);
  expect(node.carry_in).toBe(true);
  expect(sample.trace.instructions[4]!.cpu_after.c).toBe(false);
  expect(node.result).toEqual([{ value: 4, bits: null }]);
  const decimal = await scenario([
      0xa9, 9, 0x85, 0, 0xa5, 0, 0x18, 0xf8, 0x69, 1, 0x85, 0,
    ]),
    binary = operation(decimal);
  expect(binary).toMatchObject({
    model: "nes-2a03",
    decimal_mode: true,
    result: [{ value: 0x0a, bits: null }],
  });
});

it("retires an old arithmetic dependency when the accumulator is replaced by the same numeric immediate", async () => {
  const sample = await scenario([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0x18, 0x69, 1, 0xa9, 3, 0x85, 0,
    ]),
    nodes = ancestry(sample, stored(sample).writes[0]!.source);
  expect(sample.trace.instructions[4]!.cpu_after.a).toBe(3);
  expect(sample.trace.instructions[5]!.cpu_after.a).toBe(3);
  expect(nodes.filter((node) => node.kind === "constant")).toMatchObject([
    { point_id: "nes-trace:5", value: 3 },
  ]);
  expect(
    nodes.some((node) => node.kind === "read" || node.kind === "arithmetic"),
  ).toBe(false);
  expect(sample.packet.nodes.some((node) => node.kind === "arithmetic")).toBe(
    false,
  );
});

it("keeps the already loaded historical read when a fresh same-value memory write occurs before arithmetic stores elsewhere", async () => {
  const sample = await scenario([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0xa2, 2, 0x86, 0, 0x18, 0x69, 1, 0x85, 1,
    ]),
    node = operation(sample),
    left = ancestry(sample, node.left[0]!);
  expect(
    sample.trace.instructions[2]!.data_reads[0]!.ram_origins,
  ).toContainEqual(
    expect.objectContaining({ instruction_index: 1, write_index: 0 }),
  );
  expect(sample.trace.instructions[4]!.writes[0]).toMatchObject({
    address: 0,
    value: 2,
  });
  expect(left.filter((node) => node.kind === "read")).toMatchObject([
    { read_ref: "/code_trace/instructions/2/data_reads/0" },
  ]);
  expect(
    left.some(
      (node) => node.kind === "constant" && node.point_id === "nes-trace:3",
    ),
  ).toBe(false);
  expect(left.flatMap((node) => node.source_refs)).toContain(
    "/code_trace/instructions/4",
  );
  expect(sample.trace.instructions[7]!.writes[0]).toMatchObject({
    address: 1,
    value: 3,
  });
});

it("shares original logical-operation prefixes across register copies and independent stores while preserving existing input-bit meaning", async () => {
  const sample = await scenario(
      [
        0xad, 0x16, 0x40, 0x29, 0xff, 0x09, 0, 0x49, 0, 0xaa, 0x86, 0, 0x8a,
        0x85, 1,
      ],
      {
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [1, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
      },
    ),
    first = stored(sample, 5),
    second = stored(sample, 7),
    firstNodes = ancestry(sample, first.writes[0]!.source),
    secondNodes = ancestry(sample, second.writes[0]!.source);
  expect(
    firstNodes
      .filter((node) => node.kind === "logical")
      .map((node) => node.operator),
  ).toEqual(["EOR", "ORA", "AND"]);
  expect(
    secondNodes
      .filter((node) => node.kind === "logical")
      .map((node) => node.id),
  ).toEqual(
    firstNodes.filter((node) => node.kind === "logical").map((node) => node.id),
  );
  expect(
    sample.packet.nodes.filter((node) => node.kind === "read"),
  ).toHaveLength(1);
  expect(first.register).toBe("x");
  expect(second.register).toBe("a");
  expect(firstNodes.flatMap((node) => node.source_refs)).toContain(
    "/code_trace/instructions/4",
  );
  expect(secondNodes.flatMap((node) => node.source_refs)).toContain(
    "/code_trace/instructions/6",
  );
  expect(sample.source.input_pair_links).toEqual([]);
});

it("qualifies a retained branch step with its caller assumption but stops the new value relation at an actual call boundary", async () => {
  const sample = await scenario(
      [0xad, 0x16, 0x40, 0x29, 1, 0xf0, 1, 0xea, 0x18, 0x69, 1, 0x85, 0],
      {
        branch_choices: [{ address: 0xc105, taken: false }],
        initial_controllers: {
          model: "standard-controllers",
          strobe: true,
          buttons: [null, null],
          dma_reads: "absent",
          oam_dma_pending: { status: "none" },
        },
      },
    ),
    nodes = ancestry(sample, stored(sample).writes[0]!.source);
  expect(sample.trace.instructions[2]!.branch_assumption).toMatchObject({
    taken: false,
  });
  expect(nodes.flatMap((node) => node.source_refs)).toContain(
    "/code_trace/instructions/2/branch_assumption",
  );
  expect(
    nodes.some(
      (node) =>
        node.kind === "read" &&
        node.read_ref === "/code_trace/instructions/0/data_reads/0",
    ),
  ).toBe(true);
  const called = await scenario([
      0xa9, 2, 0x20, 0x09, 0xc1, 0x85, 0, 2, 0xea, 0x60,
    ]),
    stopped = ancestry(called, stored(called).writes[0]!.source);
  expect(
    called.trace.instructions.some(
      (instruction) => instruction.mnemonic === "RTS",
    ),
  ).toBe(true);
  expect(stopped.some((node) => node.kind === "constant")).toBe(false);
  expect(stopped).toContainEqual(
    expect.objectContaining({
      kind: "unknown",
      value: { value: 2, bits: null },
    }),
  );
});

it("cuts register-value history before a real semantic OAM prelude without assigning DMA reads as arithmetic inputs", async () => {
  const sample = await scenario(
      [0xa9, 2, 0x85, 0, 0xa5, 0, 0x8d, 0x14, 0x40, 0x18, 0x69, 1, 0x85, 1],
      { initial_ppu: nesPpuFixtureState({ oam: nesPpuFixtureOam() }) },
    ),
    node = operation(sample),
    phase = sample.trace.instructions.find(
      (instruction) => "oam_dma_reads" in instruction,
    )!;
  expect(phase).toBeDefined();
  expect("cpu_dma" in sample.trace).toBe(false);
  expect(
    ancestry(sample, node.left[0]!).some((node) => node.kind === "read"),
  ).toBe(false);
  expect(node.result).toEqual([{ value: 3, bits: null }]);
  expect(
    sample.packet.nodes.some(
      (node) => node.kind === "read" && node.read_ref.includes("oam_dma_reads"),
    ),
  ).toBe(false);
});

it("does not lend generic arithmetic identity to the existing Boolean owner through a copied unknown result", async () => {
  const sample = await scenario(
    [
      0x18, 0xad, 0x16, 0x40, 0x69, 1, 0x85, 0, 0x45, 0, 0x0d, 0x17, 0x40, 0x85,
      1,
    ],
    {
      initial_controllers: {
        model: "standard-controllers",
        strobe: true,
        buttons: [null, null],
        dma_reads: "absent",
        oam_dma_pending: { status: "none" },
      },
    },
  );
  expect(sample.packet.nodes.some((node) => node.kind === "arithmetic")).toBe(
    true,
  );
  expect(
    ancestry(sample, stored(sample).writes[0]!.source)
      .filter((node) => node.kind === "logical" || node.kind === "arithmetic")
      .map((node) => node.operator),
  ).toEqual(["ORA", "EOR", "ADC"]);
  expect(sample.source.input_state_links).toEqual([]);
  expect(sample.source.input_bit_links).toEqual([]);
  expect(sample.source.input_pair_links).toEqual([]);
});

it("keeps a schema-valid truncated-immediate boundary unknown without emitting a NaN value or inventing its missing byte", async () => {
  const sample = await scenario([
      0xa9, 2, 0x85, 0, 0xa5, 0, 0x18, 0x69, 1, 0x85, 0,
    ]),
    boundary = structuredClone(sample.raw);
  if (boundary.code_trace.status !== "derived")
    throw new Error("Missing original boundary source");
  boundary.code_trace.instructions[4]!.bytes_hex = "69";
  boundary.limitations.push(
    "Schema-boundary mutation with a missing immediate byte; this is not another native CPU derivation.",
  );
  const source = adaptNesTraceGameplaySource(
      nesCodeTraceReportSchema.parse(boundary),
    ),
    packet = gameplayValueProvenanceSchema.parse(source.value_provenance),
    final = packet.stores.find((store) => store.point_id === "nes-trace:5")!;
  expect(
    packet.nodes.find((node) => node.id === final.writes[0]!.source.node_id),
  ).toMatchObject({ kind: "unknown", value: { value: 3, bits: null } });
  expect(packet.nodes.some((node) => node.kind === "arithmetic")).toBe(false);
  expect(JSON.stringify(packet)).not.toContain("NaN");
});

it("uses the actual data operand of an indirect load without treating its pointer reads as register-value leaves", async () => {
  const sample = await scenario([
      0xa9, 0, 0x85, 0x20, 0xa9, 1, 0x85, 0x21, 0xa9, 2, 0x8d, 0, 1, 0xa0, 0,
      0xb1, 0x20, 0x18, 0x69, 1, 0x85, 0,
    ]),
    node = operation(sample),
    load = sample.trace.instructions.find(
      (instruction) => instruction.addressing_mode === "izy",
    )!;
  expect(load.data_reads.map((read) => read.address)).toEqual([
    0x20, 0x21, 0x100,
  ]);
  expect(
    ancestry(sample, node.left[0]!).filter((node) => node.kind === "read"),
  ).toMatchObject([
    { read_ref: `/code_trace/instructions/${load.index}/data_reads/2` },
  ]);
  expect(node.result).toEqual([{ value: 3, bits: null }]);
});

it("anchors an unsupported previous register operation as an unknown source at its actual arithmetic consumption point", async () => {
  const sample = await scenario([0xa9, 4, 0x4b, 7, 0x69, 1, 0x85, 0]),
    node = operation(sample),
    left = ancestry(sample, node.left[0]!);
  expect(sample.trace.instructions[1]!.cpu_after.a).toBe(2);
  expect(left).toMatchObject([
    {
      kind: "unknown",
      point_id: "nes-trace:2",
      value: { value: 2, bits: null },
    },
  ]);
  expect(left[0]!.source_refs).toEqual(
    expect.arrayContaining([
      "/code_trace/instructions/2",
      "/code_trace/instructions/1/cpu_after",
    ]),
  );
  const report = cartridgeGameplayReportSchema.parse(
    projectCartridgeGameplay(sample.source, `ev_${"c".repeat(64)}`),
  );
  expect(report.value_provenance).toEqual(sample.packet);
  expect(node.result).toEqual([{ value: 3, bits: null }]);
});
