import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import type { GameplayPlayGuideOwnerQuery } from "./gameplayPlayGuideTypes.js";
import type { GameplayValueByte } from "./gameplayValueProvenance.js";
import { gameplayPhysicalWrite } from "./gameplayComparisonMemoryBindings.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayValueSourceQualificationMatches } from "./gameplayValueSourceQualification.js";
import type { GameplayStoreBeforeRead } from "./gameplayStoreBefore.js";
import {
  gameplayComparisonStateTransitionTruth,
  type GameplayComparisonStateTransition,
} from "./gameplayComparisonStateTransition.js";

type Query = Omit<GameplayPlayGuideOwnerQuery, "owner">;
export type GameplayStateBehaviorSupplier = {
  flow: GameplayMemoryFlow;
  write: GameplayAccess;
  effect: GameplayEffect;
  write_byte_position: 0 | 1 | null;
};
export type GameplayStateBehaviorSource = {
  role: "operand" | "saved-value" | "before-a" | "condition";
  read: GameplayAccess;
  output_write: GameplayAccess | null;
  path: readonly GameplayValueByte[];
  supplier: GameplayStateBehaviorSupplier | null;
  source_refs: readonly string[];
};
export type GameplayStateBehaviorBefore = {
  write: GameplayAccess;
  slot: 0 | 1 | null;
  proof:
    | { kind: "rmw-read"; read: GameplayAccess }
    | {
        kind: "store-read";
        read: GameplayAccess;
        packet: GameplayStoreBeforeRead;
      }
    | { kind: "unknown" };
};
export type GameplayStateBehaviorSubstitution = {
  original: GameplayComparisonStateTransition;
  certificates: readonly GameplayStoreBeforeRead[];
  before_input_value: number | null;
  before_satisfies: boolean | null;
  source_refs: readonly string[];
};

/** Supplement a private substitution; the original store fields and transition stay unchanged. */
export function gameplayStateBehaviorSubstitution(
  original: GameplayComparisonStateTransition,
  before: readonly GameplayStateBehaviorBefore[],
  allocation?: GameplayAllocation,
): GameplayStateBehaviorSubstitution | null {
  if (original.before_reason !== "store-has-no-before") return null;
  const operand = original.state[original.role],
    other = original.state[original.role === "lhs" ? "rhs" : "lhs"];
  if (other.kind !== "constant") return null;
  allocation?.reserve(
    768 + before.length * 128,
    "state-behavior-before-substitution",
  );
  const certificates: GameplayStoreBeforeRead[] = [];
  let value: number | null = 0;
  for (let position = 0; position < original.input_width_bits / 8; position++) {
    const part =
      operand.kind === "byte-tuple" ? operand.bytes[position] : undefined;
    if (part?.kind === "constant") {
      if (value !== null) value += part.value * 256 ** position;
      continue;
    }
    const mapping = original.byte_mapping.find(
        (item) => item.operand_slot === position,
      ),
      matches =
        mapping === undefined
          ? []
          : before.filter(
              (item) =>
                item.write.source_ref === mapping.write_ref &&
                item.slot === mapping.write_byte_position,
            );
    if (matches.length !== 1 || matches[0]!.proof.kind !== "store-read")
      return null;
    const proof = matches[0]!.proof;
    certificates.push(proof.packet);
    const byte = proof.read.value;
    if (byte === null || !Number.isInteger(byte) || byte < 0 || byte > 255)
      value = null;
    else if (value !== null) value += byte * 256 ** position;
  }
  return {
    original,
    certificates,
    before_input_value: value,
    before_satisfies: gameplayComparisonStateTransitionTruth(
      original.state.predicate,
      original.role === "lhs" ? value : other.value,
      original.role === "rhs" ? value : other.value,
    ),
    source_refs: gameplayReferences(
      allocation,
      "state-behavior-before-substitution-proof",
      original.source_refs,
      gameplayReferenceValues(certificates, (packet) => packet.source_refs),
    ),
  };
}
type Writer = Omit<GameplayStateBehaviorSupplier, "flow">;
type Trail = { byte: GameplayValueByte; previous: Trail | null };

