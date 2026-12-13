import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";
import type {
  discoverSnesCodeInputSchema,
  SnesCodeDiscoveryReport,
} from "../../src/domain/snesCodeDiscovery.js";
import type { SnesDiscoveryRoot } from "../../src/domain/snesCodeDiscoveryDerivation.js";

export type SnesGameplayStackKind =
  | "jsr"
  | "jsl"
  | "nested"
  | "same-value-alias"
  | "partial-sp"
  | "unknown-sp"
  | "staged-dma"
  | "device-pull";

/** Literal CPU programs describe conditional discovery, never observed play. */
export function snesGameplayStackCartridge(
  kind: SnesGameplayStackKind = "nested",
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = fixture.root,
    helper = kind === "jsr" || kind === "jsl" || kind === "nested",
    program = helper ? helperProgram(kind, root) : flatProgram(kind, root),
    initial = {
      address: root,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_data_bank: 0,
      initial_direct_page: 0,
      initial_decimal_mode: false,
      initial_interrupt_disable: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [],
      hdma_events: [],
      ...(kind === "unknown-sp"
        ? {}
        : {
            initial_stack_pointer:
              kind === "staged-dma"
                ? 0x420b
                : kind === "device-pull"
                  ? 0x217f
                  : 0x1ff0,
          }),
    },
    request = { roots: [initial], max_work_items: 512 } satisfies Omit<
      z.input<typeof discoverSnesCodeInputSchema>,
      "path"
    >,
    discoveryRoot: SnesDiscoveryRoot = {
      address: root,
      entry_source: "caller",
      context: initial.initial_cpu,
      stack_pointer: initial.initial_stack_pointer,
      data_bank: initial.initial_data_bank,
      direct_page: initial.initial_direct_page,
      decimal_mode: initial.initial_decimal_mode,
      interrupt_disable: initial.initial_interrupt_disable,
      condition_flags: initial.initial_condition_flags,
      interrupt_events: initial.interrupt_events,
      hdma_events: initial.hdma_events,
    };
  fixture.bytes.fill(0xdb, 512, 512 + 0x200);
  fixture.bytes.fill(0xdb, 512 + 0x8000, 512 + 0x8100);
  for (const part of program.parts)
    fixture.bytes.set(
      part.bytes,
      512 + (((part.address >>> 16) & 0x7f) << 15) + (part.address & 0x7fff),
    );
  return {
    bytes: fixture.bytes,
    root,
    kind,
    ...program,
    discoveryRoot,
    request,
  };
}

function helperProgram(kind: "jsr" | "jsl" | "nested", root: number) {
  const long = kind === "jsl",
    target = long ? 0x818000 : 0x808040,
    call = long ? [0x22, 0, 0x80, 0x81] : [0x20, 0x40, 0x80],
    prefix = [
      0xa9,
      2,
      0x8d,
      0,
      9,
      0xad,
      0x18,
      0x42,
      0x29,
      0x80,
      0xf0,
      call.length,
    ],
    result = kind === "nested" ? 2 : long ? 1 : 3,
    read = root + prefix.length + call.length,
    body =
      kind === "nested"
        ? [
            0x08, 0x8b, 0x48, 0xee, 0, 9, 0x22, 0, 0x80, 0x81, 0x68, 0xab, 0x28,
            0x60,
          ]
        : [
            0x08,
            0x8b,
            0x48,
            long ? 0xce : 0xee,
            0,
            9,
            0x68,
            0xab,
            0x28,
            long ? 0x6b : 0x60,
          ],
    parts = [
      { address: root, bytes: [...prefix, ...call, ...terminal(result)] },
      { address: target, bytes: body },
    ],
    updates = [
      { id: kind === "nested" ? "OuterRise" : "Update", address: target + 3 },
    ];
  if (kind === "nested") {
    parts.push({
      address: 0x818000,
      bytes: [0x08, 0x8b, 0x48, 0xce, 0, 9, 0x68, 0xab, 0x28, 0x6b],
    });
    updates.push({ id: "InnerFall", address: 0x818003 });
  }
  return {
    parts,
    updates,
    result,
    addresses: {
      seed: root + 2,
      alias_seed: null as number | null,
      input: (root + 5) as number | null,
      branch: (root + 10) as number | null,
      push: target + 2,
      pull: target + (kind === "nested" ? 10 : 6),
      alias_reads: [] as number[],
      other_read: null as number | null,
      candidate_return: (target + body.length - 1) as number | null,
      read,
      threshold: read + 5,
    },
  };
}

