import { expect, it } from "vitest";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import { snesRegisterImage } from "./snesRegisterImage.js";
import {
  joinSnesRegisterAliases,
  overwriteSnesRegisterAliases,
} from "./snesRegisterAliases.js";
import {
  bindSnesCurrentRegisterImage,
  readCurrentDomain,
} from "./snesCurrentValueDomains.js";
import {
  snesValueDomainFromPredicate,
  snesValueDomainContains,
} from "./snesValueDomain.js";
import { snesFlagSupportImage } from "./snesConditionSupport.js";

const context = { e: false, m: true, x: true, c: false };
it("maps the same admitted byte inputs to result bits and fresh N/Z across all six register steps", () => {
  for (const register of ["a", "x", "y"] as const)
    for (const delta of [1, -1] as const) {
      const facts = initialSnesFlowFacts();
      if (register === "a") facts.a_high = 0;
      facts.current_value_domains = [
        {
          fields: [`${register}_low`],
          domain: snesValueDomainFromPredicate(
            8,
            (input) => input > 0 && input < 16,
          ),
        },
      ];
      const image = snesRegisterImage(facts, context, {
        register: register,
        narrow: true,
        operation: { kind: "step", delta: delta },
      });
      expect(image).not.toBeNull();
      for (let value = 0; value < 65536; value++)
        if (
          snesValueDomainContains(image!.output_domain, value) !==
          (value >= (delta === 1 ? 2 : 0) && value <= (delta === 1 ? 16 : 14))
        )
          throw new Error(
            `${register} ${delta} unexpected image value ${value}`,
          );
      expect(image!.conditions.negative).toBe(false);
      expect(image!.conditions.zero).toBe(delta === 1 ? false : null);
    }
});

it("preserves correlation between an old comparison C and fresh INC Z", () => {
  const facts = initialSnesFlowFacts();
  facts.a_high = 0;
  facts.condition_flags = { negative: true, zero: false, overflow: false };
  facts.condition_support = { origin_state: 1, allowed_mask: 0x30 };
  facts.condition_compare = {
    register: "a",
    width: true,
    origin_state: 1,
    operand: { known_mask: 65535, value: 1 },
    active_flags: { negative: true, zero: true, carry: true },
  };
  facts.current_value_domains = [
    {
      fields: ["a_low"],
      domain: snesValueDomainFromPredicate(
        8,
        (input) => input === 0 || input === 255,
      ),
    },
  ];
  const image = snesRegisterImage(
    facts,
    { ...context, c: null },
    { register: "a", narrow: true, operation: { kind: "step", delta: 1 } },
  );
  expect(image).not.toBeNull();
  expect(snesFlagSupportImage(0x30, 6, image!.flag_transition)).toBe(9);
  expect(image!.flag_transition[4]).toBe(1);
  expect(image!.flag_transition[5]).toBe(4);
  expect(image!.conditions).toEqual({
    negative: false,
    zero: null,
    overflow: false,
  });
});

it("maps partial bit cubes through byte wrap while retaining hidden A.high", () => {
  for (const values of [
    [254, 255],
    [253, 255],
    [253, 254, 255],
  ]) {
    const facts = initialSnesFlowFacts();
    facts.a_high = 1;
    facts.current_value_domains = [
      {
        fields: ["a_low"],
        domain: snesValueDomainFromPredicate(8, (input) =>
          values.includes(input),
        ),
      },
    ];
    const image = snesRegisterImage(facts, context, {
      register: "a",
      narrow: true,
      operation: { kind: "step", delta: 1 },
    });
    expect(image).not.toBeNull();
    const expected = new Set(
      values.map((input) => 0x100 | ((input + 1) & 255)),
    );
    for (let value = 0; value < 65536; value++)
      if (
        snesValueDomainContains(image!.output_domain, value) !==
        expected.has(value)
      )
        throw new Error(`hidden high changed at ${value}`);
  }
  const concrete = initialSnesFlowFacts();
  concrete.a_low = 254;
  concrete.a_high = 1;
  expect(
    snesRegisterImage(concrete, context, {
      register: "a",
      narrow: true,
      operation: { kind: "step", delta: 1 },
    }),
  ).toBeNull();
  concrete.a_low = null;
  expect(
    snesRegisterImage(concrete, context, {
      register: "a",
      narrow: true,
      operation: { kind: "step", delta: 1 },
    }),
  ).toBeNull();
});

