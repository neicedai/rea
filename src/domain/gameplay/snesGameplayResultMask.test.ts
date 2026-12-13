import { expect, it } from "vitest";
import { AnalysisResourceConstraintError } from "../analysisErrorCore.js";
import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import { snesGameplayInputPairFixtureBytes } from "./snesGameplayInputPair.fixture.js";
import { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import { snesGameplayResultMask } from "./snesGameplayResultMask.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

async function resultCase(
  kind: "press" | "word-xba-high-read" | "word-xba-word-test" = "press",
  opcode = 0x29,
  immediate?: number,
) {
  const literal = snesGameplayInputPairFixtureBytes(kind),
    offset = 512 + literal.input_mask - literal.root;
  // Change the literal program before real decoding; instruction widths and
  // addresses stay intact. The word fixtures otherwise use BIT #imm here.
  literal.bytes[offset] = opcode;
  if (immediate !== undefined) literal.bytes[offset + 1] = immediate;
  const fixture = await snesDraftCoverageFixture(literal.bytes, [literal.root]),
    edge = fixture.source.transfers.find(
      (item) =>
        item.condition?.flag === "z" &&
        !item.condition.value &&
        fixture.source.nodes.find((node) => node.point.id === item.from)?.point
          .address === literal.input_branch,
    );
  if (edge?.condition === null || edge?.condition === undefined)
    throw new Error("Missing real input-result zero condition");
  if (fixture.raw.discovery.status !== "derived")
    throw new Error(fixture.raw.discovery.reason);
  const graph = fixture.raw.discovery,
    branch = graph.states.find(
      (state) => `snes-state:${state.index}` === edge.from,
    );
  if (branch?.status !== "decoded")
    throw new Error("Missing primary branch value source");
  return { ...fixture, literal, graph, branch, condition: edge.condition };
}

it("derives byte and word AND zero masks at the actual flag producer, independently of the old writer byte", async () => {
  for (const [kind, width_bits, mask] of [
    ["press", 8, 128],
    ["word-xba-high-read", 8, 128],
    ["word-xba-word-test", 16, 32768],
  ] as const) {
    const fixture = await resultCase(kind),
      relation = fixture.branch.facts_after.condition_value!,
      producer = fixture.graph.states[relation.origin_state];
    expect(producer?.status).toBe("decoded");
    if (producer?.status !== "decoded") throw new Error("Missing producer");
    expect(producer.instruction.mnemonic).toBe("AND");
    expect(fixture.condition.predicate).toEqual({
      kind: "zero-test",
      width_bits,
      operation_width_bits: width_bits,
      expression: "masked-result",
      mask,
      equals_zero: false,
    });
    for (let position = 1; position <= width_bits / 8; position++)
      expect(fixture.condition.predicate_refs).toContain(
        `/discovery/states/${producer.index}/instruction/source_bytes/${position}`,
      );
    const expected = width_bits === 8 ? [128] : [0, 128];
    expect(
      producer.instruction.source_bytes.slice(1).map((byte) => byte.value),
    ).toEqual(expected);
    expect(fixture.raw.discovery).toBe(fixture.graph);
  }
});

it("leaves full-width and opaque arithmetic results as general zero tests rather than inventing a single-bit trigger", async () => {
  for (const [opcode, immediate, retained] of [
    [0x29, 255, true], // AND #$FF retains all unknown result bits.
    [0x09, 128, false], // ORA #$80 saturates Z; the primary predicate retires.
    [0x69, 128, true], // ADC is outside the Boolean resolver.
  ] as const) {
    const fixture = await resultCase("press", opcode, immediate);
    expect(fixture.condition.predicate).toEqual({
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      expression: "result",
      mask: null,
      equals_zero: false,
    });
    if (!retained) {
      expect(fixture.branch.facts_after.condition_value).toBeNull();
      const root = fixture.source.value_provenance!.conditions!.find(
        (root) =>
          root.point_id === `snes-state:${fixture.branch.index}` &&
          root.flag === "z",
      )!;
      expect(
        fixture.source.value_provenance!.nodes.find(
          (node) => "operation_id" in root && node.id === root.operation_id,
        ),
      ).toMatchObject({
        kind: "logical",
        operator: "ORA",
        flags_after: { z: { value: false } },
      });
    }
  }
});

it("does not treat a consumed RHS input bit as the result bit when EOR reverses its zero condition", async () => {
  const literal = snesGameplayInputPairFixtureBytes("press"),
    program = [...literal.program];
  // Store W = ((P XOR C) AND C) AND $80. Then test $80 XOR W.
  // The result has only bit 7, but its accepted input table is W's complement.
  program.splice(literal.result_read - literal.root, 5, 0xa9, 0x80, 0x4d, 4, 9);
  program.splice(literal.result_write - literal.root, 0, 0x29, 0x80);
  literal.bytes.set(program, 512);
  const fixture = await snesDraftCoverageFixture(literal.bytes, [literal.root]),
    report = projectCartridgeGameplay(fixture.source, `ev_${"a".repeat(64)}`),
    guard = report.conditional_rules.find(
      (rule) =>
        rule.branch.address === literal.input_branch + 2 &&
        rule.admission === "followed" &&
        !rule.condition.value,
    );
  expect(guard).toBeDefined();
  expect(guard!.condition.predicate).toMatchObject({
    kind: "zero-test",
    expression: "masked-result",
    mask: 128,
    equals_zero: false,
  });
  expect(guard!.condition.subjects).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "state-variable",
        relation: "actual-read",
        address: 0x904,
        role: "rhs",
      }),
    ]),
  );
  expect(report.input_pair_links).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        address: 0x904,
        target_bit: 7,
        truth_table: 2,
      }),
    ]),
  );
  const statement = report.game_drafts[0]!.statements.find(
    (candidate) =>
      candidate.text.startsWith("输入采样比较") &&
      candidate.source_refs.includes(guard!.edge_ref),
  );
  expect(statement).toBeDefined();
  expect(statement!.text).toContain("仅确认这些位参与条件");
  expect(statement!.text).not.toContain("本次已选条件对较早→较晚原位接受");
});

