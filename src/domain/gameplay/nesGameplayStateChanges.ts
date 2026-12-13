import type { NesCodeDiscovery } from "../nesCodeDiscovery.js";
import type { NesCodePath } from "../nesCodeTrace.js";
import { decodeNes6502Opcode } from "../nes6502Opcodes.js";
import type {
  GameplayNode,
  GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import {
  nesTraceGameplayReadPurpose,
  nesTraceGameplayWritePurpose,
} from "./nesTraceGameplayMemoryFlow.js";
import { nesTraceGameplayOpcode } from "./nesTraceGameplayInstruction.js";
import {
  captureGameplayMemoryFlags,
  gameplayMemoryResultOperator,
} from "./gameplayMemoryResult.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

type Graph = Extract<NesCodeDiscovery, { status: "derived" }>;
type Read = { ref: string; address: number | null };
type Shape = { mnemonic: string; mode: string; bytes: string };
const modified = new Set([
  "ASL",
  "LSR",
  "ROL",
  "ROR",
  "INC",
  "DEC",
  "DCP",
  "ISC",
  "SLO",
  "RLA",
  "SRE",
  "RRA",
]);
const stores = new Set(["STA", "STX", "STY", "SAX"]);
function memoryOperation(shape: Shape): "modify" | "store" | null {
  const opcode = decodeNes6502Opcode(
    Number.parseInt(shape.bytes.slice(0, 2), 16),
  );
  if (
    opcode?.mnemonic !== shape.mnemonic ||
    opcode.mode !== shape.mode ||
    opcode.mode === "acc"
  )
    return null;
  return modified.has(opcode.mnemonic)
    ? "modify"
    : stores.has(opcode.mnemonic)
      ? "store"
      : null;
}

/** The NMOS instruction owner emits dummy then result; shape checks do not execute it. */
function fact(
  node: GameplayNode,
  shape: Shape,
  reads: readonly Read[],
): GameplayStateChangeFact | null {
  const writes = node.accesses.filter(
    (access) =>
      access.kind === "write" &&
      access.purpose === "data" &&
      access.space === "nes-ram",
  );
  if (writes.length === 0) return null;
  const operation = memoryOperation(shape),
    rmw =
      operation === "modify" &&
      writes.length === 2 &&
      writes[0]!.cpu_address !== null &&
      writes[0]!.cpu_address === writes[1]!.cpu_address,
    store = operation === "store" && writes.length === 1,
    operand = rmw
      ? reads.filter((read) => read.address === writes[0]!.cpu_address)
      : [];
  return {
    point_id: node.point.id,
    operand_reads:
      operand.length === 1
        ? [{ read_ref: operand[0]!.ref, byte_position: 0 }]
        : null,
    writes: writes.map((write, index) => ({
      write_ref: write.source_ref,
      byte_position: rmw || store ? 0 : null,
      phase: rmw
        ? index === 0
          ? "rmw-dummy"
          : "rmw-result"
        : store
          ? "store"
          : "unclassified",
      certainty: "definite",
    })),
    source_refs: [
      node.point.instruction_ref ?? node.point.analysis_ref,
      node.point.analysis_ref,
      ...writes.map((write) => write.source_ref),
      ...(operand.length === 1 ? [operand[0]!.ref] : []),
    ],
  };
}

export function nesDiscoveryGameplayStateChangeFacts(
  graph: Graph,
  nodes: readonly GameplayNode[],
): GameplayStateChangeFact[] {
  const byAnalysis = new Map<number, Graph["data_references"]>();
  for (const reference of graph.data_references) {
    const refs = byAnalysis.get(reference.analysis_index) ?? [];
    refs.push(reference);
    byAnalysis.set(reference.analysis_index, refs);
  }
  return graph.analyses.flatMap((analysis) => {
    const source = graph.nodes[analysis.node_index]!,
      node = nodes[analysis.index]!,
      reads = (byAnalysis.get(analysis.index) ?? [])
        .filter((reference) => reference.kind === "read")
        .map((reference) => ({
          ref: `/code_discovery/data_references/${reference.index}`,
          address: reference.address,
        })),
      result = fact(
        node,
        {
          mnemonic: source.mnemonic,
          mode: source.addressing_mode,
          bytes: source.bytes_hex,
        },
        reads,
      );
    return result === null ? [] : [result];
  });
}

export function nesTraceGameplayStateChangeFacts(
  trace: NesCodePath,
  nodes: readonly GameplayNode[],
  allocation?: GameplayAllocation,
): GameplayStateChangeFact[] {
  const byPoint = new Map(nodes.map((node) => [node.point.id, node]));
  return trace.instructions.flatMap((instruction) => {
    const node = byPoint.get(`nes-trace:${instruction.index}`)!;
    // An incomplete or mixed shape never promotes a subset into an RMW pair.
    const dataWrites = instruction.writes.filter(
      (_, index) => nesTraceGameplayWritePurpose(instruction, index) === "data",
    );
    const reads = instruction.data_reads.flatMap((read, index) =>
      nesTraceGameplayReadPurpose(instruction, index) === "data"
        ? [
            {
              ref: `/code_trace/instructions/${instruction.index}/data_reads/${index}`,
              address: read.address,
            },
          ]
        : [],
    );
    const result = fact(
      node,
      {
        mnemonic: instruction.mnemonic,
        mode: instruction.addressing_mode,
        bytes: instruction.bytes_hex,
      },
      reads,
    );
    if (result === null) return [];
    if (result.writes.length !== dataWrites.length)
      return [
        {
          ...result,
          operand_reads: null,
          writes: result.writes.map((write) => ({
            ...write,
            phase: "unclassified" as const,
            byte_position: null,
          })),
        },
      ];
    if (
      nesTraceGameplayOpcode(instruction) === undefined ||
      instruction.addressing_mode === "acc" ||
      !gameplayMemoryResultOperator(instruction.mnemonic)
    )
      return [result];
    allocation?.reserve(2048, "nes-memory-result-native-flags");
    const reference = `/code_trace/instructions/${instruction.index}/cpu_after`,
      native = {
        c: { value: instruction.cpu_after.c, source_ref: `${reference}/c` },
        z: { value: instruction.cpu_after.z, source_ref: `${reference}/z` },
        n: { value: instruction.cpu_after.n, source_ref: `${reference}/n` },
      },
      flags_after = captureGameplayMemoryFlags(
        {
          fact: result,
          mnemonic: instruction.mnemonic,
          width_bits: 8,
          native,
        },
        allocation,
      );
    return [
      flags_after === undefined
        ? result
        : {
            ...result,
            flags_after,
            source_refs: [
              ...result.source_refs,
              ...Object.values(flags_after).map((flag) => flag.source_ref),
            ],
          },
    ];
  });
}
