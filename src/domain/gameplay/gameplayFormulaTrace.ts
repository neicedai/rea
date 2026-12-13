import type { GameplayAccess } from "./cartridgeGameplay.js";
import type {
  GameplayFormulaByte,
  GameplayFormulaTask,
  GameplayFormulaOrigin,
} from "./gameplayFormulaTask.js";
import type {
  GameplayConditionFormulaQuery,
  GameplayConditionFormulaSupplier,
  GameplayConditionFormulaReason,
} from "./gameplayConditionFormulaSuppliers.js";
import { gameplayOperationByteInputs } from "./gameplayOperationByteInputs.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";

export type GameplayFormulaTraceRoot =
  | { kind: "byte"; byte: GameplayFormulaByte; role: string; slot: 0 | 1 }
  | {
      kind: "producer";
      task: GameplayFormulaTask;
      flag: "c" | "z" | "n" | "v";
      role: string;
    };
export type GameplayFormulaTraceNode = {
  id: number;
  origin:
    | GameplayFormulaOrigin
    | Readonly<{
        kind: "flag-producer";
        producer: GameplayFormulaOrigin;
        flag: "c" | "z" | "n" | "v";
      }>;
  byte_position: 0 | 1 | null;
  reason: GameplayConditionFormulaReason | null;
  source_refs: readonly string[];
};
export type GameplayFormulaTraceEdge = {
  from: number;
  to: number;
  kind:
    | "value"
    | "operation"
    | "write-source"
    | "supplier"
    | "memory-operand"
    | "register-source"
    | "certificate"
    | "producer-operand";
  role: string;
  slot: 0 | 1 | null;
  supplier: GameplayConditionFormulaSupplier | null;
  source_refs: readonly string[];
};
export type GameplayFormulaTrace = {
  context: Pick<GameplayConditionFormulaQuery, "index" | "scope" | "labels"> & {
    source: GameplayConditionFormulaQuery["clues"]["source"];
    value_provenance: GameplayConditionFormulaQuery["clues"]["value_provenance"];
    value_qualification: GameplayConditionFormulaQuery["index"]["value_qualification"];
  };
  nodes: readonly GameplayFormulaTraceNode[];
  edges: readonly GameplayFormulaTraceEdge[];
  roots: readonly { node: number; role: string; slot: 0 | 1 | null }[];
};
type Query = {
  tasks: readonly GameplayFormulaTask[];
  suppliers: readonly GameplayConditionFormulaSupplier[];
  cuts?: ReadonlySet<GameplayFormulaTask>;
  context: GameplayConditionFormulaQuery;
  allocation: GameplayAllocation | undefined;
};
type Port = { byte: GameplayFormulaByte; role: string; slot: 0 | 1 | null };
let originalTraces: WeakSet<object> | undefined;

export function gameplayFormulaTraceMatches(
  trace: GameplayFormulaTrace,
  query: GameplayConditionFormulaQuery,
): boolean {
  return (
    originalTraces?.has(trace) === true &&
    trace.context.index === query.index &&
    trace.context.scope === query.scope &&
    trace.context.labels === query.labels &&
    trace.context.source === query.clues.source &&
    query.index.source === query.clues.source &&
    trace.context.value_provenance === query.clues.value_provenance &&
    trace.context.value_qualification === query.index.value_qualification &&
    query.clues.value_provenance?.qualification ===
      query.index.value_qualification
  );
}