it("requires the producer's local ownership, matching width and ordinary Z expression before refining a result", async () => {
  const fixture = await resultCase(),
    relation = fixture.branch.facts_after.condition_value!,
    inputs = new SnesGameplayInputTrace(fixture.graph),
    query = {
      graph: fixture.graph,
      state: fixture.branch,
      relation,
      inputs,
      flag: "z" as const,
      zero: relation.zero,
    };
  expect(snesGameplayResultMask(query).mask).toBe(128);
  expect(snesGameplayResultMask({ ...query, flag: "n" }).mask).toBeUndefined();
  expect(snesGameplayResultMask({ ...query, zero: null }).mask).toBeUndefined();
  expect(
    snesGameplayResultMask({
      ...query,
      relation: { ...relation, width: false },
    }).mask,
  ).toBeUndefined();
  // A caller-selected root at this branch ends the earlier producer's local path.
  const isolated = {
      ...fixture.graph,
      roots: [
        ...fixture.graph.roots,
        { ...fixture.graph.roots[0]!, state_index: fixture.branch.index },
      ],
    },
    unowned = snesGameplayResultMask({
      ...query,
      graph: isolated,
      inputs: new SnesGameplayInputTrace(isolated),
    });
  expect(unowned).toEqual({ source_refs: [] });
});

it("admits the new predicate proof before materialization and preserves the complete primary source on refusal", async () => {
  const fixture = await resultCase(),
    before = JSON.stringify(fixture.raw),
    refused = new AnalysisResourceConstraintError(
      "analyze_cartridge_gameplay",
      "memory",
      "Result predicate proof does not fit.",
      null,
    );
  let reached = false;
  expect(() =>
    adaptSnesGameplaySource(fixture.raw, {
      reserve(_bytes, phase) {
        if (phase === "snes-result-mask-proof") {
          reached = true;
          throw refused;
        }
      },
    }),
  ).toThrow(refused);
  expect(reached).toBe(true);
  expect(JSON.stringify(fixture.raw)).toBe(before);
  expect(adaptSnesGameplaySource(fixture.raw)).toEqual(fixture.source);
});
