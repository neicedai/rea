import type { NesCodeDiscovery } from "../nesCodeDiscovery.js";
import { decodeNes6502Opcode } from "../nes6502Opcodes.js";
import { nesDiscoveryRegisterEffect } from "../nesCodeDiscoveryRegisterRelations.js";
import {
  createNesDiscoveryValueFactDecoder,
  nesDiscoveryValueFact,
} from "../nesCodeDiscoveryValueFacts.js";
import type {
  GameplayConditionSubject,
  GameplayInputStateLink,
  GameplayTransfer,
} from "./cartridgeGameplay.js";

import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  nesGameplayProof as proof,
  nesGameplayProofReferences as flattenProofs,
  type NesGameplayProof as RefProof,
} from "./nesGameplayProof.js";

type Graph = Extract<NesCodeDiscovery, { status: "derived" }>;
type Analysis = Graph["analyses"][number];
type Reference = Graph["data_references"][number];
type RamWriteReference = Reference & { kind: "write"; address: number };
type Predicate = NonNullable<Analysis["flag_predicates_in"]["z"]>;
type Register = "a" | "x" | "y" | "sp";
type OriginWithoutPoint<T> = T extends GameplayConditionSubject
  ? Omit<T, "role" | "byte_position" | "at_point_id" | "source_refs">
  : never;
type Origin = OriginWithoutPoint<GameplayConditionSubject> & {
  proof: RefProof;
};
type LocalBlock = { writers: Map<number, Map<number, Origin>> };
type LocalState = {
  block: LocalBlock;
  registers: Record<Register, Origin | null>;
};
const storeRegisters = new Map<string, Register>([
  ["STA", "a"],
  ["STX", "x"],
  ["STY", "y"],
]);
const pointId = (index: number) => `nes-analysis:${index}`;
const ref = (pool: string, index: number) => `/code_discovery/${pool}/${index}`;
const originKey = (origin: Origin) =>
  JSON.stringify([origin.kind, origin.access_ref, origin.mask]);
const dataRamWrite = (reference: Reference): reference is RamWriteReference =>
  reference.kind === "write" &&
  reference.address !== null &&
  reference.address < 0x2000 &&
  reference.relative_stack_origins.length === 0;

/** Interpret only the actual copy-group snapshot; equal byte domains are unrelated. */
function stateSubjects(
  graph: Graph,
  analysis: Analysis,
  predicate: Predicate,
  owner: {
    stateAddresses: ReadonlySet<number>;
    decode: ReturnType<typeof createNesDiscoveryValueFactDecoder>;
    flag: "c" | "z" | "n";
    allocation?: GameplayAllocation | undefined;
  },
): GameplayConditionSubject[] {
  const snapshot = graph.value_snapshots[analysis.value_snapshot_in]!;
  const facts = owner.decode(snapshot.index);
  if (facts === null) return [];
  const leader = nesDiscoveryValueFact(
    facts,
    predicate.carrier_variable,
  ).leader;
  const result: GameplayConditionSubject[] = [];
  for (const variable of new Set([
    predicate.carrier_variable,
    ...facts.keys(),
  ])) {
    const fact = nesDiscoveryValueFact(facts, variable);
    if (variable < 4 || fact.leader !== leader) continue;
    const address = variable - 4;
    if (!owner.stateAddresses.has(address)) continue;
    const pageIndex = snapshot.pages[variable >> 5]!;
    owner.allocation?.reserve(128, "nes-discovery-state-proof");
    const source_refs: string[] = [];
    const append = (reference: string) => {
      owner.allocation?.reserve(
        64 + reference.length * 2,
        "nes-discovery-state-proof",
      );
      source_refs.push(reference);
    };
    append(ref("value_snapshots", snapshot.index));
    for (const condition of fact.conditions)
      append(ref("condition_witnesses", condition));
    if (pageIndex != null) {
      const page = graph.value_pages[pageIndex]!;
      const entry = page.entries.findIndex(
        (item) => item.offset === (variable & 31),
      );
      if (entry >= 0)
        append(`${ref("value_pages", page.index)}/entries/${entry}`);
    }
    const ramPageIndex = snapshot.ram_pages[address >> 5];
    if (ramPageIndex != null) {
      const ramPage = graph.ram_pages[ramPageIndex]!;
      const cellIndex = ramPage.cells.findIndex(
        (cell) => cell.offset === (address & 31),
      );
      const cell = ramPage.cells[cellIndex];
      if (cell !== undefined) {
        append(`${ref("ram_pages", ramPageIndex)}/cells/${cellIndex}`);
        for (const writer of cell.writer_witness_indices)
          append(ref("write_witnesses", writer));
      }
    }
    result.push({
      kind: "state-variable",
      space: "nes-ram",
      address,
      access_ref: null,
      mask: predicate.kind === "result" && owner.flag === "n" ? 128 : null,
      role: predicate.kind === "compare" ? "lhs" : "result",
      byte_position: 0,
      at_point_id: pointId(analysis.index),
      relation: "value-equivalent",
      source_refs,
    });
  }
  return result;
}

