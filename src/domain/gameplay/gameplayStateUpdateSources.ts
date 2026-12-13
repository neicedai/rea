import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayEffect } from "./cartridgeGameplay.js";
import type { GameplayConditionFormulaValues } from "./gameplayConditionFormulaValues.js";
import type { GameplayFormulaPlan } from "./gameplayFormulaTask.js";
import type {
  GameplayFormulaTrace,
  GameplayFormulaTraceNode,
} from "./gameplayFormulaTrace.js";
import type { GameplayInputDataClue } from "./gameplayInputDataClues.js";
import type { GameplayStateUpdateOutput } from "./gameplayStateUpdateRelations.js";

type Field = { owner: object; key: string | number; value: unknown };
type MapEntry = {
  map: ReadonlyMap<string, unknown>;
  key: string;
  value: unknown;
};
type Member = {
  owner: object;
  key: string;
  values: readonly unknown[];
  member: object;
};
type Query = GameplayConditionFormulaValues["query"];

/** Snapshot only admitted typed records selected by this compiled trace, never a raw report or ambient state. */
export class GameplayStateUpdateSources {
  private readonly fields: Field[];
  private readonly maps: MapEntry[];
  private readonly members: Member[];
  private readonly pending: object[];
  private readonly seen: Set<object>;
  private valid = true;
  constructor(
    graph: GameplayConditionFormulaValues,
    trace: GameplayFormulaTrace,
    outputs: readonly GameplayStateUpdateOutput[],
  ) {
    const allocation = graph.allocation;
    allocation?.reserve(
      1536 + trace.nodes.length * 128 + graph.tasks.length * 64,
      "state-update-source-snapshot",
    );
    this.fields = [];
    this.maps = [];
    this.members = [];
    this.pending = [];
    this.seen = new Set();
    const origins = new Set(trace.nodes.map((node) => node.origin));
    if (graph.query.clues.source !== undefined) {
      this.field(graph.query.clues.source, "platform", allocation);
      this.field(graph.query.clues.source, "operation", allocation);
    }
    for (const task of graph.tasks)
      if (origins.has(task.origin)) {
        this.origin(task.origin, graph.query, allocation);
        this.plan(task.plan, graph.query, allocation);
      }
    for (const edge of trace.edges)
      if (edge.supplier !== null) this.retain(edge.supplier.flow, allocation);
    for (const output of outputs) {
      this.retain(output.read, allocation);
      this.retain(output.write, allocation);
      if (output.before.proof.kind === "store-read") {
        this.retain(output.before.proof.packet, allocation);
        this.member(
          graph.query.clues,
          "store_before_reads",
          output.before.proof.packet,
          allocation,
        );
      }
    }
    this.drain(allocation);
    this.pending.length = 0;
    this.seen.clear();
  }
  private field(
    owner: object,
    key: string | number,
    allocation: GameplayAllocation | undefined,
  ) {
    allocation?.reserve(128, "state-update-source-field");
    this.fields.push({ owner, key, value: Reflect.get(owner, key) });
  }
  private retain(value: object, allocation: GameplayAllocation | undefined) {
    allocation?.reserve(96, "state-update-source-record");
    this.pending.push(value);
  }
  private drain(allocation: GameplayAllocation | undefined) {
    for (let cursor = 0; cursor < this.pending.length; cursor++) {
      const value = this.pending[cursor]!;
      if (this.seen.has(value)) continue;
      // Record keys are bounded by the admitted domain schemas; arrays are prepaid by their retained length.
      allocation?.reserve(
        2048 + (Array.isArray(value) ? value.length * 192 : 0),
        "state-update-source-record-fields",
      );
      this.seen.add(value);
      if (Array.isArray(value)) this.field(value, "length", allocation);
      for (const key of Object.keys(value)) {
        this.field(value, key, allocation);
        const child: unknown = Reflect.get(value, key);
        if (child !== null && typeof child === "object")
          this.retain(child, allocation);
      }
    }
  }
  private member(
    owner: object | undefined,
    key: string,
    member: object,
    allocation: GameplayAllocation | undefined,
  ) {
    const values: unknown =
      owner === undefined ? undefined : Reflect.get(owner, key);
    if (owner === undefined || !Array.isArray(values)) {
      this.valid = false;
      return;
    }
    allocation?.reserve(192, "state-update-source-membership");
    this.members.push({ owner, key, values, member });
  }
  private indexed(
    query: Query,
    effect: GameplayEffect,
    kind: "value_stores" | "memory_register_operands",
    allocation: GameplayAllocation | undefined,
  ) {
    this.field(query.index, kind, allocation);
    const map = query.index[kind],
      values = map?.get(effect.point.id);
    if (map === undefined) return;
    allocation?.reserve(192, "state-update-source-map-entry");
    this.maps.push({ map, key: effect.point.id, value: values });
    if (values === undefined) return;
    this.retain(values, allocation);
    for (const record of values) {
      this.member(
        query.clues.value_provenance,
        kind === "value_stores" ? "stores" : kind,
        record,
        allocation,
      );
      if (kind === "value_stores") {
        this.field(record, "register", allocation);
        this.field(record, "source_kind", allocation);
      }
    }
  }
  private effect(
    effect: GameplayEffect,
    query: Query,
    allocation: GameplayAllocation | undefined,
  ) {
    this.retain(effect, allocation);
    // These optional operands also affect compilation when an omitted field is subsequently added.
    this.field(effect, "operand_reads", allocation);
    this.field(effect, "register_inputs", allocation);
    this.indexed(query, effect, "value_stores", allocation);
    this.indexed(query, effect, "memory_register_operands", allocation);
  }
  private origin(
    origin: GameplayFormulaTraceNode["origin"],
    query: Query,
    allocation: GameplayAllocation | undefined,
  ) {
    const actual = origin.kind === "flag-producer" ? origin.producer : origin;
    if (actual.kind === "value") this.retain(actual.node, allocation);
    else if (actual.kind === "read") this.retain(actual.access, allocation);
    else if (actual.kind === "write") {
      this.effect(actual.effect, query, allocation);
      this.retain(actual.write, allocation);
    } else if (actual.kind === "memory" || actual.kind === "register")
      this.effect(actual.effect, query, allocation);
  }
  private certificate(
    part: GameplayInputDataClue,
    query: Query,
    allocation: GameplayAllocation | undefined,
  ) {
    if (part.kind === "register") {
      this.retain(part.register_input, allocation);
      return;
    }
    const inventory =
      part.kind === "copy"
        ? "input_state_links"
        : part.kind === "result"
          ? "input_result_links"
          : part.kind === "bit"
            ? "input_bit_links"
            : "input_pair_links";
    this.retain(part.link, allocation);
    this.field(part.link, "byte_position", allocation);
    this.member(query.clues, inventory, part.link, allocation);
  }
  private plan(
    plan: GameplayFormulaPlan,
    query: Query,
    allocation: GameplayAllocation | undefined,
  ) {
    if (plan.kind === "operation") this.retain(plan.source, allocation);
    if (plan.kind === "certificates")
      for (const part of plan.certificates)
        this.certificate(part, query, allocation);
  }
  matches(allocation: GameplayAllocation | undefined): boolean {
    allocation?.reserve(128, "state-update-source-current-semantics");
    if (
      !this.valid ||
      this.fields.some(
        (part) => Reflect.get(part.owner, part.key) !== part.value,
      ) ||
      this.maps.some((part) => part.map.get(part.key) !== part.value)
    )
      return false;
    for (const part of this.members) {
      if (Reflect.get(part.owner, part.key) !== part.values) return false;
      let count = 0;
      for (const value of part.values) {
        allocation?.reserve(0, "state-update-source-current-member");
        if (value === part.member) count++;
        else if (
          part.key === "store_before_reads" &&
          value !== null &&
          typeof value === "object" &&
          Reflect.get(value, "write_ref") ===
            Reflect.get(part.member, "write_ref")
        )
          return false;
      }
      if (count !== 1) return false;
    }
    return true;
  }
}
