import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { SnesCodeDiscoveryReport } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayCallKind =
  | "jsr"
  | "jsl"
  | "nested"
  | "same-value-return-overwrite"
  | "constructed-return";

/** Authored ROM instructions qualify static call history; caller meanings remain unverified. */
export function snesGameplayCallCartridge(kind: SnesGameplayCallKind = "jsr") {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    long = kind === "jsl",
    target = long ? 0x818000 : 0x808040,
    call = long ? [0x22, 0, 0x80, 0x81] : [0x20, 0x40, 0x80],
    main = [
      0xad,
      0x18,
      0x42,
      0x29,
      0x80,
      0x8d,
      0,
      9,
      ...call,
      0xad,
      0,
      9,
      0xc9,
      kind === "nested" ? 0x82 : 0x81,
      0xd0,
      5,
      0xa9,
      1,
      0x8d,
      1,
      9,
      0xdb,
    ],
    body =
      kind === "nested"
        ? [0x20, 0x50, 0x80, 0xee, 0, 9, 0x60]
        : kind === "same-value-return-overwrite"
          ? [0xa9, 0x0a, 0x8d, 0xef, 0x1f, 0xee, 0, 9, 0x60]
          : kind === "constructed-return"
            ? [0xee, 0, 9, 0xf4, 0x0a, 0x80, 0x60]
            : [0xee, 0, 9, long ? 0x6b : 0x60],
    offset = 512 + (((target >>> 16) & 0x7f) << 15) + (target & 0x7fff),
    updates =
      kind === "nested"
        ? [0x808050, target + 3]
        : [target + (kind === "same-value-return-overwrite" ? 5 : 0)];
  fixture.bytes.fill(0xdb, 512, 512 + 0x100);
  fixture.bytes.fill(0xdb, 512 + 0x8000, 512 + 0x8100);
  fixture.bytes.set(main, 512);
  fixture.bytes.set(body, offset);
  if (kind === "nested") fixture.bytes.set([0xee, 0, 9, 0x60], 512 + 0x50);
  return {
    bytes: fixture.bytes,
    root,
    roots: [root],
    kind,
    main,
    body,
    updates,
    addresses: {
      input: root,
      copy: root + 5,
      call: root + 8,
      entry: target,
      read: root + 8 + call.length,
      threshold: root + 13 + call.length,
      candidate: root + 17 + call.length,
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

export function snesGameplayCallGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayCallCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing actual SFC call discovery");
  const graph = raw.discovery,
    at = (address: number) => {
      const state = graph.states.find(
        (state) => state.status === "decoded" && state.address === address,
      );
      if (state?.status !== "decoded")
        throw new Error(`Missing original SFC call state ${address}`);
      return state;
    },
    copy = at(fixture.addresses.copy),
    updates = fixture.updates.map(at),
    terminal = at(fixture.addresses.threshold),
    outcome = graph.edges.find(
      (edge) =>
        edge.from_state === terminal.index &&
        edge.kind === "branch-not-taken" &&
        edge.admission === "followed",
    );
  if (outcome === undefined)
    throw new Error("Missing original SFC call candidate");
  return {
    id: `${name}-game`,
    title: `${name} caller-described callee state update`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: "/discovery/states/0/data_reads/0",
        mask: 128,
        button: `${name}Action`,
        description: "Caller meaning of the original copied input bit",
      },
    ],
    variables: [
      {
        id: "copy",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: [`snes-state:${copy.index}`],
        label: `${name}InputCopy`,
        description: "Caller meaning only at the original physical copy",
      },
      ...updates.map((state, index) => ({
        id: `callee-${index}`,
        space: "snes-wram" as const,
        address: 0x900,
        at_point_ids: [`snes-state:${state.index}`],
        label: `${name}Callee${index}Counter`,
        description: "Caller meaning only at this original callee operation",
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
