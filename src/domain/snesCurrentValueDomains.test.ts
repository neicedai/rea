import { expect, it } from "vitest";
import {
  initialSnesFlowFacts,
  type SnesFlowFacts,
  type SnesStackByte,
} from "./snesControlFlow.js";
import { decodeSnesInstruction, type SnesCpuDecodeContext } from "./snesCpu.js";
import {
  copySnesRegisterAliases,
  overwriteSnesRegisterAliases,
  joinSnesRegisterAliases,
} from "./snesRegisterAliases.js";
import {
  readCurrentDomain,
  bindSnesCurrentRegisterImage,
  retainSnesCurrentValueDomains,
  snesCurrentValueDomainsSchema,
} from "./snesCurrentValueDomains.js";
import {
  snesValueDomainFromPredicate,
  snesValueDomainContains,
  type SnesValueDomain,
} from "./snesValueDomain.js";
import { snesMapValueDomain } from "./snesValueDomainImage.js";
import {
  mapSnesRegisterImageValue,
  createSnesRegisterImageProjection,
} from "./snesRegisterImageOperation.js";
import { createSnesLogicalImageProjection } from "./snesLogicalImageProjection.js";
import { snesLogicalValueDomain } from "./snesValueDomainLogical.js";
import { restoreSnesRegisterContinuity } from "./snesStackRegisterSource.js";
import { snesRegisterDataBelowClobberedStatus } from "./snesDiscoveryStack.js";
import { SnesDiscoveryRam } from "./snesDiscoveryRam.js";
import {
  normalizeSnesRegisterBits,
  retainSnesPredicateBits,
  snesRegisterBits,
} from "./snesRegisterBits.js";
import { ok, err } from "./result.js";
const context: SnesCpuDecodeContext = { e: false, m: true, x: true, c: false };
const initial = () => initialSnesFlowFacts(0x1feb, {});
const masked = () =>
  snesValueDomainFromPredicate(8, (value) => (value & 15) !== 0);
const qualified = (domain: SnesValueDomain, pair = false) => {
  const facts = initial();
  expect(
    retainSnesCurrentValueDomains(facts, [
      { fields: pair ? ["a_low", "a_high"] : ["a_low"], domain },
    ]),
  ).toBe(true);
  return facts;
};
const instruction = (wide = false) => {
  const decoded = decodeSnesInstruction(
    (address) =>
      ok({
        source: "rom" as const,
        value: 0x48,
        file_offset: address - 0x8000,
      }),
    0x8000,
    { ...context, m: !wide },
  );
  if (!decoded.ok) throw new Error("Missing real PHA decoder result");
  return decoded.value;
};
const dataByte = (
  index: number,
  source: "a_low" | "a_high",
  address = 0x1fed,
): SnesStackByte => ({
  index,
  parent_index: index - 1,
  origin_state: 10,
  value: null,
  byte_facts: null,
  role: "data",
  frame_index: null,
  physical_address: address,
  register_source: source,
  register_identity: { save_index: index, register_byte: source },
  status_context: null,
  status_interrupt_disable: null,
  status_decimal_mode: null,
  status_emulation_break: null,
  status_condition_flags: null,
});
const statusByte = (): SnesStackByte => {
  const byte = dataByte(4, "a_low", 0x1fec);
  delete byte.register_source;
  delete byte.register_identity;
  return { ...byte, role: "status", status_context: context };
};

