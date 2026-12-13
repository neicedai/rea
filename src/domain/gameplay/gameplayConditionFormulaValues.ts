import type { GameplayAccess, GameplayEffect } from "./cartridgeGameplay.js";
import type {
  GameplayValueByte,
  GameplayValueNode,
} from "./gameplayValueProvenance.js";
import type { GameplayInputDataClue } from "./gameplayInputDataClues.js";
import type { GameplaySensitivityFunctions } from "./gameplaySensitivityFunctions.js";
import { gameplayConditionFormulaProofBits } from "./gameplayConditionFormulaProofs.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayFormulaInputClosure } from "./gameplayFormulaInputClosure.js";
import {
  GameplayConditionFormulaSuppliers,
  type GameplayConditionFormulaQuery,
  type GameplayConditionFormulaReason,
  type GameplayFormulaWriter,
} from "./gameplayConditionFormulaSuppliers.js";

type Functions = GameplaySensitivityFunctions<
  { access: GameplayAccess },
  GameplayConditionFormulaReason
>;
import {
  gameplayFormulaTaskOrigin,
  type GameplayFormulaTask as Task,
  type GameplayFormulaPlan as Plan,
  type GameplayFormulaByte,
} from "./gameplayFormulaTask.js";
export type { GameplayFormulaByte } from "./gameplayFormulaTask.js";
import {
  gameplayFormulaTrace,
  type GameplayFormulaTraceRoot,
} from "./gameplayFormulaTrace.js";

