import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesFlowFacts } from "../snesControlFlow.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import { snesRegisterAliasFields } from "../snesRegisterAliases.js";
import { snesValueSourceFields } from "../snesValueSource.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { SnesGameplayInputTrace } from "./snesGameplayInput.js";
import type {
  SnesGameplayFlagOrigins,
  SnesGameplayComparisonOrigin,
  SnesGameplayOperationOrigin,
} from "./snesGameplayFlagOrigins.js";
import {
  snesGameplayComparePredicate,
  snesGameplayValuePredicate,
} from "./snesGameplayPredicate.js";
import {
  snesGameplayComparisonSubjects,
  snesGameplayValueSubjects,
  snesGameplayPassiveSubjects,
  snesGameplayBitSubjects,
} from "./snesGameplaySubjects.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { snesGameplayResultMask } from "./snesGameplayResultMask.js";
import { gameplayMemoryResult } from "./gameplayMemoryResult.js";
import { snesGameplayResultConditionMatches } from "./snesGameplayRegisterResults.js";
import { bindSnesGameplayMemoryTest } from "./snesGameplayMemoryTests.js";

type State = SnesCodeDiscovery["states"][number];
type Decoded = Extract<State, { status: "decoded" }>;
type Flag = GameplayCondition["flag"];
type Context = {
  inputs: SnesGameplayInputTrace;
  origins: SnesGameplayFlagOrigins;
};
type Test = {
  flag: Flag;
  value: boolean;
  rawRef: string;
} & Context;
const stateRef = (index: number) => `/discovery/states/${index}`;
const hex = (value: number, digits: number) =>
  `0x${value.toString(16).padStart(digits, "0")}`;
const branches: Readonly<
  Record<string, readonly [GameplayCondition["flag"], boolean]>
