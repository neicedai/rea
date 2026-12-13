import type { NesCodePath } from "../nesCodeTrace.js";
import type {
  CartridgeGameplayComparisonReport,
  GameplayComparisonPairedEvent,
  GameplayComparisonQuery,
} from "./gameplayComparison.js";
import {
  gameplayComparisonAccesses,
  type GameplayComparisonIndex,
} from "./gameplayComparisonFacts.js";
import {
  nesTraceGameplayPhases,
  type NesTraceGameplayPhase,
} from "./nesTraceGameplayPhases.js";

type Instruction = NesCodePath["instructions"][number];
type Boundary = CartridgeGameplayComparisonReport["alignment"]["boundary"];
const ref = (index: number) => `/code_trace/instructions/${index}`;

/** Structural view equality preserves omitted selector fields and never serializes a key. */
function sameView(
  left: unknown,
  right: unknown,
  query: GameplayComparisonQuery,
): boolean {
  query.allocation?.reserve(256, "gameplay-comparison-view");
  const pending: [unknown, unknown][] = [[left, right]];
  while (pending.length > 0) {
    query.checkCancelled?.();
    const [l, r] = pending.pop()!;
    if (l === r) continue;
    if (
      typeof l !== "object" ||
      l === null ||
      typeof r !== "object" ||
      r === null ||
      Array.isArray(l) !== Array.isArray(r)
    )
      return false;
    const lo = l as Record<string, unknown>,
      ro = r as Record<string, unknown>;
    for (const key in lo) {
      if (!Object.hasOwn(lo, key)) continue;
      if (!Object.hasOwn(ro, key)) return false;
      query.allocation?.reserve(128, "gameplay-comparison-view-pair");
      pending.push([lo[key], ro[key]]);
    }
    for (const key in ro)
      if (Object.hasOwn(ro, key) && !Object.hasOwn(lo, key)) return false;
  }
  return true;
}
function codeSourceKnown(instruction: Instruction): boolean {
  return (
    instruction.file_offsets.length === instruction.bytes_hex.length / 2 &&
    instruction.file_offsets.every((offset) => offset !== null) &&
    instruction.ram_origins.length === 0 &&
    instruction.mapper_origins.length === 0
  );
}
function sameInstruction(
  left: Instruction,
  right: Instruction,
  query: GameplayComparisonQuery,
) {
  return (
    left.address === right.address &&
    left.bytes_hex === right.bytes_hex &&
    left.mnemonic === right.mnemonic &&
    left.addressing_mode === right.addressing_mode &&
    left.encoding === right.encoding &&
    left.file_offsets.every(
      (offset, index) => offset === right.file_offsets[index],
    ) &&
    sameView(left.prg_view, right.prg_view, query)
  );
}
function snapshot(
  instruction: Instruction | undefined,
): Boundary["left_instruction"] {
  return instruction === undefined
    ? null
    : {
        address: instruction.address,
        bytes_hex: instruction.bytes_hex,
        file_offsets: instruction.file_offsets,
        prg_view: instruction.prg_view,
        next_address: instruction.next_address,
      };
}
function boundary(
  reason: Boundary["reason"],
  left: Instruction | undefined,
  right: Instruction | undefined,
): Boundary {
  return {
    reason,
    left_index: left?.index ?? null,
    right_index: right?.index ?? null,
    left_ref: left === undefined ? "/code_trace/stop" : ref(left.index),
    right_ref: right === undefined ? "/code_trace/stop" : ref(right.index),
    left_instruction: snapshot(left),
    right_instruction: snapshot(right),
  };
}
function phaseBoundary(
  l: Instruction | undefined,
  r: Instruction | undefined,
  lp: NesTraceGameplayPhase | undefined,
  rp: NesTraceGameplayPhase | undefined,
): Boundary | undefined {
  const phase = lp ?? rp;
  if (phase === undefined) return undefined;
  const result = boundary(phase.reason, l, r);
  result.left_ref = lp?.source_ref ?? result.left_ref;
  result.right_ref = rp?.source_ref ?? result.right_ref;
  return result;
}
function branch(
  left: GameplayComparisonIndex,
  right: GameplayComparisonIndex,
  leftId: string,
  rightId: string,
): GameplayComparisonPairedEvent["branch"] {
  const l = left.branches.get(leftId) ?? null,
    r = right.branches.get(rightId) ?? null;
  return l === null && r === null
    ? null
    : {
        left: l,
        right: r,
        outcome_comparison:
          l === null || r === null
            ? "unpaired"
            : l.kind === r.kind
              ? "same-selected-branch"
              : "different-selected-branch",
      };
}

