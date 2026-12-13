import { expect, it } from "vitest";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import type {
  GameplayConditionSubject,
  GameplaySource,
} from "./cartridgeGameplay.js";

const tests = (source: GameplaySource) =>
  source.transfers.filter((edge) => edge.kind === "branch-taken");
const inputs = (subjects: readonly GameplayConditionSubject[]) =>
  subjects.filter((subject) => subject.kind === "input-read");
it("distinguishes the actual CMP RHS read from an LHS RAM equivalence without inventing an LHS read", async () => {
  const { report } = await snesGameplayFixture("subject-operands"),
    source = adaptSnesGameplaySource(report),
    condition = tests(source)[0]!.condition!;
  expect(condition.subjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "state-variable",
        address: 0x900,
        role: "lhs",
        relation: "value-equivalent",
        access_ref: null,
      }),
      expect.objectContaining({
        kind: "state-variable",
        address: 0x901,
        role: "rhs",
        relation: "actual-read",
      }),
    ]),
  );
  expect(
    condition.subjects.some(
      (subject) =>
        subject.role === "lhs" &&
        subject.access_ref?.includes("/states/1/data_reads"),
    ),
  ).toBe(false);
  expect(
    condition.subjects.every((subject) =>
      subject.source_refs.some((ref) => ref.endsWith("/ram_version")),
    ),
  ).toBe(true);
});
it("keeps direct controller RHS reads and BIT input/operand roles separate", async () => {
  const rhs = await snesGameplayFixture("subject-input-rhs"),
    direct = inputs(
      tests(adaptSnesGameplaySource(rhs.report))[0]!.condition!.subjects,
    );
  expect(direct).toMatchObject([
    { role: "rhs", relation: "actual-read", at_point_id: "snes-state:1" },
  ]);
  const bit = await snesGameplayFixture("subject-bit"),
    subjects = tests(adaptSnesGameplaySource(bit.report))[0]!.condition!
      .subjects;
  expect(subjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "state-variable",
        address: 0x900,
        role: "bit-input",
      }),
      expect.objectContaining({
        kind: "state-variable",
        address: 0x901,
        role: "bit-operand",
        relation: "actual-read",
      }),
    ]),
  );
});
it("links a masked input to the result test and to a comparison in its original input-byte coordinates", async () => {
  for (const kind of ["input-mask", "input-mask-compare"] as const) {
    const { report } = await snesGameplayFixture(kind),
      source = adaptSnesGameplaySource(report),
      condition = tests(source)[0]!.condition!,
      subjects = inputs(condition.subjects);
    expect(subjects).toHaveLength(1);
    expect(subjects[0]).toMatchObject({
      kind: "input-read",
      mask: 0x10,
      role: kind === "input-mask" ? "result" : "lhs",
      byte_position: 0,
      relation: "local-dataflow",
      at_point_id: "snes-state:0",
      access_ref: "/discovery/states/0/data_reads/0",
    });
    expect(subjects[0]!.source_refs).toContain(
      "/discovery/states/1/instruction/source_bytes/1",
    );
  }
});
it("retains the physical store and later load when linking input through RAM", async () => {
  const { report } = await snesGameplayFixture(),
    source = adaptSnesGameplaySource(report),
    subjects = inputs(tests(source)[0]!.condition!.subjects);
  expect(subjects).toHaveLength(1);
  expect(subjects[0]).toMatchObject({
    access_ref: "/discovery/states/0/data_reads/0",
    relation: "local-dataflow",
  });
  expect(subjects[0]!.source_refs).toEqual(
    expect.arrayContaining([
      "/discovery/ram_writes/0",
      "/discovery/states/2/data_reads/0",
    ]),
  );
});
it("uses the newest physical write even when the current numeric read witness reuses the old partial write", async () => {
  const { report } = await snesGameplayFixture("input-overwrite");
  if (report.discovery.status !== "derived")
    throw new Error("missing discovery");
  const graph = report.discovery,
    writes = graph.ram_writes.filter((write) => write.ram_offset === 0x900),
    reload = graph.states.find(
      (state) => state.status === "decoded" && state.address === 0x808010,
    );
  expect(writes).toHaveLength(2);
  expect(reload?.status).toBe("decoded");
  if (reload?.status !== "decoded") return;
  expect(reload.data_reads[0]).toMatchObject({
    source: "ram",
    write_index: writes[0]!.index,
  });
  const subjects = inputs(
    tests(adaptSnesGameplaySource(report))[0]!.condition!.subjects,
  );
  expect(subjects).toHaveLength(1);
  const newestInput = graph.states.find(
    (state) => state.status === "decoded" && state.address === 0x808008,
  );
  expect(newestInput?.status).toBe("decoded");
  expect(subjects[0]!.access_ref).toBe(
    `/discovery/states/${newestInput!.index}/data_reads/0`,
  );
  expect(subjects[0]!.source_refs).toContain(
    `/discovery/ram_writes/${writes[1]!.index}`,
  );
  expect(subjects[0]!.source_refs).not.toContain(
    `/discovery/ram_writes/${writes[0]!.index}`,
  );
});
it("stops at register redefinition and a branch boundary instead of borrowing an earlier input", async () => {
  const overwritten = await snesGameplayFixture("input-register-overwrite");
  expect(
    inputs(
      tests(adaptSnesGameplaySource(overwritten.report))[0]!.condition!
        .subjects,
    ),
  ).toEqual([]);
  const branched = await snesGameplayFixture("input-branch-boundary"),
    source = adaptSnesGameplaySource(branched.report),
    later = tests(source).filter(
      (edge) =>
        source.nodes.find((node) => node.point.id === edge.from)?.point
          .mnemonic === "BCC",
    );
  expect(later.length).toBeGreaterThan(0);
  expect(
    later.every((edge) => inputs(edge.condition!.subjects).length === 0),
  ).toBe(true);
});
it("stops the input chain at an actual DMA phase while retaining the condition owner", async () => {
  const { report } = await snesGameplayFixture("input-phase-boundary"),
    source = adaptSnesGameplaySource(report),
    condition = tests(source)[0]!.condition!;
  expect(source.nodes.some((node) => node.point.kind === "transfer")).toBe(
    true,
  );
  expect(condition.summary).toContain("unsigned X input");
  expect(condition.producer_refs.length).toBeGreaterThan(0);
  expect(inputs(condition.subjects)).toEqual([]);
});
it("does not project the result sign mask onto an arithmetic input whose low bit can carry into the sign", async () => {
  const input = await snesGameplayFixture("subject-adc-input"),
    inputSubjects = tests(adaptSnesGameplaySource(input.report))[0]!.condition!
      .subjects;
  expect(inputs(inputSubjects)).toMatchObject([
    { role: "rhs", mask: null, relation: "actual-read" },
  ]);
  expect(inputSubjects.some((subject) => subject.mask === 0x80)).toBe(false);
  const ram = await snesGameplayFixture("subject-adc-ram"),
    ramSubjects = tests(adaptSnesGameplaySource(ram.report))[0]!.condition!
      .subjects;
  expect(ramSubjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "state-variable",
        address: 0x900,
        role: "rhs",
        mask: null,
        relation: "actual-read",
      }),
    ]),
  );
  expect(
    ramSubjects.some(
      (subject) => subject.role === "result" && subject.access_ref !== null,
    ),
  ).toBe(false);
});