> = {
  BCC: ["c", false],
  BCS: ["c", true],
  BEQ: ["z", true],
  BNE: ["z", false],
  BMI: ["n", true],
  BPL: ["n", false],
  BVS: ["v", true],
  BVC: ["v", false],
};
function bridges(
  facts: SnesFlowFacts,
  fields: readonly (SnesRegisterByte | null)[],
  ref: string,
) {
  const labels: string[] = [],
    refs: string[] = [];
  for (const [position, field] of fields.entries()) {
    if (field === null) continue;
    const member = snesRegisterAliasFields(facts.register_aliases, field).find(
      (candidate) => facts.register_ram_aliases?.[candidate] !== undefined,
    );
    if (member === undefined) continue;
    const offset = facts.register_ram_aliases![member]!;
    labels.push(
      `byte ${position} is value-equivalent to WRAM[${hex(offset, 6)}]`,
    );
    refs.push(`${ref}/register_ram_aliases/${member}`);
  }
  return { labels, refs };
}
function producerRefs(g: SnesCodeDiscovery, index: number): string[] {
  const producer = g.states[index];
  return producer?.status === "decoded"
    ? [
        `${stateRef(index)}/instruction`,
        ...producer.data_reads.map(
          (_, i) => `${stateRef(index)}/data_reads/${i}`,
        ),
      ]
    : [];
}
function comparisonTest(
  register: string,
  operand: string,
  flag: Flag,
  value: boolean,
): string {
  if (flag === "c")
    return `unsigned ${register} input ${value ? ">=" : "<"} ${operand}`;
  if (flag === "z")
    return `${register} input ${value ? "equals" : "differs from"} ${operand}`;
  return `wrapped subtraction sign N=${Number(value)} for ${register} input minus ${operand}`;
}
function comparisonSource(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
): SnesGameplayComparisonOrigin | null {
  const activeFlag = { c: "carry", z: "zero", n: "negative", v: null } as const,
    selected = activeFlag[test.flag],
    compared = state.facts_after.condition_compare;
  if (selected !== null && compared?.active_flags[selected]) {
    const producer = g.states[compared.origin_state];
    if (
      producer?.status === "decoded" &&
      ["CMP", "CPX", "CPY"].includes(producer.instruction.mnemonic)
    )
      return {
        producer,
        compared,
        predicate_refs: [
          `${stateRef(state.index)}/facts_after/condition_compare`,
        ],
      };
  }
  return test.origins.comparison(state.index, test.flag);
}
function comparisonCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
): GameplayCondition | null {
  if (test.origins.passive(state.index, test.flag) !== null) return null;
  const selected = comparisonSource(g, state, test);
  if (selected === null) return null;
  const { compared, producer } = selected,
    { flag, value, rawRef } = test;
  const register =
      producer.instruction.mnemonic === "CPX"
        ? "x"
        : producer.instruction.mnemonic === "CPY"
          ? "y"
          : "a",
    full = compared.width ? 255 : 65535,
    bits = compared.width ? 8 : 16,
    operand =
      (compared.operand.known_mask & full) === full
        ? hex(compared.operand.value & full, bits / 4)
        : `operand bits value=${hex(compared.operand.value, bits / 4)} mask=${hex(compared.operand.known_mask, bits / 4)}`,
    fields: SnesRegisterByte[] = compared.width
      ? [`${register}_low`]
      : [`${register}_low`, `${register}_high`],
    copied = bridges(
      producer.facts,
      fields,
      `${stateRef(producer.index)}/facts`,
    );
  if (flag !== "v") test.inputs.comparisonCondition(state, producer, flag);
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    predicate: snesGameplayComparePredicate(compared, producer, flag, value),
    summary: `${bits}-bit comparison: ${comparisonTest(register.toUpperCase(), operand, flag, value)}${copied.labels.length ? `; at the comparison ${copied.labels.join(", ")}` : ""}.`,
    producer_refs: producerRefs(g, producer.index),
    predicate_refs: [...selected.predicate_refs, rawRef, ...copied.refs],
    subjects: snesGameplayComparisonSubjects({
      state,
      producer,
      register,
      width: compared.width,
      inputs: test.inputs,
    }),
  };
}
function valueCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
): GameplayCondition | null {
  const { flag, value, rawRef } = test;
  const tested = state.facts_after.condition_value,
    relation =
      flag === "z"
        ? tested?.zero != null
          ? tested
          : null
        : flag === "n"
          ? tested?.negative
            ? tested
            : tested?.negative_source
          : null;
  if (relation == null) return null;
  const ref = `${stateRef(state.index)}/facts_after`,
    copied = bridges(state.facts_after, snesValueSourceFields(relation), ref),
    zero = flag === "z" && tested !== null ? tested.zero : null,
    kind =
      zero !== null && "kind" in zero
        ? `tested-zero ${zero.kind} expression`
        : flag === "z"
          ? "result zero test"
          : "result sign test",
    resultMask = snesGameplayResultMask({
      graph: g,
      state,
      relation,
      inputs: test.inputs,
      flag,
      zero,
    });
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    predicate: snesGameplayValuePredicate({
      relation,
      zero,
      flag: flag === "z" ? "z" : "n",
      value,
      result_mask: resultMask.mask,
    }),
    summary: `${flag.toUpperCase()}=${Number(value)} for retained ${relation.width ? 8 : 16}-bit ${kind}${copied.labels.length ? `; current ${copied.labels.join(", ")}` : ""}.`,
    producer_refs: producerRefs(g, relation.origin_state),
    predicate_refs: gameplayReferences(
      test.inputs.allocation,
      "snes-value-predicate-proof",
      [`${ref}/condition_value`, rawRef],
      copied.refs,
      resultMask.source_refs,
    ),
    subjects: snesGameplayValueSubjects({
      graph: g,
      state,
      relation,
      zero,
      flag: flag === "z" ? "z" : "n",
      inputs: test.inputs,
    }),
  };
}
function operationCondition(
  g: SnesCodeDiscovery,
  origin: SnesGameplayOperationOrigin,
  test: Test,
): GameplayCondition {
  const { flag, value, rawRef } = test,
    { producer, operator, width_bits } = origin;
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    predicate:
      flag === "c" || flag === "v"
        ? operator === "ADC" || operator === "SBC"
          ? {
              kind: "arithmetic-flag",
              operator,
              width_bits,
              flag,
              is_set: value,
            }
          : flag === "c" &&
              (operator === "ASL" ||
                operator === "LSR" ||
                operator === "ROL" ||
                operator === "ROR")
            ? { kind: "shift-carry", operator, width_bits, is_set: value }
            : null
        : snesGameplayValuePredicate({
            relation: { width: width_bits === 8 },
            zero: flag === "z" ? { known_mask: 65535, value: 0 } : null,
            flag,
            value,
          }),
    summary: `${flag.toUpperCase()}=${Number(value)} for the original ${width_bits}-bit ${operator} operation.`,
    producer_refs: producerRefs(g, producer.index),
    predicate_refs: [rawRef],
    subjects: [],
  };
}
function passiveCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
): GameplayCondition | null {
  const { flag, value, rawRef } = test;
  if (flag !== "z" && flag !== "n") return null;
  const origin = test.origins.passive(state.index, flag);
  if (origin === null) return null;
  const { producer, target } = origin,
    ref = stateRef(producer.index),
    width = target.width ? 8 : 16;
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    predicate: snesGameplayValuePredicate({
      relation: { width: target.width },
      zero: flag === "z" ? { known_mask: 65535, value: 0 } : null,
      flag,
      value,
    }),
    summary: `${flag.toUpperCase()}=${Number(value)} for the original ${width}-bit ${producer.instruction.mnemonic} result.`,
    producer_refs: producerRefs(g, producer.index),
    predicate_refs: [
      rawRef,
      `${ref}/facts_after/condition_flags/${flag === "z" ? "zero" : "negative"}`,
      `${ref}/instruction`,
      ...(producer.instruction.mnemonic === "XBA"
        ? []
        : [
            `${ref}/instruction/context_before/${target.register === "a" ? "m" : "x"}`,
          ]),
      "/discovery/edges",
      "/discovery/roots",
      "/discovery/states",
    ],
    subjects: snesGameplayPassiveSubjects({
      origin,
      flag,
      inputs: test.inputs,
    }),
  };
}
function memoryCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
): GameplayCondition | null {
  const origin = test.origins.memory(state.index, test.flag);
  if (origin === null) return null;
  const { producer, width_bits, fact } = origin,
    operator = producer.instruction.mnemonic,
    { flag, value } = test;
  test.inputs.allocation?.reserve(2048, "snes-memory-result-condition");
  const memory_result = gameplayMemoryResult(
    fact,
    {
      width_bits,
      flag,
      qualification: "local-discovery-memory-result",
      source_refs: [
        `${stateRef(state.index)}/instruction`,
        `${stateRef(producer.index)}/instruction`,
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    },
    test.inputs.allocation,
  );
  if (memory_result === null) return null;
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    predicate:
      flag === "c" &&
      (operator === "ASL" ||
        operator === "LSR" ||
        operator === "ROL" ||
        operator === "ROR")
        ? { kind: "shift-carry", operator, width_bits, is_set: value }
        : flag === "z" || flag === "n"
          ? snesGameplayValuePredicate({
              relation: { width: width_bits === 8 },
              zero: flag === "z" ? { known_mask: 65535, value: 0 } : null,
              flag,
              value,
            })
          : null,
    summary: `${flag.toUpperCase()}=${Number(value)} for the original ${width_bits}-bit memory ${operator} result.`,
    producer_refs: producerRefs(g, producer.index),
    predicate_refs: gameplayReferences(
      test.inputs.allocation,
      "snes-memory-result-predicate-proof",
      [test.rawRef],
      memory_result.source_refs,
    ),
    subjects: [],
    memory_result,
  };
}
function bitCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
): GameplayCondition | null {
  const { flag, value, rawRef } = test;
  if (flag !== "n" && flag !== "v") return null;
  const origin = test.origins.bit(state.index, flag);
  if (origin === null) return null;
  test.inputs.allocation?.reserve(2048, "snes-bit-operand-condition");
  const { producer, width_bits } = origin,
    ref = stateRef(producer.index);
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    predicate: {
      kind: "bit-test",
      expression: "operand",
      width_bits,
      bit_index: width_bits - (flag === "n" ? 1 : 2),
      is_set: value,
    },
    summary: `${flag.toUpperCase()}=${Number(value)} for the original ${width_bits}-bit memory BIT operand.`,
    producer_refs: producerRefs(g, producer.index),
    predicate_refs: gameplayReferences(
      test.inputs.allocation,
      "snes-bit-operand-predicate-proof",
      [
        rawRef,
        `${ref}/facts_after/condition_flags/${flag === "n" ? "negative" : "overflow"}`,
        `${ref}/instruction/context_before/m`,
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    ),
    subjects: snesGameplayBitSubjects({
      origin,
      flag,
      allocation: test.inputs.allocation,
    }),
  };
}
function passiveResultCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  test: Test,
  retained: GameplayCondition | null,
): GameplayCondition | null {
  const { flag } = test;
  if (flag !== "z" && flag !== "n") return null;
  const origin = test.origins.passive(state.index, flag);
  if (
    origin === null ||
    !test.inputs.registerResultCondition(state, origin, flag)
  )
    return null;
  return snesGameplayResultConditionMatches(
    retained,
    origin.producer,
    origin.target.width ? 8 : 16,
  )
    ? retained
    : passiveCondition(g, state, test);
}
export function snesGameplayCondition(
  g: SnesCodeDiscovery,
  state: Decoded,
  taken: boolean,
  context: Context,
): GameplayCondition | null {
  const selected = branches[state.instruction.mnemonic];
  if (selected === undefined) return null;
  const [flag, whenTaken] = selected,
    value = taken === whenTaken,
    facts = state.facts_after,
    ref = `${stateRef(state.index)}/facts_after`,
    rawRef =
      flag === "c"
        ? `${stateRef(state.index)}/instruction/context_after/c`
        : `${ref}/condition_flags/${flag === "z" ? "zero" : flag === "n" ? "negative" : "overflow"}`;
  const test = { flag, value, rawRef, ...context },
    direct = memoryCondition(g, state, test) ?? bitCondition(g, state, test);
  if (direct !== null) return direct;
  bindSnesGameplayMemoryTest(state, test);
  const retained =
      comparisonCondition(g, state, test) ?? valueCondition(g, state, test),
    passive = passiveResultCondition(g, state, test, retained);
  if (passive !== null) return passive;
  const operation = context.origins.operation(state.index, flag);
  return (
    (operation !== null &&
    context.inputs.operationCondition(state, operation, flag)
      ? snesGameplayResultConditionMatches(
          retained,
          operation.producer,
          operation.width_bits,
        )
        ? retained
        : operationCondition(g, operation, test)
      : retained) ??
    passiveCondition(g, state, test) ?? {
      flag,
      value,
      outcome_basis: "source-condition",
      predicate: null,
      summary: `${flag.toUpperCase()}=${Number(value)}; no retained value predicate identifies its input.`,
      producer_refs: [],
      predicate_refs: [
        rawRef,
        ...(facts.condition_support === undefined
          ? []
          : [`${ref}/condition_support`]),
      ],
      subjects: [],
    }
  );
}
