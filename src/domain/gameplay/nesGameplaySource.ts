import type { z } from "zod";
import { createNesGameplaySubjects } from "./nesGameplaySubjects.js";
import type {
  NesCodeDiscovery,
  nesCodeDiscoveryReportSchema,
} from "../nesCodeDiscovery.js";
import type {
  GameplayAccess,
  GameplayCondition,
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayPredicate } from "./gameplayPredicate.js";
import { nesDiscoveryGameplayStateChangeFacts } from "./nesGameplayStateChanges.js";
import { nesGameplayCoverageOwnership } from "./nesGameplayCoverageOwnership.js";

import type { GameplayAllocation } from "./gameplayAllocation.js";
import type { GameplayControlTargetFrontier } from "./gameplayControlTarget.js";

type Report = z.infer<typeof nesCodeDiscoveryReportSchema>;
type Graph = Extract<NesCodeDiscovery, { status: "derived" }>;
type Analysis = Graph["analyses"][number];
type Node = Graph["nodes"][number];
type Edge = Graph["edges"][number];
type Reference = Graph["data_references"][number];

const pointId = (index: number) => `nes-analysis:${index}`;
const sourceRef = (pool: string, index: number) =>
  `/code_discovery/${pool}/${index}`;
const hexByte = (value: number) =>
  `$${value.toString(16).toUpperCase().padStart(2, "0")}`;
const stackOperations = new Set([
  "PHA",
  "PHP",
  "PLA",
  "PLP",
  "JSR",
  "RTS",
  "RTI",
  "BRK",
]);

function access(
  node: Node,
  analysis: Analysis,
  ref: Reference,
): GameplayAccess {
  const ram = ref.address !== null && ref.address < 0x2000;
  const address = ram ? ref.address! & 0x7ff : ref.address;
  const io =
    ref.address !== null && ref.address >= 0x2000 && ref.address < 0x4020;
  const stack =
    ref.relative_stack_origins.length > 0 ||
    (stackOperations.has(node.mnemonic) &&
      (address === null || (ram && address >= 0x100 && address < 0x200)));
  return {
    id: `nes-reference:${ref.index}`,
    point_id: pointId(analysis.index),
    kind:
      ref.kind === "write" || ref.kind === "mapper-write" ? "write" : "read",
    space: ram ? "nes-ram" : io ? "io" : "other",
    address,
    cpu_address: ref.address,
    value: typeof ref.value === "number" ? ref.value : null,
    bits:
      ref.value !== null && typeof ref.value === "object"
        ? { known_mask: ref.value.mask, value: ref.value.value }
        : null,
    purpose: stack ? "stack" : ref.kind === "pointer" ? "transfer" : "data",
    source_ref: sourceRef("data_references", ref.index),
  };
}

function resultMask(graph: Graph, sources: readonly number[]): number | null {
  const producers = sources.map(
    (index) => graph.nodes[graph.flag_predicate_sources[index]!.node_index]!,
  );
  const masks = producers.map((node) =>
    node.mnemonic === "AND" && node.addressing_mode === "imm"
      ? Number.parseInt(node.bytes_hex.slice(2, 4), 16)
      : null,
  );
  const mask = masks[0];
  return mask !== null &&
    mask !== undefined &&
    masks.every((other) => other === mask)
    ? mask
    : null;
}

function resultSummary(
  graph: Graph,
  sources: readonly number[],
  flag: "z" | "n",
  value: boolean,
): string {
  const mask = resultMask(graph, sources);
  const subject =
    mask === null ? "Result byte" : `AND #${hexByte(mask)} result`;
  return flag === "z"
    ? `${subject} ${value ? "equals zero" : "is nonzero"}`
    : `${subject} bit 7 is ${value ? "set" : "clear"}`;
}

