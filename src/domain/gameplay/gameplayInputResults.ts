import type {
  GameplayAccess,
  GameplayEffect,
  GameplayInputResultLink,
} from "./cartridgeGameplay.js";

/** Source scalars and partial facts retain their original values; conflicts grant no proof. */
function operandBits(read: GameplayAccess) {
  const { value, bits } = read;
  if (value !== null) {
    if (bits !== null && ((value ^ bits.value) & bits.known_mask) !== 0)
      return null;
    return { known_mask: 255, value };
  }
  return bits;
}
function bitMode(effect: GameplayEffect) {
  if (effect.point.kind !== "instruction" || effect.width_bits === null)
    return null;
  if (effect.operation === "bit-set" && effect.point.mnemonic === "TSB")
    return "copy";
  return effect.operation === "bit-clear" && effect.point.mnemonic === "TRB"
    ? "invert"
    : null;
}
function localOperand(
  effect: GameplayEffect,
  operand:
    | NonNullable<GameplayEffect["operand_reads"]>[number]
    | null
    | undefined,
  accesses: ReadonlyMap<string, GameplayAccess>,
) {
  if (operand == null) return undefined;
  const read = accesses.get(operand.read_ref);
  return read?.kind === "read" &&
    read.purpose === "data" &&
    read.point_id === effect.point.id
    ? read
    : undefined;
}
function physicalResult(
  effect: GameplayEffect,
  write: GameplayAccess | undefined,
) {
  return write?.space === "snes-wram" &&
    write.kind === "write" &&
    write.purpose === "data" &&
    write.point_id === effect.point.id &&
    write.address !== null
    ? write
    : undefined;
}
function eligibleResult(
  effect: GameplayEffect,
  result: GameplayEffect["write_facts"][number],
) {
  return (
    result.byte_position !== null &&
    result.phase === "rmw-result" &&
    result.certainty === "definite" &&
    (effect.width_bits !== 8 || result.byte_position === 0)
  );
}
function resultLinks(
  effect: GameplayEffect,
  accesses: ReadonlyMap<string, GameplayAccess>,
): GameplayInputResultLink[] {
  const mode = bitMode(effect);
  if (mode === null) return [];
  // The state-change owner has already rejected repeated operand/result coordinates.
  const reads = new Map(
      (effect.operand_reads ?? []).map((read) => [read.byte_position, read]),
    ),
    origins = new Map(
      effect.register_inputs.map((input) => [input.byte_position, input]),
    ),
    writes = new Map(effect.writes.map((write) => [write.source_ref, write])),
    links: GameplayInputResultLink[] = [];
  // Iterate the original physical write order; coordinates, never array order, join bytes.
  for (const result of effect.write_facts) {
    const position = result.byte_position;
    if (position === null || !eligibleResult(effect, result)) continue;
    const input = origins.get(position),
      read = localOperand(effect, reads.get(position), accesses),
      write = physicalResult(effect, writes.get(result.write_ref));
    if (input == null || read === undefined || write === undefined) continue;
    const known = operandBits(read);
    if (known === null) continue;
    const mask =
      (input.mask ?? 255) &
      known.known_mask &
      (mode === "copy" ? ~known.value : known.value) &
      255;
    if (mask === 0) continue;
    links.push({
      input_ref: input.input_ref,
      input_point_id: input.input_point_id,
      operand_read_ref: read.source_ref,
      write_ref: write.source_ref,
      write_point_id: effect.point.id,
      byte_position: position === 0 ? 0 : 1,
      mask,
      relation: mode === "copy" ? "local-bit-copy" : "local-bit-inversion",
      source_refs: [
        ...new Set([
          input.input_ref,
          read.source_ref,
          write.source_ref,
          effect.point.analysis_ref,
          ...(effect.point.instruction_ref === null
            ? []
            : [effect.point.instruction_ref]),
          ...input.source_refs,
          ...effect.source_refs,
        ]),
      ],
    });
  }
  return links;
}

/** Derive only from normalized same-bit A provenance and the original actual operand reads. */
export function gameplayInputResults(
  effects: readonly GameplayEffect[],
  accesses: ReadonlyMap<string, GameplayAccess>,
): GameplayInputResultLink[] {
  return effects.flatMap((effect) => resultLinks(effect, accesses));
}