function readOrigin(reference: Reference): Origin | null {
  if (reference.address === 0x4016 || reference.address === 0x4017)
    return {
      kind: "input-read",
      access_ref: ref("data_references", reference.index),
      mask: null,
      relation: "actual-read",
      proof: proof([ref("data_references", reference.index)]),
    };
  if (
    reference.address === null ||
    reference.address >= 0x2000 ||
    reference.relative_stack_origins.length > 0
  )
    return null;
  return {
    kind: "state-variable",
    space: "nes-ram",
    address: reference.address & 0x7ff,
    access_ref: ref("data_references", reference.index),
    mask: null,
    relation: "actual-read",
    proof: proof([
      ref("data_references", reference.index),
      ...reference.ram_origins.flatMap((origin) =>
        origin.writer_witness_indices.map((index) =>
          ref("write_witnesses", index),
        ),
      ),
    ]),
  };
}

function extendOrigin(
  origin: Origin,
  mask: number | null,
  nextProof: RefProof,
): Origin {
  return origin.kind === "input-read"
    ? { ...origin, mask, relation: "local-dataflow", proof: nextProof }
    : { ...origin, mask, proof: nextProof };
}

/** Bounded def/use within one unique, followed sequential analysis block. */
class NesGameplaySubjects {
  private readonly incoming = new Map<string, GameplayTransfer[]>();
  private readonly outgoing = new Map<string, GameplayTransfer[]>();
  private readonly references = new Map<number, Reference[]>();
  private readonly states = new Map<number, LocalState>();
  private readonly inputPoints = new Map<string, number>();
  private readonly inputLinks = new Map<number, GameplayInputStateLink[]>();
  private readonly writersByAnalysis = new Map<
    number,
    Graph["write_witnesses"]
  >();
  private readonly decode: ReturnType<
    typeof createNesDiscoveryValueFactDecoder
  >;

  constructor(
    private readonly graph: Graph,
    transfers: readonly GameplayTransfer[],
    private readonly stateAddresses: ReadonlySet<number>,
    private readonly allocation?: GameplayAllocation,
  ) {
    this.decode = createNesDiscoveryValueFactDecoder(graph);
    for (const writer of graph.write_witnesses)
      for (const analysis of writer.analysis_indices) {
        const writers = this.writersByAnalysis.get(analysis);
        if (writers === undefined)
          this.writersByAnalysis.set(analysis, [writer]);
        else writers.push(writer);
      }
    for (const transfer of transfers) {
      const outgoing = this.outgoing.get(transfer.from);
      if (outgoing === undefined) this.outgoing.set(transfer.from, [transfer]);
      else outgoing.push(transfer);
      if (transfer.to !== null) {
        const incoming = this.incoming.get(transfer.to);
        if (incoming === undefined) this.incoming.set(transfer.to, [transfer]);
        else incoming.push(transfer);
      }
    }
    for (const reference of this.graph.data_references) {
      if (
        reference.kind === "read" &&
        (reference.address === 0x4016 || reference.address === 0x4017)
      )
        this.inputPoints.set(
          ref("data_references", reference.index),
          reference.analysis_index,
        );
      const references = this.references.get(reference.analysis_index);
      if (references === undefined)
        this.references.set(reference.analysis_index, [reference]);
      else references.push(reference);
    }
  }

  private previous(index: number): number | null {
    const edges = this.incoming.get(pointId(index)) ?? [];
    if (edges.length !== 1) return null;
    const edge = edges[0]!;
    if (
      edge.kind !== "sequential" ||
      edge.admission !== "followed" ||
      this.outgoing.get(edge.from)?.length !== 1
    )
      return null;
    return Number(edge.from.slice("nes-analysis:".length));
  }

