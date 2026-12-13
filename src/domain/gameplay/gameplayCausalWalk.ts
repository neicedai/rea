import type {
  GameplayAccess,
  GameplayEffect,
  GameplayInputStateLink,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type {
  GameplayCausalIndex,
  GameplayCausalSlice,
  GameplayCausalStop,
  GameplayCausalWriter,
} from "./gameplayCausalSlice.js";
import {
  gameplayValueNodeInputs,
  type GameplayValueByte,
} from "./gameplayValueProvenance.js";

import {
  GameplayCausalAncestry,
  gameplayCausalKey,
  retainGameplayCausalSlice,
} from "./gameplayCausalAncestry.js";
import {
  gameplayCausalAddressReach,
  gameplayCausalAddressRoles,
} from "./gameplayCausalAddressSelections.js";

import {
  gameplayCausalConditionTask as conditionTask,
  gameplayCausalConditionValueReach,
  visitGameplayCausalRegisterResult,
} from "./gameplayCausalRegisterResults.js";
import { GameplayCausalMemoryInputs } from "./gameplayCausalMemoryTests.js";

import {
  visitGameplayCausalAddress,
  visitGameplayCausalPointerRead,
} from "./gameplayCausalPointerReads.js";

type Task =
  | {
      kind:
        | "read"
        | "write"
        | "update"
        | "value"
        | "comparison"
        | "address"
        | "pointer-read";
      ref: string;
    }
  | { kind: "register-result"; ref: string; flag: "z" | "n" }
  | { kind: "memory-test"; ref: string }
  | { kind: "exit"; ref: string; change?: GameplayEffect };

function actualFlow(
  read: GameplayAccess | undefined,
  writer: GameplayCausalWriter,
  flow: GameplayMemoryFlow,
) {
  return (
    read?.kind === "read" &&
    read.purpose === "data" &&
    read.point_id === flow.read_point_id &&
    read.space === flow.space &&
    read.address === flow.address &&
    writer.write.kind === "write" &&
    writer.write.purpose === "data" &&
    writer.write.point_id === flow.write_point_id &&
    writer.change.point.id === flow.write_point_id &&
    writer.write.space === flow.space &&
    writer.write.address === flow.address
  );
}

export class GameplayCausalWalk {
  private readonly colors = new Map<string, "active" | "done">();
  private readonly tasks: Task[] = [];
  private readonly changes = new Set<string>();
  private readonly inputs = new Set<string>();
  private readonly registerInputs = new Set<string>();
  private readonly stops = new Set<string>();
  private readonly valueStores = new Map<
    string,
    GameplayCausalSlice["value_stores"][number]
  >();
  private readonly valueInputRefs = new Set<string>();
  private readonly memoryInputs: GameplayCausalMemoryInputs;
  private readonly ancestry: GameplayCausalAncestry;
  private readonly stopOwners = new Map<GameplayCausalStop, string>();
  private readonly terminalFrontiers = new Set<GameplayCausalStop>();
  private currentKey: string | null = null;
  constructor(
    private readonly index: GameplayCausalIndex,
    private readonly result: GameplayCausalSlice,
    private readonly seeds: ReadonlyMap<string, GameplayMemoryFlow>,
    private readonly boundaries: {
      scope: ReadonlySet<string>;
      flows: ReadonlyMap<string, GameplayMemoryFlow>;
      inputLinks: ReadonlyMap<string, GameplayInputStateLink>;
    },
  ) {
    this.ancestry = new GameplayCausalAncestry(index.allocation);
    this.memoryInputs = new GameplayCausalMemoryInputs(index, result);
  }

  private key(task: Exclude<Task, { kind: "exit" }>) {
    const point =
      task.kind === "update"
        ? this.index.writers.get(task.ref)?.change.point.id
        : undefined;
    return gameplayCausalKey(
      task.kind,
      point ?? task.ref,
      this.index.allocation,
    );
  }

  private push(task: Task) {
    this.index.allocation?.reserve(
      128 + task.ref.length * 2,
      "causal-value-walk",
    );
    if (this.currentKey !== null && task.kind !== "exit")
      this.ancestry.link(this.currentKey, this.key(task));
    this.tasks.push(task);
  }

  run() {
    for (const ref of this.seeds.keys()) this.push({ kind: "read", ref });
    const memory = this.result.memory_result;
    for (const ref of memory?.result_write_refs ?? [])
      this.push({ kind: "write", ref });
    for (const condition of this.result.value_conditions)
      this.push(conditionTask(condition));
    for (
      let task = this.tasks.pop();
      task !== undefined;
      task = this.tasks.pop()
    )
      this.visit(task);
    const seeds = this.seeds;
    const conditions = this.result.value_conditions;
    const allocation = this.index.allocation;
    function* keys() {
      for (const ref of seeds.keys())
        yield gameplayCausalKey("read", ref, allocation);
      for (const ref of memory?.result_write_refs ?? [])
        yield gameplayCausalKey("write", ref, allocation);
      for (const condition of conditions) {
        const task = conditionTask(condition);
        yield gameplayCausalKey(task.kind, task.ref, allocation);
      }
    }
    this.index.allocation?.reserve(
      256 + (seeds.size + conditions.length + 2) * 96,
      "causal-value-roots",
    );
    const roots = [...keys()],
      selected = this.ancestry.select(roots),
      resultNodes = gameplayCausalConditionValueReach(
        this.ancestry,
        this.result,
        { roots, updated: selected.nodes },
        allocation,
      ),
      addresses =
        this.result.address_selections.length === 0
          ? undefined
          : gameplayCausalAddressReach(
              this.ancestry,
              this.result,
              { roots, updated: resultNodes },
              allocation,
            );
    if (conditions.length > 0) {
      function* reads() {
        for (const ref of seeds.keys())
          yield gameplayCausalKey("read", ref, allocation);
      }
      const contexts = this.ancestry.contextAncestors(selected.roots, reads());
      this.result.value_context = conditions.some((condition) => {
        const task = conditionTask(condition);
        return contexts.has(gameplayCausalKey(task.kind, task.ref, allocation));
      });
    }
    retainGameplayCausalSlice(this.result, addresses?.nodes ?? resultNodes, {
      stopOwners: this.stopOwners,
      terminalFrontiers: this.terminalFrontiers,
      terminalSeeds: selected.roots,
      updateRoots: selected.roots,
      allocation,
    });
    if (addresses !== undefined)
      gameplayCausalAddressRoles(this.result, addresses, allocation);
    return this.result;
  }
  private stop(ref: string, reason: GameplayCausalStop["reason"]) {
    this.index.allocation?.reserve(
      192 + (reason.length + ref.length) * 2,
      "causal-value-stop",
    );
    const key = `${reason}:${ref}`;
    if (this.stops.has(key)) return;
    this.stops.add(key);
    const stop = { ref, reason };
    this.result.stops.push(stop);
    if (this.currentKey !== null) this.stopOwners.set(stop, this.currentKey);
    if (
      reason === "out-of-scope" &&
      ((this.seeds.has(ref) &&
        this.currentKey ===
          gameplayCausalKey("read", ref, this.index.allocation)) ||
        (this.result.memory_result?.result_write_refs.includes(ref) &&
          this.currentKey ===
            gameplayCausalKey("write", ref, this.index.allocation)) ||
        this.result.value_conditions.some((root) => {
          const task = conditionTask(root);
          return (
            task.ref === ref &&
            this.currentKey ===
              gameplayCausalKey(task.kind, ref, this.index.allocation)
          );
        }))
    )
      this.terminalFrontiers.add(stop);
    if (reason === "cycle") this.result.cyclic = true;
  }
  private include(change: GameplayEffect) {
    if (this.changes.has(change.point.id)) return;
    this.index.allocation?.reserve(128, "causal-value-change");
    this.changes.add(change.point.id);
    this.result.changes.push(change);
  }
  private visit(task: Task) {
    if (task.kind === "exit") {
      this.colors.set(task.ref, "done");
      if (task.change !== undefined) this.include(task.change);
      return;
    }
    const change =
      task.kind === "update"
        ? this.index.writers.get(task.ref)!.change
        : undefined;
    const key = this.key(task),
      color = this.colors.get(key);
    this.currentKey = key;
    if (color === "done") return;
    if (color === "active") {
      this.stop(task.ref, "cycle");
      return;
    }
    this.colors.set(key, "active");
    this.push({
      kind: "exit",
      ref: key,
      ...(change === undefined ? {} : { change }),
    });
    if (task.kind === "read") this.read(task.ref);
    else if (task.kind === "write") this.write(task.ref);
    else if (task.kind === "value") this.value(task.ref);
    else if (task.kind === "comparison") this.comparison(task.ref);
    else if (task.kind === "address")
      visitGameplayCausalAddress(task.ref, this.index, this.result, {
        scope: this.boundaries.scope,
        stop: (ref, reason) => this.stop(ref, reason),
        enqueue: (source) => this.enqueueValue(source),
        pointer: (ref) => this.push({ kind: "pointer-read", ref }),
      });
    else if (task.kind === "pointer-read")
      visitGameplayCausalPointerRead(task.ref, this.index, this.result, {
        scope: this.boundaries.scope,
        stop: (ref, reason) => this.stop(ref, reason),
        write: (ref, readRef) => {
          if (readRef !== task.ref)
            throw new TypeError("Pointer write lost its exact read owner");
          this.push({ kind: "write", ref });
        },
      });
    else if (task.kind === "register-result")
      visitGameplayCausalRegisterResult(task, this.index, this.result, {
        scope: this.boundaries.scope,
        stop: (ref, reason) => this.stop(ref, reason),
        enqueue: (source) => this.enqueueValue(source),
      });
    else if (task.kind === "memory-test")
      this.memoryInputs.visitTest(task.ref, {
        scope: this.boundaries.scope,
        stop: (ref, reason) => this.stop(ref, reason),
        enqueue: (source) => this.enqueueValue(source),
        read: (read) => this.valueRead(read.source_ref, read.point_id),
      });
    else this.update(task.ref);
  }
  private read(ref: string) {
    const flow = this.boundaries.flows.get(ref),
      read = this.index.accesses.get(ref);
    if (flow === undefined) {
      this.stop(ref, "missing-flow");
      return;
    }
    const writer = this.index.writers.get(flow.write_ref);
    if (writer === undefined) {
      this.stop(ref, "missing-writer");
      return;
    }
    if (
      !this.boundaries.scope.has(flow.read_point_id) ||
      !this.boundaries.scope.has(flow.write_point_id)
    ) {
      this.stop(ref, "out-of-scope");
      return;
    }
    const nes = flow.qualification === "conditional-trace-last-writer";
    if (
      (flow.space === "nes-ram") !== nes ||
      ((read?.space === "nes-ram" || read?.space === "snes-wram") &&
        (read.space === "nes-ram") !== nes)
    ) {
      this.stop(ref, "qualification");
      return;
    }
    if (!actualFlow(read, writer, flow)) {
      this.stop(ref, "missing-writer");
      return;
    }
    if (writer.fact.certainty !== "definite") {
      this.stop(flow.write_ref, "uncertain-write");
      return;
    }
    this.index.allocation?.reserve(128, "causal-value-flow");
    this.result.flows.push(flow);
    if (this.seeds.has(ref)) this.result.terminal_flows.push(flow);
    this.push({ kind: "write", ref: flow.write_ref });
  }
  private write(ref: string) {
    const writer = this.index.writers.get(ref);
    if (writer === undefined) {
      this.stop(ref, "missing-writer");
      return;
    }
    if (
      !this.boundaries.scope.has(writer.change.point.id) ||
      !this.boundaries.scope.has(writer.write.point_id)
    ) {
      this.stop(ref, "out-of-scope");
      return;
    }
    const input = this.boundaries.inputLinks.get(ref);
    let preciseCopy = false;
    if (
      input !== undefined &&
      input.write_point_id === writer.write.point_id &&
      input.space === writer.write.space &&
      input.address === writer.write.address
    ) {
      preciseCopy = true;
      if (this.boundaries.scope.has(input.input_point_id)) {
        if (!this.inputs.has(ref)) {
          this.inputs.add(ref);
          this.result.inputs.push(input);
        }
      } else this.stop(ref, "out-of-scope");
    }
    if (writer.fact.phase === "rmw-result") {
      this.ancestry.update(this.currentKey!);
      this.push({ kind: "update", ref });
    } else {
      this.include(writer.change);
      const linked = this.index.valueStore(ref);
      if (linked !== undefined && !preciseCopy) {
        this.valueStore(linked);
        this.enqueueValue(linked.source.source);
        return;
      }
      this.stop(
        ref,
        writer.fact.phase === "store"
          ? "store"
          : writer.fact.phase === "rmw-dummy"
            ? "dummy"
            : "non-rmw",
      );
    }
  }
  private valueStore(
    linked: NonNullable<ReturnType<GameplayCausalIndex["valueStore"]>>,
  ) {
    const source = this.index.values.nodes.get(linked.source.source.node_id);
    if (source === undefined || !this.boundaries.scope.has(source.point_id))
      return;
    let selected = this.valueStores.get(linked.store.point_id);
    if (selected === undefined) {
      this.index.allocation?.reserve(256, "causal-value-store");
      selected = { ...linked.store, writes: [] };
      this.valueStores.set(linked.store.point_id, selected);
      this.result.value_stores.push(selected);
    }
    this.index.allocation?.reserve(64, "causal-value-store-byte");
    selected.writes.push(linked.source);
  }
  private enqueueValue(source: GameplayValueByte) {
    const node = this.index.values.nodes.get(source.node_id);
    if (
      node === undefined ||
      (node.width_bits === 8 && source.byte_position !== 0)
    ) {
      this.stop(source.node_id, "missing-value");
      return;
    }
    this.push({ kind: "value", ref: source.node_id });
  }
  private value(ref: string) {
    const node = this.index.values.nodes.get(ref);
    if (node === undefined) {
      this.stop(ref, "missing-value");
      return;
    }
    if (!this.boundaries.scope.has(node.point_id)) {
      this.stop(ref, "out-of-scope");
      return;
    }
    if (this.index.values.qualification === undefined) {
      this.stop(ref, "qualification");
      return;
    }
    this.index.allocation?.reserve(64, "causal-value-result");
    this.result.value_nodes.push(node);
    if (node.kind === "unknown") this.stop(ref, "unknown-value");
    else if (node.kind === "read") this.valueRead(node.read_ref, node.point_id);
    else {
      if (node.kind === "arithmetic" || node.kind === "unary") {
        this.ancestry.update(this.currentKey!);
      }
      for (const source of gameplayValueNodeInputs(node))
        this.enqueueValue(source);
    }
  }
  private valueRead(ref: string, point: string) {
    const read = this.index.accesses.get(ref);
    if (
      read?.kind !== "read" ||
      read.purpose !== "data" ||
      read.point_id !== point
    ) {
      this.stop(ref, "missing-value");
      return;
    }
    const selection = this.index.values.addressReads.get(ref);
    if (selection !== undefined)
      this.push({ kind: "address", ref: selection.id });
    if (this.index.values.inputs.has(ref)) {
      if (!this.valueInputRefs.has(ref)) {
        this.index.allocation?.reserve(128, "causal-value-input");
        this.valueInputRefs.add(ref);
        this.result.value_inputs.push(read);
      }
    } else if (read.space === "nes-ram" || read.space === "snes-wram")
      this.push({ kind: "read", ref });
  }
  private comparison(ref: string) {
    const comparison = this.index.values.comparisons.get(ref);
    if (comparison === undefined) {
      this.stop(ref, "missing-value");
      return;
    }
    if (!this.boundaries.scope.has(comparison.point_id)) {
      this.stop(ref, "out-of-scope");
      return;
    }
    if (this.index.values.qualification === undefined) {
      this.stop(ref, "qualification");
      return;
    }
    this.index.allocation?.reserve(128, "causal-comparison-result");
    this.result.value_comparisons.push(comparison);
    // One comparison consumes every original operand byte; it is not an update.
    for (const source of [...comparison.left, ...comparison.right])
      this.enqueueValue(source);
  }
  private update(ref: string) {
    const change = this.index.writers.get(ref)!.change;
    const operand = this.index.values.memoryRegisterOperands.get(
      change.point.id,
    );
    if (operand !== undefined) {
      this.memoryInputs.register(operand);
      for (const source of operand.sources) this.enqueueValue(source);
    }
    for (const input of change.register_inputs) {
      if (!this.boundaries.scope.has(input.input_point_id)) {
        this.stop(input.input_ref, "out-of-scope");
        continue;
      }
      const key = `${change.point.id}:${input.byte_position}`;
      if (!this.registerInputs.has(key)) {
        this.registerInputs.add(key);
        this.result.register_inputs.push({ point_id: change.point.id, input });
      }
    }
    // All original bytes participate as one operation; no same-byte or mask shortcut.
    if (change.operand_reads === null) {
      this.stop(ref, "missing-operands");
      return;
    }
    for (let i = change.operand_reads.length - 1; i >= 0; i--)
      this.push({ kind: "read", ref: change.operand_reads[i]!.read_ref });
  }
}