function appendPair(
  l: Instruction,
  r: Instruction,
  owner: {
    left: GameplayComparisonIndex;
    right: GameplayComparisonIndex;
    query: GameplayComparisonQuery;
    paired_events: GameplayComparisonPairedEvent[];
    ordinal: number;
  },
) {
  const { left, right, query } = owner;
  query.allocation?.reserve(1024, "gameplay-comparison-pair");
  query.checkCancelled?.();
  const ln = left.nodes.get(ref(l.index)),
    rn = right.nodes.get(ref(r.index));
  if (ln === undefined || rn === undefined)
    throw new TypeError("Missing original comparison instruction node");
  left.matched.add(ln.point.id);
  right.matched.add(rn.point.id);
  const accesses = gameplayComparisonAccesses(
      { index: left, node: ln },
      { index: right, node: rn },
      query,
    ),
    selected = branch(left, right, ln.point.id, rn.point.id);
  if (accesses.length > 0 || selected !== null)
    owner.paired_events.push({
      ordinal: owner.ordinal,
      address: l.address,
      bytes_hex: l.bytes_hex,
      file_offsets: l.file_offsets as number[],
      left_ref: ref(l.index),
      right_ref: ref(r.index),
      accesses,
      branch: selected,
    });
}

/** A synchronized ROM-fetch prefix stops permanently at the first unsupported phase. */
export function gameplayComparisonAlignment(
  left: GameplayComparisonIndex,
  right: GameplayComparisonIndex,
  query: GameplayComparisonQuery,
): {
  alignment: CartridgeGameplayComparisonReport["alignment"];
  paired_events: GameplayComparisonPairedEvent[];
} {
  const lt = left.scenario.report.code_trace,
    rt = right.scenario.report.code_trace;
  query.allocation?.reserve(512, "gameplay-comparison-alignment");
  const paired_events: GameplayComparisonPairedEvent[] = [];
  if (lt.status !== "derived" || rt.status !== "derived")
    return {
      paired_events,
      alignment: {
        paired_instruction_count: 0,
        boundary: {
          ...boundary("source-unavailable", undefined, undefined),
          left_ref:
            lt.status === "derived" ? "/code_trace/stop" : "/code_trace",
          right_ref:
            rt.status === "derived" ? "/code_trace/stop" : "/code_trace",
        },
      },
    };
  const lp = nesTraceGameplayPhases(lt, query),
    rp = nesTraceGameplayPhases(rt, query);
  let count = 0;
  const finish = (
    reason: Boundary["reason"],
    l?: Instruction,
    r?: Instruction,
  ) => ({
    paired_events,
    alignment: {
      paired_instruction_count: count,
      boundary: boundary(reason, l, r),
    },
  });
  for (;;) {
    query.checkCancelled?.();
    const l = lt.instructions[count],
      r = rt.instructions[count];
    const phase = phaseBoundary(l, r, lp.get(count), rp.get(count));
    if (phase !== undefined) {
      return {
        paired_events,
        alignment: { paired_instruction_count: count, boundary: phase },
      };
    }
    if (l === undefined || r === undefined)
      return finish(
        l === undefined && r === undefined
          ? "both-ended"
          : l === undefined
            ? "left-ended"
            : "right-ended",
        l,
        r,
      );
    if (!codeSourceKnown(l) || !codeSourceKnown(r))
      return finish("unsupported-code-source", l, r);
    if (!sameInstruction(l, r, query))
      return finish("instruction-identity", l, r);
    appendPair(l, r, { left, right, query, paired_events, ordinal: count });
    count++;
    if (l.next_address !== r.next_address)
      return finish("continuation-divergence", l, r);
  }
}