it("qualifies old comparison rows even when their input union is a free byte", () => {
  const facts = initialSnesFlowFacts();
  facts.a_high = 0;
  facts.condition_flags.overflow = false;
  facts.condition_support = { origin_state: 1, allowed_mask: 0x3a };
  facts.condition_compare = {
    register: "a",
    width: true,
    origin_state: 1,
    operand: { known_mask: 65535, value: 1 },
    active_flags: { negative: true, zero: true, carry: true },
  };
  const image = snesRegisterImage(
    facts,
    { ...context, c: null },
    { register: "a", narrow: true, operation: { kind: "step", delta: 1 } },
  );
  expect(image).not.toBeNull();
  expect(snesFlagSupportImage(0x3a, 6, image!.flag_transition)).toBe(0x2b);
  for (let row = 0; row < 16; row++) {
    let expected = 0;
    for (let input = 0; input < 256; input++) {
      const difference = (input - 1) & 255,
        old =
          Number(input >= 1) |
          (input === 1 ? 2 : 0) |
          (difference >= 128 ? 4 : 0);
      if (old !== row) continue;
      const output = (input + 1) & 255;
      expected |= 1 << ((output === 0 ? 2 : 0) | (output >= 128 ? 4 : 0));
    }
    expect(image!.flag_transition[row]).toBe(expected);
  }
});

it("maps free input marginals when actual old copies or external pair factors survive the write", () => {
  for (const register of ["a", "x", "y"] as const)
    for (const delta of [1, -1] as const)
      for (const relation of ["copy", "xor-one"] as const) {
        const before = initialSnesFlowFacts(),
          source = `${register}_low` as const,
          retained = register === "a" ? "x_low" : "a_low";
        before.a_high = 0;
        if (relation === "copy")
          joinSnesRegisterAliases(before, [[source, retained]]);
        else
          before.current_value_domains = [
            {
              fields: [source, retained],
              domain: snesValueDomainFromPredicate(
                16,
                (input) => ((input & 255) ^ 1) === input >>> 8,
              ),
            },
          ];
        const image = snesRegisterImage(before, context, {
          register: register,
          narrow: true,
          operation: { kind: "step", delta: delta },
        });
        expect(image, `${register} ${delta} ${relation}`).not.toBeNull();
        const facts = { ...before };
        overwriteSnesRegisterAliases(facts, [source]);
        expect(
          bindSnesCurrentRegisterImage(
            facts,
            before,
            image!,
            image!.projection,
          ),
        ).toBe(true);
        const pair = readCurrentDomain(facts, [source, retained]);
        for (let value = 0; value < 65536; value++) {
          const old = (value >>> 8) ^ (relation === "xor-one" ? 1 : 0),
            expected = (value & 255) === ((old + delta) & 255);
          if (snesValueDomainContains(pair, value) !== expected)
            throw new Error(
              `${register} ${delta} ${relation} lost actual pair ${value}`,
            );
        }
        expect(facts.register_aliases).toBeUndefined();
      }
});

