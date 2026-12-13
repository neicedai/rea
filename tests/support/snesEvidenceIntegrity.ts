import { expect } from "vitest";
import { toolContract } from "../../src/contracts/toolContracts.js";
import { snesCodeReportSchema } from "../../src/domain/snesCode.js";
import { snesCodeDiscoveryReportSchema } from "../../src/domain/snesCodeDiscovery.js";
import { snesCartridgeSchema } from "../../src/domain/snesCartridge.js";
import type { SnesDataByte } from "../../src/domain/snesRam.js";
import type { Evidence } from "../../src/domain/evidence.js";

const rom = (
  byte:
    | SnesDataByte
    | { cpu_address: number; file_offset: number; value: number }
    | undefined,
) => {
  if (byte === undefined || !("file_offset" in byte))
    throw new Error("Missing literal ROM witness");
  return byte;
};

const assertDisassemblyEvidence = (evidence: Evidence): void => {
  const report = snesCodeReportSchema.parse(evidence.normalized_result);
  const prefix = (value: typeof report) => {
    if (value.disassembly.status !== "derived")
      throw new Error("Missing literal disassembly");
    return value.disassembly;
  };
  const edits: ((value: typeof report) => void)[] = [
    (value) => {
      prefix(value).instructions[0]!.source_bytes[0]!.file_offset++;
    },
    (value) => {
      prefix(value).instructions[0]!.source_bytes[0]!.file_offset =
        value.cartridge.artifact.bytes;
    },
    (value) => {
      const data = prefix(value);
      data.instructions = [];
      data.termination = "unmapped-source";
      data.frontier = {
        address: data.start_address,
        reason: "unmapped-source",
        message: "Invented missing ROM byte",
        required_flag: null,
        source_bytes: [],
      };
    },
  ];
  if (prefix(report).start_address === 0xffe4)
    edits.push((value) => {
      const data = prefix(value);
      data.instructions[0]!.source_bytes[1]!.value ^= 1;
      data.frontier.source_bytes[1]!.value ^= 1;
    });
  for (const edit of edits) {
    const forged = structuredClone(report);
    edit(forged);
    expect(
      toolContract("disassemble_snes_code").outputSchema.safeParse({
        ...evidence,
        normalized_result: forged,
      }).success,
      "ROM witnesses must agree with CPU/file coordinates, source extent and retained headers",
    ).toBe(false);
  }
};

const assertCartridgeEvidence = (evidence: Evidence): void => {
  const report = snesCartridgeSchema.parse(evidence.normalized_result);
  if (
    report.address_lookup?.status !== "rom" ||
    report.offset_lookup?.status !== "rom"
  )
    throw new Error("Missing literal address lookup");
  const edits: ((value: typeof report) => void)[] = [
    (value) => {
      value.artifact.bytes--;
    },
    (value) => {
      if (value.address_lookup?.status !== "rom")
        throw new Error("Missing CPU lookup");
      value.address_lookup.file_offset++;
    },
    (value) => {
      if (value.address_lookup?.status !== "rom")
        throw new Error("Missing CPU lookup");
      value.address_lookup.rom_offset++;
    },
    (value) => {
      if (value.address_lookup?.status !== "rom")
        throw new Error("Missing CPU lookup");
      value.address_lookup.mirrored = !value.address_lookup.mirrored;
    },
    (value) => {
      if (value.offset_lookup?.status !== "rom")
        throw new Error("Missing aliases");
      value.offset_lookup.cpu_addresses.pop();
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(report);
    edit(forged);
    expect(
      toolContract("inspect_snes_cartridge").outputSchema.safeParse({
        ...evidence,
        normalized_result: forged,
      }).success,
    ).toBe(false);
  }
};

const assertDiscoveryEvidence = (evidence: Evidence): void => {
  const report = snesCodeDiscoveryReportSchema.parse(
    evidence.normalized_result,
  );
  const graph = (value: typeof report) => {
    if (value.discovery.status !== "derived")
      throw new Error("Missing literal discovery");
    return value.discovery;
  };
  const selected = graph(report).states;
  const codeIndex = selected.findIndex((state) => state.status === "decoded");
  const loadIndex = selected.findIndex(
    (state) => state.status === "decoded" && state.data_pointer !== null,
  );
  const interruptIndex = selected.findIndex(
    (state) => state.status === "decoded" && state.software_interrupt !== null,
  );
  const dmaIndex = selected.findIndex(
    (state) => state.status === "dma-transfer",
  );
  const hdmaIndex = selected.findIndex(
    (state) =>
      state.status === "hdma-step" &&
      state.data_reads.some((byte) => byte.source === "rom"),
  );
  if (
    [codeIndex, loadIndex, interruptIndex, dmaIndex, hdmaIndex].some(
      (index) => index < 0,
    )
  )
    throw new Error("Missing literal coordinate producers");
  const decoded = (value: typeof report, index: number) => {
    const state = graph(value).states[index];
    if (state?.status !== "decoded")
      throw new Error("Missing decoded producer");
    return state;
  };
  const edits: ((value: typeof report) => void)[] = [
    (value) => {
      rom(decoded(value, codeIndex).instruction.source_bytes[0]).file_offset++;
    },
    (value) => {
      rom(decoded(value, loadIndex).data_pointer?.source_bytes[0])
        .file_offset++;
    },
    (value) => {
      rom(decoded(value, loadIndex).data_reads[0]).file_offset++;
    },
    (value) => {
      rom(graph(value).indirect_pointers[0]?.source_bytes[0]).file_offset++;
    },
    (value) => {
      rom(decoded(value, interruptIndex).data_reads[0]).file_offset++;
    },
    (value) => {
      decoded(value, interruptIndex).instruction.source_bytes[1]!.value ^= 1;
    },
    (value) => {
      const state = graph(value).states[dmaIndex];
      if (state?.status !== "dma-transfer") throw new Error("Missing DMA");
      rom(state.data_reads[0]).file_offset++;
    },
    (value) => {
      const state = graph(value).states[hdmaIndex];
      if (state?.status !== "hdma-step") throw new Error("Missing HDMA");
      rom(state.data_reads[0]).file_offset++;
    },
  ];
  for (const edit of edits) {
    const forged = structuredClone(report);
    edit(forged);
    expect(
      toolContract("discover_snes_code").outputSchema.safeParse({
        ...evidence,
        normalized_result: forged,
      }).success,
    ).toBe(false);
  }
};

/** Mutate genuine public reports, requiring every selected witness to exist before probing it. */
export const assertSnesEvidenceIntegrity = (
  command: string,
  evidence: Evidence,
): void => {
  switch (command) {
    case "disassemble-snes-code":
      return assertDisassemblyEvidence(evidence);
    case "inspect-snes-cartridge":
      return assertCartridgeEvidence(evidence);
    case "discover-snes-code":
      return assertDiscoveryEvidence(evidence);
    default:
      throw new Error(`Unexpected evidence workflow ${command}`);
  }
};
