import { expect, it } from "vitest";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";
import type { GameplayValueNode } from "./gameplayValueProvenance.js";
import {
  gameplayComparisonMemoryFixture as fixture,
  resolveComparisonMemorySource as resolve,
} from "./gameplayComparisonMemorySources.fixture.js";

function pair(node: GameplayValueNode) {
  if (node.kind !== "arithmetic" && node.kind !== "logical")
    throw new Error("Missing native binary operation");
  return node;
}
function unary(node: GameplayValueNode) {
  if (node.kind !== "unary") throw new Error("Missing native unary operation");
  return node;
}

it("retains only logical same-slot operands and exact transport coordinates without reading high bytes of byte leaves", async () => {
  const sample = await fixture(
      [
        0xa9, 0x80, 1, 0x8d, 0, 9, 0xad, 0, 9, 0x29, 0xff, 0, 0xc9, 0x80, 0,
        0xf0, 1, 0xdb, 0xdb,
      ],
      { word: true },
    ),
    nodes = sample.report.value_provenance!.nodes,
    operation = pair(nodes.find((node) => node.kind === "logical")!);
  expect(operation.result.map((fact) => fact.value)).toEqual([0x80, 0]);
  expect([...gameplayValueByteInputs(operation, 0)]).toEqual([
    operation.left[0],
    operation.right[0],
  ]);
  expect([...gameplayValueByteInputs(operation, 1)]).toEqual([
    operation.left[1],
    operation.right[1],
  ]);
  const transport = nodes.find((node) => node.kind === "transport")!;
  if (transport.kind !== "transport")
    throw new Error("Missing actual transport");
  expect([...gameplayValueByteInputs(transport, 0)]).toEqual([
    transport.source,
  ]);
  expect([...gameplayValueByteInputs(transport, 1)]).toEqual([]);
  for (const leaf of nodes.filter(
    (node) =>
      node.kind === "read" ||
      node.kind === "constant" ||
      node.kind === "unknown",
  )) {
    expect([...gameplayValueByteInputs(leaf, 0)]).toEqual([]);
    expect([...gameplayValueByteInputs(leaf, 1)]).toEqual([]);
  }
});

it.each([
  {
    operator: "ADC",
    opcode: 0x69,
    input: 0x00ff,
    carry: 0x18,
    expected: 0x0100,
  },
  {
    operator: "SBC",
    opcode: 0xe9,
    input: 0x0100,
    carry: 0x38,
    expected: 0x00ff,
  },
] as const)(
  "uses lower-byte carry/borrow ancestry for native word $operator without making the low result depend on the high source",
  async (test) => {
    const sample = await fixture(
        [
          0xd8,
          0xa9,
          test.input & 255,
          test.input >>> 8,
          0x8d,
          0,
          9,
          0xad,
          0,
          9,
          test.carry,
          test.opcode,
          1,
          0,
          0xc9,
          test.expected & 255,
          test.expected >>> 8,
          0xf0,
          1,
          0xdb,
          0xdb,
        ],
        { word: true },
      ),
      operation = pair(
        sample.report.value_provenance!.nodes.find(
          (node) => node.kind === "arithmetic",
        )!,
      );
    expect(operation.operator).toBe(test.operator);
    expect(operation.result.map((fact) => fact.value)).toEqual([
      test.expected & 255,
      test.expected >>> 8,
    ]);
    expect([...gameplayValueByteInputs(operation, 0)]).toEqual([
      operation.left[0],
      operation.right[0],
    ]);
    const highInputs = [...gameplayValueByteInputs(operation, 1)];
    expect(highInputs).toHaveLength(4);
    expect(new Set(highInputs)).toEqual(
      new Set([
        operation.left[0],
        operation.left[1],
        operation.right[0],
        operation.right[1],
      ]),
    );
    const mappings = (sample.report.comparison_memory_sources ?? [])
      .map((link) => [link.operand_byte_position, link.write_byte_position])
      .sort();
    expect(mappings).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
    expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  },
);

