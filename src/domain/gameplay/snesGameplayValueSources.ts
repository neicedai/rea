import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { rawSnesRegisterBits } from "../snesRegisterRawBits.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import {
  snesGameplayMemoryPurpose,
  snesGameplayMemoryWidth,
  snesGameplayReadBits,
} from "./snesGameplayAccesses.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type {
  GameplayCondition,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import type {
  GameplayValueByte,
  GameplayValueByteFact,
  GameplayValueComparison,
  GameplayValueProvenance,
  GameplayValueFlagOperation,
} from "./gameplayValueProvenance.js";
import { gameplayValueOperationFlag } from "./gameplayValueProvenance.js";
import { snesGameplayValueStores } from "./snesGameplayValueStores.js";
import { SnesGameplayBitTestInputs } from "./snesGameplayMemoryTests.js";
import { snesGameplayAddressSelection } from "./snesGameplayAddressSelections.js";
import { snesGameplayPointerSelection } from "./snesGameplayPointerSelections.js";
import type {
  SnesGameplayOperationOrigin,
  SnesGameplayPassiveOrigin,
} from "./snesGameplayFlagOrigins.js";
import {
  snesGameplayRegisterResult,
  snesGameplayRegisterResultId,
} from "./snesGameplayRegisterResults.js";
import {
  snesGameplayStateRef as stateRef,
  type SnesGameplayInputState as State,
  type SnesGameplayInputByte as Byte,
  type SnesGameplayInputRequest as Request,
  type SnesGameplayRegisterRequest as RegisterRequest,
} from "./snesGameplayInputValue.js";

const pointId = (state: State) => `snes-state:${state.index}`;
export function snesGameplayResultFlags(state: State) {
  const source = stateRef(state.index);
  return {
    z: {
      value: state.facts_after.condition_flags.zero,
      source_ref: `${source}/facts_after/condition_flags/zero`,
    },
    n: {
      value: state.facts_after.condition_flags.negative,
      source_ref: `${source}/facts_after/condition_flags/negative`,
    },
  };
}
export function snesGameplayCarryFlag(state: State) {
  return {
    value: state.instruction.context_after.c,
    source_ref: `${stateRef(state.index)}/instruction/context_after/c`,
  };
}
export function snesGameplayRegisterValueFact(
  state: State,
  field: SnesRegisterByte,
  after: boolean,
): GameplayValueByteFact {
  const facts = after ? state.facts_after : state.facts,
    raw = rawSnesRegisterBits(
      facts,
      field,
      after ? state.instruction.context_after : state.context,
    );
  const scalar =
      field === "a_low" || field === "a_high"
        ? facts[field]
        : field === "dbr"
          ? facts.dbr_value
          : field.startsWith("x")
            ? facts.x_value
            : field.startsWith("y")
              ? facts.y_value
              : facts.d_value,
    value =
      scalar === null
        ? null
        : field === "a_low" || field === "a_high" || field === "dbr"
          ? scalar
          : field.endsWith("low")
            ? scalar & 255
            : scalar >>> 8;
  return {
    value,
    bits:
      raw.known_mask === 0
        ? null
        : { known_mask: raw.known_mask, value: raw.value },
  };
}

