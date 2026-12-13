import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayValueBuilder } from "./gameplayValueBuilder.js";
import type { GameplayValueComparison } from "./gameplayValueProvenance.js";
import {
  nesTraceGameplayBranches,
  nesTraceGameplayOpcode,
  type nesTraceGameplayComparisonOperation,
  type NesTraceGameplayInstruction as Instruction,
} from "./nesTraceGameplayInstruction.js";

type Selection = NonNullable<
  ReturnType<typeof nesTraceGameplayComparisonOperation>
>;
type Values = Pick<
  Extract<GameplayValueComparison, { width_bits: 8 }>,
  "left" | "right" | "before" | "operand" | "source_refs"
>;
const ref = (index: number) => `/code_trace/instructions/${index}`;
const id = (index: number) => `nes-comparison:${index}`;

/** Legacy Subjects alone owns each flag; this gate admits only the current value phase. */
export class NesTraceGameplayComparison {
  private active: number | undefined;
  constructor(
    private readonly builder: GameplayValueBuilder,
    private readonly allocation?: GameplayAllocation,
  ) {}
  reset(): void {
    this.active = undefined;
  }
  record(instruction: Instruction, selection: Selection, values: Values): void {
    this.allocation?.reserve(4096, "nes-value-comparison-facts");
    const fact = (flag: "c" | "z" | "n") => ({
      value: instruction.cpu_after[flag],
      source_ref: `${ref(instruction.index)}/cpu_after/${flag}`,
    });
    this.builder.comparison({
      ...values,
      ...selection,
      id: id(instruction.index),
      point_id: `nes-trace:${instruction.index}`,
      width_bits: 8,
      model: "nes-2a03",
      flags_after: { c: fact("c"), z: fact("z"), n: fact("n") },
    });
    this.active = instruction.index;
  }
  condition(
    instruction: Instruction,
    producer: number,
    flag: GameplayCondition["flag"],
  ): void {
    if (
      flag === "v" ||
      producer !== this.active ||
      nesTraceGameplayOpcode(instruction) === undefined ||
      nesTraceGameplayBranches[instruction.mnemonic]?.[0] !== flag
    )
      return;
    this.allocation?.reserve(2048, "nes-value-comparison-condition");
    const source = ref(producer),
      branch = ref(instruction.index);
    this.builder.condition({
      point_id: `nes-trace:${instruction.index}`,
      comparison_id: id(producer),
      flag,
      source_refs: [
        source,
        `${source}/cpu_after/${flag}`,
        branch,
        `${branch}/cpu_after/${flag}`,
        ...(instruction.branch_assumption === null
          ? []
          : [`${branch}/branch_assumption`]),
      ],
    });
  }
}
