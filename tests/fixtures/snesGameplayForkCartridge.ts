import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { SnesCodeDiscoveryReport } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayForkKind = "fork" | "nested" | "same-value-diamond";
type Leaf = {
  id: string;
  update: number;
  read: number;
  threshold: number;
  candidate: number;
  result: number;
};

/** Unknown source IO forks conditional paths; equal values do not identify physical writers. */
export function snesGameplayForkCartridge(
  kind: SnesGameplayForkKind = "fork",
  independentRoot = false,
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    bytes: number[] = [],
    leaves: Leaf[] = [],
    emit = (...values: number[]) => {
      const address = root + bytes.length;
      bytes.push(...values);
      return address;
    },
    patch = (branch: number, target: number) => {
      bytes[branch - root + 1] = (target - branch - 2) & 255;
    },
    leaf = (
      id: string,
      increment: boolean,
      resultCell: number,
      initial = 2,
    ) => {
      const update = emit(increment ? 0xee : 0xce, 0, 9),
        read = emit(0xad, 0, 9),
        result = initial + (increment ? 1 : -1);
      emit(0xc9, result);
      const threshold = emit(0xd0, 0);
      emit(0xa9, 1);
      const candidate = emit(0x8d, resultCell, 9),
        end = emit(0xdb);
      patch(threshold, end);
      const selected = { id, update, read, threshold, candidate, result };
      leaves.push(selected);
      return selected;
    };
  emit(0xa9, kind === "same-value-diamond" ? 3 : 2);
  const initial_write = emit(0x8d, 0, 9),
    input = emit(0xad, 0x18, 0x42);
  emit(0x29, 0x80);
  const branch = emit(0xf0, 0);
  let nested_input: number | null = null,
    nested_branch: number | null = null,
    left_overwrite: number | null = null,
    right_overwrite: number | null = null,
    join: number | null = null;
  if (kind === "same-value-diamond") {
    emit(0xa9, 3);
    left_overwrite = emit(0x8d, 0, 9);
    const jump = emit(0x80, 0),
      right = root + bytes.length;
    emit(0xa9, 3);
    right_overwrite = emit(0x8d, 0, 9);
    join = emit(0xa9, 0);
    patch(branch, right);
    patch(jump, join);
    leaf("Joined", true, 2, 3);
  } else {
    if (kind === "nested") {
      nested_input = emit(0xad, 0x19, 0x42);
      emit(0x29, 0x80);
      nested_branch = emit(0xf0, 0);
      leaf("InnerHigh", true, 2);
      patch(nested_branch, root + bytes.length);
      leaf("InnerLow", false, 3);
    } else leaf("Left", true, 2);
    patch(branch, root + bytes.length);
    leaf("Right", kind === "nested", kind === "nested" ? 4 : 3);
  }
  fixture.bytes.fill(0xdb, 512, 512 + 256);
  fixture.bytes.set(bytes, 512);
  const roots = [root, ...(independentRoot ? [leaves[0]!.update] : [])];
  return {
    bytes: fixture.bytes,
    root,
    roots,
    kind,
    leaves,
    addresses: {
      initial_write,
      input,
      branch,
      nested_input,
      nested_branch,
      left_overwrite,
      right_overwrite,
      join,
    },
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

export function snesGameplayForkGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayForkCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing actual SFC fork discovery");
  const graph = raw.discovery,
    controls = [
      fixture.addresses.input,
      ...(fixture.addresses.nested_input === null
        ? []
        : [fixture.addresses.nested_input]),
    ].map((address, index) => {
      const state = graph.states.find(
        (item) => item.status === "decoded" && item.address === address,
      );
      if (state === undefined)
        throw new Error(`Missing original fork input ${address}`);
      return {
        id: `action-${index}`,
        access_ref: `/discovery/states/${state.index}/data_reads/0`,
        mask: 128,
        button: `${name}Action${index}`,
        description:
          "Caller interpretation of this original unknown controller-register read",
      };
    }),
    selected = fixture.leaves.map((leaf) => {
      const state = graph.states.find(
        (item) =>
          item.status === "decoded" &&
          item.address === leaf.update &&
          item.data_reads[0]?.value ===
            leaf.result - (leaf.result === 1 ? -1 : 1),
      );
      if (state?.status !== "decoded")
        throw new Error(`Missing original fork update ${leaf.id}`);
      const terminal = graph.states.find(
          (item) =>
            item.status === "decoded" &&
            item.address === leaf.threshold &&
            item.facts.ram_version === state.facts_after.ram_version,
        ),
        edge = graph.edges.find(
          (item) =>
            item.from_state === terminal?.index &&
            item.kind === "branch-not-taken" &&
            item.admission === "followed",
        );
      if (edge === undefined)
        throw new Error(`Missing original fork threshold ${leaf.id}`);
      return { leaf, state, edge };
    });
  return {
    id: `${name}-game`,
    title: `${name} caller-described conditional forks`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls,
    variables: selected.map(({ leaf, state }) => ({
      id: `${leaf.id}-counter`,
      space: "snes-wram",
      address: 0x900,
      at_point_ids: [`snes-state:${state.index}`],
      label: `${name}${leaf.id}Counter`,
      description: "Caller meaning only at this exact operation",
    })),
    outcomes: selected.map(({ leaf, edge }) => ({
      id: `${leaf.id}-candidate`,
      edge_ref: `/discovery/edges/${edge.index}`,
      kind: leaf.result === 1 ? "loss" : "win",
      description: `${name}${leaf.id}Threshold is an unverified caller candidate`,
    })),
  };
}
