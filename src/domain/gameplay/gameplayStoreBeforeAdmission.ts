import type {
  GameplayAccess,
  GameplayEffect,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayStoreBeforeReadSchema,
  type GameplayStoreBeforeRead,
} from "./gameplayStoreBefore.js";
import { gameplayPhysicalWrite } from "./gameplayComparisonMemoryBindings.js";

type Index = {
  nodes: ReadonlyMap<string, GameplayNode>;
  accesses: ReadonlyMap<string, GameplayAccess>;
  effects: ReadonlyMap<string, GameplayEffect>;
};
type Endpoints = { read: GameplayAccess; write: GameplayAccess };
type History = {
  members: ReadonlySet<string>;
  selected: readonly GameplayTransfer[];
};
type Topology = {
  byRef: ReadonlyMap<string, GameplayTransfer | null>;
  incoming: ReadonlyMap<string, readonly GameplayTransfer[]>;
  roots: ReadonlySet<string>;
  boundaries: ReadonlySet<string>;
  boundary_before: boolean;
};

function qualification(source: GameplaySource) {
  return source.status !== "derived"
    ? null
    : source.platform === "nes" && source.operation === "trace_nes_code"
      ? "conditional-trace-store-before"
      : source.platform === "snes" && source.operation === "discover_snes_code"
        ? "local-discovery-store-before"
        : null;
}

function parse(
  record: GameplayStoreBeforeRead,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(1024, "store-before-proof-parse");
  for (const fields of [
    [
      record.effect_point_id,
      record.write_ref,
      record.read_ref,
      record.read_point_id,
    ],
    record.source_refs,
    record.history?.point_ids,
    record.history?.transfer_refs,
  ]) {
    if (!Array.isArray(fields)) continue;
    allocation?.reserve(256 + fields.length * 256, "store-before-proof-fields");
    for (const value of fields)
      if (typeof value === "string")
        allocation?.reserve(value.length * 4, "store-before-proof-reference");
  }
  return gameplayStoreBeforeReadSchema.parse(record);
}

function endpoints(packet: GameplayStoreBeforeRead, index: Index): Endpoints {
  const read = index.accesses.get(packet.read_ref),
    write = index.accesses.get(packet.write_ref),
    effect = index.effects.get(packet.effect_point_id),
    reader = index.nodes.get(packet.read_point_id)?.point;
  if (
    effect === undefined ||
    read?.kind !== "read" ||
    read.purpose !== "data" ||
    read.point_id !== packet.read_point_id ||
    read.point_id === packet.effect_point_id ||
    write === undefined ||
    write.space !== read.space ||
    write.address === null ||
    write.address !== read.address ||
    reader?.instruction_ref === null ||
    reader?.instruction_ref === undefined ||
    effect.point.instruction_ref === null ||
    !packet.source_refs.includes(reader.instruction_ref) ||
    !packet.source_refs.includes(effect.point.instruction_ref)
  )
    throw new TypeError("Inconsistent original store-before endpoints");
  validateStore(packet, effect, write);
  return { read, write };
}

function validateStore(
  packet: GameplayStoreBeforeRead,
  effect: GameplayEffect,
  write: GameplayAccess,
) {
  if (
    !["STA", "STX", "STY", "STZ"].includes(effect.point.mnemonic ?? "") ||
    !gameplayPhysicalWrite(effect, write, packet.write_byte_position) ||
    !effect.write_facts.some(
      (fact) => fact.write_ref === write.source_ref && fact.phase === "store",
    ) ||
    (packet.qualification === "conditional-trace-store-before"
      ? write.space !== "nes-ram" || packet.write_byte_position !== 0
      : write.space !== "snes-wram")
  )
    throw new TypeError("Inconsistent original store-before store");
}

function distinct(values: readonly string[]) {
  if (new Set(values).size !== values.length)
    throw new TypeError("Duplicate store-before proof identity");
}

function transfers(source: GameplaySource, allocation?: GameplayAllocation) {
  allocation?.reserve(
    512 +
      source.transfers.length * 384 +
      source.entries.length * 128 +
      (source.control_boundary_point_ids?.length ?? 0) * 128,
    "store-before-transfer-index",
  );
  const result = new Map<string, GameplayTransfer | null>(),
    incoming = new Map<string, GameplayTransfer[]>(),
    roots = new Set<string>();
  for (const entry of source.entries)
    if (entry.point_id !== null) roots.add(entry.point_id);
  for (const edge of source.transfers) {
    if (edge.admission !== "followed" || edge.to === null) continue;
    result.set(edge.source_ref, result.has(edge.source_ref) ? null : edge);
    const row = incoming.get(edge.to) ?? [];
    row.push(edge);
    incoming.set(edge.to, row);
  }
  return {
    byRef: result,
    incoming,
    roots,
    boundaries: new Set(source.control_boundary_point_ids),
    boundary_before: source.platform === "nes",
  };
}

function history(
  packet: GameplayStoreBeforeRead,
  index: Index,
  edges: ReadonlyMap<string, GameplayTransfer | null>,
) {
  const members = new Set(packet.history.point_ids);
  distinct(packet.history.point_ids);
  distinct(packet.history.transfer_refs);
  distinct(packet.source_refs);
  if (
    !members.has(packet.read_point_id) ||
    !members.has(packet.effect_point_id)
  )
    throw new TypeError("Incomplete original store-before history");
  for (const point of members)
    if (index.nodes.get(point)?.point.kind !== "instruction")
      throw new TypeError("Foreign original store-before history member");
  for (const ref of [
    packet.read_ref,
    packet.write_ref,
    ...packet.history.transfer_refs,
  ])
    if (!packet.source_refs.includes(ref))
      throw new TypeError("Missing original store-before source reference");
  const selected: GameplayTransfer[] = [];
  for (const ref of packet.history.transfer_refs) {
    const original = edges.get(ref);
    if (
      original == null ||
      !members.has(original.from) ||
      original.to === null ||
      !members.has(original.to)
    )
      throw new TypeError("Unmatched original store-before transfer");
    selected.push(original);
  }
  return { members, selected };
}

