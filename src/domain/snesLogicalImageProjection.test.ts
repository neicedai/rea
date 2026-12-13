import { expect, it } from "vitest";
import type {
  SnesArithmeticEndpointClass,
  SnesArithmeticEndpointPartition,
} from "./snesByteBits.js";
import {
  createSnesLogicalImageProjection,
  type SnesLogicalRegisterImageSpec,
} from "./snesLogicalImageProjection.js";
import {
  snesUniversalValueDomain,
  snesEmptyValueDomain,
  snesValueDomainContains,
  snesValueDomainFromPredicate,
  type SnesValueDomain,
} from "./snesValueDomain.js";

const operations = ["AND", "ORA", "EOR"] as const;
const logical = (
  operation: (typeof operations)[number],
  a: number,
  b: number,
) => (operation === "AND" ? a & b : operation === "ORA" ? a | b : a ^ b);
const partitions = (): SnesArithmeticEndpointPartition[] => {
  const result: SnesArithmeticEndpointPartition[] = [];
  const visit = (labels: SnesArithmeticEndpointClass[], maximum: number) => {
    if (labels.length === 4) {
      result.push([labels[0]!, labels[1]!, labels[2]!, labels[3]!]);
      return;
    }
    for (let value = 0; value <= maximum + 1; value++)
      visit(
        [...labels, value as SnesArithmeticEndpointClass],
        Math.max(maximum, value),
      );
  };
  visit([0], 0);
  return result;
};
const check = (
  domain: SnesValueDomain,
  expected: Set<number>,
  context: string,
) => {
  for (let value = 0; value < 65536; value++)
    if (snesValueDomainContains(domain, value) !== expected.has(value))
      throw new Error(`${context}: incorrect projected value ${value}`);
};
const pair = () =>
  snesValueDomainFromPredicate(
    16,
    (value) => value >>> 8 === ((value & 255) ^ 165),
  );
const externalExpected = (
  operation: (typeof operations)[number],
  operands: readonly number[],
  allowed = (_value: number) => true,
) => {
  const result = new Set<number>();
  for (let value = 0; value < 256; value++)
    if (allowed(value))
      for (const operand of operands)
        result.add(logical(operation, value, operand) | ((value ^ 165) << 8));
  return result;
};

it("projects result and original copies from the same partial-RHS assignment across all endpoint partitions", () => {
  const values = [0, 1, 128, 129],
    words = values.flatMap((low) => values.map((high) => low | (high << 8))),
    input = snesValueDomainFromPredicate(16, (value) => words.includes(value));
  let models = 0,
    projections = 0;
  for (const partition of partitions())
    for (const narrow of [false, true])
      for (const operation of operations) {
        const project = createSnesLogicalImageProjection({
            narrow,
            operation,
            operand: { known_mask: 0x7e7e, value: 0 },
            partition,
          }),
          expected = Array.from({ length: 4 }, () => new Set<number>());
        for (const a of words)
          for (const b of words) {
            const bytes = [a & 255, a >>> 8, b & 255, b >>> 8],
              active = narrow ? 3 : 4;
            if (
              bytes
                .slice(0, active)
                .some((value, position) =>
                  bytes
                    .slice(0, position)
                    .some(
                      (other, previous) =>
                        partition[position] === partition[previous] &&
                        value !== other,
                    ),
                )
            )
              continue;
            const result = narrow
              ? logical(operation, a & 255, b & 255) | (a & 65280)
              : logical(operation, a, b);
            for (const output of [0, 1])
              for (const original of [0, 1])
                expected[output * 2 + original]!.add(
                  ((result >>> (8 * output)) & 255) |
                    (((a >>> (8 * original)) & 255) << 8),
                );
          }
        for (const output of [0, 1] as const)
          for (const original of [0, 1] as const) {
            check(
              project.oldCopyPair(input, output, original),
              expected[output * 2 + original]!,
              `${operation}/${narrow}/${partition}/${output}/${original}`,
            );
            projections++;
          }
        models++;
      }
  expect(models).toBe(90);
  expect(projections).toBe(360);
});