function typedPredicate(
  graph: Graph,
  predicate: NonNullable<Analysis["flag_predicates_in"]["z"]>,
  flag: GameplayCondition["flag"],
  value: boolean,
): GameplayPredicate | null {
  if (flag === "v") return null;
  if (predicate.kind === "compare") {
    const operand = {
      origin:
        predicate.source_witness_indices.length > 0 &&
        predicate.source_witness_indices.every(
          (index) =>
            graph.nodes[graph.flag_predicate_sources[index]!.node_index]!
              .addressing_mode === "imm",
        )
          ? ("immediate" as const)
          : ("evaluated-operand" as const),
      known_mask: 255,
      value: predicate.operand,
    };
    return flag === "n"
      ? {
          kind: "wrapped-subtraction-sign",
          width_bits: 8,
          operand,
          is_set: value,
        }
      : {
          kind: "comparison",
          width_bits: 8,
          operator:
            flag === "c"
              ? value
                ? "unsigned-ge"
                : "unsigned-lt"
              : value
                ? "eq"
                : "ne",
          operand,
        };
  }
  if (flag === "c") return null;
  const mask = resultMask(graph, predicate.source_witness_indices);
  if (flag === "z") {
    const zero = {
      kind: "zero-test",
      width_bits: 8,
      operation_width_bits: 8,
      equals_zero: value,
    } as const;
    return mask === null
      ? { ...zero, expression: "result", mask: null }
      : { ...zero, expression: "masked-value", mask };
  }
  return {
    kind: "bit-test",
    width_bits: 8,
    expression: "result",
    bit_index: 7,
    is_set: value,
  };
}

function condition(
  graph: Graph,
  edge: Edge,
  subjects: ReturnType<typeof createNesGameplaySubjects>["subjects"],
): GameplayCondition | null {
  if (edge.condition === null) return null;
  const { flag, value } = edge.condition;
  const analysis = graph.analyses[edge.analysis_index]!;
  const predicate = flag === "v" ? null : analysis.flag_predicates_in[flag];
  if (predicate === null)
    return {
      flag,
      value,
      outcome_basis: "source-condition",
      summary: `${flag.toUpperCase()} flag is ${value ? "set" : "clear"}; its value relation is unavailable`,
      predicate: null,
      producer_refs: [],
      predicate_refs: [],
      subjects: [],
    };
  const producer_refs = new Set<string>();
  const predicate_refs = [
    `${sourceRef("analyses", analysis.index)}/flag_predicates_in/${flag}`,
  ];
  for (const index of predicate.source_witness_indices) {
    const source = graph.flag_predicate_sources[index]!;
    predicate_refs.push(sourceRef("flag_predicate_sources", index));
    producer_refs.add(sourceRef("nodes", source.node_index));
    for (const producer of source.analysis_indices)
      producer_refs.add(sourceRef("analyses", producer));
  }
  let summary: string;
  if (predicate.kind === "compare") {
    const operand = hexByte(predicate.operand);
    summary =
      flag === "c"
        ? `Compared byte ${value ? ">=" : "<"} ${operand} (unsigned)`
        : flag === "z"
          ? `Compared byte ${value ? "==" : "!="} ${operand}`
          : `Bit 7 of (compared byte - ${operand}) modulo 256 is ${value ? "set" : "clear"}`;
  } else {
    summary = resultSummary(
      graph,
      predicate.source_witness_indices,
      flag === "z" ? "z" : "n",
      value,
    );
  }
  return {
    flag,
    value,
    outcome_basis: "source-condition",
    summary,
    predicate: typedPredicate(graph, predicate, flag, value),
    producer_refs: [...producer_refs],
    predicate_refs,
    subjects: flag === "v" ? [] : subjects(analysis, predicate, flag),
  };
}

const targetKey = (
  node: Pick<Node, "context_index" | "invocation_index" | "address">,
  partition: number,
) =>
  `${node.context_index}:${node.invocation_index}:${partition}:${node.address}`;

