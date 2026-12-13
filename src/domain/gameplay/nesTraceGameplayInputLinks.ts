import type { NesCodePath } from "../nesCodeTrace.js";
import type {
  GameplayInputBitLink,
  GameplayInputPairLink,
  GameplayInputStateLink,
} from "./cartridgeGameplay.js";
import { gameplayInputPairTruthTables } from "./gameplayInputPairs.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayBitExpressions } from "./gameplayBitExpressions.js";
import {
  nesBitReferenceValues,
  type NesGameplayInputLeaf,
  type NesGameplayByte as Byte,
} from "./nesTraceGameplayBitValue.js";

type Instruction = NesCodePath["instructions"][number];
const instructionRef = (index: number) => `/code_trace/instructions/${index}`;
export type NesTraceGameplayInputOrigin = {
  access_ref: string;
  point: number;
  mask: number | null;
  relation: "actual-read" | "local-dataflow";
  source_refs: string[];
};
/** Materialize source-owned links once, accounting for proof expansion before allocation. */
export class NesTraceGameplayInputLinks {
  private readonly copies: GameplayInputStateLink[];
  private readonly bits: GameplayInputBitLink[];
  private readonly pairs: GameplayInputPairLink[];
  constructor(
    private readonly expressions: GameplayBitExpressions<NesGameplayInputLeaf>,
    private readonly allocation: GameplayAllocation | undefined,
  ) {
    allocation?.reserve(3 * 128, "nes-input-link-containers");
    this.copies = [];
    this.bits = [];
    this.pairs = [];
  }
  private output<T>(values: readonly T[], phase: string): T[] {
    this.allocation?.reserve(128 + values.length * 64, phase);
    return [...values];
  }
  inputStateLinks(): GameplayInputStateLink[] {
    return this.output(this.copies, "nes-input-copy-output");
  }
  inputBitLinks(): GameplayInputBitLink[] {
    return this.output(this.bits, "nes-input-bit-output");
  }
  inputPairLinks(): GameplayInputPairLink[] {
    return this.output(this.pairs, "nes-input-pair-output");
  }
  record(query: {
    instruction: Instruction;
    index: number;
    value: Byte;
    store: boolean;
    origin: NesTraceGameplayInputOrigin | null;
    branchReferences: (epoch: number) => Iterable<string>;
  }): void {
    const { instruction, index, value, store, origin } = query;
    const write = instruction.writes[index]!,
      write_ref = `${instructionRef(instruction.index)}/writes/${index}`;
    const common = {
      write_ref,
      write_point_id: `nes-trace:${instruction.index}`,
      space: "nes-ram" as const,
      address: write.address & 0x7ff,
    };
    if (
      store &&
      origin !== null &&
      !value.bits.some(
        (bit) =>
          this.expressions.inputSource(bit.expression) !== null &&
          bit.transformed,
      )
    ) {
      this.allocation?.reserve(512, "nes-input-copy-link");
      this.copies.push({
        ...common,
        input_ref: origin.access_ref,
        input_point_id: `nes-trace:${origin.point}`,
        ...(origin.mask === null
          ? { relation: "local-copy", mask: null }
          : { relation: "local-masked-copy", mask: origin.mask }),
        source_refs: origin.source_refs,
      });
    }
    for (const [target_bit, bit] of value.bits.entries()) {
      const source = this.expressions.inputSource(bit.expression);
      if (source !== null && bit.transformed) {
        this.allocation?.reserve(512, "nes-input-bit-link");
        this.bits.push({
          ...common,
          input_ref: source.access_ref,
          input_point_id: `nes-trace:${source.point}`,
          source_bit: source.bit,
          target_bit,
          relation: "conditional-trace-bit-copy",
          source_refs: gameplayReferences(
            this.allocation,
            "nes-input-bit-proof",
            nesBitReferenceValues(this.allocation, bit.proof),
            query.branchReferences(source.epoch),
          ),
        });
      }
      const pair = this.expressions.pair(bit.expression);
      const truth_table = gameplayInputPairTruthTables.find(
        (table) => table === pair?.truth_table,
      );
      if (pair !== null && truth_table !== undefined) {
        this.allocation?.reserve(640, "nes-input-pair-link");
        this.pairs.push({
          ...common,
          earlier_input_ref: pair.earlier.access_ref,
          earlier_input_point_id: `nes-trace:${pair.earlier.point}`,
          earlier_source_bit: pair.earlier.bit,
          later_input_ref: pair.later.access_ref,
          later_input_point_id: `nes-trace:${pair.later.point}`,
          later_source_bit: pair.later.bit,
          target_bit,
          truth_table,
          relation: "conditional-trace-bit-function",
          source_refs: gameplayReferences(
            this.allocation,
            "nes-input-pair-proof",
            nesBitReferenceValues(this.allocation, bit.proof),
            query.branchReferences(
              Math.min(pair.earlier.epoch, pair.later.epoch),
            ),
          ),
        });
      }
    }
  }
}