it("keeps current nonproduct knowledge across unrelated P targets and true copies, but retires actual replacements", () => {
  const source = qualified(masked()),
    facts = { ...source };
  overwriteSnesRegisterAliases(facts, ["x_low", "x_high"]);
  expect(snesValueDomainContains(readCurrentDomain(facts, ["a_low"]), 0)).toBe(
    false,
  );
  copySnesRegisterAliases(
    facts,
    source,
    [["a_low", "x_low"]],
    ["x_low", "x_high"],
  );
  overwriteSnesRegisterAliases(facts, ["a_low"]);
  expect(snesValueDomainContains(readCurrentDomain(facts, ["a_low"]), 0)).toBe(
    true,
  );
  expect(snesValueDomainContains(readCurrentDomain(facts, ["x_low"]), 0)).toBe(
    false,
  );
  const before = { ...facts };
  copySnesRegisterAliases(facts, before, [["x_low", "a_low"]], ["a_low"]);
  expect(snesValueDomainContains(readCurrentDomain(facts, ["a_low"]), 0)).toBe(
    false,
  );
  expect(
    snesCurrentValueDomainsSchema.safeParse(facts.current_value_domains)
      .success,
  ).toBe(true);
  expect(source.register_aliases).toBeUndefined();
  const simultaneous = { ...source };
  copySnesRegisterAliases(
    simultaneous,
    simultaneous,
    [["a_low", "x_low"]],
    ["x_low", "x_high"],
  );
  expect(
    snesValueDomainContains(readCurrentDomain(simultaneous, ["x_low"]), 0),
  ).toBe(false);
});
it("reads domain-only common bits and retires a product factor only after ordinary facts materialize them", () => {
  const facts = qualified(
    snesValueDomainFromPredicate(8, (value) => (value & 128) !== 0),
  );
  expect(snesRegisterBits(facts, "a_low", context)).toEqual({
    known_mask: 128,
    value: 128,
  });
  normalizeSnesRegisterBits(facts, context);
  expect(facts.current_value_domains).toHaveLength(1);
  expect(facts.register_byte_facts).toBeNull();
  retainSnesPredicateBits(facts, context, 99);
  expect(facts.register_byte_facts?.a_low).toMatchObject({
    known_mask: 128,
    value: 128,
    origin_state: 99,
  });
  expect(facts.current_value_domains).toBeUndefined();
  expect(snesRegisterBits(facts, "a_low", context)).toMatchObject({
    known_mask: 128,
    value: 128,
  });
  const nonproduct = qualified(masked());
  retainSnesPredicateBits(nonproduct, context, 99);
  expect(nonproduct.register_byte_facts).toBeNull();
  expect(nonproduct.current_value_domains).toHaveLength(1);
  expect(
    snesValueDomainContains(readCurrentDomain(nonproduct, ["a_low"]), 0),
  ).toBe(false);
});
it("binds unary result images to current bytes while actual surviving copies keep their original values", () => {
  let examined = 0;
  for (const [values, narrow] of [
    [Array.from({ length: 15 }, (_, i) => 0x701 + i), true],
    [[0x0101, 0x0f0f, 0x00ff, 0xffff], false],
    [[0x01ff], true],
  ] as const) {
    const before = qualified(
      snesValueDomainFromPredicate(16, (value) =>
        values.some((candidate) => candidate === value),
      ),
      true,
    );
    copySnesRegisterAliases(
      before,
      before,
      [
        ["a_low", "x_low"],
        ["a_high", "y_low"],
      ],
      ["x_low", "x_high", "y_low", "y_high"],
    );
    const input_domain = readCurrentDomain(before, ["a_low", "a_high"]),
      mapper = (value: number) =>
        narrow ? (value & 65280) | ((value + 1) & 255) : (value + 1) & 65535,
      output_domain = snesMapValueDomain(input_domain, mapper),
      facts = { ...before };
    overwriteSnesRegisterAliases(
      facts,
      narrow ? ["a_low"] : ["a_low", "a_high"],
    );
    expect(
      bindSnesCurrentRegisterImage(
        facts,
        before,
        {
          register: "a",
          narrow,
          input_domain,
          output_domain,
        },
        createSnesRegisterImageProjection({
          register: "a",
          narrow: narrow,
          operation: { kind: "step", delta: 1 },
        }),
      ),
    ).toBe(true);
    const projections = [
      [
        readCurrentDomain(facts, ["a_low", "a_high"]),
        new Set(values.map(mapper)),
      ],
      [
        readCurrentDomain(facts, ["a_low", "x_low"]),
        new Set(
          values.map((value) => (mapper(value) & 255) | ((value & 255) << 8)),
        ),
      ],
      [
        readCurrentDomain(facts, ["a_high", "y_low"]),
        new Set(values.map((value) => (mapper(value) >>> 8) | (value & 65280))),
      ],
    ] as const;
    for (const [domain, expected] of projections)
      for (let value = 0; value < 65536; value++) {
        if (snesValueDomainContains(domain, value) !== expected.has(value))
          throw new Error(`Incorrect unary image projection at ${value}`);
        examined++;
      }
    expect(facts.register_continuity).toBeUndefined();
    expect(facts.frame_index).toBeNull();
  }
  expect(examined).toBe(589824);
});
it("maps unrelated byte pairs only when the result byte has a proven local input", () => {
  for (const low of [0x10, 255, null]) {
    const pair = snesValueDomainFromPredicate(
        16,
        (value) =>
          (value & 255) >= 1 &&
          (value & 255) <= 2 &&
          value >>> 8 === (value & 255) + 4,
      ),
      before = initial();
    retainSnesCurrentValueDomains(before, [
      { fields: ["a_high", "x_low"], domain: pair },
    ]);
    const input_domain = snesValueDomainFromPredicate(
        16,
        (value) =>
          (value >>> 8 === 1 || value >>> 8 === 2) &&
          (low === null
            ? (value & 255) === 0x10 || (value & 255) === 255
            : (value & 255) === low),
      ),
      mapper = (value: number) => (value + 1) & 65535,
      output_domain = snesMapValueDomain(input_domain, mapper),
      facts = { ...before };
    overwriteSnesRegisterAliases(facts, ["a_low", "a_high"]);
    bindSnesCurrentRegisterImage(
      facts,
      before,
      {
        register: "a",
        narrow: false,
        input_domain,
        output_domain,
      },
      createSnesRegisterImageProjection({
        register: "a",
        narrow: false,
        operation: { kind: "step", delta: 1 },
      }),
    );
    const actual = readCurrentDomain(facts, ["a_high", "x_low"]);
    for (const high of [1, 2])
      for (const originalLow of low === null ? [0x10, 255] : [low]) {
        const value =
          ((mapper((high << 8) | originalLow) >>> 8) & 255) | ((high + 4) << 8);
        expect(snesValueDomainContains(actual, value)).toBe(true);
      }
    if (low !== null) {
      const wrong = (low === 255 ? 2 : 1) | (6 << 8);
      expect(snesValueDomainContains(actual, wrong)).toBe(false);
    }
  }
});
it("keeps shift result/current-copy pairs exact across full words and correlated hidden high bytes", () => {
  let inputs = 0,
    memberships = 0;
  for (const mnemonic of ["ASL", "LSR", "ROL", "ROR"] as const)
    for (const carry of [false, true])
      for (const narrow of [false, true]) {
        const spec = {
            register: "a" as const,
            narrow,
            operation: { kind: "shift" as const, mnemonic, carry },
          },
          input_domain = snesValueDomainFromPredicate(
            16,
            (value) => !narrow || value >>> 8 === ((value & 255) ^ 165),
          ),
          before = qualified(input_domain, true),
          mapper = (value: number) => mapSnesRegisterImageValue(spec, value),
          output_domain = snesMapValueDomain(input_domain, mapper);
        copySnesRegisterAliases(
          before,
          before,
          [
            ["a_low", "x_low"],
            ["a_high", "y_low"],
          ],
          ["x_low", "x_high", "y_low", "y_high"],
        );
        const facts = { ...before };
        overwriteSnesRegisterAliases(
          facts,
          narrow ? ["a_low"] : ["a_low", "a_high"],
        );
        expect(
          bindSnesCurrentRegisterImage(
            facts,
            before,
            { ...spec, input_domain, output_domain },
            createSnesRegisterImageProjection(spec),
          ),
        ).toBe(true);
        const expected = [
          new Set<number>(),
          new Set<number>(),
          new Set<number>(),
        ];
        for (let value = 0; value < 65536; value++) {
          if (narrow && value >>> 8 !== ((value & 255) ^ 165)) continue;
          const result = literalShift(mnemonic, carry, narrow, value);
          expected[0]!.add(result);
          expected[1]!.add((result & 255) | ((value & 255) << 8));
          expected[2]!.add((result >>> 8) | (value & 65280));
          inputs++;
        }
        const actual = [
          readCurrentDomain(facts, ["a_low", "a_high"]),
          readCurrentDomain(facts, ["a_low", "x_low"]),
          readCurrentDomain(facts, ["a_high", "y_low"]),
        ];
        for (let position = 0; position < actual.length; position++)
          for (let value = 0; value < 65536; value++) {
            if (
              snesValueDomainContains(actual[position]!, value) !==
              expected[position]!.has(value)
            )
              throw new Error(
                `${mnemonic}/${carry}/${narrow}: bad result/copy pair ${position} at ${value}`,
              );
            memberships++;
          }
        expect(facts.register_continuity).toBeUndefined();
        expect(facts.register_ram_aliases).toBeUndefined();
        expect(facts.frame_index).toBeNull();
      }
  expect(inputs).toBe(526336);
  expect(memberships).toBe(3145728);
});
const literalShift = (
  mnemonic: "ASL" | "LSR" | "ROL" | "ROR",
  carry: boolean,
  narrow: boolean,
  value: number,
) => {
  const full = narrow ? 255 : 65535,
    input = value & full;
  const result =
    mnemonic === "ASL"
      ? input * 2
      : mnemonic === "ROL"
        ? input * 2 + Number(carry)
        : mnemonic === "LSR"
          ? Math.floor(input / 2)
          : Math.floor(input / 2) + (carry ? (full + 1) / 2 : 0);
  return (result & full) | (narrow ? value & 65280 : 0);
};
it("retains external shift-byte relations only when the neighboring source bit is actually proven", () => {
  let models = 0,
    memberships = 0;
  for (const mnemonic of ["ASL", "LSR", "ROL", "ROR"] as const)
    for (const carry of [false, true])
      for (const neighbor of [0, 1, null]) {
        const left = mnemonic === "ASL" || mnemonic === "ROL",
          source = left ? "a_high" : "a_low",
          mask = left ? 128 : 256,
          spec = {
            register: "a" as const,
            narrow: false,
            operation: { kind: "shift" as const, mnemonic, carry },
          },
          input_domain = snesValueDomainFromPredicate(
            16,
            (value) =>
              neighbor === null || Number((value & mask) !== 0) === neighbor,
          ),
          before = initial(),
          pair = snesValueDomainFromPredicate(
            16,
            (value) => value >>> 8 === ((value & 255) ^ 165),
          );
        retainSnesCurrentValueDomains(before, [
          { fields: [source, "x_low"], domain: pair },
        ]);
        const mapper = (value: number) =>
            mapSnesRegisterImageValue(spec, value),
          output_domain = snesMapValueDomain(input_domain, mapper),
          facts = { ...before };
        overwriteSnesRegisterAliases(facts, ["a_low", "a_high"]);
        bindSnesCurrentRegisterImage(
          facts,
          before,
          { ...spec, input_domain, output_domain },
          createSnesRegisterImageProjection(spec),
        );
        const actual = readCurrentDomain(facts, [source, "x_low"]),
          expected = new Set<number>();
        for (let value = 0; value < 65536; value++) {
          if (neighbor !== null && Number((value & mask) !== 0) !== neighbor)
            continue;
          const original = left ? value >>> 8 : value & 255,
            result = literalShift(mnemonic, carry, false, value),
            selected = left ? result >>> 8 : result & 255;
          expected.add(selected | ((original ^ 165) << 8));
        }
        for (let value = 0; value < 65536; value++) {
          const admitted = snesValueDomainContains(actual, value),
            exact = expected.has(value);
          if (
            (neighbor !== null && admitted !== exact) ||
            (neighbor === null && exact && !admitted)
          )
            throw new Error(
              `${mnemonic}/${carry}/${neighbor}: incorrect external pair at ${value}`,
            );
          memberships++;
        }
        if (neighbor === null) {
          expect(expected.has(2 | (165 << 8))).toBe(false);
          expect(snesValueDomainContains(actual, 2 | (165 << 8))).toBe(true);
        }
        models++;
      }
  expect(models).toBe(24);
  expect(memberships).toBe(1572864);
});
it("binds nondeterministic logical results and old copies from the same input and shared RHS byte", () => {
  let models = 0,
    memberships = 0;
  for (const operation of ["AND", "ORA", "EOR"] as const)
    for (const narrow of [false, true]) {
      const input_domain = snesValueDomainFromPredicate(
          16,
          (value) => value >>> 8 === ((value & 255) ^ 165),
        ),
        spec = {
          narrow,
          operation,
          operand: { known_mask: 0x7efe, value: 0 },
          partition: [0, 1, 2, 2] as const,
        },
        output_domain = snesLogicalValueDomain(input_domain, {
          ...spec,
          count: narrow ? 8 : 16,
        }).domain,
        before = qualified(input_domain, true);
      copySnesRegisterAliases(
        before,
        before,
        [
          ["a_low", "x_low"],
          ["a_high", "y_low"],
        ],
        ["x_low", "x_high", "y_low", "y_high"],
      );
      const facts = { ...before };
      overwriteSnesRegisterAliases(
        facts,
        narrow ? ["a_low"] : ["a_low", "a_high"],
      );
      expect(
        bindSnesCurrentRegisterImage(
          facts,
          before,
          { register: "a", narrow, input_domain, output_domain },
          createSnesLogicalImageProjection(spec),
        ),
      ).toBe(true);
      const expected = [
        new Set<number>(),
        new Set<number>(),
        new Set<number>(),
      ];
      for (let low = 0; low < 256; low++)
        for (const rhs of [0, 1]) {
          const input = low | ((low ^ 165) << 8),
            operand = narrow ? rhs : rhs | (rhs << 8),
            full = narrow ? 255 : 65535,
            selected =
              operation === "AND"
                ? input & full & operand
                : operation === "ORA"
                  ? (input & full) | operand
                  : (input & full) ^ operand,
            output = selected | (narrow ? input & 65280 : 0);
          expected[0]!.add(output);
          expected[1]!.add((output & 255) | (low << 8));
          expected[2]!.add((output >>> 8) | (input & 65280));
        }
      const actual = [
        readCurrentDomain(facts, ["a_low", "a_high"]),
        readCurrentDomain(facts, ["a_low", "x_low"]),
        readCurrentDomain(facts, ["a_high", "y_low"]),
      ];
      for (let position = 0; position < actual.length; position++)
        for (let value = 0; value < 65536; value++) {
          if (
            snesValueDomainContains(actual[position]!, value) !==
            expected[position]!.has(value)
          )
            throw new Error(
              `${operation}/${narrow}: incorrect shared-RHS image ${position} at ${value}`,
            );
          memberships++;
        }
      expect(facts.register_continuity).toBeUndefined();
      expect(facts.register_ram_aliases).toBeUndefined();
      expect(facts.frame_index).toBeNull();
      models++;
    }
  expect(models).toBe(6);
  expect(memberships).toBe(1179648);
});
it("keeps partial-RHS external pairs without borrowing an unknown third-byte dependency", () => {
  for (const operation of ["AND", "ORA", "EOR"] as const) {
    const before = initial(),
      pair = snesValueDomainFromPredicate(
        16,
        (value) => value >>> 8 === ((value & 255) ^ 165),
      );
    retainSnesCurrentValueDomains(before, [
      { fields: ["a_low", "x_low"], domain: pair },
    ]);
    const input_domain = snesValueDomainFromPredicate(
        16,
        (value) => value >>> 8 === 85,
      ),
      spec = {
        narrow: true,
        operation,
        operand: { known_mask: 254, value: 0 },
        partition: [0, 1, 2, 3] as const,
      },
      output_domain = snesLogicalValueDomain(input_domain, {
        ...spec,
        count: 8,
      }).domain,
      facts = { ...before };
    overwriteSnesRegisterAliases(facts, ["a_low"]);
    bindSnesCurrentRegisterImage(
      facts,
      before,
      { register: "a", narrow: true, input_domain, output_domain },
      createSnesLogicalImageProjection(spec),
    );
    const expected = new Set<number>(),
      actual = readCurrentDomain(facts, ["a_low", "x_low"]);
    for (let value = 0; value < 256; value++)
      for (const rhs of [0, 1]) {
        const output =
          operation === "AND"
            ? value & rhs
            : operation === "ORA"
              ? value | rhs
              : value ^ rhs;
        expected.add(output | ((value ^ 165) << 8));
      }
    for (let value = 0; value < 65536; value++)
      if (snesValueDomainContains(actual, value) !== expected.has(value))
        throw new Error(
          `${operation}: incorrect external logical pair at ${value}`,
        );
    expect(facts.register_aliases).toBeUndefined();
  }
  const before = initial(),
    pair = snesValueDomainFromPredicate(
      16,
      (value) => value >>> 8 === ((value & 255) ^ 165),
    );
  retainSnesCurrentValueDomains(before, [
    { fields: ["a_low", "x_low"], domain: pair },
  ]);
  const input_domain = snesValueDomainFromPredicate(
      16,
      (value) => value >>> 8 <= 1,
    ),
    spec = {
      narrow: true,
      operation: "EOR" as const,
      operand: { known_mask: 0, value: 0 },
      partition: [0, 1, 1, 2] as const,
    },
    output_domain = snesLogicalValueDomain(input_domain, {
      ...spec,
      count: 8,
    }).domain,
    facts = { ...before };
  overwriteSnesRegisterAliases(facts, ["a_low"]);
  bindSnesCurrentRegisterImage(
    facts,
    before,
    { register: "a", narrow: true, input_domain, output_domain },
    createSnesLogicalImageProjection(spec),
  );
  const actual = readCurrentDomain(facts, ["a_low", "x_low"]);
  for (let value = 0; value < 256; value++)
    for (const high of [0, 1])
      expect(
        snesValueDomainContains(actual, (value ^ high) | ((value ^ 165) << 8)),
      ).toBe(true);
  expect(snesValueDomainContains(actual, 2 | (165 << 8))).toBe(true);
});
it("projects lost coordinates existentially and maps swaps and authenticated duplicate classes", () => {
  const domain = snesValueDomainFromPredicate(
      16,
      (value) => (value & 255 & (value >>> 8)) === 0,
    ),
    source = qualified(domain, true),
    facts = { ...source };
  copySnesRegisterAliases(
    facts,
    source,
    [
      ["a_low", "a_high"],
      ["a_high", "a_low"],
    ],
    ["a_low", "a_high"],
  );
  for (let value = 0; value < 65536; value++)
    expect(
      snesValueDomainContains(
        readCurrentDomain(facts, ["a_low", "a_high"]),
        value,
      ),
    ).toBe((value & 255 & (value >>> 8)) === 0);
  overwriteSnesRegisterAliases(facts, ["a_high"]);
  expect(snesValueDomainContains(readCurrentDomain(facts, ["a_low"]), 0)).toBe(
    true,
  );
  const same = { ...source };
  joinSnesRegisterAliases(same, [["a_low", "a_high"]]);
  expect(snesValueDomainContains(readCurrentDomain(same, ["a_low"]), 0)).toBe(
    true,
  );
  expect(snesValueDomainContains(readCurrentDomain(same, ["a_low"]), 1)).toBe(
    false,
  );
});
it("restores value knowledge only from the actual still-owned saved data, independently of frame credit", () => {
  const source = qualified(masked()),
    pool: SnesStackByte[] = Array(4);
  pool[3] = dataByte(3, "a_low");
  const pull = initial();
  pull.register_continuity = { head: 3, floor: 3 };
  restoreSnesRegisterContinuity(
    pull,
    { ...pull },
    pool,
    [3],
    {
      stackProducer: () => ({
        index: 10,
        instruction: instruction(),
        facts: source,
      }),
    },
    "a",
    1,
    20,
  );
  expect(snesValueDomainContains(readCurrentDomain(pull, ["a_low"]), 0)).toBe(
    false,
  );
  expect(pull.frame_index).toBeNull();
  const raw = initial();
  raw.register_continuity = { head: 3, floor: 3 };
  const status = { ...pool[3]!, role: "status" as const };
  restoreSnesRegisterContinuity(
    raw,
    { ...raw },
    [status],
    [0],
    {
      stackProducer: () => ({
        index: 10,
        instruction: instruction(),
        facts: source,
      }),
    },
    "a",
    1,
    20,
  );
  expect(raw.current_value_domains).toBeUndefined();
  const missing = initial();
  restoreSnesRegisterContinuity(
    missing,
    { ...missing },
    pool,
    [null],
    {
      stackProducer: () => ({
        index: 10,
        instruction: instruction(),
        facts: source,
      }),
    },
    "a",
    1,
    20,
  );
  expect(missing.current_value_domains).toBeUndefined();
});
const stack = (word = false) => {
  const pool: SnesStackByte[] = Array(5);
  pool[4] = statusByte();
  pool[3] = dataByte(3, "a_low");
  if (word) pool[2] = dataByte(2, "a_high", 0x1fee);
  const facts: SnesFlowFacts = {
    ...initial(),
    stack_index: 4,
    stack_height: word ? 3 : 2,
    register_continuity: { head: 4, floor: word ? 2 : 3 },
  };
  return { pool, facts };
};
it("preserves only independently located register data below a known overwritten unframed status", () => {
  const { pool, facts } = stack(true),
    segment = snesRegisterDataBelowClobberedStatus(facts, context, pool, {
      value: 0x1fec,
      known_mask: 0x1ffff,
    });
  expect(segment).toEqual({
    head: 3,
    height: 2,
    floor: 2,
    gap: 1,
    addresses: [0x1fed, 0x1fee],
  });
  expect(
    snesRegisterDataBelowClobberedStatus(facts, context, pool, {
      value: 0x1fec,
      known_mask: 0x1fffe,
    }),
  ).toBeNull();
  expect(
    snesRegisterDataBelowClobberedStatus(
      { ...facts, sp_value: null },
      context,
      pool,
      { value: 0x1fec, known_mask: 0x1ffff },
    ),
  ).toBeNull();
  expect(
    snesRegisterDataBelowClobberedStatus(
      facts,
      context,
      [
        ...pool.slice(0, 4),
        { ...pool[4]!, role: "interrupt-status", frame_index: 0 },
      ],
      { value: 0x1fec, known_mask: 0x1ffff },
    ),
  ).toBeNull();
});
it("retires preserved data on a later same-transaction overwrite or unknown write, without reviving an older frame", () => {
  const { pool, facts } = stack(),
    owner = new SnesDiscoveryRam(() => err("unmapped"), {
      bytes: pool,
      frames: [],
    });
  const positive = owner.begin(30, facts, context);
  positive.write(0x1fec, 0, { kind: "zero" });
  expect(positive.stackAfter(facts)).toMatchObject({
    stack_index: 3,
    stack_height: 1,
    stack_gap: 1,
    frame_index: null,
  });
  const overwritten = owner.begin(31, facts, context);
  overwritten.write(0x1fec, 0, { kind: "zero" });
  overwritten.write(0x1fed, 0, { kind: "zero" });
  expect(overwritten.stackAfter(facts)).toMatchObject({
    stack_index: null,
    stack_height: 0,
    frame_index: null,
  });
  const unknown = owner.begin(32, facts, context);
  unknown.write(0x1fec, 0, { kind: "zero" });
  unknown.unknownWrite("unknown overlap");
  expect(unknown.stackAfter(facts)).toMatchObject({
    stack_index: null,
    stack_height: 0,
    frame_index: null,
  });
});
