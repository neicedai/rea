import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import type { SnesRegisterByte } from "../snesRegisterByte.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import { GameplayBitExpressions } from "./gameplayBitExpressions.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  snesGameplayInputAddress,
  snesGameplayMemoryPurpose,
} from "./snesGameplayAccesses.js";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { SnesGameplayLocalMemory } from "./snesGameplayLocalMemory.js";
import { SnesGameplayMemoryGraph } from "./snesGameplayMemoryGraph.js";
import { SnesGameplayValueSources } from "./snesGameplayValueSources.js";
import { SnesGameplayValueQualification } from "./snesGameplayValueQualification.js";
import { snesGameplayOperationPlan } from "./snesGameplayInputOperations.js";
import { snesGameplayUnaryPlan } from "./snesGameplayUnaryValues.js";
import { snesGameplayNumericPreservationPlan } from "./snesGameplayNumericPreservation.js";
import { snesGameplayComparisonValue } from "./snesGameplayComparisonValues.js";
import { bindSnesMemoryTest } from "./snesGameplayMemoryTests.js";
import type {
  SnesGameplayOperationOrigin,
  SnesGameplayPassiveOrigin,
} from "./snesGameplayFlagOrigins.js";
import {
  snesGameplayStateRef as stateRef,
  snesGameplayFactsRefs as factsRefs,
  snesGameplayInputProof as proof,
  snesGameplayInputWithRefs as withRefs,
  snesGameplayInputRequestKey,
  type SnesGameplayInputState as State,
  type SnesGameplayInputLeaf as Leaf,
  type SnesGameplayInputByte as Byte,
  type SnesGameplayRegisterRequest as RegisterRequest,
  type SnesGameplayInputRequest as Request,
  type SnesGameplayInputPlan as Plan,
} from "./snesGameplayInputValue.js";

type Frame = { request: Request; key: string; plan: Plan | null };
const transparent = new Set([
  "NOP",
  "STA",
  "STX",
  "STY",
  "STZ",
  "CMP",
  "CPX",
  "CPY",
  "BIT",
  "TSB",
  "TRB",
  "CLC",
  "SEC",
  "CLV",
  "CLI",
  "SEI",
  "CLD",
  "SED",
]);
const transfers: Readonly<Record<string, readonly [string, string]>> = {
  TAX: ["a", "x"],
  TAY: ["a", "y"],
  TXY: ["x", "y"],
  TYX: ["y", "x"],
  TXA: ["x", "a"],
  TYA: ["y", "a"],
};
/** One memoized byte-expression evaluator owns both legacy copy projections and
 * new Boolean functions. An explicit worklist keeps long local paths stack safe. */