it("keeps independent partial RHS choices in external byte pairs and proves same-byte self tests", () => {
  for (const operation of operations)
    for (const position of [0, 1] as const) {
      const independent = createSnesLogicalImageProjection({
        narrow: false,
        operation,
        operand: { known_mask: 0xfefe, value: 0 },
        partition: [0, 1, 2, 3],
      });
      const actual = independent.externalPair(
        snesUniversalValueDomain(16),
        position,
        pair(),
      );
      expect(actual).not.toBeNull();
      check(
        actual!,
        externalExpected(operation, [0, 1]),
        `${operation}/${position}/independent`,
      );
      const self = createSnesLogicalImageProjection({
          narrow: false,
          operation,
          operand: { known_mask: 0, value: 0 },
          partition: position === 0 ? [0, 1, 0, 2] : [0, 1, 2, 1],
        }),
        expected = new Set<number>();
      for (let value = 0; value < 256; value++)
        expected.add(logical(operation, value, value) | ((value ^ 165) << 8));
      check(
        self.externalPair(snesUniversalValueDomain(16), position, pair())!,
        expected,
        `${operation}/${position}/self`,
      );
    }
  const independent = createSnesLogicalImageProjection({
      narrow: true,
      operation: "EOR",
      operand: { known_mask: 0xfe, value: 0 },
      partition: [0, 1, 2, 3],
    }),
    equalValues = snesValueDomainFromPredicate(
      16,
      (value) => value >>> 8 === (value & 255),
    );
  expect(
    snesValueDomainContains(
      independent.externalPair(snesUniversalValueDomain(16), 0, equalValues)!,
      1,
    ),
  ).toBe(true);
});

it("uses a cross-byte RHS only when the other input byte is fully known", () => {
  for (const narrow of [false, true])
    for (const operation of operations) {
      const project = createSnesLogicalImageProjection({
          narrow,
          operation,
          operand: { known_mask: 0xfefe, value: 0 },
          partition: [0, 1, 1, 2],
        }),
        input = snesValueDomainFromPredicate(16, (value) => value >>> 8 === 1),
        actual = project.externalPair(input, 0, pair());
      expect(actual).not.toBeNull();
      check(
        actual!,
        externalExpected(operation, [1]),
        `${operation}/${narrow}/known-other`,
      );
      expect(
        project.externalPair(snesUniversalValueDomain(16), 0, pair()),
      ).toBeNull();
      expect(
        project.externalPair(
          snesValueDomainFromPredicate(16, (value) => (value & 256) !== 0),
          0,
          pair(),
        ),
      ).toBeNull();
      const conflict = createSnesLogicalImageProjection({
        narrow,
        operation,
        operand: { known_mask: 1, value: 0 },
        partition: [0, 1, 1, 2],
      });
      expect(conflict.externalPair(input, 0, pair())?.root).toBe(0);
    }
});

it("meets both RHS byte bounds only for a shared active word class", () => {
  for (const operation of operations)
    for (const position of [0, 1] as const) {
      const project = createSnesLogicalImageProjection({
          narrow: false,
          operation,
          operand: { known_mask: 0x0201, value: 0x0200 },
          partition: [0, 1, 2, 2],
        }),
        operands = Array.from({ length: 256 }, (_, value) => value).filter(
          (value) => (value & 3) === 2,
        );
      check(
        project.externalPair(snesUniversalValueDomain(16), position, pair())!,
        externalExpected(operation, operands),
        `${operation}/${position}/shared-rhs`,
      );
      const conflict = createSnesLogicalImageProjection({
        narrow: false,
        operation,
        operand: { known_mask: 0x0101, value: 0x0100 },
        partition: [0, 1, 2, 2],
      });
      expect(
        conflict.externalPair(snesUniversalValueDomain(16), position, pair())
          ?.root,
      ).toBe(0);
    }
  const byte = createSnesLogicalImageProjection({
      narrow: true,
      operation: "EOR",
      operand: { known_mask: 0x0101, value: 0x0100 },
      partition: [0, 1, 2, 2],
    }),
    operands = Array.from({ length: 256 }, (_, value) => value).filter(
      (value) => (value & 1) === 0,
    );
  check(
    byte.externalPair(snesUniversalValueDomain(16), 0, pair())!,
    externalExpected("EOR", operands),
    "byte ignores RHS high",
  );
  expect(byte.externalPair(snesUniversalValueDomain(16), 1, pair())).toEqual(
    pair(),
  );
});

it("captures immutable operand/class inputs and preserves empty-domain results", () => {
  const partition: [
      SnesArithmeticEndpointClass,
      SnesArithmeticEndpointClass,
      SnesArithmeticEndpointClass,
      SnesArithmeticEndpointClass,
    ] = [0, 1, 2, 3],
    operand = { known_mask: 65535, value: 0 },
    spec: SnesLogicalRegisterImageSpec = {
      narrow: false,
      operation: "EOR",
      operand,
      partition,
    },
    project = createSnesLogicalImageProjection(spec),
    input = snesValueDomainFromPredicate(16, (value) => value === 0x1234);
  operand.value = 65535;
  partition[2] = 0;
  expect(
    snesValueDomainContains(project.oldCopyPair(input, 0, 0), 0x3434),
  ).toBe(true);
  expect(project.oldCopyPair(snesEmptyValueDomain(16), 0, 0).root).toBe(0);
  expect(project.externalPair(snesEmptyValueDomain(16), 0, pair())?.root).toBe(
    0,
  );
  expect(project.externalPair(input, 0, snesEmptyValueDomain(16))?.root).toBe(
    0,
  );
});
