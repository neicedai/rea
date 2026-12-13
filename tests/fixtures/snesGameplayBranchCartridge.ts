import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { SnesCodeDiscoveryReport } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayBranchKind =
  | "known-not-taken"
  | "known-taken"
  | "unknown-branch"
  | "same-value-overwrite";

/** Literal conditional CPU paths; no controller samples or game outcomes were observed. */
export function snesGameplayBranchCartridge(
  kind: SnesGameplayBranchKind = "known-not-taken",
  independentRoot = false,
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    program: number[] = [],
    emit = (...bytes: number[]) => {
      const address = root + program.length;
      program.push(...bytes);
      return address;
    },
    patch = (branch: number, target: number) => {
      program[branch - root + 1] = (target - branch - 2) & 255;
    };
  emit(0xa9, 2);
  const initial_write = emit(0x8d, 0, 9),
    input_read = emit(0xad, 0x18, 0x42);
  emit(0x29, 0x80);
  const input_branch = emit(0xf0, 0),
    first_increment = emit(0xee, 0, 9),
    middle_read =
      kind === "unknown-branch" ? emit(0xad, 0x18, 0x42) : emit(0xad, 0, 9);
  emit(0xc9, 3);
  const middle_branch = emit(kind === "known-taken" ? 0xf0 : 0xd0, 0);
  if (kind === "known-taken") emit(0xdb);
  let overwrite: number | null = null;
  if (kind === "same-value-overwrite") {
    emit(0xa9, 3);
    overwrite = emit(0x8d, 0, 9);
  }
  const second_increment = emit(0xee, 0, 9),
    terminal_read = emit(0xad, 0, 9);
  emit(0xc9, 4);
  const terminal_branch = emit(0xd0, 0);
  emit(0xa9, 1);
  const candidate_write = emit(0x8d, 2, 9),
    end = emit(0xdb);
  patch(input_branch, end);
  patch(middle_branch, kind === "known-taken" ? second_increment : end);
  patch(terminal_branch, end);
  fixture.bytes.fill(0xdb, 512, 512 + 256);
  fixture.bytes.set(program, 512);
  const roots = [root, ...(independentRoot ? [second_increment] : [])];
  return {
    bytes: fixture.bytes,
    root,
    kind,
    roots,
    addresses: {
      initial_write,
      input_read,
      input_branch,
      first_increment,
      middle_read,
      middle_branch,
      overwrite,
      second_increment,
      terminal_read,
      terminal_branch,
      candidate_write,
      end,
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

export function snesGameplayBranchGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayBranchCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing literal SFC discovery");
  const graph = raw.discovery,
    input = graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.addresses.input_read,
    ),
    updates = [
      fixture.addresses.first_increment,
      fixture.addresses.second_increment,
    ].map((address, index) =>
      graph.states.find(
        (state) =>
          state.status === "decoded" &&
          state.address === address &&
          state.data_reads[0]?.value === index + 2,
      ),
    );
  if (
    input?.status !== "decoded" ||
    updates.some((state) => state?.status !== "decoded")
  )
    throw new Error("Missing original conditional state updates");
  const second = updates[1]!;
  if (second.status !== "decoded") throw new Error("Missing second update");
  const terminal = graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === fixture.addresses.terminal_branch &&
        state.facts.ram_version === second.facts_after.ram_version,
    ),
    edge = graph.edges.find(
      (item) =>
        item.from_state === terminal?.index &&
        item.kind === "branch-not-taken" &&
        item.admission === "followed",
    );
  if (edge === undefined)
    throw new Error("Missing original terminal candidate condition");
  return {
    id: `${name}-game`,
    title: `${name} caller-described SFC state chain`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: `/discovery/states/${input.index}/data_reads/0`,
        mask: 128,
        button: `${name}Action`,
        description:
          "Caller meaning for this original automatic controller-register read",
      },
    ],
    variables: [
      {
        id: "counter",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: updates.map((state) => `snes-state:${state!.index}`),
        label: `${name}Counter`,
        description: "Caller state meaning remains unverified",
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: `/discovery/edges/${edge.index}`,
        kind: "win",
        description: `${name}Threshold remains an unverified caller candidate`,
      },
    ],
  };
}