export class SnesGameplayInputResolver {
  readonly expressions: GameplayBitExpressions<Leaf>;
  readonly memoryTestCondition: ReturnType<typeof bindSnesMemoryTest>;
  private readonly cache = new Map<string, Byte>();
  private readonly values: SnesGameplayValueSources;
  private readonly qualification: SnesGameplayValueQualification;
  constructor(
    graph: SnesCodeDiscovery,
    protected readonly path = new SnesGameplayLocalPath(graph),
    readonly allocation?: GameplayAllocation,
    private readonly memory = new SnesGameplayLocalMemory(
      graph,
      path,
      new SnesGameplayMemoryGraph(graph, allocation),
      allocation,
    ),
  ) {
    allocation?.reserve(128, "snes-input-resolver-cache");
    this.values = new SnesGameplayValueSources(graph, allocation);
    this.qualification = new SnesGameplayValueQualification(graph, allocation);
    allocation?.reserve(128, "snes-memory-test-binding");
    this.memoryTestCondition = bindSnesMemoryTest(path, this.values);
    this.expressions = new GameplayBitExpressions(
      (left, right) => path.compare(left.state, right.state),
      allocation,
    );
  }
  byte(query: Omit<RegisterRequest, "kind">): Byte {
    return this.resolve({ ...query, kind: "register" });
  }
  read(state: State, index: number): Byte {
    return this.resolve({ kind: "read", state, index });
  }
  localOwner(branch: State, producer: State): boolean {
    const compared = this.path.compare(producer.index, branch.index);
    return compared !== null && compared <= 0;
  }
  operationCondition(
    state: State,
    origin: SnesGameplayOperationOrigin,
    flag: GameplayCondition["flag"],
  ): boolean {
    return (
      this.path.preservesValues(origin.producer.index, state.index) &&
      this.values.condition(state, origin, flag, (query) => this.byte(query))
    );
  }
  comparisonCondition(
    state: State,
    producer: State,
    flag: "c" | "z" | "n",
  ): void {
    if (!this.path.preservesValues(producer.index, state.index)) return;
    this.values.comparisonCondition(state, producer, flag, () =>
      snesGameplayComparisonValue(producer, {
        values: this.values,
        allocation: this.allocation,
        register: (query) => this.byte(query),
        read: (owner, index) => this.read(owner, index),
      }),
    );
  }
  registerResultCondition(
    state: State,
    origin: SnesGameplayPassiveOrigin,
    flag: "z" | "n",
  ): boolean {
    return (
      this.path.preservesValues(origin.producer.index, state.index) &&
      this.values.registerResultCondition(state, origin, flag)
    );
  }
  private resolve(query: Request): Byte {
    const key = snesGameplayInputRequestKey(query),
      cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    this.allocation?.reserve(384, "snes-input-resolver-worklist");
    const active = new Set<string>(),
      frames: Frame[] = [{ request: query, key, plan: null }];
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      if (this.cache.has(frame.key)) {
        frames.pop();
        active.delete(frame.key);
        continue;
      }
      if (frame.plan === null) {
        this.allocation?.reserve(1536, "snes-input-resolver-plan");
        active.add(frame.key);
        frame.plan = this.plan(frame.request);
      }
      const missing = frame.plan.dependencies.find(
        (dependency) =>
          !this.cache.has(snesGameplayInputRequestKey(dependency)),
      );
      if (missing !== undefined) {
        const dependencyKey = snesGameplayInputRequestKey(missing);
        if (active.has(dependencyKey))
          this.remember(dependencyKey, this.opaque(dependencyKey), missing);
        else {
          this.allocation?.reserve(384, "snes-input-resolver-frame");
          frames.push({ request: missing, key: dependencyKey, plan: null });
        }
        continue;
      }
      const values = frame.plan.dependencies.map((dependency) =>
        this.cache.get(snesGameplayInputRequestKey(dependency))!,
      );
      this.remember(frame.key, frame.plan.build(values), frame.request);
    }
    return this.cache.get(key)!;
  }
  private remember(key: string, value: Byte, query: Request): void {
    this.allocation?.reserve(128 + key.length * 2, "snes-input-resolver-entry");
    this.cache.set(
      key,
      this.values.remember(
        query,
        key,
        value,
        query.kind === "register" && !query.after
          ? this.qualification.references(
              query,
              this.path.previous(query.state.index)?.ref,
            )
          : undefined,
      ),
    );
  }
  private opaque(
    event: string,
    reference = event.startsWith("/") ? event : "/discovery/states",
  ): Byte {
    this.allocation?.reserve(128 + 8 * 256, "snes-input-opaque-byte");
    const source = proof(this.allocation, [reference]);
    return {
      proof: source,
      bits: Array.from({ length: 8 }, (_, bit) => ({
        expression: this.expressions.opaque(event, bit),
        transformed: false,
        proof: source,
        copy: null,
      })),
    };
  }
  private constant(value: number, ref: string, state: State): Byte {
    this.allocation?.reserve(128 + 8 * 256, "snes-input-constant-byte");
    const source = proof(this.allocation, [ref]);
    return {
      value_source: this.values.constant(state, value, ref),
      proof: source,
      bits: Array.from({ length: 8 }, (_, bit) => ({
        expression: Number((value & (1 << bit)) !== 0),
        transformed: false,
        proof: source,
        copy: null,
      })),
    };
  }
  private plan(query: Request): Plan {
    if (query.kind === "read") return this.readPlan(query.state, query.index);
    const state = query.state,
      refs = factsRefs(state);
    if (snesGameplayMemoryPurpose(state) !== "data")
      return this.unknownPlan(query);
    if (!query.after) {
      const previous = this.path.previous(state.index);
      return previous === undefined
        ? (this.qualification.plan(query, () =>
            this.opaque(
              snesGameplayInputRequestKey(query),
              `${stateRef(state.index)}/facts`,
            ),
          ) ?? this.unknownPlan(query, `${stateRef(state.index)}/facts`))
        : {
            dependencies: [{ ...query, state: previous.state, after: true }],
            build: ([value]) =>
              withRefs(this.allocation, value!, [previous.ref, ...refs], true),
          };
    }
    const owner = {
      allocation: this.allocation,
      values: this.values,
      opaque: () =>
        this.opaque(snesGameplayInputRequestKey(query), stateRef(state.index)),
    };
    return (
      snesGameplayNumericPreservationPlan(query, owner) ??
      snesGameplayUnaryPlan(query, owner) ??
      this.outputPlan(query, refs)
    );
  }
  private unknownPlan(
    query: Request,
    reference = stateRef(query.state.index),
  ): Plan {
    return {
      dependencies: [],
      build: () => this.opaque(snesGameplayInputRequestKey(query), reference),
    };
  }
  private preserved(
    query: RegisterRequest,
    refs: readonly string[],
    field = query.field,
    local = false,
  ): Plan {
    return {
      dependencies: [{ ...query, after: false, field }],
      build: ([value]) => withRefs(this.allocation, value!, refs, local),
    };
  }
  private outputPlan(query: RegisterRequest, refs: readonly string[]): Plan {
    const instruction = query.state.instruction,
      name = instruction.mnemonic,
      [prefix, part] = query.field.split("_"),
      high = part === "high";
    if (["LDA", "LDX", "LDY"].includes(name)) return this.loadPlan(query, refs);
    if (name === "XBA" && prefix === "a")
      return this.preserved(query, refs, high ? "a_low" : "a_high", true);
    const transfer = transfers[name];
    if (transfer !== undefined) return this.transferPlan(query, refs, transfer);
    if (name === "AND" || name === "ORA" || name === "EOR") {
      if (prefix !== "a") return this.preserved(query, refs);
      const width = instruction.context_before.m;
      if (width === null) return this.unknownPlan(query);
      if (high && width) return this.preserved(query, refs);
      return this.operationPlan(query, refs, name, width);
    }
    if ((name === "ADC" || name === "SBC") && prefix === "a") {
      const width = instruction.context_before.m;
      if (width !== null) {
        return this.operationPlan(query, refs, name, width);
      }
    }
    return transparent.has(name)
      ? this.preserved(query, refs)
      : this.unknownPlan(query);
  }
  private loadPlan(query: RegisterRequest, refs: readonly string[]): Plan {
    const instruction = query.state.instruction,
      name = instruction.mnemonic,
      [prefix, part] = query.field.split("_"),
      high = part === "high";
    const destination = name[2]!.toLowerCase();
    if (prefix !== destination) return this.preserved(query, refs);
    const width =
      destination === "a"
        ? instruction.context_before.m
        : instruction.context_before.x;
    if (width === null) return this.unknownPlan(query);
    if (high && width)
      return destination === "a"
        ? this.preserved(query, refs)
        : {
            dependencies: [],
            build: () =>
              this.constant(0, stateRef(query.state.index), query.state),
          };
    if (instruction.addressing_mode.startsWith("immediate"))
      return this.immediate(query.state, high ? 2 : 1, refs);
    return query.state.data_reads.length === (width ? 1 : 2)
      ? {
          dependencies: [
            { kind: "read", state: query.state, index: high ? 1 : 0 },
          ],
          build: ([value]) => withRefs(this.allocation, value!, refs, false),
        }
      : this.unknownPlan(query);
  }
  private transferPlan(
    query: RegisterRequest,
    refs: readonly string[],
    transfer: readonly [string, string],
  ): Plan {
    const instruction = query.state.instruction,
      [prefix, part] = query.field.split("_"),
      high = part === "high";
    const [source, destination] = transfer;
    if (prefix !== destination) return this.preserved(query, refs);
    const width =
      destination === "a"
        ? instruction.context_before.m
        : instruction.context_before.x;
    if (width === null) return this.unknownPlan(query);
    if (high && width)
      return destination === "a"
        ? this.preserved(query, refs)
        : {
            dependencies: [],
            build: () =>
              this.constant(0, stateRef(query.state.index), query.state),
          };
    return this.preserved(
      query,
      refs,
      `${source}_${part}` as SnesRegisterByte,
      true,
    );
  }
  private immediate(
    state: State,
    index: number,
    refs: readonly string[],
  ): Plan {
    const byte = state.instruction.source_bytes[index];
    return {
      dependencies: [],
      build: () =>
        byte === undefined
          ? this.opaque(
              `${stateRef(state.index)}:immediate:${index}`,
              stateRef(state.index),
            )
          : withRefs(
              this.allocation,
              this.constant(
                byte.value,
                `${stateRef(state.index)}/instruction/source_bytes/${index}`,
                state,
              ),
              refs,
              false,
            ),
    };
  }
  protected finishValues() {
    return this.values.finish((query) => this.byte(query), this.memory);
  }
  private operationPlan(
    query: RegisterRequest,
    refs: readonly string[],
    operation: "AND" | "ORA" | "EOR" | "ADC" | "SBC",
    narrow: boolean,
  ): Plan {
    return snesGameplayOperationPlan(
      query,
      refs,
      { operation, narrow },
      {
        allocation: this.allocation,
        expressions: this.expressions,
        values: this.values,
        opaque: (event, ref) => this.opaque(event, ref),
        constant: (state, value, ref) => this.constant(value, ref, state),
      },
    );
  }
  private readPlan(state: State, index: number): Plan {
    const read = state.data_reads[index],
      ref = `${stateRef(state.index)}/data_reads/${index}`;
    if (read === undefined || snesGameplayMemoryPurpose(state) !== "data")
      return { dependencies: [], build: () => this.opaque(ref) };
    if (read.source !== "rom" && snesGameplayInputAddress(read.cpu_address))
      return {
        dependencies: [],
        build: () => {
          const value = this.opaque(ref);
          this.allocation?.reserve(128 + 8 * 320, "snes-input-read-byte");
          return {
            proof: value.proof,
            bits: value.bits.map((bit, position) => ({
              ...bit,
              expression: this.expressions.input({
                access_ref: ref,
                state: state.index,
                bit: position,
              }),
              copy: { read: { state, index }, parent: null, local: false },
            })),
          };
        },
      };
    if (
      (read.source !== "ram" && read.source !== "wram-port") ||
      read.ram_offset === null
    )
      return {
        dependencies: [],
        build: () =>
          read.source === "rom" && read.value !== null
            ? this.constant(read.value, ref, state)
            : this.opaque(ref),
      };
    const writer = this.memory.read(state, index),
      source = writer?.write.source,
      dependencies: Request[] =
        source?.kind === "register"
          ? [
              {
                kind: "register",
                state: writer!.state,
                field: `${source.register}_${source.part}`,
                after: false,
              },
            ]
          : [];
    return {
      dependencies,
      build: ([written]) => {
        const value =
            written ??
            (source?.kind === "zero"
              ? this.constant(0, writer!.flow.write_ref, writer!.state)
              : this.opaque(ref)),
          refs =
            writer === undefined
              ? [ref, ...factsRefs(state)]
              : [ref, ...factsRefs(state), ...writer.flow.source_refs];
        this.allocation?.reserve(128 + 8 * 320, "snes-input-memory-byte");
        return {
          proof: proof(this.allocation, refs, value.proof),
          bits: value.bits.map((bit) => ({
            ...bit,
            proof: proof(this.allocation, refs, bit.proof),
            copy: {
              read: { state, index },
              parent:
                bit.copy === null
                  ? null
                  : { read: null, parent: bit.copy, local: true },
              local: false,
            },
          })),
        };
      },
    };
  }
}