  private loadedOrigin(reference: Reference, state: LocalState): Origin | null {
    const direct = readOrigin(reference);
    if (direct?.kind !== "state-variable" || reference.ram_origins.length !== 1)
      return direct;
    const origin = reference.ram_origins[0]!;
    if (
      origin.initial_unwritten_possible ||
      origin.unknown_write_possible ||
      origin.writer_witness_indices.length === 0
    )
      return direct;
    const copied: Origin[] = [];
    for (const index of origin.writer_witness_indices) {
      const witness = this.graph.write_witnesses[index]!;
      const proofs = state.block.writers.get(index);
      for (const analysis of witness.analysis_indices) {
        const proof = proofs?.get(analysis);
        if (proof === undefined) return direct;
        copied.push(proof);
      }
    }
    if (
      copied.length === 0 ||
      copied.some((item) => originKey(item) !== originKey(copied[0]!))
    )
      return direct;
    return extendOrigin(
      copied[0]!,
      copied[0]!.mask,
      proof([], [direct.proof, ...copied.map((item) => item.proof)]),
    );
  }

  private advance(analysis: Analysis, before: LocalState): LocalState {
    const node = this.graph.nodes[analysis.node_index]!;
    const opcode = decodeNes6502Opcode(
      Number.parseInt(node.bytes_hex.slice(0, 2), 16),
    );
    const registers = { ...before.registers };
    const state = { block: before.block, registers };
    if (opcode === undefined) {
      state.registers = { a: null, x: null, y: null, sp: null };
      return state;
    }
    const effect = nesDiscoveryRegisterEffect(opcode);
    for (const register of effect.written) registers[register] = null;
    if (effect.copy !== null)
      registers[effect.copy[1]] = before.registers[effect.copy[0]];
    const reads = (this.references.get(analysis.index) ?? []).filter(
      (item) => item.kind === "read",
    );
    const destination =
      node.mnemonic === "LDA"
        ? "a"
        : node.mnemonic === "LDX"
          ? "x"
          : node.mnemonic === "LDY"
            ? "y"
            : null;
    if (destination !== null && reads.length === 1)
      registers[destination] = this.loadedOrigin(reads[0]!, before);
    if (
      node.mnemonic === "AND" &&
      node.addressing_mode === "imm" &&
      before.registers.a !== null
    ) {
      const original = before.registers.a;
      registers.a = extendOrigin(
        original,
        (original.mask ?? 255) &
          Number.parseInt(node.bytes_hex.slice(2, 4), 16),
        proof(
          [ref("analyses", analysis.index), ref("nodes", node.index)],
          [original.proof],
        ),
      );
      if (registers.a.mask === 0) registers.a = null;
    }
    this.annotatePath(analysis, registers);
    this.rememberStores(analysis, before);
    return state;
  }

  private annotatePath(
    analysis: Analysis,
    registers: LocalState["registers"],
  ): void {
    const pathRefs = [
      ref("analyses", analysis.index),
      ref("nodes", analysis.node_index),
    ];
    for (const edge of this.incoming.get(pointId(analysis.index)) ?? [])
      if (edge.kind === "sequential" && edge.admission === "followed")
        pathRefs.push(edge.source_ref);
    const path = proof(pathRefs);
    for (const register of ["a", "x", "y", "sp"] as const) {
      const origin = registers[register];
      if (origin !== null)
        registers[register] = {
          ...origin,
          proof: proof([], [origin.proof, path]),
        };
    }
  }

  private rememberStores(analysis: Analysis, before: LocalState): void {
    const mnemonic = this.graph.nodes[analysis.node_index]!.mnemonic;
    const sourceRegister = storeRegisters.get(mnemonic) ?? null;
    if (sourceRegister !== null && before.registers[sourceRegister] !== null) {
      const proof = before.registers[sourceRegister]!;
      const references = (this.references.get(analysis.index) ?? []).filter(
        dataRamWrite,
      );
      this.rememberInputStores(analysis, proof, references);
      for (const writer of this.writersByAnalysis.get(analysis.index) ?? []) {
        if (writer.node_index !== analysis.node_index) continue;
        const proofs =
          before.block.writers.get(writer.index) ?? new Map<number, Origin>();
        proofs.set(analysis.index, {
          ...proof,
          proof: {
            refs: [
              ref("write_witnesses", writer.index),
              ref("analyses", analysis.index),
              ...references.map((reference) =>
                ref("data_references", reference.index),
              ),
            ],
            parents: [proof.proof],
          },
        });
        before.block.writers.set(writer.index, proofs);
      }
    }
  }

