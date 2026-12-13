import type { NesCodePath } from "../nesCodeTrace.js";
import type {
  GameplaySource,
  GameplayStateChangeFact,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { NesGameplayCallContext } from "./gameplayCallContext.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import type { GameplayStoreBeforeRead } from "./gameplayStoreBefore.js";
import type { NesTracePreservedRead } from "./nesTraceGameplayMemoryFlow.js";
import { nesTraceGameplayCallContexts } from "./nesTraceGameplayCallContexts.js";

type Query = {
  trace: NesCodePath;
  candidates: readonly NesTracePreservedRead[];
  transfers: readonly GameplayTransfer[];
  facts: readonly GameplayStateChangeFact[];
  calls: readonly NesGameplayCallContext[];
  allocation?: GameplayAllocation | undefined;
};
const point = (index: number) => `nes-trace:${index}`;
const ref = (index: number) => `/code_trace/instructions/${index}`;

function callProof(edge: GameplayTransfer, calls: Query["calls"]) {
  if (edge.kind !== "call" && edge.kind !== "return") return [];
  const context = calls.find((call) =>
    edge.kind === "call"
      ? call.call_point_id === edge.from && call.entry_point_id === edge.to
      : call.return_point_id === edge.from &&
        call.continuation_point_id === edge.to,
  );
  return context?.source_refs ?? null;
}
function history(
  candidate: NesTracePreservedRead,
  edges: ReadonlyMap<string, readonly GameplayTransfer[]>,
  query: Query,
) {
  query.allocation?.reserve(512, "nes-store-before-history");
  const points: string[] = [],
    transfers: string[] = [],
    refs: string[] = [];
  for (
    let index = candidate.instruction;
    index <= candidate.write_instruction;
    index++
  ) {
    query.allocation?.reserve(1024, "nes-store-before-history-member");
    points.push(point(index));
    refs.push(ref(index), `${ref(index)}/writes`, `${ref(index)}/next_address`);
    if (index === candidate.write_instruction) break;
    const outgoing = edges.get(point(index)) ?? [],
      edge = outgoing[0];
    if (
      outgoing.length !== 1 ||
      edge === undefined ||
      edge.admission !== "followed" ||
      edge.to !== point(index + 1) ||
      edge.kind === "other" ||
      (edge.indirect && edge.kind !== "return")
    )
      return null;
    const proof = callProof(edge, query.calls);
    if (proof === null) return null;
    transfers.push(edge.source_ref);
    for (const reference of proof) refs.push(reference);
    refs.push(edge.source_ref);
  }
  return { point_ids: points, transfer_refs: transfers, source_refs: refs };
}

/** The committed path proves preservation; it never compares absent prior writers. */
function nesTraceGameplayStoreBeforeReads(
  query: Query,
): GameplayStoreBeforeRead[] {
  const { allocation } = query;
  allocation?.reserve(
    512 + query.transfers.length * 192 + query.facts.length * 128,
    "nes-store-before-index",
  );
  const edges = new Map<string, GameplayTransfer[]>(),
    facts = new Map(query.facts.map((fact) => [fact.point_id, fact])),
    result: GameplayStoreBeforeRead[] = [];
  for (const edge of query.transfers) {
    const row = edges.get(edge.from) ?? [];
    row.push(edge);
    edges.set(edge.from, row);
  }
  for (const candidate of query.candidates) {
    const effect_point_id = point(candidate.write_instruction),
      write_ref = `${ref(candidate.write_instruction)}/writes/${candidate.write_position}`,
      fact = facts
        .get(effect_point_id)
        ?.writes.find((write) => write.write_ref === write_ref);
    const instruction = query.trace.instructions[candidate.write_instruction]!;
    if (
      instruction.encoding !== "official" ||
      !["STA", "STX", "STY"].includes(instruction.mnemonic) ||
      fact?.phase !== "store" ||
      fact.certainty !== "definite" ||
      fact.byte_position !== 0
    )
      continue;
    const proof = history(candidate, edges, query);
    if (proof === null) continue;
    const read_ref = `${ref(candidate.instruction)}/data_reads/${candidate.position}`;
    allocation?.reserve(512, "nes-store-before-record");
    result.push({
      effect_point_id,
      write_ref,
      write_byte_position: 0,
      read_ref,
      read_point_id: point(candidate.instruction),
      history: {
        point_ids: proof.point_ids,
        transfer_refs: proof.transfer_refs,
      },
      qualification: "conditional-trace-store-before",
      source_refs: gameplayReferences(
        allocation,
        "nes-store-before-proof",
        [read_ref, write_ref],
        proof.source_refs,
      ),
    });
  }
  return result;
}
export function nesTraceGameplayStoreBefore(
  trace: NesCodePath,
  graph: Pick<GameplaySource, "transfers" | "state_change_facts">,
  memory: { preservedReads: readonly NesTracePreservedRead[] },
  allocation?: GameplayAllocation,
) {
  const contexts = nesTraceGameplayCallContexts(trace, allocation),
    store_before_reads = nesTraceGameplayStoreBeforeReads({
      trace,
      candidates: memory.preservedReads,
      transfers: graph.transfers,
      facts: graph.state_change_facts ?? [],
      calls: contexts.call_contexts ?? [],
      allocation,
    });
  return {
    ...contexts,
    ...(store_before_reads.length === 0 ? {} : { store_before_reads }),
  };
}
