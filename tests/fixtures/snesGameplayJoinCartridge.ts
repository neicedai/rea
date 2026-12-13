import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { SnesCodeDiscoveryReport } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayJoinKind = "common" | "nested" | "conflicting";

/** All paths are source-qualified alternatives; controller and outcome meanings remain caller hypotheses. */
export function snesGameplayJoinCartridge(
  kind: SnesGameplayJoinKind = "common",
  independentRoot = false,
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    bytes: number[] = [],
    forks: {
      input: number;
      branch: number;
      reset: number;
      overwrite: number | null;
    }[] = [],
    emit = (...values: number[]) => {
      const address = root + bytes.length;
      bytes.push(...values);
      return address;
    };
  const input = emit(0xad, 0x18, 0x42);
  emit(0x29, 0x80);
  const copy = emit(0x8d, 0, 9);
  if (kind === "conflicting") emit(0xae, 0, 9);
  for (let index = 0; index < (kind === "nested" ? 2 : 1); index++) {
    const input = emit(0xad, 0x19 + index, 0x42),
      branch = emit(0xf0, 0),
      overwrite = kind === "conflicting" ? emit(0x8e, 0, 9) : null,
      reset = emit(0xa9, 0);
    forks.push({ input, branch, reset, overwrite });
  }
  const update = emit(0xee, 0, 9),
    read = emit(0xad, 0, 9);
  emit(0xc9, 0x81);
  const threshold = emit(0xd0, 5);
  emit(0xa9, 1);
  const candidate = emit(0x8d, 1, 9);
  emit(0xdb);
  fixture.bytes.fill(0xdb, 512, 512 + 256);
  fixture.bytes.set(bytes, 512);
  const roots = [root, ...(independentRoot ? [update] : [])];
  return {
    bytes: fixture.bytes,
    root,
    roots,
    kind,
    forks,
    addresses: { input, copy, update, read, threshold, candidate },
    request: {
      roots: roots.map((address) => ({
        address,
        initial_cpu: { e: false, m: true, x: true, c: null },
        initial_stack_pointer: 0x1ff0,
        initial_data_bank: 0,
        initial_direct_page: 0,
        interrupt_events: [],
        hdma_events: [],
      })),
      max_work_items: 256,
    },
  };
}

export function snesGameplayJoinGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayJoinCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing actual SFC join discovery");
  const graph = raw.discovery,
    input = graph.states.find(
      (state) =>
        state.status === "decoded" && state.address === fixture.addresses.input,
    ),
    copy = graph.states.find(
      (state) =>
        state.status === "decoded" && state.address === fixture.addresses.copy,
    );
  if (input === undefined || copy?.status !== "decoded")
    throw new Error("Missing original input-copy evidence");
  const update = graph.states.find(
    (state) =>
      state.status === "decoded" &&
      state.address === fixture.addresses.update &&
      state.facts.ram_version === copy.facts_after.ram_version,
  );
  if (update?.status !== "decoded")
    throw new Error("Missing original joined update");
  const terminal = graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.addresses.threshold &&
        state.facts.ram_version === update.facts_after.ram_version,
    ),
    edge = graph.edges.find(
      (item) =>
        item.from_state === terminal?.index &&
        item.kind === "branch-not-taken" &&
        item.admission === "followed",
    );
  if (edge === undefined)
    throw new Error("Missing original candidate threshold");
  return {
    id: `${name}-game`,
    title: `${name} caller-described joined state chain`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: `/discovery/states/${input.index}/data_reads/0`,
        mask: 128,
        button: `${name}Action`,
        description:
          "Caller interpretation of the original bit-seven input copied to WRAM",
      },
      {
        id: "other-bit",
        access_ref: `/discovery/states/${input.index}/data_reads/0`,
        mask: 64,
        button: `${name}OtherBit`,
        description: "A distinct caller meaning for a bit not copied",
      },
      {
        id: "whole-byte",
        access_ref: `/discovery/states/${input.index}/data_reads/0`,
        mask: null,
        button: `${name}WholeByte`,
        description: "A distinct caller meaning for the entire original byte",
      },
    ],
    variables: [
      {
        id: "seed",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: [`snes-state:${copy.index}`],
        label: `${name}Seed`,
        description: "Caller meaning only at the original physical copy",
      },
      {
        id: "updated",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: [`snes-state:${update.index}`],
        label: `${name}Updated`,
        description: "Caller meaning only at the joined update",
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: `/discovery/edges/${edge.index}`,
        kind: "win",
        description: `${name}Threshold is an unverified caller candidate`,
      },
    ],
  };
}