  private rememberInputStores(
    analysis: Analysis,
    origin: Origin,
    references: readonly RamWriteReference[],
  ): void {
    if (origin.kind !== "input-read" || origin.mask === 0) return;
    const inputPoint = this.inputPoints.get(origin.access_ref);
    if (inputPoint === undefined) return;
    const links: GameplayInputStateLink[] = [];
    for (const reference of references) {
      const write_ref = ref("data_references", reference.index);
      links.push({
        ...(origin.mask === null
          ? { relation: "local-copy" as const, mask: null }
          : { relation: "local-masked-copy" as const, mask: origin.mask }),
        input_ref: origin.access_ref,
        input_point_id: pointId(inputPoint),
        write_ref,
        write_point_id: pointId(analysis.index),
        space: "nes-ram",
        address: reference.address & 0x7ff,
        source_refs: flattenProofs(
          [
            origin.proof,
            proof([
              write_ref,
              ref("analyses", analysis.index),
              ref("nodes", analysis.node_index),
            ]),
          ],
          this.allocation,
        ),
      });
    }
    this.inputLinks.set(analysis.index, links);
  }

  inputStateLinks(): GameplayInputStateLink[] {
    for (const analysis of this.graph.analyses) this.localState(analysis.index);
    return this.graph.analyses.flatMap(
      (analysis) => this.inputLinks.get(analysis.index) ?? [],
    );
  }

  private localState(index: number): LocalState {
    const chain: number[] = [];
    const visited = new Set<number>();
    let cursor: number | null = index;
    while (
      cursor !== null &&
      !this.states.has(cursor) &&
      !visited.has(cursor)
    ) {
      visited.add(cursor);
      chain.push(cursor);
      cursor = this.previous(cursor);
    }
    let state =
      cursor !== null && this.states.has(cursor)
        ? this.states.get(cursor)!
        : ({
            block: { writers: new Map() },
            registers: { a: null, x: null, y: null, sp: null },
          } satisfies LocalState);
    // Each analysis advances once in forward order. Cached reads retain an immutable
    // origin and are never reevaluated against this block's later writer entries.
    for (const item of chain.reverse()) {
      state = this.advance(this.graph.analyses[item]!, state);
      this.states.set(item, state);
    }
    return state;
  }

  readonly subjects = (
    analysis: Analysis,
    predicate: Predicate,
    flag: "c" | "z" | "n",
  ): GameplayConditionSubject[] => {
    const state = this.localState(analysis.index);
    const origins: Origin[] = [];
    for (const index of predicate.source_witness_indices) {
      const source = this.graph.flag_predicate_sources[index]!;
      for (const producer of source.analysis_indices) {
        const produced = this.states.get(producer);
        const origin = produced?.registers[source.register];
        if (produced?.block !== state.block || origin == null)
          return stateSubjects(this.graph, analysis, predicate, {
            stateAddresses: this.stateAddresses,
            decode: this.decode,
            flag,
            allocation: this.allocation,
          });
        origins.push(origin);
      }
    }
    const actual = stateSubjects(this.graph, analysis, predicate, {
      stateAddresses: this.stateAddresses,
      decode: this.decode,
      flag,
      allocation: this.allocation,
    });
    if (
      origins.length === 0 ||
      origins.some((origin) => originKey(origin) !== originKey(origins[0]!))
    )
      return actual;
    const { proof: _proof, ...origin } = origins[0]!;
    // A result sign test observes bit 7. Compare sign instead observes wrapped
    // subtraction, whose carries can depend on lower original input bits.
    const mask =
      predicate.kind === "result" && flag === "n"
        ? (origin.mask ?? 255) & 128
        : origin.mask;
    if (mask === 0) return actual;
    const subject: GameplayConditionSubject = {
      ...origin,
      mask,
      role: predicate.kind === "compare" ? "lhs" : "result",
      byte_position: 0,
      at_point_id: pointId(analysis.index),
      source_refs: flattenProofs(
        origins.map((item) => item.proof),
        this.allocation,
      ),
    };
    return [
      subject,
      ...actual.filter(
        (item) =>
          !(
            item.kind === "state-variable" &&
            subject.kind === "state-variable" &&
            item.address === subject.address
          ),
      ),
    ];
  };
}

export const createNesGameplaySubjects = (
  graph: Graph,
  transfers: readonly GameplayTransfer[],
  stateAddresses: ReadonlySet<number>,
  allocation?: GameplayAllocation,
) => new NesGameplaySubjects(graph, transfers, stateAddresses, allocation);