function codeTarget(
  graph: Graph,
  edge: Extract<Edge, { resolution: "resolved" }>,
  candidates: readonly number[],
  allocation?: GameplayAllocation,
): GameplayControlTargetFrontier | null {
  const first = graph.nodes[graph.analyses[candidates[0]!]!.node_index]!;
  if (
    candidates.length < 2 ||
    (edge.kind !== "fallthrough" && edge.kind !== "jump") ||
    (edge.kind === "jump" &&
      graph.nodes[edge.from]!.addressing_mode === "ind") ||
    first.file_offsets.length === 0 ||
    first.file_offsets.some((offset) => offset === null) ||
    !candidates.every((index) => {
      const node = graph.nodes[graph.analyses[index]!.node_index]!;
      return (
        node.address === edge.target_address &&
        node.file_offsets.length * 2 === node.bytes_hex.length &&
        node.file_offsets.length === first.file_offsets.length &&
        node.file_offsets.every(
          (offset, byte) => offset === first.file_offsets[byte],
        )
      );
    })
  )
    return null;
  allocation?.reserve(
    2048 + candidates.length * 1024,
    "nes-gameplay-code-target",
  );
  return {
    edge_ref: sourceRef("edges", edge.index),
    from_point_id: pointId(edge.analysis_index),
    model: "nes-2a03",
    qualification: "local-discovery-rom-code-target",
    cpu_address: edge.target_address,
    file_offsets: first.file_offsets.map((offset) => offset!),
    candidate_point_ids: candidates.map(pointId),
    source_refs: [
      ...new Set([
        sourceRef("edges", edge.index),
        sourceRef("contexts", edge.target_context_index),
        sourceRef("invocations", edge.target_invocation_index),
        sourceRef("partitions", edge.target_partition_index),
        ...candidates.flatMap((index) => {
          const node = graph.nodes[graph.analyses[index]!.node_index]!;
          return [
            sourceRef("analyses", index),
            sourceRef("nodes", node.index),
            sourceRef("contexts", node.context_index),
          ];
        }),
      ]),
    ],
  };
}

function transfers(graph: Graph, allocation?: GameplayAllocation) {
  // Four native coordinates, map keys, member arrays and slots precede indexing.
  allocation?.reserve(
    128 + graph.analyses.length * 512,
    "nes-gameplay-code-targets",
  );
  const frontiers: GameplayControlTargetFrontier[] = [];
  const targets = new Map<string, number[]>();
  for (const analysis of graph.analyses) {
    const node = graph.nodes[analysis.node_index]!;
    const key = targetKey(node, analysis.partition_index);
    const members = targets.get(key);
    if (members === undefined) targets.set(key, [analysis.index]);
    else members.push(analysis.index);
  }
  const result = graph.edges.map((edge): GameplayTransfer => {
    let to: string | null = null;
    let unresolved_reason: string | null = null;
    if (edge.resolution === "unresolved") {
      unresolved_reason = edge.reason;
    } else {
      const candidates = targets.get(
        targetKey(
          {
            context_index: edge.target_context_index,
            invocation_index: edge.target_invocation_index,
            address: edge.target_address,
          },
          edge.target_partition_index,
        ),
      );
      if (candidates?.length === 1) to = pointId(candidates[0]!);
      else {
        unresolved_reason =
          candidates === undefined
            ? "The target has no examined analysis in its original mapper, invocation and partition context."
            : "The target has multiple examined analyses in its original mapper, invocation and partition context; no exact successor analysis is selected.";
        if (candidates !== undefined && candidates.length > 1) {
          const frontier = codeTarget(graph, edge, candidates, allocation);
          if (frontier !== null) frontiers.push(frontier);
        }
      }
    }
    return {
      id: `nes-edge:${edge.index}`,
      from: pointId(edge.analysis_index),
      to,
      target_address: edge.target_address,
      kind:
        edge.kind === "fallthrough"
          ? "sequential"
          : edge.kind === "stack-jump"
            ? "jump"
            : edge.kind,
      indirect:
        edge.kind === "stack-jump" ||
        (edge.kind === "jump" &&
          graph.nodes[edge.from]!.addressing_mode === "ind"),
      admission: to === null ? "unresolved" : "followed",
      condition: null,
      source_ref: sourceRef("edges", edge.index),
      unresolved_reason,
    };
  });
  const stateAddresses = new Set<number>();
  for (const reference of graph.data_references) {
    const item = access(
      graph.nodes[reference.node_index]!,
      graph.analyses[reference.analysis_index]!,
      reference,
    );
    if (
      item.space === "nes-ram" &&
      item.purpose === "data" &&
      item.address !== null
    )
      stateAddresses.add(item.address);
  }
  const owner = createNesGameplaySubjects(
    graph,
    result,
    stateAddresses,
    allocation,
  );
  return {
    ...(frontiers.length === 0 ? {} : { control_target_frontiers: frontiers }),
    transfers: result.map((transfer, index) => ({
      ...transfer,
      condition: condition(graph, graph.edges[index]!, owner.subjects),
    })),
    input_state_links: owner.inputStateLinks(),
  };
}