function acyclic(proof: History, allocation?: GameplayAllocation) {
  allocation?.reserve(
    512 + proof.members.size * 256 + proof.selected.length * 128,
    "store-before-history-components",
  );
  const degrees = new Map<string, number>(),
    outgoing = new Map<string, string[]>(),
    ready: string[] = [];
  for (const point of proof.members) degrees.set(point, 0);
  for (const edge of proof.selected) {
    degrees.set(edge.to!, degrees.get(edge.to!)! + 1);
    const row = outgoing.get(edge.from) ?? [];
    row.push(edge.to!);
    outgoing.set(edge.from, row);
  }
  for (const [point, degree] of degrees) if (degree === 0) ready.push(point);
  let visited = 0;
  for (let point = ready.pop(); point !== undefined; point = ready.pop()) {
    visited++;
    for (const target of outgoing.get(point) ?? []) {
      const degree = degrees.get(target)! - 1;
      degrees.set(target, degree);
      if (degree === 0) ready.push(target);
    }
  }
  if (visited !== proof.members.size)
    throw new TypeError("Cyclic original store-before history");
}

function complete(
  packet: GameplayStoreBeforeRead,
  proof: History,
  topology: Topology,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(
    256 + proof.selected.length * 128,
    "store-before-history-coverage",
  );
  const selected = new Set(proof.selected);
  for (const point of proof.members) {
    if (
      topology.boundaries.has(point) &&
      point !==
        (topology.boundary_before
          ? packet.read_point_id
          : packet.effect_point_id)
    )
      throw new TypeError(
        "Original store-before history crosses its source boundary",
      );
    if (point === packet.read_point_id) continue;
    const incoming = topology.incoming.get(point) ?? [];
    if (
      topology.roots.has(point) ||
      incoming.length === 0 ||
      incoming.some((edge) => !selected.has(edge))
    )
      throw new TypeError("Incomplete original store-before incoming history");
  }
  acyclic(proof, allocation);
}

function reachable(
  { anchor, stop }: { anchor: string; stop: string },
  edges: readonly GameplayTransfer[],
  reverse: boolean,
  allocation?: GameplayAllocation,
) {
  allocation?.reserve(256 + edges.length * 192, "store-before-history-index");
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const from = reverse ? edge.to! : edge.from,
      to = reverse ? edge.from : edge.to!,
      row = next.get(from) ?? [];
    row.push(to);
    next.set(from, row);
  }
  const seen = new Set<string>(),
    pending = [anchor];
  for (let point = pending.pop(); point !== undefined; point = pending.pop()) {
    if (seen.has(point)) continue;
    allocation?.reserve(128, "store-before-history-member");
    seen.add(point);
    if (point === stop) continue;
    for (const target of next.get(point) ?? []) {
      allocation?.reserve(64, "store-before-history-work");
      pending.push(target);
    }
  }
  return seen;
}

function validateCorridor(
  packet: GameplayStoreBeforeRead,
  endpoints: Endpoints,
  proof: History,
  {
    index,
    allocation,
  }: { index: Index; allocation: GameplayAllocation | undefined },
) {
  const forward = reachable(
      { anchor: packet.read_point_id, stop: packet.effect_point_id },
      proof.selected,
      false,
      allocation,
    ),
    backward = reachable(
      { anchor: packet.effect_point_id, stop: packet.read_point_id },
      proof.selected,
      true,
      allocation,
    );
  if (!forward.has(packet.effect_point_id))
    throw new TypeError("Disconnected original store-before history");
  for (const member of proof.members)
    if (!forward.has(member) || !backward.has(member))
      throw new TypeError("Extraneous original store-before history member");
  for (const point of forward) {
    if (point === packet.effect_point_id || !backward.has(point)) continue;
    for (const access of index.nodes.get(point)!.accesses)
      if (
        access.kind === "write" &&
        access.space === endpoints.write.space &&
        access.address === endpoints.write.address
      )
        throw new TypeError(
          "Original store-before history overwrites its target",
        );
  }
}

/** Validate the producer's physical proof without turning it into a store operand or value DAG. */
export function admitGameplayStoreBeforeReads(
  source: GameplaySource,
  index: Index,
  allocation?: GameplayAllocation,
): GameplayStoreBeforeRead[] | undefined {
  const records = source.store_before_reads;
  if (records === undefined) return undefined;
  if (!Array.isArray(records))
    throw new TypeError("Invalid original store-before inventory");
  allocation?.reserve(512 + records.length * 256, "store-before-admission");
  const topology = transfers(source, allocation),
    seen = new Set<string>(),
    result: GameplayStoreBeforeRead[] = [];
  for (const raw of records) {
    const packet = parse(raw, allocation);
    if (
      packet.qualification !== qualification(source) ||
      seen.has(packet.write_ref)
    )
      throw new TypeError(
        "Unqualified or duplicate original store-before read",
      );
    seen.add(packet.write_ref);
    const ends = endpoints(packet, index),
      proof = history(packet, index, topology.byRef);
    complete(packet, proof, topology, allocation);
    validateCorridor(packet, ends, proof, { index, allocation });
    result.push(packet);
  }
  return result;
}