/** Actual read suppliers remain distinct from a store target's before-value. */
export class GameplayStateBehaviorSources {
  private readonly writers: Map<string, Writer | null>;
  private readonly befores: Map<string, GameplayStoreBeforeRead | null>;
  constructor(
    readonly query: Query,
    records: readonly GameplayStoreBeforeRead[] = [],
  ) {
    query.allocation?.reserve(
      768 + query.index.effects.size * 128 + records.length * 192,
      "state-behavior-source-index",
    );
    this.writers = new Map();
    this.befores = new Map();
    for (const record of records) {
      query.allocation?.reserve(
        128 + record.write_ref.length * 2,
        "state-behavior-before-index",
      );
      this.befores.set(
        record.write_ref,
        this.befores.has(record.write_ref) ? null : record,
      );
    }
    for (const effect of query.index.effects.values()) {
      query.allocation?.reserve(
        64 + effect.point.id.length * 2,
        "state-behavior-source-effect-key",
      );
      if (
        !query.scope.has(effect.point.id) ||
        query.index.effects.get(gameplayEffectId(effect.point.id)) !== effect
      )
        continue;
      for (const write of effect.writes) {
        if (!this.actual(write) || !gameplayPhysicalWrite(effect, write))
          continue;
        query.allocation?.reserve(
          256 + write.source_ref.length * 2,
          "state-behavior-source-writer",
        );
        let position: 0 | 1 | null = null,
          count = 0;
        for (const fact of effect.write_facts)
          if (fact.write_ref === write.source_ref) {
            position = fact.byte_position;
            count++;
          }
        this.writers.set(
          write.source_ref,
          this.writers.has(write.source_ref) || count !== 1
            ? null
            : { effect, write, write_byte_position: position },
        );
      }
    }
  }
  private beforeSource(packet: GameplayStoreBeforeRead): boolean {
    const source = this.query.index.source;
    return packet.qualification === "conditional-trace-store-before"
      ? source?.platform === "nes" && source.operation === "trace_nes_code"
      : source?.platform === "snes" &&
          source.operation === "discover_snes_code";
  }
  private rmwBefore(
    effect: GameplayEffect,
    write: GameplayAccess,
    slot: 0 | 1 | null,
    allocation: GameplayAllocation | undefined,
  ): GameplayStateBehaviorBefore["proof"] {
    if (
      slot === null ||
      !this.actual(write) ||
      !gameplayPhysicalWrite(effect, write, slot)
    )
      return { kind: "unknown" };
    allocation?.reserve(
      256 + (effect.operand_reads?.length ?? 0) * 64,
      "state-behavior-rmw-before",
    );
    const operands =
        effect.operand_reads?.filter(
          (operand) => operand.byte_position === slot,
        ) ?? [],
      read =
        operands.length === 1
          ? this.query.index.accesses.get(operands[0]!.read_ref)
          : undefined;
    return read?.kind === "read" &&
      this.actual(read) &&
      read.point_id === effect.point.id &&
      read.address !== null &&
      read.space === write.space &&
      read.address === write.address
      ? { kind: "rmw-read", read }
      : { kind: "unknown" };
  }
  before(
    effect: GameplayEffect,
    write: GameplayAccess,
    slot: 0 | 1 | null,
    allocation: GameplayAllocation | undefined = this.query.allocation,
  ): GameplayStateBehaviorBefore["proof"] {
    allocation?.reserve(
      256 + effect.write_facts.length * 64,
      "state-behavior-before-write-facts",
    );
    const facts = effect.write_facts.filter(
      (fact) => fact.write_ref === write.source_ref,
    );
    if (facts.length === 1 && facts[0]!.phase === "rmw-result")
      return this.rmwBefore(effect, write, slot, allocation);
    return this.storeBefore(effect, write, slot, allocation);
  }
  private storeBefore(
    effect: GameplayEffect,
    write: GameplayAccess,
    slot: 0 | 1 | null,
    allocation: GameplayAllocation | undefined,
  ): GameplayStateBehaviorBefore["proof"] {
    const packet = this.befores.get(write.source_ref);
    if (
      packet == null ||
      packet.effect_point_id !== effect.point.id ||
      packet.write_byte_position !== slot ||
      !this.actual(write) ||
      !gameplayPhysicalWrite(effect, write, slot) ||
      !effect.write_facts.some(
        (fact) => fact.write_ref === write.source_ref && fact.phase === "store",
      ) ||
      !packet.history.point_ids.every((point) => this.query.scope.has(point))
    )
      return { kind: "unknown" };
    const read = this.query.index.accesses.get(packet.read_ref);
    if (
      !this.beforeSource(packet) ||
      read?.kind !== "read" ||
      !this.actual(read) ||
      read.point_id !== packet.read_point_id ||
      read.address === null ||
      read.space !== write.space ||
      read.address !== write.address
    )
      return { kind: "unknown" };
    allocation?.reserve(192, "state-behavior-before-binding");
    return { kind: "store-read", read, packet };
  }
  actual(access: GameplayAccess): boolean {
    const indexed = this.query.index.accesses.get(access.source_ref);
    return (
      indexed !== undefined &&
      indexed.source_ref === access.source_ref &&
      indexed.kind === access.kind &&
      access.purpose === "data" &&
      indexed.purpose === "data" &&
      indexed.point_id === access.point_id &&
      indexed.space === access.space &&
      indexed.address === access.address &&
      indexed.cpu_address === access.cpu_address &&
      indexed.value === access.value &&
      (indexed.bits === null
        ? access.bits === null
        : access.bits !== null &&
          indexed.bits.value === access.bits.value &&
          indexed.bits.known_mask === access.bits.known_mask) &&
      (access.space === "nes-ram" || access.space === "snes-wram") &&
      this.query.scope.has(access.point_id)
    );
  }
  register(point: string): readonly GameplayStateBehaviorSource[] {
    if (
      !gameplayValueSourceQualificationMatches(
        this.query.index.source,
        this.query.index.value_qualification,
      )
    )
      return [];
    const entries = this.query.index.memory_register_operands?.get(point) ?? [];
    if (entries.length !== 1 || entries[0]!.point_id !== point) return [];
    return this.values(entries[0]!.sources, "before-a");
  }
  private path(trail: Trail): GameplayValueByte[] {
    let length = 0;
    for (let part: Trail | null = trail; part !== null; part = part.previous)
      length++;
    this.query.allocation?.reserve(
      128 + length * 96,
      "state-behavior-value-path",
    );
    const path: GameplayValueByte[] = [];
    for (let part: Trail | null = trail; part !== null; part = part.previous)
      path.push(part.byte);
    return path.reverse();
  }
  private node(byte: GameplayValueByte) {
    const node = this.query.index.values.get(
      gameplayValueId(byte.node_id, this.query.allocation),
    );
    return node !== undefined &&
      this.query.scope.has(node.point_id) &&
      (node.width_bits !== 8 || byte.byte_position === 0)
      ? node
      : null;
  }
  private qualified(flow: GameplayMemoryFlow): boolean {
    const source = this.query.index.source;
    return flow.qualification === "conditional-trace-last-writer"
      ? source?.platform === "nes" && source.operation === "trace_nes_code"
      : source?.platform === "snes" &&
          source.operation === "discover_snes_code";
  }
  supplier(read: GameplayAccess): GameplayStateBehaviorSupplier | null {
    const flows = this.query.index.memory_flows?.get(read.source_ref) ?? [];
    if (flows.length !== 1) return null;
    const flow = flows[0]!,
      writer = this.writers.get(flow.write_ref);
    if (
      !this.actual(read) ||
      read.kind !== "read" ||
      !this.qualified(flow) ||
      writer == null ||
      flow.read_ref !== read.source_ref ||
      flow.read_point_id !== read.point_id ||
      flow.write_point_id !== writer.effect.point.id ||
      flow.space !== read.space ||
      flow.address !== read.address ||
      writer.write.space !== read.space ||
      writer.write.address !== read.address ||
      writer.effect.point.id === read.point_id
    )
      return null;
    this.query.allocation?.reserve(256, "state-behavior-supplier");
    return { flow, ...writer };
  }
  read(
    reference: string,
    role: GameplayStateBehaviorSource["role"],
    path: readonly GameplayValueByte[] = [],
    output_write: GameplayAccess | null = null,
  ): GameplayStateBehaviorSource | null {
    const read = this.query.index.accesses.get(reference);
    if (read?.kind !== "read" || !this.actual(read)) return null;
    this.query.allocation?.reserve(256, "state-behavior-source");
    const supplier = this.supplier(read);
    return {
      role,
      read,
      output_write,
      path,
      supplier,
      source_refs: gameplayReferences(
        this.query.allocation,
        "state-behavior-source-proof",
        [read.source_ref],
        supplier?.flow.source_refs ?? [],
        supplier?.effect.source_refs ?? [],
        gameplayReferenceValues(
          path,
          (byte) =>
            this.query.index.values.get(
              gameplayValueId(byte.node_id, this.query.allocation),
            )?.source_refs ?? [],
        ),
      ),
    };
  }
  /** One bounded structural byte witness per actual read, with no address-only traversal. */
  values(
    sources: readonly (GameplayValueByte | null)[],
    role: GameplayStateBehaviorSource["role"],
    output_write: GameplayAccess | null = null,
  ): readonly GameplayStateBehaviorSource[] {
    const allocation = this.query.allocation;
    allocation?.reserve(
      512 + sources.length * 192,
      "state-behavior-value-walk",
    );
    const pending: Trail[] = [],
      visited = new Map<string, Set<0 | 1>>(),
      reads = new Set<GameplayAccess>(),
      result: GameplayStateBehaviorSource[] = [];
    for (const byte of sources)
      if (byte !== null) pending.push({ byte, previous: null });
    for (let cursor = 0; cursor < pending.length; cursor++) {
      const trail = pending[cursor]!,
        { byte } = trail;
      if (visited.get(byte.node_id)?.has(byte.byte_position)) continue;
      allocation?.reserve(
        256 + byte.node_id.length * 2,
        "state-behavior-value-key",
      );
      const slots = visited.get(byte.node_id) ?? new Set<0 | 1>();
      slots.add(byte.byte_position);
      visited.set(byte.node_id, slots);
      const node = this.node(byte);
      if (node === null) continue;
      if (node.kind === "read") {
        const read = this.query.index.accesses.get(node.read_ref);
        if (
          read === undefined ||
          read.point_id !== node.point_id ||
          reads.has(read)
        )
          continue;
        const entry = this.read(
          node.read_ref,
          role,
          this.path(trail),
          output_write,
        );
        if (entry !== null) {
          allocation?.reserve(128, "state-behavior-value-read");
          reads.add(read);
          result.push(entry);
        }
      } else
        for (const input of gameplayValueByteInputs(node, byte.byte_position)) {
          allocation?.reserve(128, "state-behavior-value-task");
          pending.push({ byte: input, previous: trail });
        }
    }
    return result;
  }
}
