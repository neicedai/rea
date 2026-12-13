import {
  nesTraceGameplayWitnessedWriter,
  type NesTraceGameplayWriter,
} from "./nesTraceGameplayInputWriter.js";
import type { NesCodePath } from "../nesCodeTrace.js";
import { nesDiscoveryRegisterEffect } from "../nesCodeDiscoveryRegisterRelations.js";
import { nesDiscoveryWrittenFlags } from "../nesCodeDiscoveryCpuEffects.js";
import type {
  GameplayStateChangeFact,
  GameplayConditionSubject,
  GameplayMemoryFlow,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  NesTraceGameplayValueProvenance as ValueProvenance,
  nesTraceGameplayLocalValue as localValue,
  nesTraceGameplayLocalSources as localSources,
  type NesTraceGameplayLocalValue,
} from "./nesTraceGameplayValueProvenance.js";
import {
  nesTraceGameplayComparisonOperation,
  nesTraceGameplayOpcode,
} from "./nesTraceGameplayInstruction.js";
import type { GameplayCondition } from "./cartridgeGameplay.js";
import type { GameplayValueByte } from "./gameplayValueProvenance.js";
import {
  NesTraceGameplayInputLinks,
  type NesTraceGameplayInputOrigin,
} from "./nesTraceGameplayInputLinks.js";
export type { NesTraceGameplayInputOrigin } from "./nesTraceGameplayInputLinks.js";
import { GameplayBitExpressions } from "./gameplayBitExpressions.js";
import {
  nesBitProof as proof,
  nesBitShift,
  nesBitLogical,
  nesBitReferences as references,
  nesBitWithRefs as withRefs,
  nesBitConstant as constant,
  nesBitSymbolicValue as symbolic,
  nesBitInputOrigin as inputOrigin,
  nesBitOpaque as opaque,
  type NesGameplayInputLeaf,
  type NesGameplayBit as Bit,
  type NesGameplayByte as Byte,
} from "./nesTraceGameplayBitValue.js";
import {
  nesTraceGameplayReadPurpose,
  nesTraceGameplayWritePurpose,
} from "./nesTraceGameplayMemoryFlow.js";

type Instruction = NesCodePath["instructions"][number];
type Register = "a" | "x" | "y" | "sp";
type Registers = Record<Register, Byte | null>;
const storeRegisters: Readonly<Partial<Record<string, "a" | "x" | "y">>> = {
  STA: "a",
  STX: "x",
  STY: "y",
};
type BranchProof = {
  parent: BranchProof | undefined;
  epoch: number;
  refs: readonly string[];
};
const registers = (): Registers => ({ a: null, x: null, y: null, sp: null });
const instructionRef = (index: number) => `/code_trace/instructions/${index}`;