function flatProgram(
  kind: Exclude<SnesGameplayStackKind, "jsr" | "jsl" | "nested">,
  root: number,
) {
  const programs = {
      "same-value-alias": [
        0xa9, 0x80, 0x8d, 0xf0, 0x1f, 0xa9, 2, 0x8d, 0, 9, 0xa9, 0x80, 0x48,
        0xad, 0xf0, 0x1f, 0x68, 0xad, 0xf0, 0x1f,
      ],
      "partial-sp": [
        0xa9, 2, 0x8d, 0, 9, 0x8d, 0xf0, 9, 0xc2, 0x20, 0xad, 0x18, 0x42, 0x29,
        0, 0x1f, 0x09, 0xf0, 0, 0x1b, 0xe2, 0x20, 0xa9, 2, 0x48, 0x68, 0xad,
        0xf0, 9,
      ],
      "unknown-sp": [0xa9, 2, 0x8d, 0, 9, 0x48, 0x68],
      "staged-dma": [
        0xa9, 2, 0x8d, 0, 9, 0xc2, 0x20, 0xa9, 0, 1, 0x48, 0xe2, 0x20,
      ],
      "device-pull": [
        0xa9, 2, 0x8d, 0, 9, 0xa9, 0, 0x8d, 0x81, 0x21, 0xa9, 9, 0x8d, 0x82,
        0x21, 0xa9, 0, 0x8d, 0x83, 0x21, 0x68,
      ],
    },
    prefix = programs[kind],
    read = root + prefix.length,
    pushes = {
      "same-value-alias": 12,
      "partial-sp": 24,
      "unknown-sp": 5,
      "staged-dma": 10,
      "device-pull": 20,
    },
    pulls = {
      "same-value-alias": 16,
      "partial-sp": 25,
      "unknown-sp": 6,
      "staged-dma": 10,
      "device-pull": 20,
    };
  return {
    parts: [{ address: root, bytes: [...prefix, ...terminal(2)] }],
    updates: [] as { id: string; address: number }[],
    result: 2,
    addresses: {
      seed: root + (kind === "same-value-alias" ? 7 : 2),
      alias_seed: kind === "same-value-alias" ? root + 2 : null,
      input: null as number | null,
      branch: null as number | null,
      push: root + pushes[kind],
      pull: root + pulls[kind],
      alias_reads: kind === "same-value-alias" ? [root + 13, root + 17] : [],
      other_read: kind === "partial-sp" ? root + 26 : null,
      candidate_return: null as number | null,
      read,
      threshold: read + 5,
    },
  };
}

function terminal(result: number) {
  return [0xad, 0, 9, 0xc9, result, 0xd0, 5, 0xa9, 1, 0x8d, 1, 9, 0xdb];
}

export function snesGameplayStackGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayStackCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing original stack fixture discovery");
  const graph = raw.discovery,
    at = (address: number) => {
      const state = graph.states.find(
        (item) => item.status === "decoded" && item.address === address,
      );
      if (state?.status !== "decoded")
        throw new Error(`Missing literal SFC stack state ${address}`);
      return state;
    },
    updates = fixture.updates.map((update) => ({
      ...update,
      state: at(update.address),
    })),
    returned =
      fixture.addresses.candidate_return === null
        ? undefined
        : graph.edges.find(
            (edge) =>
              edge.kind === "return" &&
              graph.states[edge.from_state]?.address ===
                fixture.addresses.candidate_return,
          ),
    start =
      returned?.to_state == null
        ? at(fixture.addresses.read)
        : graph.states[returned.to_state]!,
    terminalState = followThreshold(
      graph,
      start.index,
      fixture.addresses.threshold,
    ),
    outcome = graph.edges.find(
      (edge) =>
        edge.from_state === terminalState &&
        edge.kind === "branch-not-taken" &&
        edge.admission === "followed",
    );
  if (outcome === undefined)
    throw new Error("Missing original stack fixture candidate");
  return {
    id: `${name}-game`,
    title: `${name} caller-described stack helper`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls:
      fixture.addresses.input === null
        ? []
        : [
            {
              id: "action",
              access_ref: `/discovery/states/${at(fixture.addresses.input).index}/data_reads/0`,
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
        at_point_ids: [`snes-state:${at(fixture.addresses.seed).index}`],
        label: `${name}Seed`,
        description: "Caller meaning at the initializer only",
      },
      ...updates.map(({ id, state }) => ({
        id,
        space: "snes-wram" as const,
        address: 0x900,
        at_point_ids: [`snes-state:${state.index}`],
        label: `${name}${id}`,
        description: "Caller meaning at this original helper update only",
      })),
      ...(fixture.addresses.alias_seed === null
        ? []
        : [
            {
              id: "alias",
              space: "snes-wram" as const,
              address: 0x1ff0,
              at_point_ids: [
                `snes-state:${at(fixture.addresses.alias_seed).index}`,
              ],
              label: `${name}OldAlias`,
              description:
                "Caller meaning before a fresh same-value stack overwrite",
            },
          ]),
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

function followThreshold(
  graph: Extract<SnesCodeDiscoveryReport["discovery"], { status: "derived" }>,
  start: number,
  address: number,
) {
  let index = start;
  const visited = new Set<number>();
  while (graph.states[index]!.address !== address) {
    if (visited.has(index)) throw new Error("Unexpected stack fixture cycle");
    visited.add(index);
    const edge = graph.edges.find(
      (item) =>
        item.from_state === index &&
        item.kind === "fallthrough" &&
        item.admission === "followed",
    );
    if (edge?.to_state == null)
      throw new Error("Missing stack fixture threshold corridor");
    index = edge.to_state;
  }
  return index;
}
import type { z } from "zod";
