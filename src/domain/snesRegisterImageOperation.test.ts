import { expect, it } from "vitest";
import {
  mapSnesRegisterImageValue,
  snesRegisterImageByteMap,
  type SnesRegisterImageOperation,
  type SnesRegisterImageSpec,
} from "./snesRegisterImageOperation.js";
import {
  snesEmptyValueDomain,
  snesValueDomainFromPredicate,
} from "./snesValueDomain.js";

const native = (spec: SnesRegisterImageSpec, word: number) => {
  const size = spec.narrow ? 256 : 65536,
    input = word % size,
    operation = spec.operation;
  let output: number;
  if (operation.kind === "step")
    output = (input + operation.delta + size) % size;
  else if (operation.mnemonic === "ASL") output = (input * 2) % size;
  else if (operation.mnemonic === "LSR") output = Math.floor(input / 2);
  else if (operation.mnemonic === "ROL")
    output = (input * 2 + Number(operation.carry)) % size;
  else output = Math.floor(input / 2) + (operation.carry ? size / 2 : 0);
  return (
    output +
    (spec.narrow && spec.register === "a" ? Math.floor(word / 256) * 256 : 0)
  );
};
const operations: SnesRegisterImageOperation[] = [
  { kind: "step", delta: 1 },
  { kind: "step", delta: -1 },
  ...(["ASL", "LSR", "ROL", "ROR"] as const).flatMap((mnemonic) =>
    [false, true].map((carry) => ({ kind: "shift" as const, mnemonic, carry })),
  ),
];

it("maps each actual byte/word scalar with wrap and hidden accumulator high independently of flags", () => {
  let models = 0,
    examined = 0;
  for (const register of ["a", "x", "y"] as const)
    for (const narrow of [false, true])
      for (const operation of operations) {
        if (register !== "a" && operation.kind !== "step") continue;
        const spec = { register, narrow, operation };
        for (let input = 0; input < 65536; input++) {
          const expected = native(spec, input),
            actual = mapSnesRegisterImageValue(spec, input);
          if (actual !== expected)
            throw new Error(
              `Scalar image ${JSON.stringify(spec)} ${input}: ${actual} != ${expected}`,
            );
          examined++;
        }
        models++;
      }
  expect({ models, examined }).toEqual({ models: 28, examined: 1835008 });
});

it("grants byte-local maps only with actual neighbor carry/borrow or shift-bit proof", () => {
  const predicates = [
    () => true,
    (word: number) => (word & 255) !== 255,
    (word: number) => (word & 255) !== 0,
    (word: number) => (word & 255) === 255,
    (word: number) => (word & 255) === 0,
    (word: number) => (word & 128) === 0,
    (word: number) => (word & 128) !== 0,
    (word: number) => (word & 256) === 0,
    (word: number) => (word & 256) !== 0,
    (word: number) => (word & 255) === word >>> 8,
  ];
  let nonlocal = 0,
    local = 0;
  for (const predicate of predicates) {
    const domain = snesValueDomainFromPredicate(16, predicate);
    for (const narrow of [false, true])
      for (const operation of operations) {
        const spec: SnesRegisterImageSpec = {
          register: "a",
          narrow,
          operation,
        };
        for (const position of [0, 1] as const) {
          const mapper = snesRegisterImageByteMap(spec, domain, position);
          if (mapper === null) {
            nonlocal++;
            continue;
          }
          local++;
          for (let input = 0; input < 65536; input++) {
            if (!predicate(input)) continue;
            const expected = (native(spec, input) >>> (position * 8)) & 255,
              actual = mapper((input >>> (position * 8)) & 255);
            if (actual !== expected)
              throw new Error(
                `Unsound local map ${position} ${input} ${JSON.stringify(spec)}`,
              );
          }
        }
      }
  }
  expect(local).toBeGreaterThan(0);
  expect(nonlocal).toBeGreaterThan(0);
  const free = snesValueDomainFromPredicate(16, () => true);
  for (const operation of operations) {
    const spec: SnesRegisterImageSpec = {
        register: "a",
        narrow: false,
        operation,
      },
      dependent =
        operation.kind === "step" ||
        operation.mnemonic === "ASL" ||
        operation.mnemonic === "ROL"
          ? 1
          : 0;
    expect(snesRegisterImageByteMap(spec, free, dependent)).toBeNull();
  }
});

it("retains hidden A high, clears narrow index high, and grants no vacuous map for an empty domain", () => {
  const domain = snesValueDomainFromPredicate(16, () => true);
  for (const register of ["a", "x", "y"] as const) {
    const spec: SnesRegisterImageSpec = {
        register,
        narrow: true,
        operation: { kind: "step", delta: 1 },
      },
      mapper = snesRegisterImageByteMap(spec, domain, 1);
    expect(mapper).not.toBeNull();
    for (let byte = 0; byte < 256; byte++)
      expect(mapper!(byte)).toBe(register === "a" ? byte : 0);
    for (const position of [0, 1] as const)
      expect(
        snesRegisterImageByteMap(spec, snesEmptyValueDomain(16), position),
      ).toBeNull();
    expect(() =>
      snesRegisterImageByteMap(spec, snesEmptyValueDomain(8), 0),
    ).toThrow(RangeError);
  }
});
