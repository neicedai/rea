import type { GameplayAccess } from "./cartridgeGameplay.js";
import type {
  GameplayCausalIndex,
  GameplayCausalSlice,
  GameplayCausalStop,
} from "./gameplayCausalSlice.js";
import type {
  GameplayMemoryRegisterOperand,
  GameplayValueByte,
} from "./gameplayValueProvenance.js";
import { gameplayMemoryTestSourceMatches } from "./gameplayValueSourceQualification.js";
type Owner = {
  scope: ReadonlySet<string>;
  stop(ref: string, reason: GameplayCausalStop["reason"]): void;
  enqueue(source: GameplayValueByte): void;
  read(read: GameplayAccess): void;
};
/** Original test inputs and register-retention identities share one scoped walk owner. */
export class GameplayCausalMemoryInputs {
  private readonly registers: Set<string>;
  constructor(
    private readonly index: GameplayCausalIndex,
    private readonly slice: GameplayCausalSlice,
  ) {
    index.allocation?.reserve(256, "causal-memory-input-context");
    this.registers = new Set();
  }
  register(record: GameplayMemoryRegisterOperand) {
    if (this.registers.has(record.point_id)) return;
    this.index.allocation?.reserve(256, "causal-memory-register-operand");
    this.registers.add(record.point_id);
    this.slice.memory_register_operands.push(record);
  }
  visitTest(ref: string, owner: Owner) {
    const index = this.index,
      slice = this.slice;
    const test = index.values.memoryTests.get(ref);
    if (test === undefined) return owner.stop(ref, "missing-value");
    if (!owner.scope.has(test.point_id)) return owner.stop(ref, "out-of-scope");
    if (
      !gameplayMemoryTestSourceMatches(
        test,
        index.values.source,
        index.values.qualification,
      )
    )
      return owner.stop(ref, "qualification");
    index.allocation?.reserve(512, "causal-memory-test");
    slice.memory_tests.push(test);
    const register = index.values.memoryRegisterOperands.get(test.point_id);
    if (register === undefined || register.width_bits !== test.width_bits)
      owner.stop(ref, "missing-value");
    else {
      this.register(register);
      for (const source of register.sources) owner.enqueue(source);
    }
    if ("operand_sources" in test) {
      for (const source of test.operand_sources) owner.enqueue(source);
      return;
    }
    for (const operand of test.operand_reads) {
      const read = index.accesses.get(operand.read_ref);
      if (
        read?.kind !== "read" ||
        read.purpose !== "data" ||
        read.point_id !== test.point_id
      )
        owner.stop(operand.read_ref, "missing-value");
      else owner.read(read);
    }
  }
}
