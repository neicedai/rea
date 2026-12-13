import type {
  GameplayNode,
  GameplaySource,
  GameplayTransfer,
} from "./cartridgeGameplay.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import {
  gameplayCallContextSchema,
  type GameplayCallContext,
  type GameplayRegionCallContext,
  type NesGameplayCallContext,
  type SnesGameplayCallExit,
} from "./gameplayCallContext.js";

type Exit = {
  point_id: string;
  continuation_point_id: string;
  edge_ref: string;
};
type Call = { source: GameplayCallContext };
export type GameplayConditionalCallFrame = {
  readonly owner: Call;
  readonly context: GameplayRegionCallContext;
};
type Owner = {
  source: GameplaySource;
  nodes: ReadonlyMap<string, GameplayNode>;
  outgoing: ReadonlyMap<string, readonly GameplayTransfer[]>;
  allocation?: GameplayAllocation | undefined;
};
function instruction(
  owner: Owner,
  id: string,
  mnemonic: string,
  reference: string,
): GameplayNode | undefined {
  const node = owner.nodes.get(id);
  return node?.point.kind === "instruction" &&
    node.point.mnemonic === mnemonic &&
    node.point.instruction_ref === reference
    ? node
    : undefined;
}
function ownsEdge(
  owner: Owner,
  query: {
    from: string;
    kind: GameplayTransfer["kind"];
    to: string;
    reference: string;
  },
): boolean {
  const { from, kind, to, reference } = query;
  const edges = owner.outgoing.get(from) ?? [],
    edge = edges[0];
  return (
    edges.length === 1 &&
    edge?.kind === kind &&
    !edge.indirect &&
    edge.admission === "followed" &&
    edge.to === to &&
    edge.target_address === owner.nodes.get(to)?.point.address &&
    edge.source_ref === reference
  );
}
function stackValues(
  nodes: { call: GameplayNode; returned: GameplayNode },
  pairs:
    | NesGameplayCallContext["stack_pairs"]
    | SnesGameplayCallExit["stack_pairs"],
  space: "nes-ram" | "snes-wram",
): number[] {
  const values: number[] = [];
  for (const pair of pairs) {
    const write = nodes.call.accesses.find(
        (access) => access.source_ref === pair.write_ref,
      ),
      read = nodes.returned.accesses.find(
        (access) => access.source_ref === pair.read_ref,
      );
    for (const [access, kind] of [
      [write, "write"],
      [read, "read"],
    ] as const)
      if (
        access?.kind !== kind ||
        access.purpose !== "stack" ||
        access.space !== space ||
        access.address !== pair.address ||
        access.cpu_address !== pair.address ||
        access.value === null ||
        access.value > 255
      )
        throw new TypeError(
          "Call return proof does not own its physical stack accesses",
        );
    if (write!.value !== read!.value)
      throw new TypeError(
        "Call return proof must retain its saved byte values",
      );
    values.push(write!.value!);
  }
  return values;
}
function validateNes(owner: Owner, context: NesGameplayCallContext): Exit[] {
  if (
    owner.source.platform !== "nes" ||
    owner.source.operation !== "trace_nes_code"
  )
    throw new TypeError(
      "Call context requires a qualified NES conditional trace",
    );
  const call = instruction(
      owner,
      context.call_point_id,
      "JSR",
      context.call_ref,
    ),
    returned = instruction(
      owner,
      context.return_point_id,
      "RTS",
      context.return_ref,
    );
  if (
    call === undefined ||
    returned === undefined ||
    !owner.nodes.has(context.entry_point_id) ||
    owner.nodes.get(context.continuation_point_id)?.point.address !==
      context.continuation_address ||
    !ownsEdge(owner, {
      from: context.call_point_id,
      kind: "call",
      to: context.entry_point_id,
      reference: context.call_ref,
    }) ||
    !ownsEdge(owner, {
      from: context.return_point_id,
      kind: "return",
      to: context.continuation_point_id,
      reference: context.return_ref,
    })
  )
    throw new TypeError("Inconsistent gameplay call context identity");
  const [lo, hi] = stackValues(
      { call, returned },
      context.stack_pairs,
      "nes-ram",
    ),
    [low, high] = context.stack_pairs;
  if (
    high.address !== (0x100 | ((low.address + 1) & 255)) ||
    ((((hi! << 8) | lo!) + 1) & 65535) !== context.continuation_address
  )
    throw new TypeError(
      "Call return bytes do not identify their actual continuation",
    );
  return [
    {
      point_id: context.return_point_id,
      continuation_point_id: context.continuation_point_id,
      edge_ref: context.return_ref,
    },
  ];
}
function validateSnesExit(
  owner: Owner,
  context: Extract<
    GameplayCallContext,
    { qualification: "local-discovery-call-return" }
  >,
  call: GameplayNode,
  exit: SnesGameplayCallExit,
): Exit {
  const returned = instruction(
    owner,
    exit.return_point_id,
    context.call_kind === "JSR" ? "RTS" : "RTL",
    exit.return_ref,
  );
  if (
    returned === undefined ||
    owner.nodes.get(exit.continuation_point_id)?.point.address !==
      exit.continuation_address ||
    !ownsEdge(owner, {
      from: exit.return_point_id,
      kind: "return",
      to: exit.continuation_point_id,
      reference: exit.return_edge_ref,
    })
  )
    throw new TypeError("Inconsistent gameplay call return identity");
  const values = stackValues({ call, returned }, exit.stack_pairs, "snes-wram"),
    bank =
      context.call_kind === "JSL"
        ? values[2]! << 16
        : returned.point.address & 0xff0000;
  if (
    (bank | ((((values[1]! << 8) | values[0]!) + 1) & 65535)) !==
    exit.continuation_address
  )
    throw new TypeError(
      "Call return bytes do not identify their actual continuation",
    );
  return {
    point_id: exit.return_point_id,
    continuation_point_id: exit.continuation_point_id,
    edge_ref: exit.return_edge_ref,
  };
}
function validateSnes(
  owner: Owner,
  context: Extract<
    GameplayCallContext,
    { qualification: "local-discovery-call-return" }
  >,
): Exit[] {
  if (
    owner.source.platform !== "snes" ||
    owner.source.operation !== "discover_snes_code"
  )
    throw new TypeError("Call context requires qualified SFC local discovery");
  const call = instruction(
    owner,
    context.call_point_id,
    context.call_kind,
    context.call_ref,
  );
  if (
    call === undefined ||
    !owner.nodes.has(context.entry_point_id) ||
    !ownsEdge(owner, {
      from: context.call_point_id,
      kind: "call",
      to: context.entry_point_id,
      reference: context.call_edge_ref,
    })
  )
    throw new TypeError("Inconsistent gameplay call context identity");
  return context.returns.map((exit) =>
    validateSnesExit(owner, context, call, exit),
  );
}
function referenceSize(references: readonly string[]): number {
  let size = 0;
  for (const ref of references) size += 192 + ref.length * 2;
  return size;
}
function stringSize(value: string): number {
  return 192 + value.length * 2;
}
function pairSize(
  pairs:
    | NesGameplayCallContext["stack_pairs"]
    | SnesGameplayCallExit["stack_pairs"],
): number {
  let size = 128;
  for (const pair of pairs)
    size +=
      512 +
      stringSize(pair.write_ref) +
      stringSize(pair.read_ref) +
      stringSize(pair.origin_ref);
  return size;
}
function admitCall(
  context: GameplayCallContext,
  allocation?: GameplayAllocation,
): void {
  if (allocation === undefined) return;
  let size =
    2048 +
    referenceSize(context.source_refs) +
    stringSize(context.call_point_id) +
    stringSize(context.entry_point_id) +
    stringSize(context.call_ref);
  if (context.qualification === "conditional-trace-call-return")
    size +=
      pairSize(context.stack_pairs) +
      stringSize(context.return_point_id) +
      stringSize(context.continuation_point_id) +
      stringSize(context.return_ref);
  else {
    size += stringSize(context.call_edge_ref) + stringSize(context.frame_ref);
    for (const exit of context.returns)
      size +=
        1024 +
        pairSize(exit.stack_pairs) +
        referenceSize(exit.source_refs) +
        stringSize(exit.return_point_id) +
        stringSize(exit.continuation_point_id) +
        stringSize(exit.return_ref) +
        stringSize(exit.return_edge_ref);
  }
  allocation.reserve(size, "gameplay-region-call-proof");
}
/** Source proof alternatives have one owner; only a region's active frame selects an actual return. */
export class GameplayConditionalCalls {
  private readonly calls: ReadonlyMap<string, Call>;
  private readonly returns: ReadonlyMap<string, { owner: Call; exit: Exit }>;
  constructor(private readonly owner: Owner) {
    owner.allocation?.reserve(
      512 + (owner.source.call_contexts?.length ?? 0) * 256,
      "gameplay-region-call-indices",
    );
    const calls = new Map<string, Call>(),
      returns = new Map<string, { owner: Call; exit: Exit }>();
    for (const context of owner.source.call_contexts ?? []) {
      admitCall(context, owner.allocation);
      if (!gameplayCallContextSchema.safeParse(context).success)
        throw new TypeError(
          "Call context requires its strict original source proof",
        );
      if (calls.has(context.call_point_id))
        throw new TypeError("Duplicate gameplay call owner");
      const exits =
          context.qualification === "conditional-trace-call-return"
            ? validateNes(owner, context)
            : validateSnes(owner, context),
        call = { source: context };
      calls.set(context.call_point_id, call);
      for (const exit of exits) {
        if (returns.has(exit.point_id))
          throw new TypeError("Duplicate gameplay return owner");
        returns.set(exit.point_id, { owner: call, exit });
      }
    }
    this.calls = calls;
    this.returns = returns;
  }
  get size(): number {
    return this.calls.size;
  }
  enter(point: string): GameplayConditionalCallFrame | null {
    const owner = this.calls.get(point);
    if (owner === undefined) return null;
    this.owner.allocation?.reserve(256, "gameplay-region-call-visit");
    return {
      owner,
      context:
        owner.source.qualification === "conditional-trace-call-return"
          ? owner.source
          : { ...owner.source },
    };
  }
  leave(
    point: string,
    successor: GameplayTransfer | undefined,
    frame: GameplayConditionalCallFrame | undefined,
  ): boolean {
    const returned = this.returns.get(point);
    if (
      returned === undefined ||
      frame?.owner !== returned.owner ||
      successor?.kind !== "return" ||
      successor.admission !== "followed" ||
      successor.source_ref !== returned.exit.edge_ref ||
      successor.to !== returned.exit.continuation_point_id
    )
      return false;
    if (frame.context.qualification === "local-discovery-call-return")
      frame.context.traversed_return_edge_ref = returned.exit.edge_ref;
    return true;
  }
}