it("maps qualified shifts to exact physical results and same-input C/Z/N while preserving old V", () => {
  for (const narrow of [false, true])
    for (const mnemonic of ["ASL", "LSR", "ROL", "ROR"] as const)
      for (const carry of [false, true]) {
        const facts = initialSnesFlowFacts(),
          values = narrow
            ? [0x8000, 0x8001, 0x8002, 0x807f, 0x8080, 0x80ff]
            : [0, 1, 2, 0x7f, 0x80, 0x101, 0x8000, 0xffff],
          size = narrow ? 256 : 65536,
          sign = size / 2,
          expected = new Set<number>();
        facts.current_value_domains = [
          {
            fields: ["a_low", "a_high"],
            domain: snesValueDomainFromPredicate(16, (input) =>
              values.includes(input),
            ),
          },
        ];
        let flags = 0;
        for (const word of values) {
          const input = word % size,
            left = mnemonic === "ASL" || mnemonic === "ROL",
            output = left
              ? (input * 2 + Number(mnemonic === "ROL" && carry)) % size
              : Math.floor(input / 2) +
                (mnemonic === "ROR" && carry ? sign : 0),
            shifted = left ? input >= sign : input % 2 !== 0;
          expected.add(output + (narrow ? 0x8000 : 0));
          flags |=
            1 <<
            (Number(shifted) +
              2 * Number(output === 0) +
              4 * Number(output >= sign));
        }
        const mode = { ...context, m: narrow, c: carry },
          image = snesRegisterImage(facts, mode, {
            register: "a",
            narrow,
            operation: { kind: "shift", mnemonic, carry },
          });
        expect(image).not.toBeNull();
        for (let word = 0; word < 65536; word++)
          if (
            snesValueDomainContains(image!.output_domain, word) !==
            expected.has(word)
          )
            throw new Error(`${mnemonic}/${narrow}/${carry} image ${word}`);
        let previous = 0;
        for (let row = 0; row < 16; row++) {
          const admitted = Boolean(row & 1) === carry;
          if (admitted) previous |= 1 << row;
          expect(image!.flag_transition[row]).toBe(
            admitted ? flags << (row & 8 ? 8 : 0) : 0,
          );
        }
        expect(snesFlagSupportImage(previous, 7, image!.flag_transition)).toBe(
          flags | (flags << 8),
        );
        expect(image!.conditions.overflow).toBeNull();
      }
});

it("joins original comparison C with shifted-out carry and fresh N/Z from the same inputs", () => {
  for (const mnemonic of ["ASL", "LSR"] as const) {
    const facts = initialSnesFlowFacts();
    facts.a_high = 0;
    facts.condition_flags = { negative: true, zero: false, overflow: false };
    facts.condition_support = { origin_state: 1, allowed_mask: 0x30 };
    facts.condition_compare = {
      register: "a",
      width: true,
      origin_state: 1,
      operand: { known_mask: 65535, value: 1 },
      active_flags: { negative: true, zero: true, carry: true },
    };
    facts.current_value_domains = [
      {
        fields: ["a_low"],
        domain: snesValueDomainFromPredicate(
          8,
          (input) => input === 0 || input === 255,
        ),
      },
    ];
    const image = snesRegisterImage(
      facts,
      { ...context, c: null },
      {
        register: "a",
        narrow: true,
        operation: { kind: "shift", mnemonic, carry: false },
      },
    );
    expect(image).not.toBeNull();
    expect(image!.flag_transition[4]).toBe(4);
    expect(image!.flag_transition[5]).toBe(mnemonic === "ASL" ? 32 : 2);
    expect(snesFlagSupportImage(0x30, 7, image!.flag_transition)).toBe(
      mnemonic === "ASL" ? 0x24 : 6,
    );
  }
});

it("retains free-input shift relations to actual surviving copies through the real image binder", () => {
  for (const mnemonic of ["ASL", "LSR", "ROL", "ROR"] as const)
    for (const carry of [false, true]) {
      const before = initialSnesFlowFacts();
      before.a_high = 0;
      joinSnesRegisterAliases(before, [["a_low", "x_low"]]);
      const image = snesRegisterImage(
        before,
        { ...context, c: carry },
        {
          register: "a",
          narrow: true,
          operation: { kind: "shift", mnemonic, carry },
        },
      );
      expect(image).not.toBeNull();
      const facts = { ...before };
      overwriteSnesRegisterAliases(facts, ["a_low"]);
      expect(
        bindSnesCurrentRegisterImage(facts, before, image!, image!.projection),
      ).toBe(true);
      const pair = readCurrentDomain(facts, ["a_low", "x_low"]);
      for (let word = 0; word < 65536; word++) {
        const input = word >>> 8,
          output =
            mnemonic === "ASL"
              ? (input * 2) % 256
              : mnemonic === "LSR"
                ? Math.floor(input / 2)
                : mnemonic === "ROL"
                  ? (input * 2 + Number(carry)) % 256
                  : Math.floor(input / 2) + (carry ? 128 : 0);
        if (snesValueDomainContains(pair, word) !== ((word & 255) === output))
          throw new Error(`${mnemonic}/${carry} old-copy pair ${word}`);
      }
      expect(facts.register_aliases).toBeUndefined();
    }
});
