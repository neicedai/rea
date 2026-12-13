import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { SnesCodeDiscoveryReport } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayGuardCallKind =
  | "jsr"
  | "jsl"
  | "nested"
  | "multiple-returns"
  | "same-value-return-overwrite"
  | "callee-guard";

/** An unknown IO bit selects authored static paths; this fixture observes no player action. */
export function snesGameplayGuardCallCartridge(
  kind: SnesGameplayGuardCallKind = "jsr",
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = fixture.root,
    long = kind === "jsl",
    localGuard = kind === "callee-guard",
    target = long ? 0x818000 : 0x808040,
    call = long ? [0x22, 0, 0x80, 0x81] : [0x20, 0x40, 0x80],
    prefix = localGuard
      ? [0xa9, 2, 0x8d, 0, 9]
      : [0xa9, 2, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, call.length],
    extra = localGuard ? [0xa9, 7, 0x8d, 2, 9] : [],
    result = kind === "nested" ? 2 : long ? 1 : 3,
    read = root + prefix.length + call.length + extra.length,
    main = [
      ...prefix,
      ...call,
      ...extra,
      0xad,
      0,
      9,
      0xc9,
      result,
      0xd0,
      5,
      0xa9,
      1,
      0x8d,
      1,
      9,
      0xdb,
    ],
    { body, updates, candidateReturn } = callee(kind, target, read);
  fixture.bytes.fill(0xdb, 512, 512 + 0x100);
  fixture.bytes.fill(0xdb, 512 + 0x8000, 512 + 0x8100);
  fixture.bytes.set(main, 512);
  fixture.bytes.set(
    body,
    512 + (((target >>> 16) & 0x7f) << 15) + (target & 0x7fff),
  );
  if (kind === "nested") fixture.bytes.set([0xce, 0, 9, 0x6b], 512 + 0x8000);
  return {
    bytes: fixture.bytes,
    root,
    roots: [root],
    kind,
    main,
    body,
    updates,
    result,
    addresses: {
      seed: root + 2,
      input: localGuard ? target : root + 5,
      branch: localGuard ? target + 5 : root + 10,
      call: root + prefix.length,
      entry: target,
      candidate_return: candidateReturn,
      caller_after_return_write: localGuard
        ? root + prefix.length + call.length + 2
        : null,
      read,
      threshold: read + 5,
      candidate: read + 9,
    },
    request: {
      roots: [
        {
          address: root,
          initial_cpu: { e: false, m: true, x: true, c: null },
          initial_stack_pointer: 0x1ff0,
          initial_data_bank: 0,
          initial_direct_page: 0,
          interrupt_events: [],
          hdma_events: [],
        },
      ],
      max_work_items: 256,
    },
  };
}

function callee(kind: SnesGameplayGuardCallKind, target: number, read: number) {
  switch (kind) {
    case "nested":
      return {
        body: [0xee, 0, 9, 0x22, 0, 0x80, 0x81, 0x60],
        updates: [
          { id: "OuterRise", address: target },
          { id: "InnerFall", address: 0x818000 },
        ],
        candidateReturn: target + 7,
      };
    case "multiple-returns":
      return {
        body: [
          0xad, 0x19, 0x42, 0x29, 0x80, 0xf0, 4, 0xee, 0, 9, 0x60, 0xce, 0, 9,
          0x60,
        ],
        updates: [
          { id: "Rise", address: target + 7 },
          { id: "Fall", address: target + 11 },
        ],
        candidateReturn: target + 10,
      };
    case "same-value-return-overwrite":
      return {
        body: [0xa9, (read - 1) & 255, 0x8d, 0xef, 0x1f, 0xee, 0, 9, 0x60],
        updates: [{ id: "Update", address: target + 5 }],
        candidateReturn: target + 8,
      };
    case "callee-guard":
      return {
        body: [0xad, 0x18, 0x42, 0x29, 0x80, 0xf0, 3, 0xee, 0, 9, 0x60],
        updates: [{ id: "Update", address: target + 7 }],
        candidateReturn: target + 10,
      };
    default:
      return {
        body: [
          kind === "jsl" ? 0xce : 0xee,
          0,
          9,
          kind === "jsl" ? 0x6b : 0x60,
        ],
        updates: [{ id: "Update", address: target }],
        candidateReturn: target + 3,
      };
  }
}

export function snesGameplayGuardCallGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayGuardCallCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing actual guarded-call discovery");
  const graph = raw.discovery,
    at = (address: number) => {
      const state = graph.states.find(
        (item) => item.status === "decoded" && item.address === address,
      );
      if (state?.status !== "decoded")
        throw new Error(`Missing original SFC guarded-call state ${address}`);
      return state;
    },
    input = at(fixture.addresses.input),
    seed = at(fixture.addresses.seed),
    updates = fixture.updates.map((update) => ({
      ...update,
      state: at(update.address),
    })),
    last =
      updates[fixture.kind === "multiple-returns" ? 0 : updates.length - 1]!
        .state,
    returned = graph.edges.find((edge) => {
      const state = graph.states[edge.from_state];
      return (
        edge.kind === "return" &&
        edge.admission === "followed" &&
        state?.status === "decoded" &&
        state.address === fixture.addresses.candidate_return &&
        state.facts.ram_version === last.facts_after.ram_version
      );
    });
  if (returned?.to_state === undefined || returned.to_state === null)
    throw new Error("Missing original guarded caller continuation");
  let terminal = graph.states[returned.to_state]!;
  const visited = new Set<number>();
  while (terminal.address !== fixture.addresses.threshold) {
    if (visited.has(terminal.index))
      throw new Error("Unexpected fixture continuation cycle");
    visited.add(terminal.index);
    const edge = graph.edges.find(
      (item) =>
        item.from_state === terminal.index &&
        item.kind === "fallthrough" &&
        item.admission === "followed",
    );
    if (edge?.to_state === undefined || edge.to_state === null)
      throw new Error("Missing original caller threshold corridor");
    terminal = graph.states[edge.to_state]!;
  }
  const outcome = graph.edges.find(
    (edge) =>
      edge.from_state === terminal.index &&
      edge.kind === "branch-not-taken" &&
      edge.admission === "followed",
  );
  if (outcome === undefined)
    throw new Error("Missing original guarded-call candidate");
  return {
    id: `${name}-game`,
    title: `${name} caller-described guarded helper updates`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: `/discovery/states/${input.index}/data_reads/0`,
        mask: 128,
        button: `${name}Action`,
        description: "Caller meaning of this original tested input bit",
      },
    ],
    variables: [
      {
        id: "seed",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: [`snes-state:${seed.index}`],
        label: `${name}Seed`,
        description: "Caller meaning only at this initializer",
      },
      ...updates.map(({ id, state }) => ({
        id,
        space: "snes-wram" as const,
        address: 0x900,
        at_point_ids: [`snes-state:${state.index}`],
        label: `${name}${id}`,
        description: "Caller meaning only at this original helper update",
      })),
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: `/discovery/edges/${outcome.index}`,
        kind: "win",
        description: `${name}Threshold is an unverified caller candidate`,
      },
    ],
  };
}
