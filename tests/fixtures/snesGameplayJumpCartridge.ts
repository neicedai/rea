import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { SnesCodeDiscoveryReport } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayJumpKind =
  | "BRA"
  | "BRL"
  | "JMP"
  | "JML"
  | "JMP-indirect"
  | "JSR-return";
export type SnesGameplayJumpShape = "arms" | "common" | "conflicting";

/** Literal CPU paths provide conditional static evidence, never observed player actions. */
export function snesGameplayJumpCartridge(
  kind: SnesGameplayJumpKind = "BRA",
  shape: SnesGameplayJumpShape = "arms",
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    program: number[] = [],
    emit = (...values: number[]) => {
      const address = root + program.length;
      program.push(...values);
      return address;
    },
    patch = (address: number, target: number) => {
      program[address - root + 1] = (target - address - 2) & 255;
    },
    destination =
      kind === "JML"
        ? 0x818000
        : kind === "BRL"
          ? 0x808200
          : kind === "JMP"
            ? 0x808180
            : 0x808060,
    transfer = () => {
      const address = root + program.length;
      if (kind === "BRA") emit(0x80, (destination - address - 2) & 255);
      else if (kind === "BRL") {
        const offset = (destination - address - 3) & 0xffff;
        emit(0x82, offset & 255, offset >>> 8);
      } else if (kind === "JMP")
        emit(0x4c, destination & 255, (destination >>> 8) & 255);
      else if (kind === "JML")
        emit(
          0x5c,
          destination & 255,
          (destination >>> 8) & 255,
          destination >>> 16,
        );
      else if (kind === "JMP-indirect") emit(0x6c, 0, 0x90);
      else {
        emit(0x20, 0, 0x84);
        emit(0x4c, destination & 255, (destination >>> 8) & 255);
      }
      return address;
    };
  let seed: number,
    input: number,
    branch: number,
    overwrite: number | null = null;
  const arms: {
    id: string;
    update: number;
    jump: number;
    result: number;
  }[] = [];
  if (shape === "arms") {
    emit(0xa9, 2);
    seed = emit(0x8d, 0, 9);
    input = emit(0xad, 0x18, 0x42);
    emit(0x29, 0x80);
    branch = emit(0xf0, 0);
    const raised = emit(0xee, 0, 9),
      raisedJump = transfer();
    patch(branch, root + program.length);
    const lowered = emit(0xce, 0, 9),
      loweredJump = transfer();
    arms.push(
      { id: "Raised", update: raised, jump: raisedJump, result: 3 },
      { id: "Lowered", update: lowered, jump: loweredJump, result: 1 },
    );
  } else {
    input = emit(0xad, 0x18, 0x42);
    emit(0x29, 0x80);
    seed = emit(0x8d, 0, 9);
    if (shape === "conflicting") emit(0xae, 0, 9);
    emit(0xad, 0x19, 0x42);
    branch = emit(0xf0, 2);
    const jump = emit(0x80, 0);
    if (shape === "conflicting") overwrite = emit(0x8e, 0, 9);
    emit(0xa9, 0);
    const update = emit(0xee, 0, 9);
    arms.push({ id: "Joined", update, jump, result: 0x81 });
    emit(0xad, 0, 9, 0xc9, 0x81);
    const threshold = emit(0xd0, 5);
    emit(0xa9, 1);
    const candidate = emit(0x8d, 1, 9);
    emit(0xdb);
    fixture.bytes.fill(0xdb, 512, 512 + 0x500);
    fixture.bytes.set(program, 512);
    return {
      bytes: fixture.bytes,
      root,
      roots: [root],
      kind,
      shape,
      arms,
      addresses: {
        seed,
        input,
        branch,
        overwrite,
        read: update + 3,
        threshold,
        raised_candidate: candidate,
        lowered_candidate: null,
      },
      request: request(root),
    };
  }
  fixture.bytes.fill(0xdb, 512, 512 + 0x500);
  fixture.bytes.fill(0xdb, 512 + 0x8000, 512 + 0x8100);
  fixture.bytes.set(program, 512);
  const tail = [
      0xad, 0, 9, 0xc9, 3, 0xd0, 6, 0xa9, 1, 0x8d, 1, 9, 0xdb, 0xa9, 1, 0x8d, 2,
      9, 0xdb,
    ],
    offset =
      512 + (((destination >>> 16) & 0x7f) << 15) + (destination & 0x7fff);
  fixture.bytes.set(tail, offset);
  if (kind === "JMP-indirect")
    fixture.bytes.set(
      [destination & 255, (destination >>> 8) & 255],
      512 + 0x1000,
    );
  if (kind === "JSR-return") fixture.bytes[512 + 0x400] = 0x60;
  return {
    bytes: fixture.bytes,
    root,
    roots: [root],
    kind,
    shape,
    arms,
    addresses: {
      seed,
      input,
      branch,
      overwrite,
      read: destination,
      threshold: destination + 5,
      raised_candidate: destination + 9,
      lowered_candidate: destination + 15,
    },
    request: request(root),
  };
}

