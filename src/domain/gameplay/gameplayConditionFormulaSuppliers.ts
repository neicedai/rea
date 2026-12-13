import type {
  GameplayAccess,
  GameplayEffect,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type {
  GameplayPlayGuideQuery,
  GameplayPlayGuideIndex,
} from "./gameplayPlayGuideTypes.js";
import type {
  GameplayValueByte,
  GameplayValueStore,
  GameplayMemoryRegisterOperand,
} from "./gameplayValueProvenance.js";
import { gameplayEffectId } from "./gameplayMechanicGraph.js";
import { gameplayPhysicalWrite } from "./gameplayComparisonMemoryBindings.js";
import {
  projectGameplayInputDataClues,
  type GameplayInputDataClue,
} from "./gameplayInputDataClues.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayValueSourceQualificationMatches } from "./gameplayValueSourceQualification.js";

export type GameplayConditionFormulaQuery = GameplayPlayGuideQuery & {
  index: GameplayPlayGuideIndex;
};
export type GameplayConditionFormulaReason =
  | "missing-or-unscoped"
  | "original-unknown"
  | "invalid-byte"
  | "cyclic"
  | "unknown-carry"
  | "unknown-decimal-mode"
  | "unsupported-operation"
  | "invalid-root"
  | "incomplete-word-source"
  | "unsupported-predicate"
  | "incomplete-assignment"
  | "unqualified-flow"
  | "ambiguous-supplier"
  | "missing-write-source";
export type GameplayConditionFormulaSupplier = {
  flow: GameplayMemoryFlow;
  write: GameplayAccess;
  effect: GameplayEffect;
  source_refs: readonly string[];
};
export type GameplayFormulaWriter = {
  write: GameplayAccess;
  effect: GameplayEffect;
  position: 0 | 1;
  consistent: boolean;
};
export type GameplayFormulaReadPlan =
  | { kind: "parameter" }
  | { kind: "writer"; writer: GameplayFormulaWriter }
  | { kind: "opaque"; reason: GameplayConditionFormulaReason };
export type GameplayFormulaRegisterPlan =
  | { kind: "value"; source: GameplayValueByte; source_refs: readonly string[] }
  | {
      kind: "opaque";
      reason: GameplayConditionFormulaReason;
      source_refs: readonly string[];
    };
export type GameplayFormulaWritePlan =
  | { kind: "value"; source: GameplayValueByte; source_refs: readonly string[] }
  | { kind: "certificates"; certificates: readonly GameplayInputDataClue[] }
  | {
      kind: "memory";
      effect: GameplayEffect;
      position: 0 | 1;
      certificates: readonly GameplayInputDataClue[];
    }
  | { kind: "opaque"; reason: GameplayConditionFormulaReason };
const memory = new Set([
  "INC",
  "DEC",
  "ASL",
  "LSR",
  "ROL",
  "ROR",
  "TSB",
  "TRB",
]);
function sameAccess(left: GameplayAccess, right: GameplayAccess): boolean {
  return (
    left.source_ref === right.source_ref &&
    left.point_id === right.point_id &&
    left.kind === right.kind &&
    left.purpose === right.purpose &&
    left.space === right.space &&
    left.address === right.address &&
    left.cpu_address === right.cpu_address &&
    left.value === right.value &&
    (left.bits === null
      ? right.bits === null
      : right.bits !== null &&
        left.bits.known_mask === right.bits.known_mask &&
        left.bits.value === right.bits.value)
  );
}

/** Exact admitted supplier identities only; a failed proof never becomes a fresh RAM parameter. */
export class GameplayConditionFormulaSuppliers {
  readonly allocation;
  readonly suppliers: GameplayConditionFormulaSupplier[];
  private readonly flows: Map<string, GameplayMemoryFlow[]>;
  private readonly writers: Map<string, GameplayFormulaWriter[]>;
  private readonly certificates: Map<string, GameplayInputDataClue[]>;
  private readonly seen: Set<GameplayMemoryFlow>;
  private readonly stores: ReadonlySet<GameplayValueStore>;
  private readonly registerOperands: ReadonlySet<GameplayMemoryRegisterOperand>;
  private readonly registerOperandPoints: Set<string>;
  constructor(readonly query: GameplayConditionFormulaQuery) {
    const stores = query.clues.value_provenance?.stores ?? [],
      registerOperands =
        query.clues.value_provenance?.memory_register_operands ?? [];
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(
      1024 +
        (query.clues.memory_flows?.length ?? 0) * 256 +
        query.clues.memory_accesses.length * 256 +
        query.clues.state_changes.length * 128 +
        stores.length * 128 +
        registerOperands.length * 256,
      "condition-formula-suppliers",
    );
    this.suppliers = [];
    this.flows = new Map();
    this.writers = new Map();
    this.certificates = new Map();
    this.seen = new Set();
    this.stores = new Set(stores);
    this.registerOperands = new Set(registerOperands);
    this.registerOperandPoints = new Set();
    for (const record of registerOperands)
      this.registerOperandPoints.add(record.point_id);
    for (const flow of query.clues.memory_flows ?? []) {
      const group = this.flows.get(flow.read_ref) ?? [];
      group.push(flow);
      this.flows.set(flow.read_ref, group);
    }
    for (const effect of query.clues.state_changes) this.indexWriter(effect);
    for (const clue of projectGameplayInputDataClues(query)) {
      if (clue.kind === "register" || clue.kind === "result") continue;
      this.allocation?.reserve(128, "condition-formula-certificate");
      const group = this.certificates.get(clue.write.source_ref) ?? [];
      group.push(clue);
      this.certificates.set(clue.write.source_ref, group);
    }
  }
  private indexWriter(effect: GameplayEffect) {
    for (const original of effect.writes) {
      const fact = effect.write_facts.find(
        (item) => item.write_ref === original.source_ref,
      );
      if (fact?.byte_position !== 0 && fact?.byte_position !== 1) continue;
      this.allocation?.reserve(256, "condition-formula-writer-slot");
      const write =
          this.query.index.accesses.get(original.source_ref) ?? original,
        group = this.writers.get(original.source_ref) ?? [];
      group.push({
        write,
        effect,
        position: fact.byte_position,
        consistent: sameAccess(original, write),
      });
      this.writers.set(original.source_ref, group);
    }
  }
  /** A direct output root must be resolved here, never supplied as a caller-made writer proof. */
  finalWrite(
    effect: GameplayEffect,
    writeRef: string,
    position: 0 | 1,
  ): GameplayFormulaWriter | null {
    this.allocation?.reserve(
      256 + effect.point.id.length * 2,
      "condition-formula-final-write",
    );
    const writers = this.writers.get(writeRef),
      writer = writers?.length === 1 ? writers[0] : undefined;
    let facts = 0;
    for (const fact of effect.write_facts)
      if (fact.write_ref === writeRef) facts++;
    if (
      writer === undefined ||
      writer.effect !== effect ||
      writer.position !== position ||
      !writer.consistent ||
      this.query.index.effects.get(gameplayEffectId(effect.point.id)) !==
        effect ||
      this.query.index.accesses.get(writeRef) !== writer.write ||
      !this.query.scope.has(effect.point.id) ||
      (writer.write.space !== "nes-ram" &&
        writer.write.space !== "snes-wram") ||
      (position === 1 && effect.width_bits !== 16) ||
      facts !== 1 ||
      !gameplayPhysicalWrite(effect, writer.write, position)
    )
      return null;
    return this.finalWriteSource(writer.write) ? writer : null;
  }
  private finalWriteSource(write: GameplayAccess) {
    const source = this.query.clues.source;
    return (
      source !== undefined &&
      source === this.query.index.source &&
      (write.space === "nes-ram"
        ? source.operation === "trace_nes_code" && source.platform === "nes"
        : source.operation === "discover_snes_code" &&
          source.platform === "snes")
    );
  }
  actual(read: GameplayAccess) {
    return (
      read.kind === "read" &&
      read.purpose === "data" &&
      this.query.index.accesses.get(read.source_ref) === read &&
      this.query.scope.has(read.point_id)
    );
  }
  register(
    effect: GameplayEffect,
    position: 0 | 1,
  ): GameplayFormulaRegisterPlan | null {
    this.allocation?.reserve(
      128 + effect.point.id.length * 2,
      "condition-formula-register-effect",
    );
    if (
      effect.width_bits === null ||
      !["TSB", "TRB"].includes(effect.point.mnemonic ?? "") ||
      this.query.index.effects.get(gameplayEffectId(effect.point.id)) !== effect
    )
      return {
        kind: "opaque",
        reason: "unqualified-flow",
        source_refs: effect.source_refs,
      };
    return this.registerOperand(effect.point.id, effect.width_bits, position);
  }
  registerOperand(
    point_id: string,
    width_bits: 8 | 16,
    position: 0 | 1,
  ): GameplayFormulaRegisterPlan | null {
    const records = this.query.index.memory_register_operands?.get(point_id);
    if (records === undefined || records.length === 0)
      return this.registerOperandPoints.has(point_id)
        ? {
            kind: "opaque",
            reason: "missing-or-unscoped",
            source_refs: [],
          }
        : null;
    const record = records[0]!;
    this.allocation?.reserve(
      256 + point_id.length * 2,
      "condition-formula-memory-register-operand",
    );
    if (
      records.length !== 1 ||
      !this.ownsRegisterOperand(record, point_id, width_bits)
    )
      return {
        kind: "opaque",
        reason: "unqualified-flow",
        source_refs: record.source_refs,
      };
    if (!this.query.scope.has(record.point_id))
      return {
        kind: "opaque",
        reason: "missing-or-unscoped",
        source_refs: record.source_refs,
      };
    const byte = record.sources[position];
    return byte === undefined
      ? {
          kind: "opaque",
          reason: "incomplete-word-source",
          source_refs: record.source_refs,
        }
      : { kind: "value", source: byte, source_refs: record.source_refs };
  }
  private ownsRegisterOperand(
    record: GameplayMemoryRegisterOperand,
    point_id: string,
    width_bits: 8 | 16,
  ): boolean {
    const source = this.query.clues.source,
      provenance = this.query.clues.value_provenance;
    return (
      this.registerOperands.has(record) &&
      record.point_id === point_id &&
      record.register === "a" &&
      record.width_bits === width_bits &&
      record.sources.length === record.width_bits / 8 &&
      gameplayValueSourceQualificationMatches(
        source,
        provenance?.qualification,
      ) &&
      this.query.index.value_qualification === provenance?.qualification
    );
  }
  operands(effect: GameplayEffect): readonly GameplayAccess[] | null {
    const width = effect.width_bits;
    if (
      width === null ||
      !this.query.scope.has(effect.point.id) ||
      effect.operand_reads?.length !== width / 8
    )
      return null;
    this.allocation?.reserve(
      768 + (effect.operand_reads.length + effect.write_facts.length) * 128,
      "condition-formula-memory-operands",
    );
    const result: GameplayAccess[] = [];
    for (const position of [0, 1] as const) {
      if (position >= width / 8) break;
      const refs = effect.operand_reads.filter(
          (item) => item.byte_position === position,
        ),
        facts = effect.write_facts.filter(
          (item) =>
            item.byte_position === position && item.phase === "rmw-result",
        ),
        read =
          refs.length === 1
            ? this.query.index.accesses.get(refs[0]!.read_ref)
            : undefined,
        write =
          facts.length === 1
            ? this.query.index.accesses.get(facts[0]!.write_ref)
            : undefined;
      if (
        read === undefined ||
        write === undefined ||
        !this.actual(read) ||
        !gameplayPhysicalWrite(effect, write, position) ||
        read.point_id !== effect.point.id
      )
        return null;
      result.push(read);
    }
    return result;
  }

  private qualified(flow: GameplayMemoryFlow) {
    const source = this.query.clues.source;
    return (
      source !== undefined &&
      (flow.qualification === "conditional-trace-last-writer"
        ? source.operation === "trace_nes_code" && source.platform === "nes"
        : source.operation === "discover_snes_code" &&
          source.platform === "snes")
    );
  }
  private matches(
    flow: GameplayMemoryFlow,
    read: GameplayAccess,
    writer: GameplayFormulaWriter,
  ) {
    const { write, effect } = writer;
    this.allocation?.reserve(
      128 + effect.point.id.length * 2,
      "condition-formula-effect-key",
    );
    return (
      writer.consistent &&
      this.qualified(flow) &&
      flow.source_refs.includes(read.source_ref) &&
      flow.source_refs.includes(write.source_ref) &&
      flow.read_point_id === read.point_id &&
      flow.read_ref === read.source_ref &&
      flow.write_point_id === write.point_id &&
      write.point_id === effect.point.id &&
      read.space === flow.space &&
      write.space === flow.space &&
      read.address === flow.address &&
      write.address === flow.address &&
      this.query.scope.has(write.point_id) &&
      this.query.index.accesses.get(write.source_ref) === write &&
      this.query.index.effects.get(gameplayEffectId(effect.point.id)) ===
        effect &&
      gameplayPhysicalWrite(effect, write, writer.position)
    );
  }
  read(read: GameplayAccess): GameplayFormulaReadPlan {
    if (!this.actual(read))
      return { kind: "opaque", reason: "missing-or-unscoped" };
    if (read.space !== "nes-ram" && read.space !== "snes-wram")
      return { kind: "parameter" };
    const flows = this.flows.get(read.source_ref);
    if (flows === undefined) return { kind: "parameter" };
    if (flows.length !== 1)
      return { kind: "opaque", reason: "ambiguous-supplier" };
    const flow = flows[0]!,
      writers = this.writers.get(flow.write_ref);
    if (writers?.length !== 1)
      return { kind: "opaque", reason: "ambiguous-supplier" };
    const writer = writers[0]!,
      { write, effect } = writer;
    if (!this.matches(flow, read, writer))
      return { kind: "opaque", reason: "unqualified-flow" };
    if (!this.seen.has(flow)) {
      this.allocation?.reserve(384, "condition-formula-supplier");
      this.seen.add(flow);
      this.suppliers.push({
        flow,
        write,
        effect,
        source_refs: gameplayReferences(
          this.allocation,
          "condition-formula-supplier-proof",
          flow.source_refs,
          effect.source_refs,
          [read.source_ref, write.source_ref],
        ),
      });
    }
    return { kind: "writer", writer };
  }
  private stored(
    writer: GameplayFormulaWriter,
  ): GameplayFormulaWritePlan | null {
    const { effect, write, position } = writer;
    const sources: GameplayValueByte[] = [],
      proofs: string[][] = [];
    for (const store of this.query.index.value_stores?.get(effect.point.id) ??
      []) {
      if (store.point_id !== effect.point.id || !this.stores.has(store))
        continue;
      for (const binding of store.writes)
        if (
          binding.write_ref === write.source_ref &&
          binding.byte_position === position
        ) {
          this.allocation?.reserve(128, "condition-formula-store-binding");
          sources.push(binding.source);
          proofs.push(store.source_refs);
        }
    }
    if (sources.length > 0) {
      const first = sources[0]!;
      if (
        sources.some(
          (source) =>
            source.node_id !== first.node_id ||
            source.byte_position !== first.byte_position,
        )
      )
        return { kind: "opaque", reason: "ambiguous-supplier" };
      if (
        this.query.index.value_qualification !==
          this.query.clues.value_provenance?.qualification ||
        this.query.clues.source !== this.query.index.source ||
        !gameplayValueSourceQualificationMatches(
          this.query.clues.source,
          this.query.clues.value_provenance?.qualification,
        )
      )
        return { kind: "opaque", reason: "unqualified-flow" };
      return {
        kind: "value",
        source: first,
        source_refs: gameplayReferences(
          this.allocation,
          "condition-formula-store-proof",
          gameplayReferenceValues(proofs, (proof) => proof),
        ),
      };
    }
    return null;
  }

  write(writer: GameplayFormulaWriter): GameplayFormulaWritePlan {
    const { write, effect, position } = writer;
    if (
      !writer.consistent ||
      !this.query.scope.has(effect.point.id) ||
      !gameplayPhysicalWrite(effect, write, position)
    )
      return { kind: "opaque", reason: "unqualified-flow" };
    const stored = this.stored(writer);
    if (stored !== null) return stored;
    const certificates = this.certificates.get(write.source_ref);
    return memory.has(effect.point.mnemonic ?? "")
      ? { kind: "memory", effect, position, certificates: certificates ?? [] }
      : certificates !== undefined
        ? { kind: "certificates", certificates }
        : { kind: "opaque", reason: "missing-write-source" };
  }
}
