import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesFlowFacts } from "../snesControlFlow.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import { snesRegisterAliasFields } from "../snesRegisterAliases.js";
import { snesRegisterConditionTarget } from "../snesConditionFlags.js";
import { snesValueSourceFields } from "../snesValueSource.js";
import { snesZeroPredicateMask } from "../snesZeroPredicate.js";
import { snesDataOperandWidth } from "../snesOperandWidth.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import type { GameplayConditionSubject } from "./cartridgeGameplay.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  SnesGameplayInputTrace,
  snesGameplayReadSubject,
} from "./snesGameplayInput.js";
import { snesGameplayStateRef } from "./snesGameplayInputValue.js";
import type {
  SnesGameplayPassiveOrigin,
  SnesGameplayBitOrigin,
} from "./snesGameplayFlagOrigins.js";

type State = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "decoded" }
>;
type Role = GameplayConditionSubject["role"];
type Value = NonNullable<SnesFlowFacts["condition_value"]>;
type Relation = Value | NonNullable<Value["negative_source"]>;
type Position = 0 | 1;
const pointId = (state: State) => `snes-state:${state.index}`;
function bridges(query: {
  state: State;
  facts: SnesFlowFacts;
  fields: readonly (SnesRegisterByte | null)[];
  role: Role;
  phase: "facts" | "facts_after";
  mask: number;
}): GameplayConditionSubject[] {
  const ref = `${snesGameplayStateRef(query.state.index)}/${query.phase}`;
  return query.fields.flatMap((field, position) => {
    const mask = (query.mask >>> (position * 8)) & 255;
    if (field === null || mask === 0) return [];
    const member = snesRegisterAliasFields(
      query.facts.register_aliases,
      field,
    ).find(
      (candidate) =>
        query.facts.register_ram_aliases?.[candidate] !== undefined,
    );
    return member === undefined
      ? []
      : [
          {
            kind: "state-variable" as const,
            space: "snes-wram" as const,
            address: query.facts.register_ram_aliases![member]!,
            access_ref: null,
            mask: mask === 255 ? null : mask,
            role: query.role,
            byte_position: position as Position,
            at_point_id: pointId(query.state),
            relation: "value-equivalent" as const,
            source_refs: [
              ref,
              `${ref}/ram_version`,
              `${ref}/register_ram_aliases/${member}`,
              ...(query.facts.register_aliases === undefined
                ? []
                : [`${ref}/register_aliases`]),
            ],
          },
        ];
  });
}
function reads(
  state: State,
  role: Role,
  mask: number,
  allocation?: GameplayAllocation,
): GameplayConditionSubject[] {
  const width = snesDataOperandWidth(state.instruction).width;
  if (
    width === null ||
    snesGameplayMemoryPurpose(state) !== "data" ||
    state.data_reads.length !== (width ? 1 : 2)
  )
    return [];
  return state.data_reads.flatMap((_, index) =>
    index > 1
      ? []
      : snesGameplayReadSubject({
          state,
          index,
          role,
          byte_position: index as Position,
          mask: (mask >>> (index * 8)) & 255,
          allocation,
        }),
  );
}
function traced(query: {
  inputs: SnesGameplayInputTrace;
  producer: State;
  fields: readonly (SnesRegisterByte | null)[];
  after: boolean;
  role: Role;
  mask: number;
  require_value_continuity?: true;
}): GameplayConditionSubject[] {
  query.inputs.allocation?.reserve(128, "snes-traced-subject-output");
  const subjects: GameplayConditionSubject[] = [];
  for (const [position, field] of query.fields.entries()) {
    if (field === null) continue;
    const found = query.inputs.register({
      state: query.producer,
      field,
      after: query.after,
      role: query.role,
      byte_position: position as Position,
      mask: (query.mask >>> (position * 8)) & 255,
      ...(query.require_value_continuity === true
        ? { require_value_continuity: true as const }
        : {}),
    });
    query.inputs.allocation?.reserve(
      found.length * 64,
      "snes-traced-subject-output",
    );
    subjects.push(...found);
  }
  return subjects;
}
function unique(
  groups: readonly (readonly GameplayConditionSubject[])[],
  allocation: GameplayAllocation | undefined,
): GameplayConditionSubject[] {
  allocation?.reserve(128, "snes-unique-subject-map");
  const values = new Map<string, GameplayConditionSubject>();
  for (const subjects of groups)
    for (const subject of subjects) {
      const { source_refs, ...identity } = subject,
        key = JSON.stringify(identity),
        previous = values.get(key);
      allocation?.reserve(512 + key.length * 2, "snes-unique-subject-entry");
      values.set(
        key,
        previous === undefined
          ? subject
          : {
              ...previous,
              source_refs: gameplayReferences(
                allocation,
                "snes-unique-subject-proof",
                previous.source_refs,
                source_refs,
              ),
            },
      );
    }
  allocation?.reserve(128 + values.size * 64, "snes-unique-subject-output");
  return [...values.values()];
}
export function snesGameplayComparisonSubjects(query: {
  state: State;
  producer: State;
  register: "a" | "x" | "y";
  width: boolean;
  inputs: SnesGameplayInputTrace;
}): GameplayConditionSubject[] {
  const fields: SnesRegisterByte[] = query.width
      ? [`${query.register}_low`]
      : [`${query.register}_low`, `${query.register}_high`],
    mask = query.width ? 255 : 65535,
    local = query.inputs.localOwner(query.state, query.producer);
  return unique(
    [
      bridges({
        state: query.producer,
        facts: query.producer.facts,
        fields,
        role: "lhs",
        phase: "facts",
        mask,
      }),
      local
        ? traced({ ...query, fields, after: false, role: "lhs", mask })
        : [],
      reads(query.producer, "rhs", mask, query.inputs.allocation).filter(
        (subject) => local || subject.kind !== "input-read",
      ),
    ],
    query.inputs.allocation,
  );
}
/** Historical passive writers retain original reads, never current branch aliases. */
export function snesGameplayPassiveSubjects(query: {
  origin: SnesGameplayPassiveOrigin;
  flag: "z" | "n";
  inputs: SnesGameplayInputTrace;
}): GameplayConditionSubject[] {
  const { producer, target } = query.origin,
    mask =
      query.flag === "n"
        ? target.width
          ? 0x80
          : 0x8000
        : target.width
          ? 255
          : 65535;
  return unique(
    [
      ["LDA", "LDX", "LDY"].includes(producer.instruction.mnemonic)
        ? reads(producer, "result", mask, query.inputs.allocation)
        : [],
      traced({
        inputs: query.inputs,
        producer,
        fields: snesValueSourceFields(target),
        after: true,
        role: "result",
        mask,
        require_value_continuity: true,
      }),
    ],
    query.inputs.allocation,
  );
}