function request(root: number) {
  return {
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
  };
}

export function snesGameplayJumpGame(
  raw: SnesCodeDiscoveryReport,
  fixture: ReturnType<typeof snesGameplayJumpCartridge>,
  name = "Current",
): GameplayGameInput {
  if (raw.discovery.status !== "derived")
    throw new Error("Missing actual SFC jump discovery");
  const graph = raw.discovery,
    input = graph.states.find(
      (state) =>
        state.status === "decoded" && state.address === fixture.addresses.input,
    ),
    seed = graph.states.find(
      (state) =>
        state.status === "decoded" && state.address === fixture.addresses.seed,
    ),
    selected = fixture.arms.map((arm) => {
      const update = graph.states.find(
        (state) => state.status === "decoded" && state.address === arm.update,
      );
      if (update?.status !== "decoded")
        throw new Error(`Missing original jump update ${arm.id}`);
      const read = graph.states.find(
          (state) =>
            state.status === "decoded" &&
            state.address === fixture.addresses.read &&
            (fixture.shape === "arms"
              ? state.data_reads[0]?.value === arm.result
              : state.facts.ram_version === update.facts_after.ram_version),
        ),
        terminal = graph.states.find(
          (state) =>
            state.status === "decoded" &&
            state.address === fixture.addresses.threshold &&
            state.facts.ram_version === read?.facts.ram_version,
        ),
        edge = graph.edges.find(
          (item) =>
            item.from_state === terminal?.index &&
            item.kind ===
              (arm.id === "Lowered" ? "branch-taken" : "branch-not-taken") &&
            item.admission === "followed",
        );
      if (edge === undefined)
        throw new Error(`Missing original jump candidate ${arm.id}`);
      return { arm, update, edge };
    });
  if (input?.status !== "decoded" || seed?.status !== "decoded")
    throw new Error("Missing original jump input or seed");
  return {
    id: `${name}-game`,
    title: `${name} caller-described direct-jump paths`,
    entry_point_ids: [`snes-state:${graph.roots[0]!.state_index}`],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: `/discovery/states/${input.index}/data_reads/0`,
        mask: 128,
        button: `${name}Action`,
        description:
          "Caller interpretation of this exact unknown controller input bit",
      },
    ],
    variables: [
      {
        id: "seed",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: [`snes-state:${seed.index}`],
        label: `${name}Seed`,
        description:
          "Caller meaning only at the original initializer or input copy",
      },
      ...selected.map(({ arm, update }) => ({
        id: `${arm.id}-counter`,
        space: "snes-wram" as const,
        address: 0x900,
        at_point_ids: [`snes-state:${update.index}`],
        label: `${name}${arm.id}Counter`,
        description:
          "Caller meaning only at this exact update before the transfer",
      })),
    ],
    outcomes: selected.map(({ arm, edge }) => ({
      id: `${arm.id}-candidate`,
      edge_ref: `/discovery/edges/${edge.index}`,
      kind: arm.id === "Lowered" ? "loss" : "win",
      description: `${name}${arm.id}Threshold is an unverified caller candidate`,
    })),
  };
}