/** Input identities and Boolean functions retain actual reads, never numeric equality as provenance. */
export class NesTraceGameplayInputBits {
  private values = registers();
  private valueSources: Partial<Record<Register, NesTraceGameplayLocalValue>> =
    {};
  private carry: Bit | null = null;
  private readonly expressions: GameplayBitExpressions<NesGameplayInputLeaf>;
  private readonly writers = new Map<number, NesTraceGameplayWriter>();
  private readonly links: NesTraceGameplayInputLinks;
  private readonly facts: ReadonlyMap<string, GameplayStateChangeFact>;
  private currentReads = {
    instruction: -1,
    values: new Map<number, Byte>(),
    sources: this.valueSources,
  };
  private branches: BranchProof | undefined;
  private epoch = 0;
  private readonly valueProvenanceOwner: ValueProvenance;
  constructor(
    facts: readonly GameplayStateChangeFact[],
    private readonly allocation?: GameplayAllocation,
    pointerFlows?: ReadonlyMap<string, GameplayMemoryFlow>,
  ) {
    this.valueProvenanceOwner = new ValueProvenance(allocation, pointerFlows);
    this.expressions = new GameplayBitExpressions<NesGameplayInputLeaf>(
      (left, right) => left.point - right.point,
      allocation,
    );
    allocation?.reserve(256 + facts.length * 128, "nes-input-fact-index");
    this.facts = new Map(facts.map((fact) => [fact.point_id, fact]));
    this.links = new NesTraceGameplayInputLinks(this.expressions, allocation);
  }
  reset(): void {
    this.values = registers();
    this.valueSources = {};
    this.carry = null;
    this.writers.clear();
    this.currentReads = {
      instruction: -1,
      values: new Map(),
      sources: this.valueSources,
    };
    this.branches = undefined;
    this.valueProvenanceOwner.reset();
    this.epoch++;
  }
  /** Execution phases cut register-value history without changing the existing bit owner. */
  cutValueProvenance(): void {
    this.valueSources = {};
    this.valueProvenanceOwner.reset();
  }
  valueProvenance() {
    return this.valueProvenanceOwner.finish();
  }
  bitInputAvailable(): boolean {
    return this.valueSources.a?.local_continuity === true;
  }
  valueCondition(
    instruction: Instruction,
    flag: GameplayCondition["flag"],
    comparisonProducer?: number,
  ) {
    return this.valueProvenanceOwner.condition(
      instruction,
      flag,
      comparisonProducer,
    );
  }
  followBranch(instruction: Instruction): void {
    this.valueProvenanceOwner.cutFlags();
    const selected = instructionRef(instruction.index);
    this.branches = {
      parent: this.branches,
      epoch: this.epoch + 1,
      refs: [
        selected,
        `${selected}/cpu_after`,
        ...(instruction.branch_assumption === null
          ? []
          : [`${selected}/branch_assumption`]),
      ],
    };
    // The new trace-bit proof may cross this committed branch; legacy local-byte
    // projections still end at the same boundary as the original subjects owner.
    this.epoch++;
  }
  inputStateLinks() {
    return this.links.inputStateLinks();
  }
  inputBitLinks() {
    return this.links.inputBitLinks();
  }
  inputPairLinks() {
    return this.links.inputPairLinks();
  }
  private *branchReferences(epoch: number): Generator<string> {
    this.allocation?.reserve(64, "nes-branch-proof");
    for (
      let branch = this.branches;
      branch !== undefined && branch.epoch > epoch;
      branch = branch.parent
    )
      yield* branch.refs;
  }
  registerOrigin(register: Register): NesTraceGameplayInputOrigin | null {
    return inputOrigin(
      this.values[register],
      this.expressions,
      this.epoch,
      this.allocation,
    );
  }
  readOrigin(
    instruction: Instruction,
    index: number,
  ): NesTraceGameplayInputOrigin | null {
    return inputOrigin(
      this.read(instruction, index),
      this.expressions,
      this.epoch,
      this.allocation,
    );
  }
  readReferences(instruction: Instruction, index: number): string[] {
    return references(this.allocation, this.read(instruction, index).proof);
  }
  private read(instruction: Instruction, index: number): Byte {
    const value = this.readSymbolic(instruction, index);
    return nesTraceGameplayReadPurpose(instruction, index) === "data"
      ? {
          ...value,
          value_source: this.valueProvenanceOwner.read(
            instruction,
            index,
            this.currentReads.sources,
          ),
        }
      : value;
  }
  private readSymbolic(instruction: Instruction, index: number): Byte {
    if (this.currentReads.instruction !== instruction.index)
      this.currentReads = {
        instruction: instruction.index,
        values: new Map(),
        sources: this.valueSources,
      };
    const cached = this.currentReads.values.get(index);
    if (cached !== undefined) return cached;
    const read = instruction.data_reads[index]!;
    const ref = `${instructionRef(instruction.index)}/data_reads/${index}`;
    let value = opaque(this.expressions, ref);
    if (nesTraceGameplayReadPurpose(instruction, index) === "data") {
      if (read.address === 0x4016 || read.address === 0x4017)
        value = {
          ...value,
          bits: Array.from({ length: 8 }, (_, bit): Bit => ({
            expression: this.expressions.input({
              access_ref: ref,
              point: instruction.index,
              bit,
              epoch: this.epoch,
            }),
            expression_qualified: true,
            transformed: false,
            legacy_eligible: true,
            proof: value.proof,
          })),
        };
      else if (read.address !== null && read.address < 0x2000) {
        const address = read.address & 0x7ff,
          writer = this.writers.get(address),
          witnessed = nesTraceGameplayWitnessedWriter(read, writer, address);
        if (
          writer?.value != null &&
          (witnessed || read.ram_origins.length === 0)
        )
          value = {
            ...withRefs(writer.value, [
              ref,
              ...(witnessed ? [`${ref}/ram_origins/0`] : []),
            ]),
            bits: writer.value.bits.map((bit) => ({
              ...bit,
              expression_qualified: bit.expression_qualified && witnessed,
              legacy_eligible: bit.legacy_eligible && witnessed,
              proof: proof(
                [ref, ...(witnessed ? [`${ref}/ram_origins/0`] : [])],
                bit.proof,
              ),
            })),
            local: true,
          };
      }
    }
    this.currentReads.values.set(index, value);
    return value;
  }
  private operand(step: Instruction): Byte | null {
    const reads = this.facts.get(`nes-trace:${step.index}`)?.operand_reads;
    if (reads?.length !== 1) return null;
    const index = step.data_reads.findIndex(
      (_, i) =>
        `${instructionRef(step.index)}/data_reads/${i}` === reads[0]!.read_ref,
    );
    return index < 0 ? null : this.read(step, index);
  }
  private shift(instruction: Instruction, value: Byte | null): Byte {
    this.allocation?.reserve(128, "nes-bit-shift-result");
    const shifted = nesBitShift(this.expressions, instruction, {
      value,
      carry: this.carry,
    });
    this.carry = shifted.carry;
    return shifted.value;
  }
  private logical(
    instruction: Instruction,
    lhs: Byte | null,
    valueSource: GameplayValueByte | undefined,
  ): Byte & { value_source: GameplayValueByte } {
    const right = this.dataOperand(instruction);
    return {
      ...nesBitLogical(this.expressions, instruction, lhs, right),
      value_source: this.valueProvenanceOwner.operation(
        instruction,
        valueSource,
        right.value_source,
        false,
      ),
    };
  }
  private load(instruction: Instruction): Byte | null {
    return instruction.addressing_mode === "imm"
      ? this.valueProvenanceOwner.immediate(instruction)
      : instruction.data_reads.length === 1
        ? this.read(instruction, 0)
        : null;
  }
  private dataOperand(instruction: Instruction): Byte {
    const selected = instruction.data_reads.flatMap((_, index) =>
      nesTraceGameplayReadPurpose(instruction, index) === "data" ? [index] : [],
    );
    const ref = instructionRef(instruction.index);
    return instruction.addressing_mode === "imm"
      ? this.valueProvenanceOwner.immediate(instruction)
      : selected.length === 1
        ? this.read(instruction, selected[0]!)
        : opaque(this.expressions, ref, `${ref}:input-operand`);
  }
  advance(
    instruction: Instruction,
    bitInput?: readonly GameplayConditionSubject[],
  ): void {
    const opcode = nesTraceGameplayOpcode(instruction);
    if (opcode === undefined) {
      this.reset();
      return;
    }
    const effect = nesDiscoveryRegisterEffect(opcode),
      flags = nesDiscoveryWrittenFlags(opcode);
    this.valueProvenanceOwner.beginFlags(flags);
    this.valueProvenanceOwner.bitOperand(instruction, {
      a: this.values.a,
      local: this.valueSources.a,
      subjects: bitInput ?? [],
      operand: () => this.readSymbolic(instruction, 0),
    });
    const { before, after, valueBefore, valueAfter } = this.copyAndLoad(
      instruction,
      effect,
    );
    const valueInputs = localSources(valueBefore, this.allocation);
    if (["AND", "ORA", "EOR"].includes(instruction.mnemonic)) {
      const calculated = this.logical(instruction, before.a, valueInputs.a);
      after.a = symbolic(calculated);
      valueAfter.a = localValue(
        calculated.value_source,
        valueBefore.a?.local_continuity === true,
        this.allocation,
      );
    }
    if (["ADC", "SBC"].includes(instruction.mnemonic))
      valueAfter.a = localValue(
        this.valueProvenanceOwner.operation(
          instruction,
          valueInputs.a,
          this.dataOperand(instruction).value_source,
          true,
        ),
        valueBefore.a?.local_continuity === true,
        this.allocation,
      );
    const comparison = nesTraceGameplayComparisonOperation(
      instruction.mnemonic,
    );
    if (comparison !== undefined)
      this.valueProvenanceOwner.comparison(
        instruction,
        comparison,
        valueInputs[comparison.register],
        this.dataOperand(instruction).value_source,
      );
    const unary = this.valueProvenanceOwner.unary(instruction, valueInputs);
    if (unary !== undefined)
      valueAfter[unary.register] = localValue(
        unary.source,
        valueBefore[unary.register]?.local_continuity === true,
        this.allocation,
      );
    this.valueProvenanceOwner.memoryEffect(
      instruction,
      this.facts.get(`nes-trace:${instruction.index}`),
    );
    const shifting = ["ASL", "LSR", "ROL", "ROR"].includes(
      instruction.mnemonic,
    );
    let modified: Byte | null = null;
    if (shifting) {
      modified = this.shift(
        instruction,
        instruction.addressing_mode === "acc"
          ? before.a
          : this.operand(instruction),
      );
      if (instruction.addressing_mode === "acc") after.a = modified;
    } else if (flags.includes("c"))
      this.carry =
        instruction.mnemonic === "CLC" || instruction.mnemonic === "SEC"
          ? constant(
              instruction.mnemonic === "SEC" ? 1 : 0,
              instructionRef(instruction.index),
            ).bits[0]!
          : null;
    for (const register of effect.written) {
      const value = after[register];
      if (value !== null)
        after[register] = withRefs(value, [instructionRef(instruction.index)]);
    }
    this.rememberWrites(instruction, before, modified, valueBefore);
    this.values = after;
    this.valueSources = this.valueProvenanceOwner.transportLocals(
      instruction,
      valueAfter,
    );
    this.valueProvenanceOwner.completed(instruction, this.valueSources);
  }
  private copyAndLoad(
    instruction: Instruction,
    effect: ReturnType<typeof nesDiscoveryRegisterEffect>,
  ) {
    const before = this.values,
      after = { ...before },
      valueBefore = this.valueSources,
      valueAfter = { ...valueBefore };
    for (const register of effect.written) {
      after[register] = null;
      delete valueAfter[register];
    }
    if (effect.copy !== null) {
      after[effect.copy[1]] = before[effect.copy[0]];
      const source = valueBefore[effect.copy[0]];
      if (source !== undefined) valueAfter[effect.copy[1]] = source;
    }
    const destination =
      instruction.mnemonic === "LDA"
        ? "a"
        : instruction.mnemonic === "LDX"
          ? "x"
          : instruction.mnemonic === "LDY"
            ? "y"
            : null;
    if (destination !== null) {
      const loaded = this.load(instruction),
        source =
          loaded?.value_source ?? this.dataOperand(instruction).value_source;
      after[destination] = symbolic(loaded);
      if (source !== undefined)
        valueAfter[destination] = localValue(source, true, this.allocation);
    }
    return { before, after, valueBefore, valueAfter };
  }
  private rememberWrites(
    instruction: Instruction,
    before: Registers,
    modified: Byte | null,
    valueSources: Partial<Record<Register, NesTraceGameplayLocalValue>>,
  ): void {
    const fact = this.facts.get(`nes-trace:${instruction.index}`),
      facts = new Map(
        fact?.writes.map((write) => [write.write_ref, write]) ?? [],
      ),
      register = storeRegisters[instruction.mnemonic] ?? null,
      source = register === null ? null : before[register];
    if (register !== null)
      this.valueProvenanceOwner.store(
        instruction,
        register,
        valueSources[register]?.source,
        facts,
      );
    for (const [write, actual] of instruction.writes.entries()) {
      if (actual.address >= 0x2000) continue;
      const ref = `${instructionRef(instruction.index)}/writes/${write}`,
        role = facts.get(ref);
      const selected =
        nesTraceGameplayWritePurpose(instruction, write) === "data";
      let value: Byte | null = null;
      if (selected && role?.certainty === "definite")
        value =
          role.phase === "store"
            ? source
            : role.phase === "rmw-result"
              ? modified
              : null;
      if (value !== null)
        value = withRefs(value, [instructionRef(instruction.index), ref]);
      this.writers.set(actual.address & 0x7ff, {
        instruction: instruction.index,
        write,
        value,
      });
      if (value !== null)
        this.links.record({
          instruction,
          index: write,
          value,
          store: role?.phase === "store",
          origin: inputOrigin(
            value,
            this.expressions,
            this.epoch,
            this.allocation,
          ),
          branchReferences: (epoch) => this.branchReferences(epoch),
        });
    }
  }
}
