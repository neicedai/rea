import { isDeepStrictEqual } from "node:util";
import type { SnesCodeDiscovery } from "../snesCodeDiscovery.js";
import { decodeSnesDiscoveryInstruction } from "../snesDiscoveryFetch.js";
import {
  needsSnesCarryInput,
  needsSnesDecimalMode,
  snesModeContinuation,
  snesModeEdges,
} from "../snesModeCondition.js";
import { snesValueContinuation } from "../snesRegisterBits.js";
import { err, ok } from "../result.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import { snesGameplayMemoryPurpose } from "./snesGameplayAccesses.js";
import type {
  SnesGameplayInputState as State,
  SnesGameplayRegisterRequest as Request,
  SnesGameplayInputPlan as Plan,
  SnesGameplayInputByte as Byte,
} from "./snesGameplayInputValue.js";

type Edge = SnesCodeDiscovery["edges"][number];
type Mode = Extract<
  SnesCodeDiscovery["states"][number],
  { status: "mode-condition" }
>;
type Target = State | Mode;
export type SnesGameplayValuePredecessor = {
  state: State;
  source_refs: readonly string[];
};
const aByte = (query: Request) =>
  !query.after && (query.field === "a_low" || query.field === "a_high");

/** Numeric identity through original C/D alternatives; this grants no Boolean or control continuity. */
export class SnesGameplayValueQualification {
  private readonly incoming: Map<number, Edge[]>;
  private readonly outgoing: Map<number, Edge[]>;
  private readonly roots: ReadonlySet<number>;
  private readonly frontiers: ReadonlySet<number>;
  private readonly cache: Map<State, SnesGameplayValuePredecessor | null>;
  constructor(
    private readonly graph: SnesCodeDiscovery,
    private readonly allocation?: GameplayAllocation,
  ) {
    allocation?.reserve(
      512 +
        graph.edges.length * 384 +
        graph.roots.length * 64 +
        graph.frontiers.length * 64,
      "snes-value-qualification-index",
    );
    this.incoming = new Map();
    this.outgoing = new Map();
    this.cache = new Map();
    this.roots = new Set(graph.roots.map((root) => root.state_index));
    this.frontiers = new Set(
      graph.frontiers.map((frontier) => frontier.state_index),
    );
    for (const edge of graph.edges) {
      const out = this.outgoing.get(edge.from_state) ?? [];
      out.push(edge);
      this.outgoing.set(edge.from_state, out);
      if (edge.to_state === null) continue;
      const incoming = this.incoming.get(edge.to_state) ?? [];
      incoming.push(edge);
      this.incoming.set(edge.to_state, incoming);
    }
  }
  plan(query: Request, opaque: () => Byte): Plan | null {
    const previous = aByte(query) ? this.previous(query.state) : null;
    if (previous === null) return null;
    return {
      dependencies: [{ ...query, state: previous.state, after: true }],
      build: ([value]) => ({
        ...opaque(),
        ...(value?.value_source === undefined
          ? {}
          : { value_source: value.value_source }),
      }),
    };
  }
  references(query: Request, previous?: string): readonly string[] | undefined {
    if (previous !== undefined) return [previous];
    return aByte(query) ? this.previous(query.state)?.source_refs : undefined;
  }
  previous(state: State): SnesGameplayValuePredecessor | null {
    const cached = this.cache.get(state);
    if (cached !== undefined) return cached;
    this.allocation?.reserve(256, "snes-value-qualification-result");
    const result = this.find(state);
    this.cache.set(state, result);
    return result;
  }
  private available(state: Target): boolean {
    const facts = state.facts;
    return (
      this.graph.states[state.index] === state &&
      !this.frontiers.has(state.index) &&
      facts.dma_cursor === null &&
      facts.dma_pending_trigger === null &&
      facts.stack_bus_cursor === null &&
      facts.hdma_cursor === null &&
      facts.prefetch_index === null
    );
  }
  private edge(edge: Edge, target: Target): boolean {
    return (
      this.graph.edges[edge.index] === edge &&
      edge.admission === "followed" &&
      edge.to_state === target.index &&
      edge.target_address === target.address &&
      edge.reason === null &&
      edge.frame_index === null &&
      edge.pointer_index === null &&
      edge.stack_reads.length === 0
    );
  }
  private quiet(mode: Mode): boolean {
    const facts = mode.facts,
      interrupt =
        facts.interrupt_schedule === null
          ? undefined
          : this.graph.interrupt_schedules[facts.interrupt_schedule]?.events[
              facts.interrupt_event_index
            ],
      hdma =
        facts.hdma_schedule === null
          ? undefined
          : this.graph.hdma_schedules[facts.hdma_schedule]?.events[
              facts.hdma_event_index
            ];
    return (
      this.available(mode) &&
      isDeepStrictEqual(facts, mode.facts_after) &&
      interrupt?.before_address !== mode.address &&
      hdma?.before_address !== mode.address &&
      mode.data_pointer === null &&
      mode.dma_invalidation === null &&
      [
        mode.effects,
        mode.data_reads,
        mode.ram_writes,
        mode.io_writes,
        mode.other_writes,
        mode.ram_invalidations,
        mode.dma_register_writes,
        mode.dma_triggers,
        mode.hdma_writes,
      ].every((entries) => entries.length === 0)
    );
  }
  private encoding(mode: Mode, target: State): boolean {
    this.allocation?.reserve(8192, "snes-value-qualification-decode");
    const decoded = decodeSnesDiscoveryInstruction(
      (address) => {
        const byte = mode.source_bytes[(address - mode.address) & 65535];
        return byte !== undefined && byte.cpu_address === address
          ? ok(byte)
          : err("Missing original checkpoint byte");
      },
      mode.address,
      mode.context,
      mode.facts,
    );
    if (
      !decoded.ok ||
      !isDeepStrictEqual(mode.source_bytes, target.instruction.source_bytes)
    )
      return false;
    const instruction = decoded.value;
    return (
      instruction.length === mode.source_bytes.length &&
      instruction.length === target.instruction.length &&
      instruction.opcode === target.instruction.opcode &&
      instruction.mnemonic === target.instruction.mnemonic &&
      instruction.addressing_mode === target.instruction.addressing_mode &&
      instruction.next_address === target.instruction.next_address &&
      target.instruction.address === target.address &&
      isDeepStrictEqual(instruction.flow, target.instruction.flow) &&
      instruction.flow.kind === "fallthrough" &&
      (mode.flag === "d" && mode.cause === "decimal-mode"
        ? needsSnesDecimalMode(instruction, mode.facts)
        : mode.flag === "c" &&
          mode.cause === "carry-input" &&
          !needsSnesDecimalMode(instruction, mode.facts) &&
          needsSnesCarryInput(instruction))
    );
  }
  private continued(mode: Mode, edge: Edge, target: Target): boolean {
    const continuation = snesModeContinuation(
      mode.facts_after,
      mode.context,
      mode.flag,
      edge.kind,
    );
    if (continuation?.possible !== true) return false;
    const continued = snesValueContinuation(
      continuation.facts,
      continuation.context,
    );
    return (
      continued.possible &&
      isDeepStrictEqual(continued.context, target.context) &&
      isDeepStrictEqual(continued.facts, target.facts)
    );
  }
  private alternatives(mode: Mode): boolean {
    const edges = this.outgoing.get(mode.index) ?? [],
      kinds = snesModeEdges(mode.flag);
    if (edges.length !== 2) return false;
    for (const kind of kinds) {
      const matching = edges.filter((edge) => edge.kind === kind);
      if (matching.length !== 1) return false;
      const edge = matching[0]!,
        continuation = snesModeContinuation(
          mode.facts_after,
          mode.context,
          mode.flag,
          kind,
        );
      if (continuation === null) return false;
      if (!continuation.possible) {
        if (
          edge.admission !== "excluded" ||
          edge.to_state !== null ||
          edge.target_address !== mode.address
        )
          return false;
        continue;
      }
      const child =
        edge.to_state === null ? undefined : this.graph.states[edge.to_state];
      if (
        child === undefined ||
        (child.status !== "decoded" && child.status !== "mode-condition") ||
        !this.available(child) ||
        !this.edge(edge, child) ||
        !this.continued(mode, edge, child)
      )
        return false;
    }
    return true;
  }
  private find(target: State): SnesGameplayValuePredecessor | null {
    if (
      !this.available(target) ||
      snesGameplayMemoryPurpose(target) !== "data" ||
      !isDeepStrictEqual(target.context, target.instruction.context_before)
    )
      return null;
    this.allocation?.reserve(256, "snes-value-qualification-walk");
    const seen = new Set<number>(),
      refs: string[] = [];
    let cursor: Target = target;
    while (true) {
      if (seen.has(cursor.index) || this.roots.has(cursor.index)) return null;
      this.allocation?.reserve(1024, "snes-value-qualification-step");
      seen.add(cursor.index);
      const incoming: readonly Edge[] = this.incoming.get(cursor.index) ?? [];
      const edge: Edge | undefined = incoming[0];
      if (
        incoming.length !== 1 ||
        edge === undefined ||
        !this.edge(edge, cursor)
      )
        return null;
      const source: SnesCodeDiscovery["states"][number] | undefined =
        this.graph.states[edge.from_state];
      if (source?.status === "mode-condition") {
        if (!this.checkpoint(source, edge, cursor, target)) return null;
        refs.push(
          `/discovery/edges/${edge.index}`,
          `/discovery/states/${source.index}`,
        );
        cursor = source;
        continue;
      }
      if (
        cursor === target ||
        source?.status !== "decoded" ||
        !this.predecessor(source, edge, cursor)
      )
        return null;
      refs.push(
        `/discovery/edges/${edge.index}`,
        `/discovery/states/${source.index}/instruction`,
        `/discovery/states/${source.index}/facts_after`,
      );
      return {
        state: source,
        source_refs: gameplayReferences(
          this.allocation,
          "snes-value-qualification-proof",
          refs,
        ),
      };
    }
  }
  private checkpoint(
    mode: Mode,
    edge: Edge,
    child: Target,
    target: State,
  ): boolean {
    return (
      mode.address === target.address &&
      this.quiet(mode) &&
      this.encoding(mode, target) &&
      this.alternatives(mode) &&
      this.continued(mode, edge, child)
    );
  }
  private predecessor(source: State, edge: Edge, target: Target): boolean {
    if (
      !this.available(source) ||
      snesGameplayMemoryPurpose(source) !== "data" ||
      source.instruction.flow.kind !== "fallthrough" ||
      edge.kind !== "fallthrough" ||
      source.instruction.next_address !== target.address ||
      this.outgoing.get(source.index)?.length !== 1
    )
      return false;
    const continued = snesValueContinuation(
      source.facts_after,
      source.instruction.context_after,
    );
    return (
      continued.possible &&
      isDeepStrictEqual(continued.context, target.context) &&
      isDeepStrictEqual(continued.facts, target.facts)
    );
  }
}
