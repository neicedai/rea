import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesComparisonOperands } from "../../../scripts/verify-package-snes-comparison-operands.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

function comparison(g: SnesCodeDiscovery) {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["CMP", "CPX", "CPY"].includes(s.instruction.mnemonic) &&
      s.data_reads.some((r) => r.source === "ram" && r.ram_offset === 0x900),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual RAM comparison");
  return state;
}
function requiredPredicate(g: SnesCodeDiscovery) {
  const predicate = comparison(g).facts_after.condition_compare;
  if (!predicate) throw new Error("Missing original comparison predicate");
  return predicate;
}
function immediateA(g: SnesCodeDiscovery) {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "CMP" &&
      s.instruction.addressing_mode === "immediate-m",
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual immediate A comparison");
  return state;
}
function overwriteSavedRead(g: SnesCodeDiscovery) {
  const pull = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    ),
    writer = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === "STA" &&
        s.ram_writes.some((i) => g.ram_writes[i]?.value === 1),
    );
  const read = pull?.status === "decoded" ? pull.data_reads[0] : undefined;
  if (read?.source !== "ram" || writer?.status !== "decoded")
    throw new Error("Missing actual owned P and replacement writer");
  read.write_index = writer.ram_writes[0]!;
}
function restoreMissingLow(g: SnesCodeDiscovery) {
  const pull = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    ),
    saved =
      pull?.status === "decoded" ? pull.facts_after.condition_compare : null;
  if (!saved || saved.register !== null || saved.byte_sources?.low !== null)
    throw new Error("Missing real lost original low byte");
  Object.assign(saved, { register: "a" });
  Reflect.deleteProperty(saved, "byte_sources");
}
function specific(g: SnesCodeDiscovery, name: string) {
  const op = comparison(g),
    relation = requiredPredicate(g);
  switch (name) {
    case "cmp-cross-high-to-low-beq-cmp-zero-nmi":
      immediateA(g).facts.a_low = 1;
      break;
    case "cpx-cross-owned-irq-beq-zero":
      relation.register = "a";
      break;
    case "cpy-cross-owned-nmi-beq-zero":
      relation.register = "x";
      break;
    case "cmp-low-self-zero-high-control":
      immediateA(g).facts.a_low = 0;
      break;
    case "cmp-swapped-equality-nonzero-control":
      relation.operand_partition = [0, 0, 0, 0];
      break;
    case "cmp-independent-same-mask-control":
      op.facts.register_ram_aliases = {
        ...op.facts.register_ram_aliases,
        a_low: 0x900,
      };
      break;
    case "cmp-historical-rhs-overwrite-php":
      overwriteSavedRead(g);
      break;
    case "cmp-lost-low-replacement-control":
      restoreMissingLow(g);
      break;
    default:
      throw new Error("Unexpected comparison profile");
  }
}
function wrongPartition(g: SnesCodeDiscovery) {
  const predicate = requiredPredicate(g);
  if (predicate.operand_partition === undefined)
    predicate.operand_partition = [0, 1, 1, 2];
  else delete predicate.operand_partition;
}
function wrongRead(g: SnesCodeDiscovery) {
  const read = comparison(g).data_reads[0];
  if (read?.source !== "ram") throw new Error("Missing actual RAM read");
  read.cpu_address ^= 1;
}
function wrongFrame(g: SnesCodeDiscovery) {
  const edge = g.edges.find((e) => {
    const from = g.states[e.from_state];
    return (
      e.kind === "return" &&
      e.admission === "followed" &&
      from?.status === "decoded" &&
      from.instruction.mnemonic === "RTI"
    );
  });
  if (!edge) throw new Error("Missing actual original RTI");
  edge.frame_index = null;
}
function reject(report: SnesCodeDiscoveryReport, label: string) {
  const result = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(result.success, label).toBe(false);
  if (!result.success)
    expect(
      result.error.issues.every((issue) => issue.code === "custom"),
      JSON.stringify(result.error.issues),
    ).toBe(true);
}

it("retains the original comparison expression through real copies, partial carriers and owned P without borrowing current RAM or frame credit", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-comparison-operands-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesComparisonOperands(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-comparison-operands-",
            "",
          );
        if (!name.includes("-cut-"))
          for (const edit of [
            wrongRead,
            wrongPartition,
            (g: SnesCodeDiscovery) => specific(g, name),
            wrongFrame,
          ]) {
            const forged = structuredClone(evidence.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery);
            expect(forged).not.toEqual(evidence.normalized_result);
            reject(forged, name);
            probes++;
          }
        return evidence;
      }, workspace),
    ).toEqual({ ok: true, programs: 8, workflows: 16, cutoff_workflows: 8 });
    expect(probes).toBe(32);
  } finally {
    await service.close();
  }
}, 180_000);