/** BIT N/V test only the corresponding original operand byte. */
export function snesGameplayBitSubjects(query: {
  origin: SnesGameplayBitOrigin;
  flag: "n" | "v";
  allocation: GameplayAllocation | undefined;
}): GameplayConditionSubject[] {
  const index = query.origin.width_bits === 8 ? 0 : 1;
  return snesGameplayReadSubject({
    state: query.origin.producer,
    index,
    role: "bit-operand",
    byte_position: index,
    mask: query.flag === "n" ? 0x80 : 0x40,
    allocation: query.allocation,
  });
}

export function snesGameplayValueSubjects(query: {
  graph: SnesCodeDiscovery;
  state: State;
  relation: Relation;
  zero: Value["zero"];
  flag: "n" | "z";
  inputs: SnesGameplayInputTrace;
}): GameplayConditionSubject[] {
  const producer = query.graph.states[query.relation.origin_state];
  if (producer?.status !== "decoded") return [];
  const bit = query.zero !== null && "kind" in query.zero,
    mask =
      query.flag === "n"
        ? query.relation.width
          ? 0x80
          : 0x8000
        : query.zero === null
          ? 0
          : snesZeroPredicateMask(query.zero, query.relation.width),
    role = bit ? "bit-input" : "result",
    load = ["LDA", "LDX", "LDY"].includes(producer.instruction.mnemonic),
    target = snesRegisterConditionTarget(producer.instruction),
    local = query.inputs.localOwner(query.state, producer),
    fields: readonly (SnesRegisterByte | null)[] = bit
      ? query.relation.width
        ? ["a_low"]
        : ["a_low", "a_high"]
      : target === null
        ? []
        : snesValueSourceFields(target);
  return unique(
    [
      bridges({
        state: query.state,
        facts: query.state.facts_after,
        fields: snesValueSourceFields(query.relation),
        role,
        phase: "facts_after",
        mask,
      }),
      local
        ? traced({ ...query, producer, fields, after: !bit, role, mask })
        : [],
      reads(
        producer,
        bit ? "bit-operand" : load ? "result" : "rhs",
        load && !bit ? mask : 65535,
        query.inputs.allocation,
      ).filter((subject) => local || subject.kind !== "input-read"),
    ],
    query.inputs.allocation,
  );
}