/** Original register queries share the Boolean evaluator's worklist, without sharing its identities. */
export class SnesGameplayValueSources {
  readonly builder: GameplayValueBuilder;
  private readonly identities = new Set<string>();
  private readonly pendingRegisterResults = new Map<
    number,
    SnesGameplayPassiveOrigin
  >();
  private readonly operations = new Map<
    number,
    {
      source: GameplayValueByte;
      node: GameplayValueFlagOperation;
    }
  >();
  private readonly frontiers: ReadonlySet<number>;
  private readonly bitTests: SnesGameplayBitTestInputs;
  private finished: GameplayValueProvenance | undefined;
  constructor(
    private readonly graph: SnesCodeDiscovery,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      512 + graph.frontiers.length * 64,
      "snes-value-source-index",
    );
    this.frontiers = new Set(
      graph.frontiers.map((frontier) => frontier.state_index),
    );
    this.bitTests = new SnesGameplayBitTestInputs(
      allocation,
      (state, value, ref) => this.constant(state, value, ref),
    );
    this.builder = new GameplayValueBuilder(
      "local-discovery-register-value",
      allocation,
    );
  }
  constant(state: State, value: number, ref: string): GameplayValueByte {
    this.allocation?.reserve(1024 + ref.length * 2, "snes-value-constant");
    return this.identity(
      this.builder.add({
        id: `snes-value:constant:${state.index}:${ref}`,
        kind: "constant",
        width_bits: 8,
        point_id: pointId(state),
        value,
        source_refs: [ref],
      }),
    );
  }
  readFact(state: State, index: number): GameplayValueByteFact {
    const read = state.data_reads[index];
    if (read === undefined) return { value: null, bits: null };
    const bits = snesGameplayReadBits(this.graph, read);
    return { value: read.value, bits };
  }
  private read(state: State, index: number): GameplayValueByte {
    this.allocation?.reserve(2048, "snes-value-read");
    const ref = `${stateRef(state.index)}/data_reads/${index}`;
    return this.identity(
      this.builder.add({
        id: `snes-value:read:${state.index}:${index}`,
        kind: "read",
        width_bits: 8,
        point_id: pointId(state),
        read_ref: ref,
        source_refs: [
          ref,
          `${stateRef(state.index)}/instruction`,
          `${stateRef(state.index)}/facts`,
        ],
      }),
    );
  }
  private unknown(query: Request, key: string): GameplayValueByte {
    this.allocation?.reserve(1024 + key.length * 2, "snes-value-unknown");
    const state = query.state;
    return this.builder.add({
      id: `snes-value:unknown:${key}`,
      kind: "unknown",
      width_bits: 8,
      point_id: pointId(state),
      value:
        query.kind === "register"
          ? snesGameplayRegisterValueFact(state, query.field, query.after)
          : this.readFact(state, query.index),
      source_refs: [
        `${stateRef(state.index)}/${query.kind === "register" && query.after ? "facts_after" : "facts"}`,
      ],
    });
  }
  missing(state: State, index: number): GameplayValueByte {
    return this.unknown(
      { kind: "read", state, index },
      `operand:${state.index}:${index}`,
    );
  }
  remember(
    query: Request,
    key: string,
    value: Byte,
    previous?: Iterable<string>,
  ): Byte {
    this.allocation?.reserve(2048 + key.length * 2, "snes-value-transport");
    const state = query.state,
      allowed =
        !this.frontiers.has(state.index) &&
        snesGameplayMemoryPurpose(state) === "data";
    if (query.kind === "read")
      return {
        ...value,
        value_source:
          allowed && state.data_reads[query.index] !== undefined
            ? this.read(state, query.index)
            : this.unknown(query, key),
      };
    const source =
      allowed && value.value_source !== undefined
        ? value.value_source
        : this.unknown(query, key);
    return {
      ...value,
      value_source: this.identity(
        this.builder.add({
          id: `snes-value:transport:${key}`,
          kind: "transport",
          width_bits: 8,
          point_id: pointId(state),
          source,
          source_refs: [
            `${stateRef(state.index)}/instruction`,
            `${stateRef(state.index)}/context`,
            `${stateRef(state.index)}/facts`,
            `${stateRef(state.index)}/facts_after`,
            ...(previous ?? []),
          ],
        }),
        this.identities.has(source.node_id),
      ),
    };
  }
  source(value: Byte): GameplayValueByte {
    if (value.value_source === undefined)
      throw new TypeError("Unowned SFC register value source");
    return value.value_source;
  }
  private knownSource(value: Byte): GameplayValueByte | null {
    const source = this.source(value);
    return this.identities.has(source.node_id) ? source : null;
  }
  private identity(
    source: GameplayValueByte,
    available = true,
  ): GameplayValueByte {
    if (available && !this.identities.has(source.node_id)) {
      this.allocation?.reserve(
        128 + source.node_id.length * 2,
        "snes-value-identity",
      );
      this.identities.add(source.node_id);
    }
    return source;
  }
  operation(state: State, node: GameplayValueFlagOperation): GameplayValueByte {
    const source = this.identity(this.builder.add(node));
    if (!this.operations.has(state.index))
      this.allocation?.reserve(192, "snes-value-operation-owner");
    this.operations.set(state.index, { source, node });
    return source;
  }
  private allows(state: State): boolean {
    return (
      !this.frontiers.has(state.index) &&
      snesGameplayMemoryPurpose(state) === "data"
    );
  }
  condition(
    state: State,
    origin: SnesGameplayOperationOrigin,
    flag: GameplayCondition["flag"],
    resolve: (query: Omit<RegisterRequest, "kind">) => Byte,
  ): boolean {
    const { producer, register, width_bits } = origin;
    if (!this.allows(state) || !this.allows(producer)) return false;
    resolve({ state: producer, field: `${register}_low`, after: true });
    const operation = this.operations.get(producer.index),
      fact =
        operation === undefined
          ? undefined
          : gameplayValueOperationFlag(operation.node, flag);
    if (
      operation === undefined ||
      operation.node.operator !== origin.operator ||
      operation.node.width_bits !== width_bits ||
      (operation.node.kind === "unary" &&
        operation.node.register !== register) ||
      fact === undefined
    )
      return false;
    this.builder.condition({
      point_id: pointId(state),
      flag,
      operation_id: operation.source.node_id,
      source_refs: [
        fact.source_ref,
        `${stateRef(state.index)}/instruction`,
        `${stateRef(producer.index)}/instruction`,
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    });
    return true;
  }
  comparisonCondition(
    state: State,
    producer: State,
    flag: "c" | "z" | "n",
    produce: () => GameplayValueComparison | null,
  ): void {
    if (!this.allows(state) || !this.allows(producer)) return;
    const comparison = produce();
    if (comparison === null) return;
    this.builder.comparison(comparison);
    this.builder.condition({
      point_id: pointId(state),
      flag,
      comparison_id: comparison.id,
      source_refs: [
        comparison.flags_after[flag].source_ref,
        `${stateRef(state.index)}/instruction`,
        `${stateRef(producer.index)}/instruction`,
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    });
  }
  memoryTestCondition(state: State, producer: State): boolean {
    if (!this.allows(state) || !this.allows(producer)) return false;
    const test = this.bitTests.capture(producer);
    if (test === null) return false;
    this.builder.memoryTest(test);
    this.builder.condition({
      point_id: pointId(state),
      flag: "z",
      memory_test_id: test.id,
      source_refs: [
        test.flags_after.z.source_ref,
        `${stateRef(state.index)}/instruction`,
        ...test.source_refs,
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    });
    return true;
  }
  registerResultCondition(
    state: State,
    origin: SnesGameplayPassiveOrigin,
    flag: "z" | "n",
  ): boolean {
    if (!this.allows(state) || !this.allows(origin.producer)) return false;
    this.allocation?.reserve(2048, "snes-register-result-condition");
    const { producer } = origin;
    if (!this.pendingRegisterResults.has(producer.index)) {
      this.allocation?.reserve(256, "snes-register-result-request");
      this.pendingRegisterResults.set(producer.index, origin);
    }
    this.builder.condition({
      point_id: pointId(state),
      flag,
      register_result_id: snesGameplayRegisterResultId(producer),
      source_refs: [
        snesGameplayResultFlags(producer)[flag].source_ref,
        `${stateRef(state.index)}/instruction`,
        `${stateRef(producer.index)}/instruction`,
        "/discovery/edges",
        "/discovery/roots",
        "/discovery/states",
      ],
    });
    return true;
  }
  private finishRegisterResults(
    resolve: (query: Omit<RegisterRequest, "kind">) => Byte,
  ): void {
    for (const origin of this.pendingRegisterResults.values()) {
      this.allocation?.reserve(1024, "snes-register-result-native-flags");
      const state = origin.producer,
        result = snesGameplayRegisterResult(origin, {
          allocation: this.allocation,
          source: (field) =>
            this.knownSource(resolve({ state, field, after: true })),
          result: (field) => snesGameplayRegisterValueFact(state, field, true),
          flags_after: snesGameplayResultFlags(state),
        });
      if (result !== null) this.builder.registerResult(result);
    }
  }
  private finishPointerSelections(
    resolve: (query: Omit<RegisterRequest, "kind">) => Byte,
    owner: {
      pointerFlow: (
        state: State,
        position: number,
      ) => GameplayMemoryFlow | null;
    },
  ): void {
    for (const state of this.graph.states) {
      if (state.status !== "decoded" || !this.allows(state)) continue;
      const selection = snesGameplayPointerSelection(state, {
        allocation: this.allocation,
        source: (field) =>
          this.knownSource(resolve({ state, field, after: false })),
        before: (field) => snesGameplayRegisterValueFact(state, field, false),
        pointerFlow: (position) => owner.pointerFlow(state, position),
      });
      if (selection !== null) this.builder.addressSelection(selection);
    }
  }
  private finishMemoryRegisterOperands(
    resolve: (query: Omit<RegisterRequest, "kind">) => Byte,
  ): void {
    for (const state of this.graph.states) {
      if (
        state.status !== "decoded" ||
        !this.allows(state) ||
        (state.instruction.mnemonic !== "TSB" &&
          state.instruction.mnemonic !== "TRB")
      )
        continue;
      const width = snesGameplayMemoryWidth(state);
      if (width === null) continue;
      this.allocation?.reserve(2048, "snes-memory-register-operand");
      const common = {
          point_id: pointId(state),
          register: "a" as const,
          source_refs: [
            `${stateRef(state.index)}/instruction`,
            `${stateRef(state.index)}/context`,
            `${stateRef(state.index)}/facts`,
          ],
        },
        low = this.source(resolve({ state, field: "a_low", after: false }));
      if (width === 8)
        this.builder.memoryRegisterOperand({
          ...common,
          width_bits: 8,
          sources: [low],
        });
      else
        this.builder.memoryRegisterOperand({
          ...common,
          width_bits: 16,
          sources: [
            low,
            this.source(resolve({ state, field: "a_high", after: false })),
          ],
        });
    }
  }
  finish(
    resolve: (query: Omit<RegisterRequest, "kind">) => Byte,
    owner: {
      pointerFlow: (
        state: State,
        position: number,
      ) => GameplayMemoryFlow | null;
    },
  ): GameplayValueProvenance {
    if (this.finished !== undefined) return this.finished;
    snesGameplayValueStores(this.graph, {
      builder: this.builder,
      allocation: this.allocation,
      allows: (state) => this.allows(state),
      value: (state, field) =>
        this.source(resolve({ state, field, after: false })),
    });
    for (const state of this.graph.states) {
      if (state.status !== "decoded" || !this.allows(state)) continue;
      const selection = snesGameplayAddressSelection(state, {
        allocation: this.allocation,
        source: (field) =>
          this.knownSource(resolve({ state, field, after: false })),
        before: (field) => snesGameplayRegisterValueFact(state, field, false),
      });
      if (selection !== null) this.builder.addressSelection(selection);
    }
    this.finishRegisterResults(resolve);
    this.finishPointerSelections(resolve, owner);
    this.finishMemoryRegisterOperands(resolve);
    this.bitTests.retain(this.builder, (state, field) =>
      this.source(resolve({ state, field, after: false })),
    );
    this.finished = this.builder.finish();
    return this.finished;
  }
}
