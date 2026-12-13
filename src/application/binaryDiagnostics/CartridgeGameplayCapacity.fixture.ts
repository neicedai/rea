import { createHash } from "node:crypto";
import { createEvidence } from "../../domain/evidence.js";
import { nesCodeTraceReportSchema } from "../../domain/nesCodeTrace.js";
import { decodeNes6502Opcode } from "../../domain/nes6502Opcodes.js";
import { nesPpuFixture } from "../../domain/nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../../domain/nesSource.fixture.js";
import { nesGameplayInputPairFixtureBytes } from "../../domain/gameplay/nesGameplayInputPair.fixture.js";
import { NES_CARTRIDGE_PROVIDER } from "../InvestigationProviders.js";

export type CartridgeGameplayCapacityKind = "single" | "pair";

function instructionCount(program: readonly number[]): number {
  let count = 0;
  for (let offset = 0; offset < program.length; count++) {
    const opcode = decodeNes6502Opcode(program[offset]!);
    if (opcode === undefined)
      throw new Error("Unknown capacity-fixture opcode");
    offset += opcode.length;
    if (offset > program.length)
      throw new Error("Partial capacity-fixture instruction");
  }
  return count;
}

/** A bounded real trace retains every admitted instruction and reference.
 * EOR #0 changes no bit value while adding genuine execution/proof steps. */
export async function cartridgeGameplayCapacityFixture(
  kind: CartridgeGameplayCapacityKind,
  iterations: 64 | 128 | 256,
) {
  const previous = nesGameplayInputPairFixtureBytes("press"),
    fixture = kind === "pair" ? previous : nesPpuFixture(),
    prefix =
      kind === "pair"
        ? previous.program.slice(
            0,
            previous.addresses.result_read - previous.entry,
          )
        : [0xad, 0x16, 0x40, 0x29, 1, 0x85, 0],
    address = kind === "pair" ? 0x22 : 0,
    loop_address = fixture.entry + prefix.length,
    program = [...prefix, 0xa5, address, 0x49, 0, 0x85, address, 0xd0, 0xf8],
    setup_instructions = instructionCount(prefix),
    path = `/synthetic/gameplay-capacity-${kind}-${iterations}.nes`,
    request = {
      ...(kind === "pair"
        ? previous.request
        : {
            initial: { mapper: 0 as const },
            entry: fixture.entry,
            cpu: { sp: 255 },
            initial_controllers: {
              model: "standard-controllers" as const,
              strobe: true,
              buttons: [1, null],
              dma_reads: "absent" as const,
              oam_dma_pending: { status: "none" as const },
            },
          }),
      path,
      branch_choices: [],
      max_instructions: setup_instructions + iterations * 4,
    };
  fixture.bytes.set(program, fixture.programOffset);
  const derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      request,
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Literal repeated real instructions; the caller-selected instruction budget retains an explicit stopped prefix.",
        "Controller snapshots are assumptions, not an observed press or frame timeline.",
      ],
    }),
    parent = createEvidence(
      {
        path,
        sha256: raw.artifact.sha256,
        format: "nes",
        architecture: "6502",
      },
      NES_CARTRIDGE_PROVIDER,
      {
        operation: "trace_nes_code",
        parameters: derived.input,
        result: raw,
        confidence: "derived",
        locations: [{ kind: "artifact-path", path }],
      },
    );
  return {
    ...fixture,
    kind,
    iterations,
    setup_instructions,
    loop_address,
    write_address: loop_address + 4,
    address,
    request: derived.input,
    raw,
    parent,
  };
}
