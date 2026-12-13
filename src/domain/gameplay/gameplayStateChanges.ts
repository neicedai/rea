import {
  gameplayStateChangeFactSchema,
  type GameplayAccess,
  type GameplayEffect,
  type GameplayNode,
  type GameplaySource,
  type GameplayStateChangeFact,
} from "./cartridgeGameplay.js";
import { validateGameplayMemoryFlags } from "./gameplayMemoryResultAdmission.js";

export function gameplayWriteAccesses(node: GameplayNode) {
  return node.accesses.filter(
    (access) =>
      access.kind === "write" &&
      access.purpose === "data" &&
      (access.space === "nes-ram" || access.space === "snes-wram"),
  );
}

function operation(node: GameplayNode): GameplayEffect["operation"] {
  const mnemonic = node.point.mnemonic?.toUpperCase();
  if (mnemonic === "INC") return "increment";
  if (mnemonic === "DEC") return "decrement";
  if (["STA", "STX", "STY", "STZ"].includes(mnemonic ?? "")) return "store";
  if (mnemonic === "TSB") return "bit-set";
  if (mnemonic === "TRB") return "bit-clear";
  if (mnemonic === "ASL" || mnemonic === "LSR") return "shift";
  if (mnemonic === "ROL" || mnemonic === "ROR") return "rotate";
  return "other-write";
}

function validateOperands(node: GameplayNode, fact: GameplayStateChangeFact) {
  const accesses = new Map(
    node.accesses.map((access) => [access.source_ref, access]),
  );
  let previous = -1;
  const seen = new Set<string>();
  for (const operand of fact.operand_reads ?? []) {
    const read = accesses.get(operand.read_ref);
    if (
      read?.kind !== "read" ||
      read.purpose !== "data" ||
      invalidByte(read) ||
      seen.has(operand.read_ref) ||
      operand.byte_position <= previous ||
      (node.width_bits === 8 && operand.byte_position !== 0)
    )
      throw new TypeError(`Inconsistent gameplay operand ${operand.read_ref}`);
    previous = operand.byte_position;
    seen.add(operand.read_ref);
  }
}

function invalidByte(access: GameplayAccess) {
  return (
    (access.value !== null && access.value > 255) ||
    (access.bits !== null &&
      (access.bits.known_mask > 255 || access.bits.value > 255))
  );
}

function validateWriteRole(
  node: GameplayNode,
  declared: GameplayStateChangeFact["writes"][number],
  op: GameplayEffect["operation"],
) {
  if (
    (node.width_bits === 8 && declared.byte_position === 1) ||
    (declared.phase !== "unclassified" &&
      (node.point.kind !== "instruction" || declared.byte_position === null)) ||
    (declared.phase === "store" && op !== "store" && op !== "other-write") ||
    (declared.phase.startsWith("rmw-") && op === "store")
  )
    throw new TypeError(
      `Inconsistent gameplay write role ${declared.write_ref}`,
    );
}

function validateWrites(node: GameplayNode, fact: GameplayStateChangeFact) {
  const writes = gameplayWriteAccesses(node);
  if (writes.length !== fact.writes.length)
    throw new TypeError(`Incomplete gameplay write facts ${node.point.id}`);
  const op = operation(node);
  const results = new Set<number>();
  for (const [index, declared] of fact.writes.entries()) {
    const write = writes[index]!;
    if (
      declared.write_ref !== write.source_ref ||
      (declared.certainty === "definite" && write.address === null) ||
      (declared.byte_position !== null && invalidByte(write))
    )
      throw new TypeError(
        `Inconsistent gameplay write fact ${declared.write_ref}`,
      );
    validateWriteRole(node, declared, op);
    if (declared.phase === "rmw-result" && declared.byte_position !== null) {
      if (results.has(declared.byte_position))
        throw new TypeError(`Ambiguous gameplay result byte ${node.point.id}`);
      results.add(declared.byte_position);
    }
  }
  if (
    (op === "store" || fact.writes.every((write) => write.phase === "store")) &&
    fact.operand_reads !== null
  )
    throw new TypeError(`A store has no RMW operand ${node.point.id}`);
}