/** A read-only byte-port view of the one compiled task graph, preserving origins lost by alias plans. */
class Trace {
  readonly nodes: GameplayFormulaTraceNode[];
  readonly edges: GameplayFormulaTraceEdge[];
  readonly roots: GameplayFormulaTrace["roots"][number][];
  private readonly originals: Set<GameplayFormulaTask>;
  private readonly ids: Map<GameplayFormulaTask, Map<number, number>>;
  private readonly queue: {
    task: GameplayFormulaTask;
    position: 0 | 1;
    id: number;
  }[];
  private readonly suppliers: Map<
    GameplayAccess,
    GameplayConditionFormulaSupplier
  >;
  constructor(private readonly query: Query) {
    query.allocation?.reserve(
      1024 + query.tasks.length * 512 + query.suppliers.length * 192,
      "condition-formula-trace-index",
    );
    this.nodes = [];
    this.edges = [];
    this.roots = [];
    this.originals = new Set(query.tasks);
    this.ids = new Map();
    this.queue = [];
    this.suppliers = new Map();
    for (const supplier of query.suppliers) {
      const read = query.context.index.accesses.get(supplier.flow.read_ref);
      if (read !== undefined) this.suppliers.set(read, supplier);
    }
  }
  private stopped(task: GameplayFormulaTask) {
    return this.query.cuts?.has(task)
      ? "cyclic"
      : task.plan.kind === "unknown"
        ? task.plan.reason
        : null;
  }
  private node(byte: GameplayFormulaByte): number {
    const { task, position } = byte;
    if (
      !this.originals.has(task) ||
      task.bits === null ||
      position * 8 >= task.width
    )
      throw new TypeError(
        "Formula trace requires an original compiled byte port",
      );
    const old = this.ids.get(task)?.get(position);
    if (old !== undefined) return old;
    this.query.allocation?.reserve(512, "condition-formula-trace-node");
    const id = this.nodes.length,
      ports = this.ids.get(task) ?? new Map<number, number>();
    ports.set(position, id);
    this.ids.set(task, ports);
    this.nodes.push({
      id,
      origin: task.origin,
      byte_position: position,
      reason: this.stopped(task),
      source_refs: task.source_refs,
    });
    this.queue.push({ task, position, id });
    return id;
  }
  private connect(
    to: number,
    port: Port,
    kind: GameplayFormulaTraceEdge["kind"],
    supplier: GameplayConditionFormulaSupplier | null = null,
  ) {
    this.query.allocation?.reserve(320, "condition-formula-trace-edge");
    this.edges.push({
      from: this.node(port.byte),
      to,
      kind,
      role: port.role,
      slot: port.slot,
      supplier,
      source_refs: gameplayReferences(
        this.query.allocation,
        "condition-formula-trace-edge-proof",
        this.nodes[to]!.source_refs,
        supplier?.source_refs ?? [],
      ),
    });
  }
  private operation(task: GameplayFormulaTask, position: 0 | 1): Port[] {
    const plan = task.plan;
    if (plan.kind !== "operation") return [];
    const ports: Port[] = [];
    for (const source of gameplayValueByteInputs(plan.source, position)) {
      const byte = task.deps.find(
        (candidate) =>
          candidate.task.origin.kind === "value" &&
          candidate.task.origin.node.id === source.node_id &&
          candidate.position === source.byte_position,
      );
      if (byte !== undefined)
        ports.push({
          byte,
          role: "original-value-byte",
          slot: source.byte_position,
        });
    }
    return ports;
  }
  private memory(task: GameplayFormulaTask, position: 0 | 1): Port[] {
    const plan = task.plan;
    if (plan.kind !== "memory") return [];
    const name = plan.effect.point.mnemonic,
      logical = name === "TSB" || name === "TRB",
      ports: Port[] = [];
    for (const port of gameplayOperationByteInputs(
      {
        kind: logical ? "logical" : "unary",
        operator: name ?? "",
        width_bits: task.width,
      },
      position,
    )) {
      const values = port.side === "right" ? plan.register_inputs : plan.inputs,
        byte = values[port.position];
      if (byte !== undefined)
        ports.push({
          byte,
          role: port.side === "right" ? "before-a" : "actual-memory-operand",
          slot: port.position,
        });
    }
    return ports;
  }
  private ordinary(task: GameplayFormulaTask, position: 0 | 1): Port[] {
    const plan = task.plan;
    if (plan.kind === "alias")
      return [
        {
          byte: plan.input,
          role: "original-source",
          slot: plan.input.position,
        },
      ];
    if (plan.kind === "operation") return this.operation(task, position);
    if (plan.kind === "memory") return this.memory(task, position);
    if (plan.kind === "register")
      return plan.base !== null
        ? [{ byte: plan.base, role: "complete-before-a", slot: plan.position }]
        : plan.reads.map(({ byte, input }) => ({
            byte,
            role: "selected-input-bits",
            slot: input.byte_position,
          }));
    if (plan.kind === "certificates")
      return [
        ...(plan.base === null
          ? []
          : [
              {
                byte: plan.base,
                role: "original-base",
                slot: plan.base.position,
              },
            ]),
        ...[...plan.reads.values()].map((byte) => ({
          byte,
          role: "original-bit-certificate",
          slot: byte.position,
        })),
      ];
    return [];
  }
  private supplier(
    task: GameplayFormulaTask,
    port: Port,
  ): GameplayConditionFormulaSupplier | null {
    if (task.origin.kind !== "read" || port.byte.task.origin.kind !== "write")
      return null;
    const supplier = this.suppliers.get(task.origin.access),
      writer = port.byte.task.origin;
    return supplier !== undefined &&
      supplier.write === writer.write &&
      supplier.effect === writer.effect &&
      supplier.flow.read_ref === task.origin.access.source_ref
      ? supplier
      : null;
  }
  private kind(
    task: GameplayFormulaTask,
    supplier: GameplayConditionFormulaSupplier | null,
  ): GameplayFormulaTraceEdge["kind"] {
    if (supplier !== null) return "supplier";
    if (task.origin.kind === "write") return "write-source";
    if (task.plan.kind === "operation") return "operation";
    if (task.plan.kind === "memory") return "memory-operand";
    if (task.plan.kind === "register") return "register-source";
    if (task.plan.kind === "certificates") return "certificate";
    return "value";
  }
  private producer(
    root: Extract<GameplayFormulaTraceRoot, { kind: "producer" }>,
  ) {
    if (!this.originals.has(root.task) || root.task.bits === null)
      throw new TypeError(
        "Formula trace requires its original compiled producer",
      );
    this.query.allocation?.reserve(512, "condition-formula-trace-producer");
    const id = this.nodes.length,
      reason = this.stopped(root.task);
    this.nodes.push({
      id,
      origin: {
        kind: "flag-producer",
        producer: root.task.origin,
        flag: root.flag,
      },
      byte_position: null,
      reason,
      source_refs: root.task.source_refs,
    });
    this.roots.push({ node: id, role: root.role, slot: null });
    if (reason !== null) return;
    // Producer operands are evidence inputs of this native flag, never a fabricated final-write/read.
    this.query.allocation?.reserve(
      1024 + root.task.deps.length * 192,
      "condition-formula-trace-flag-ports",
    );
    for (const port of this.producerPorts(root))
      this.connect(id, port, "producer-operand");
  }
  private producerPorts(
    root: Extract<GameplayFormulaTraceRoot, { kind: "producer" }>,
  ): Port[] {
    const plan = root.task.plan,
      position = root.task.width === 16 ? 1 : 0;
    if (plan.kind !== "operation" && plan.kind !== "memory") return [];
    const operator =
      plan.kind === "operation"
        ? plan.source.operator
        : plan.effect.point.mnemonic;
    if (
      root.flag === "c" &&
      ["ASL", "ROL", "LSR", "ROR"].some((name) => name === operator)
    ) {
      const slot = operator === "ASL" || operator === "ROL" ? position : 0,
        byte = plan.inputs[slot];
      return byte === undefined
        ? []
        : [{ byte, role: "native-c-before-bit", slot }];
    }
    if (root.flag === "n")
      return plan.kind === "operation"
        ? this.operation(root.task, position)
        : this.memory(root.task, position);
    const result: Port[] = [];
    const groups =
      plan.kind === "operation"
        ? ([
            ["left", plan.left],
            ["right", plan.right],
            ["sources", plan.inputs],
          ] as const)
        : ([
            ["actual-memory-operand", plan.inputs],
            ["before-a", plan.register_inputs],
          ] as const);
    for (const [role, bytes] of groups)
      for (const [slot, byte] of bytes.entries())
        result.push({ byte, role, slot: slot === 0 ? 0 : 1 });
    return result;
  }
  build(roots: readonly GameplayFormulaTraceRoot[]): GameplayFormulaTrace {
    this.query.allocation?.reserve(
      128 + roots.length * 128,
      "condition-formula-trace-roots",
    );
    for (const root of roots) {
      if (root.kind === "producer") this.producer(root);
      else
        this.roots.push({
          node: this.node(root.byte),
          role: root.role,
          slot: root.slot,
        });
    }
    for (let position = 0; position < this.queue.length; position++) {
      const { task, position: slot, id } = this.queue[position]!;
      if (this.stopped(task) !== null) continue;
      this.query.allocation?.reserve(
        1024 + task.deps.length * 256,
        "condition-formula-trace-ports",
      );
      for (const port of this.ordinary(task, slot)) {
        const supplier = this.supplier(task, port);
        if (
          task.origin.kind === "read" &&
          port.byte.task.origin.kind === "write" &&
          supplier === null
        )
          continue;
        this.connect(id, port, this.kind(task, supplier), supplier);
      }
    }
    return {
      context: {
        index: this.query.context.index,
        scope: this.query.context.scope,
        labels: this.query.context.labels,
        source: this.query.context.clues.source,
        value_provenance: this.query.context.clues.value_provenance,
        value_qualification: this.query.context.index.value_qualification,
      },
      nodes: this.nodes,
      edges: this.edges,
      roots: this.roots,
    };
  }
}

export function gameplayFormulaTrace(
  roots: readonly GameplayFormulaTraceRoot[],
  query: Query,
): GameplayFormulaTrace {
  const result = new Trace(query).build(roots);
  query.allocation?.reserve(256, "condition-formula-trace-owner");
  originalTraces ??= new WeakSet();
  originalTraces.add(result);
  for (const node of result.nodes) {
    Object.freeze(node.origin);
    Object.freeze(node);
  }
  for (const edge of result.edges) Object.freeze(edge);
  for (const root of result.roots) Object.freeze(root);
  Object.freeze(result.nodes);
  Object.freeze(result.edges);
  Object.freeze(result.roots);
  Object.freeze(result.context);
  return Object.freeze(result);
}