/** One iterative graph owns value, physical supplier and actual-read identities. */
export class GameplayConditionFormulaValues {
  readonly allocation;
  readonly suppliers: GameplayConditionFormulaSuppliers;
  readonly tasks: Task[];
  readonly inputs: GameplayAccess[];
  private readonly values: Map<GameplayValueNode, Task>;
  private readonly reads: Map<GameplayAccess, Task>;
  private readonly writes: Map<GameplayAccess, Task>;
  private readonly memories: Map<GameplayEffect, Task>;
  private readonly seenInputs: Set<GameplayAccess>;
  private readonly originals: ReadonlySet<GameplayValueNode>;
  private compiledCuts: ReadonlySet<Task> | undefined;
  constructor(
    readonly query: GameplayConditionFormulaQuery,
    readonly functions: Functions,
  ) {
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(
      1024 + (query.clues.value_provenance?.nodes.length ?? 0) * 128,
      "condition-formula-values",
    );
    this.suppliers = new GameplayConditionFormulaSuppliers(query);
    this.tasks = [];
    this.inputs = [];
    this.values = new Map();
    this.reads = new Map();
    this.writes = new Map();
    this.memories = new Map();
    this.seenInputs = new Set();
    this.originals = new Set(query.clues.value_provenance?.nodes ?? []);
  }
  private add(plan: Plan, width: 8 | 16, refs: readonly string[] = []): Task {
    this.allocation?.reserve(512, "condition-formula-task");
    const task: Task = {
      origin: gameplayFormulaTaskOrigin(plan),
      plan,
      width,
      deps: [],
      bits: null,
      source_refs: refs,
    };
    this.tasks.push(task);
    return task;
  }
  unknown(reason: GameplayConditionFormulaReason): GameplayFormulaByte {
    return { task: this.add({ kind: "unknown", reason }, 8), position: 0 };
  }
  value(source: GameplayValueByte | null): GameplayFormulaByte {
    if (source === null) return this.unknown("original-unknown");
    const node = this.query.index.values.get(
      gameplayValueId(source.node_id, this.allocation),
    );
    if (
      node === undefined ||
      !this.originals.has(node) ||
      !this.query.scope.has(node.point_id)
    )
      return this.unknown("missing-or-unscoped");
    if (
      (source.byte_position !== 0 && source.byte_position !== 1) ||
      (source.byte_position === 1 && node.width_bits !== 16)
    )
      return this.unknown("invalid-byte");
    let task = this.values.get(node);
    if (task === undefined) {
      task = this.add(
        { kind: "value", source: node },
        node.width_bits,
        node.source_refs,
      );
      this.values.set(node, task);
    }
    return { task, position: source.byte_position };
  }
  read(access: GameplayAccess): GameplayFormulaByte {
    let task = this.reads.get(access);
    if (task === undefined) {
      task = this.add({ kind: "read", access }, 8, [access.source_ref]);
      this.reads.set(access, task);
    }
    return { task, position: 0 };
  }
  memory(effect: GameplayEffect): Task {
    let task = this.memories.get(effect);
    if (task === undefined) {
      task = this.add(
        { kind: "memory", effect, inputs: [], register_inputs: [] },
        effect.width_bits ?? 8,
        effect.source_refs,
      );
      this.memories.set(effect, task);
    }
    return task;
  }
  private writer(writer: GameplayFormulaWriter): GameplayFormulaByte {
    let task = this.writes.get(writer.write);
    if (task === undefined) {
      task = this.add({ kind: "writer", writer }, 8, writer.effect.source_refs);
      this.writes.set(writer.write, task);
    }
    return { task, position: 0 };
  }
  /** Root the original physical output, independently of any later read or condition. */
  write(
    effect: GameplayEffect,
    writeRef: string,
    position: 0 | 1,
  ): GameplayFormulaByte | null {
    const writer = this.suppliers.finalWrite(effect, writeRef, position);
    return writer === null ? null : this.writer(writer);
  }
  /** Structural root ancestry is distinct from Boolean support and survives annihilating masks. */
  inputsFor(byte: GameplayFormulaByte): readonly GameplayAccess[] {
    this.allocation?.reserve(128, "condition-formula-root-context");
    return gameplayFormulaInputClosure(byte, {
      reads: this.seenInputs,
      tasks: this.tasks,
      allocation: this.allocation,
    });
  }
  trace(roots: readonly GameplayFormulaTraceRoot[]) {
    return gameplayFormulaTrace(roots, {
      tasks: this.tasks,
      suppliers: this.suppliers.suppliers,
      context: this.query,
      allocation: this.allocation,
      ...(this.compiledCuts === undefined ? {} : { cuts: this.compiledCuts }),
    });
  }
  private valuePlan(task: Task, source: GameplayValueNode) {
    if (source.kind === "constant")
      task.plan = { kind: "constant", value: source.value };
    else if (source.kind === "unknown")
      task.plan = { kind: "unknown", reason: "original-unknown" };
    else if (source.kind === "read") {
      const access = this.query.index.accesses.get(source.read_ref);
      task.plan =
        access !== undefined && access.point_id === source.point_id
          ? { kind: "alias", input: this.read(access) }
          : { kind: "unknown", reason: "missing-or-unscoped" };
    } else if (source.kind === "transport")
      task.plan = { kind: "alias", input: this.value(source.source) };
    else {
      this.allocation?.reserve(512, "condition-formula-operation-inputs");
      task.plan = {
        kind: "operation",
        source,
        left:
          source.kind === "unary"
            ? []
            : source.left.map((value) => this.value(value)),
        right:
          source.kind === "unary"
            ? []
            : source.right.map((value) => this.value(value)),
        inputs:
          source.kind === "unary"
            ? source.sources.map((value) => this.value(value))
            : [],
      };
    }
  }
  private readPlan(task: Task, access: GameplayAccess) {
    const plan = this.suppliers.read(access);
    if (plan.kind === "opaque")
      task.plan = { kind: "unknown", reason: plan.reason };
    else if (plan.kind === "writer")
      task.plan = { kind: "alias", input: this.writer(plan.writer) };
    else {
      const candidate = this.query.index.inputs.get(access.source_ref);
      if (
        candidate?.point_id === access.point_id &&
        !this.seenInputs.has(access)
      ) {
        this.allocation?.reserve(128, "condition-formula-input");
        this.seenInputs.add(access);
        this.inputs.push(access);
      }
    }
  }
  private certificatePlan(
    task: Task,
    certificates: readonly GameplayInputDataClue[],
    base: GameplayFormulaByte | null,
  ) {
    this.allocation?.reserve(
      256 + certificates.length * 256,
      "condition-formula-certificate-inputs",
    );
    const reads = new Map<GameplayAccess, GameplayFormulaByte>();
    for (const certificate of certificates) {
      reads.set(certificate.read, this.read(certificate.read));
      if (certificate.kind === "pair")
        reads.set(certificate.other_read, this.read(certificate.other_read));
    }
    task.plan = { kind: "certificates", certificates, reads, base };
    task.source_refs = gameplayReferences(
      this.allocation,
      "condition-formula-certificate-proof",
      task.source_refs,
      gameplayReferenceValues(certificates, (item) => item.source_refs),
    );
  }
  private writerPlan(task: Task, writer: GameplayFormulaWriter) {
    const plan = this.suppliers.write(writer);
    if (plan.kind === "value") {
      task.plan = { kind: "alias", input: this.value(plan.source) };
      task.source_refs = gameplayReferences(
        this.allocation,
        "condition-formula-store-proof",
        task.source_refs,
        plan.source_refs,
      );
    } else if (plan.kind === "memory") {
      const base = { task: this.memory(plan.effect), position: plan.position };
      if (plan.certificates.length === 0)
        task.plan = { kind: "alias", input: base };
      else this.certificatePlan(task, plan.certificates, base);
    } else if (plan.kind === "opaque")
      task.plan = { kind: "unknown", reason: plan.reason };
    else this.certificatePlan(task, plan.certificates, null);
  }
  private register(
    effect: GameplayEffect,
    position: 0 | 1,
  ): GameplayFormulaByte {
    this.allocation?.reserve(
      256 + effect.register_inputs.length * 128,
      "condition-formula-register-inputs",
    );
    const source = this.suppliers.register(effect, position),
      base =
        source === null
          ? null
          : source.kind === "value"
            ? this.value(source.source)
            : this.unknown(source.reason),
      reads: {
        input: GameplayEffect["register_inputs"][number];
        byte: GameplayFormulaByte;
      }[] = [];
    for (const input of effect.register_inputs) {
      const read = this.query.index.accesses.get(input.input_ref),
        candidate = this.query.index.inputs.get(input.input_ref);
      if (
        input.byte_position !== position ||
        read === undefined ||
        read.point_id !== input.input_point_id ||
        candidate?.point_id !== read.point_id ||
        !this.suppliers.actual(read)
      )
        continue;
      reads.push({ input, byte: this.read(read) });
    }
    return {
      task: this.add(
        { kind: "register", effect, position, base, reads },
        8,
        gameplayReferences(
          this.allocation,
          "condition-formula-register-proof",
          effect.source_refs,
          source?.source_refs ?? [],
          gameplayReferenceValues(reads, (item) => item.input.source_refs),
        ),
      ),
      position: 0,
    };
  }
  private memoryPlan(task: Task, effect: GameplayEffect) {
    const operands = this.suppliers.operands(effect);
    if (operands === null) {
      task.plan = { kind: "unknown", reason: "missing-write-source" };
      return;
    }
    this.allocation?.reserve(768, "condition-formula-memory-inputs");
    const inputs = operands.map((read) => this.read(read)),
      register_inputs: GameplayFormulaByte[] = [];
    if (effect.point.mnemonic === "TSB" || effect.point.mnemonic === "TRB")
      for (const position of [0, 1] as const)
        if (position < inputs.length)
          register_inputs.push(this.register(effect, position));
    task.plan = { kind: "memory", effect, inputs, register_inputs };
  }
  private dependencies(plan: Plan): GameplayFormulaByte[] {
    if (plan.kind === "alias") return [plan.input];
    if (plan.kind === "operation")
      return [...plan.left, ...plan.right, ...plan.inputs];
    if (plan.kind === "memory")
      return [...plan.inputs, ...plan.register_inputs];
    if (plan.kind === "register")
      return plan.base === null
        ? plan.reads.map((item) => item.byte)
        : [plan.base, ...plan.reads.map((item) => item.byte)];
    if (plan.kind === "certificates")
      return plan.base === null
        ? [...plan.reads.values()]
        : [plan.base, ...plan.reads.values()];
    return [];
  }
  expand() {
    for (let i = 0; i < this.tasks.length; i++) {
      const task = this.tasks[i]!,
        plan = task.plan;
      if (plan.kind === "value") this.valuePlan(task, plan.source);
      else if (plan.kind === "read") this.readPlan(task, plan.access);
      else if (plan.kind === "writer") this.writerPlan(task, plan.writer);
      else if (plan.kind === "memory") this.memoryPlan(task, plan.effect);
      const current = task.plan,
        count =
          current.kind === "certificates"
            ? current.reads.size + Number(current.base !== null)
            : current.kind === "register"
              ? current.reads.length + Number(current.base !== null)
              : current.kind === "operation"
                ? current.left.length +
                  current.right.length +
                  current.inputs.length
                : current.kind === "memory"
                  ? current.inputs.length + current.register_inputs.length
                  : 1;
      this.allocation?.reserve(
        512 + count * 128,
        "condition-formula-task-dependencies",
      );
      task.deps = this.dependencies(task.plan);
    }
  }
  private cuts(): Set<Task> {
    this.allocation?.reserve(
      512 + this.tasks.length * 384,
      "condition-formula-cycle-work",
    );
    const colors = new Map<Task, number>(),
      cuts = new Set<Task>();
    for (const task of this.tasks) {
      if (colors.has(task)) continue;
      const stack = [{ task, next: 0 }];
      colors.set(task, 1);
      while (stack.length > 0) {
        const frame = stack[stack.length - 1]!;
        if (frame.next === frame.task.deps.length) {
          colors.set(frame.task, 2);
          stack.pop();
          continue;
        }
        const dependency = frame.task.deps[frame.next++]!.task,
          color = colors.get(dependency);
        if (color === 1) {
          cuts.add(dependency);
          continue;
        }
        if (color === 2) continue;
        colors.set(dependency, 1);
        stack.push({ task: dependency, next: 0 });
      }
    }
    return cuts;
  }
  bits(byte: GameplayFormulaByte): readonly number[] {
    this.allocation?.reserve(640, "condition-formula-byte-bits");
    const bits = byte.task.bits,
      start = byte.position * 8;
    return bits === null || start + 8 > bits.length
      ? this.functions.opaque("invalid-byte", 8, byte)
      : bits.slice(start, start + 8);
  }
  tuple(bytes: readonly GameplayFormulaByte[]): readonly number[] {
    this.allocation?.reserve(
      128 + bytes.length * 640,
      "condition-formula-tuple-bits",
    );
    const result: number[] = [];
    for (const byte of bytes)
      for (const bit of this.bits(byte)) result.push(bit);
    return result;
  }
  operands(task: Task) {
    const plan = task.plan;
    return plan.kind === "operation"
      ? {
          left: this.tuple(plan.left),
          right: this.tuple(plan.right),
          inputs: this.tuple(plan.inputs),
        }
      : { left: [], right: [], inputs: [] };
  }
  private evaluate(task: Task): readonly number[] {
    const plan = task.plan;
    if (plan.kind === "unknown")
      return this.functions.opaque(plan.reason, task.width, task);
    if (plan.kind === "constant")
      return Array.from({ length: 8 }, (_, bit) => (plan.value >>> bit) & 1);
    if (plan.kind === "read")
      return this.functions.parameter(plan.access, { access: plan.access });
    if (plan.kind === "alias") return this.bits(plan.input);
    if (plan.kind === "operation")
      return this.functions.operation(plan.source, this.operands(task));
    if (plan.kind === "register" || plan.kind === "certificates")
      return gameplayConditionFormulaProofBits(plan, {
        functions: this.functions,
        allocation: this.allocation,
        bits: (byte) => this.bits(byte),
        key: task,
      });
    if (plan.kind === "memory")
      return this.functions.memory(plan.effect, {
        inputs: this.tuple(plan.inputs),
        register_inputs: this.tuple(plan.register_inputs),
      });
    return this.functions.opaque("invalid-root", task.width, task);
  }
  compile() {
    this.expand();
    const cuts = this.cuts();
    this.compiledCuts = cuts;
    this.allocation?.reserve(
      512 + this.tasks.length * 320,
      "condition-formula-topology",
    );
    const pending = new Map<Task, number>(),
      consumers = new Map<Task, Task[]>(),
      ready: Task[] = [];
    for (const task of this.tasks) {
      const deps = cuts.has(task) ? [] : task.deps;
      pending.set(task, deps.length);
      if (deps.length === 0) ready.push(task);
      for (const dep of deps) {
        this.allocation?.reserve(128, "condition-formula-dependent");
        const group = consumers.get(dep.task) ?? [];
        group.push(task);
        consumers.set(dep.task, group);
      }
    }
    for (let i = 0; i < ready.length; i++) {
      const task = ready[i]!;
      this.allocation?.reserve(
        128 + task.width * 64,
        "condition-formula-compiled-node",
      );
      task.bits = cuts.has(task)
        ? this.functions.opaque("cyclic", task.width, task)
        : this.evaluate(task);
      for (const next of consumers.get(task) ?? []) {
        const remaining = pending.get(next)! - 1;
        pending.set(next, remaining);
        if (remaining === 0) ready.push(next);
      }
    }
  }
}