it.each([
  {
    operator: "ASL",
    opcode: 0x0a,
    input: 0x0080,
    carry: 0x18,
    expected: 0x0100,
    maps: [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
  },
  {
    operator: "ROL",
    opcode: 0x2a,
    input: 0x0080,
    carry: 0x38,
    expected: 0x0101,
    maps: [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
  },
  {
    operator: "LSR",
    opcode: 0x4a,
    input: 0x0100,
    carry: 0x18,
    expected: 0x0080,
    maps: [
      [0, 0],
      [0, 1],
      [1, 1],
    ],
  },
  {
    operator: "ROR",
    opcode: 0x6a,
    input: 0x0100,
    carry: 0x38,
    expected: 0x8080,
    maps: [
      [0, 0],
      [0, 1],
      [1, 1],
    ],
  },
] as const)(
  "keeps the native word $operator cross-byte direction and actual final result rather than assuming same-byte dependence",
  async (test) => {
    const sample = await fixture(
        [
          0xa9,
          test.input & 255,
          test.input >>> 8,
          0x8d,
          0,
          9,
          0xad,
          0,
          9,
          test.carry,
          test.opcode,
          0xc9,
          test.expected & 255,
          test.expected >>> 8,
          0xf0,
          1,
          0xdb,
          0xdb,
        ],
        { word: true },
      ),
      operation = unary(
        sample.report.value_provenance!.nodes.find(
          (node) => node.kind === "unary",
        )!,
      );
    expect(operation.operator).toBe(test.operator);
    expect(operation.result.map((fact) => fact.value)).toEqual([
      test.expected & 255,
      test.expected >>> 8,
    ]);
    const mappings = (sample.report.comparison_memory_sources ?? [])
      .map((link) => [link.operand_byte_position, link.write_byte_position])
      .sort();
    expect(mappings).toEqual(test.maps);
    for (const link of sample.report.comparison_memory_sources ?? []) {
      expect(resolve(sample.raw, link.read_ref)).toBeDefined();
      expect(resolve(sample.raw, link.write_ref)).toBeDefined();
    }
    const selected = [...gameplayValueByteInputs(operation, 1)];
    expect(selected).toEqual(
      test.operator === "LSR" || test.operator === "ROR"
        ? [operation.sources[1]]
        : [operation.sources[0], operation.sources[1]],
    );
  },
);

it.each([
  { operator: "INC", opcode: 0x1a, input: 0x00ff, expected: 0x0100 },
  { operator: "DEC", opcode: 0x3a, input: 0x0100, expected: 0x00ff },
] as const)(
  "keeps native register $operator low/high carry ancestry separate from the preceding physical RAM store",
  async (test) => {
    const sample = await fixture(
        [
          0xa9,
          test.input & 255,
          test.input >>> 8,
          0x8d,
          0,
          9,
          0xad,
          0,
          9,
          test.opcode,
          0xc9,
          test.expected & 255,
          test.expected >>> 8,
          0xf0,
          1,
          0xdb,
          0xdb,
        ],
        { word: true },
      ),
      operation = unary(
        sample.report.value_provenance!.nodes.find(
          (node) => node.kind === "unary",
        )!,
      );
    expect(operation.operator).toBe(test.operator);
    expect(operation.result.map((fact) => fact.value)).toEqual([
      test.expected & 255,
      test.expected >>> 8,
    ]);
    expect([...gameplayValueByteInputs(operation, 0)]).toEqual([
      operation.sources[0],
    ]);
    expect([...gameplayValueByteInputs(operation, 1)]).toEqual([
      operation.sources[0],
      operation.sources[1],
    ]);
    expect(
      sample.report.state_changes.every(
        (effect) => effect.operation === "store",
      ),
    ).toBe(true);
    expect(
      (sample.report.comparison_memory_sources ?? [])
        .map((link) => [link.operand_byte_position, link.write_byte_position])
        .sort(),
    ).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
  },
);
