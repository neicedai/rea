import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { NesCodePath } from "../../src/domain/nesCodeTrace.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";

/** Two literal paths update different cells; their caller meanings are not game observations. */
export function cartridgeGameplayRuleContrastCartridge(
  kind: "opposite-branches" | "same-branch" = "opposite-branches",
) {
  const fixture = nesGameplayCartridge(),
    compare = kind === "same-branch" ? [0xc9, 2] : [],
    branch = 0x800d + compare.length,
    held = branch + 2,
    released = held + 15,
    end = released + 12;
  fixture.bytes.fill(
    0x02,
    fixture.fileOffset(0x8000),
    fixture.fileOffset(0x8080),
  );
  fixture.bytes.set(
    [
      0xa9,
      2,
      0x85,
      0x10,
      0xa9,
      5,
      0x85,
      0x11,
      0xad,
      0x16,
      0x40,
      0x29,
      1,
      ...compare,
      0xf0,
      15,
      0xe6,
      0x10,
      0xa5,
      0x10,
      0xc9,
      3,
      0xd0,
      4,
      0xa9,
      1,
      0x85,
      0x12,
      0x4c,
      end & 0xff,
      end >>> 8,
      0xc6,
      0x11,
      0xa5,
      0x11,
      0xc9,
      4,
      0xd0,
      4,
      0xa9,
      1,
      0x85,
      0x13,
      0xa5,
      0x10,
      0xa5,
      0x11,
      0x02,
    ],
    fixture.fileOffset(0x8000),
  );
  return {
    bytes: fixture.bytes,
    fileOffset: fixture.fileOffset,
    request: {
      initial: fixture.initial,
      entry: 0x8000,
      initial_controllers: {
        model: "standard-controllers" as const,
        buttons: [0, null],
        strobe: true,
        ports: [{}, {}],
        dma_reads: "absent" as const,
        oam_dma_pending: { status: "none" as const },
        next_event_index: 1000,
      },
      controller_updates: [
        {
          before_instruction_index: 4,
          expected_address: 0x8008,
          port: 1 as const,
          buttons: 1,
        },
      ],
      max_instructions: 64,
    },
    addresses: {
      input: 0x8008,
      branch,
      held_update: held,
      released_update: released,
      held_threshold: held + 6,
      released_threshold: released + 6,
      held_candidate: held + 10,
      released_candidate: released + 10,
      common_end: end,
    },
  };
}

export function cartridgeGameplayRuleContrastGame(
  trace: NesCodePath,
  fixture: ReturnType<typeof cartridgeGameplayRuleContrastCartridge>,
  name: "Left" | "Right",
): GameplayGameInput {
  const instructionAt = (address: number) => {
      const instruction = trace.instructions.find(
        (item) => item.address === address,
      );
      if (instruction === undefined)
        throw new Error(`Missing literal contrast instruction ${address}`);
      return instruction;
    },
    held = trace.instructions.some(
      (instruction) => instruction.address === fixture.addresses.held_update,
    ),
    update = instructionAt(
      held ? fixture.addresses.held_update : fixture.addresses.released_update,
    ),
    threshold = instructionAt(
      held
        ? fixture.addresses.held_threshold
        : fixture.addresses.released_threshold,
    ),
    branch = instructionAt(fixture.addresses.branch);
  return {
    id: "caller-paired-game",
    title: "Caller-described conditional state contrast",
    entry_point_ids: ["nes-trace:0"],
    objective: null,
    controls: [
      {
        id: "action",
        access_ref: "/code_trace/instructions/4/data_reads/0",
        mask: 1,
        button: `${name}Action`,
        description: `${name} caller interpretation of this original sample`,
      },
    ],
    variables: [
      {
        id: "state",
        space: "nes-ram",
        address: held ? 0x10 : 0x11,
        at_point_ids: [`nes-trace:${update.index}`],
        label: `${name}Counter`,
        description: `${name} caller state meaning remains unverified`,
      },
    ],
    outcomes: [
      {
        id: "path-candidate",
        edge_ref: `/code_trace/instructions/${branch.index}`,
        kind: name === "Left" ? "progression" : "restart",
        description: `${name}Path candidate remains unverified`,
      },
      {
        id: "threshold-candidate",
        edge_ref: `/code_trace/instructions/${threshold.index}`,
        kind: "win",
        description: `${name}Threshold candidate remains unverified`,
      },
    ],
  };
}