function registerInputIndex(source: GameplaySource) {
  const inputs = new Map<string, GameplayAccess>();
  for (const node of source.nodes) {
    const candidates = new Set(node.input_candidates);
    for (const access of node.accesses)
      if (candidates.has(access.id)) inputs.set(access.source_ref, access);
  }
  return inputs;
}
function validateRegisterInputs(query: {
  source: GameplaySource;
  node: GameplayNode;
  fact: GameplayStateChangeFact;
  inputs: ReadonlyMap<string, GameplayAccess>;
}) {
  const { source, node, fact, inputs } = query;
  const positions = new Set<number>();
  for (const origin of fact.register_inputs ?? []) {
    const read = inputs.get(origin.input_ref);
    if (
      source.platform !== "snes" ||
      source.operation !== "discover_snes_code" ||
      node.point.kind !== "instruction" ||
      !["TSB", "TRB"].includes(node.point.mnemonic ?? "") ||
      node.width_bits === null ||
      (node.width_bits === 8 && origin.byte_position !== 0) ||
      positions.has(origin.byte_position) ||
      read?.kind !== "read" ||
      read.purpose !== "data" ||
      read.point_id !== origin.input_point_id ||
      !origin.source_refs.includes(origin.input_ref) ||
      (!origin.source_refs.includes(node.point.analysis_ref) &&
        (node.point.instruction_ref === null ||
          !origin.source_refs.includes(node.point.instruction_ref)))
    )
      throw new TypeError(
        `Inconsistent gameplay register input ${origin.input_ref}`,
      );
    positions.add(origin.byte_position);
  }
}

function effect(node: GameplayNode, fact: GameplayStateChangeFact | undefined) {
  const writes = gameplayWriteAccesses(node);
  if (writes.length === 0) return null;
  const read_refs = node.accesses
    .filter((access) => access.kind === "read")
    .map((access) => access.source_ref);
  return {
    point: node.point,
    operation: operation(node),
    width_bits: node.width_bits,
    writes,
    read_refs,
    register_inputs: fact?.register_inputs ?? [],
    ...(fact?.flags_after === undefined
      ? {}
      : { flags_after: fact.flags_after }),
    operand_reads: fact?.operand_reads ?? null,
    write_facts:
      fact?.writes ??
      writes.map((write) => ({
        write_ref: write.source_ref,
        byte_position: null,
        phase: "unclassified" as const,
        certainty: "unknown" as const,
      })),
    source_refs: [
      ...new Set([
        node.point.analysis_ref,
        ...writes.map((write) => write.source_ref),
        ...(fact?.operand_reads ?? []).map((read) => read.read_ref),
        ...(fact?.source_refs ?? []),
        ...(fact?.register_inputs ?? []).flatMap((input) => input.source_refs),
      ]),
    ],
  } satisfies GameplayEffect;
}

/** Normalize each source point once; rules and global state changes reuse this object. */
export function gameplayStateChanges(source: GameplaySource) {
  const nodes = new Map(source.nodes.map((node) => [node.point.id, node]));
  const facts = new Map<string, GameplayStateChangeFact>();
  const inputs = registerInputIndex(source);
  for (const declared of source.state_change_facts ?? []) {
    const fact = gameplayStateChangeFactSchema.parse(declared);
    const node = nodes.get(fact.point_id);
    if (node === undefined || facts.has(fact.point_id))
      throw new TypeError(
        `Inconsistent gameplay state-change fact ${fact.point_id}`,
      );
    validateOperands(node, fact);
    validateWrites(node, fact);
    validateRegisterInputs({ source, node, fact, inputs });
    facts.set(fact.point_id, fact);
  }
  const changes = new Map<string, GameplayEffect>();
  for (const node of source.nodes) {
    const change = effect(node, facts.get(node.point.id));
    if (change !== null) {
      validateGameplayMemoryFlags(source, change);
      changes.set(node.point.id, change);
    }
  }
  return changes;
}