function unavailableSource(report: Report, reason: string): GameplaySource {
  return {
    platform: "nes",
    operation: "discover_nes_code",
    artifact: {
      path: report.artifact.path,
      sha256: report.artifact.sha256,
    },
    status: "unavailable",
    termination: null,
    entries: [],
    nodes: [],
    transfers: [],
    input_state_links: [],
    state_change_facts: [],
    frontier_refs: ["/code_discovery"],
    pending_refs: [],
    coverage_ownership: [{ source_ref: "/code_discovery", point_ids: [] }],
    limitations: [...report.limitations, reason],
  };
}

/** Project only producer-owned records; this adapter never executes the cartridge. */
export function adaptNesGameplaySource(
  report: Report,
  allocation?: GameplayAllocation,
): GameplaySource {
  const graph = report.code_discovery;
  const artifact = {
    path: report.artifact.path,
    sha256: report.artifact.sha256,
  };
  if (graph.status !== "derived")
    return unavailableSource(report, graph.reason);
  const references = new Map<number, Reference[]>();
  for (const reference of graph.data_references) {
    const members = references.get(reference.analysis_index);
    if (members === undefined)
      references.set(reference.analysis_index, [reference]);
    else members.push(reference);
  }
  const nodes: GameplayNode[] = graph.analyses.map((analysis) => {
    const node = graph.nodes[analysis.node_index]!;
    const accesses = (references.get(analysis.index) ?? []).map((reference) =>
      access(node, analysis, reference),
    );
    return {
      point: {
        id: pointId(analysis.index),
        kind: "instruction",
        address: node.address,
        mnemonic: node.mnemonic,
        file_offsets: [...node.file_offsets],
        analysis_ref: sourceRef("analyses", analysis.index),
        context_ref: sourceRef("contexts", node.context_index),
        instruction_ref: sourceRef("nodes", node.index),
      },
      accesses,
      width_bits: 8,
      input_candidates: accesses
        .filter(
          (item) =>
            item.kind === "read" &&
            (item.cpu_address === 0x4016 || item.cpu_address === 0x4017),
        )
        .map((item) => item.id),
    };
  });
  return {
    platform: "nes",
    operation: "discover_nes_code",
    artifact,
    status: "derived",
    termination: graph.termination,
    entries: graph.roots.map((root) => {
      const analyses = graph.analyses.filter(
        (analysis) =>
          analysis.node_index === root.node_index &&
          analysis.invocation_index === root.invocation_index &&
          analysis.partition_index === root.partition_index,
      );
      return {
        address: root.target_address,
        point_id: analyses.length === 1 ? pointId(analyses[0]!.index) : null,
        source_ref: sourceRef("roots", root.index),
      };
    }),
    nodes,
    state_change_facts: nesDiscoveryGameplayStateChangeFacts(graph, nodes),
    ...transfers(graph, allocation),
    coverage_ownership: nesGameplayCoverageOwnership(
      graph,
      new Map(
        graph.analyses.map((analysis) => [
          analysis.index,
          pointId(analysis.index),
        ]),
      ),
    ),
    frontier_refs: graph.frontiers.map((_, index) =>
      sourceRef("frontiers", index),
    ),
    pending_refs: [
      ...graph.pending.map((_, index) => sourceRef("pending", index)),
      ...graph.pending_returns.map((_, index) =>
        sourceRef("pending_returns", index),
      ),
      ...graph.pending_refinements.map((_, index) =>
        sourceRef("pending_refinements", index),
      ),
    ],
    limitations: [
      ...report.limitations,
      "Controller-port reads are input candidates only; button mapping, gameplay meanings and whole-game path feasibility are not established by static instruction evidence.",
    ],
  };
}
