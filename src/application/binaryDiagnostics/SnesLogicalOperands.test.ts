import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesLogicalOperands } from "../../../scripts/verify-package-snes-logical-operands.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const operation = (g: SnesCodeDiscovery, name: string) => {
  const mnemonic = name.startsWith("eor-")
      ? "EOR"
      : name.startsWith("and-")
        ? "AND"
        : name.startsWith("ora-")
          ? "ORA"
          : name.startsWith("bit-")
            ? "BIT"
            : name.startsWith("tsb-")
              ? "TSB"
              : "TRB",
    s = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === mnemonic &&
        s.data_reads.some(
          (r) =>
            (r.source === "ram" || r.source === "wram-port") &&
            r.ram_offset === 0x900,
        ),
    );
  if (s?.status !== "decoded")
    throw new Error("Missing actual " + mnemonic + " RAM producer");
  return s;
};

function mutateOperandCopy(g: SnesCodeDiscovery, name: string) {
  const op = operation(g, name),
    aliases = op.facts_after.register_ram_aliases;
  if (!aliases) throw new Error("Missing actual RHS result relation");
  switch (name) {
    case "and-byte-rhs-eor-nmi":
      delete op.facts_after.register_ram_aliases;
      break;
    case "ora-word-rhs-eor-irq":
      aliases.a_high = 0x900;
      break;
    case "eor-byte-rhs-eor-nmi":
      op.facts_after.a_low = 0;
      break;
    case "ora-byte-independent-overwrite-control": {
      const consumer = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "EOR" &&
          s.data_reads.some(
            (r) => r.source === "ram" && r.ram_offset === 0x900,
          ),
      );
      if (consumer?.status !== "decoded")
        throw new Error("Missing actual independent replacement consumer");
      consumer.facts.register_ram_aliases = {
        ...consumer.facts.register_ram_aliases,
        a_low: 0x900,
      };
      break;
    }
    case "and-word-partial-copy-control":
      aliases.a_high = 0x901;
      break;
    case "ora-wram-port-actual-read-nmi":
      aliases.a_low = 0x901;
      break;
    case "ora-rhs-reconnects-carry-negative-irq": {
      const support = op.facts_after.condition_support;
      if (!support) throw new Error("Missing actual joined C/N support");
      support.allowed_mask = 0x2a15;
      break;
    }
    default:
      throw new Error("Unexpected RHS copy profile");
  }
}

function mutate(g: SnesCodeDiscovery, name: string) {
  const op = operation(g, name);
  switch (name) {
    case "eor-self-word-nmi":
      op.facts_after.a_low = 1;
      break;
    case "trb-self-word-irq": {
      const index = op.ram_writes.at(-1),
        write = index === undefined ? undefined : g.ram_writes[index];
      if (!write) throw new Error("Missing actual low RMW writer");
      write.value = 1;
      break;
    }
    case "eor-independent-overwrite-word-control": {
      const first = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "STA" &&
            s.ram_writes.some((i) => g.ram_writes[i]?.ram_offset === 0x900),
        ),
        r = op.data_reads[0];
      if (first?.status !== "decoded" || r?.source !== "ram")
        throw new Error("Missing overwritten original source");
      r.write_index = first.ram_writes[0]!;
      break;
    }
    case "and-self-nonzero-byte-nmi":
      delete op.facts_after.register_ram_aliases;
      break;
    case "ora-self-word-compare-nmi": {
      const aliases = op.facts_after.register_ram_aliases;
      if (!aliases) throw new Error("Missing actual ORA copy relation");
      aliases.a_low = 0x902;
      break;
    }
    case "bit-self-nonzero-byte-nmi": {
      const aliases = op.facts.register_ram_aliases;
      if (!aliases) throw new Error("Missing actual BIT operand relation");
      aliases.a_low = 0x902;
      break;
    }
    case "tsb-self-nonzero-byte-irq": {
      const edge = g.edges.find((e) => {
        const source = g.states[e.from_state];
        return (
          e.kind === "return" &&
          e.admission === "followed" &&
          source?.status === "decoded" &&
          source.instruction.mnemonic === "RTI"
        );
      });
      if (!edge) throw new Error("Missing actual IRQ return");
      edge.frame_index = null;
      break;
    }
    case "trb-self-nonzero-byte-flags-nmi": {
      const rti = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        ),
        read = rti?.status === "decoded" ? rti.data_reads[0] : undefined;
      if (read?.source !== "ram")
        throw new Error("Missing actual original P read");
      const operand = op.data_reads[0];
      if (operand?.source !== "ram")
        throw new Error("Missing original RAM operand");
      read.write_index = operand.write_index;
      break;
    }
    case "bit-self-zero-then-cmp-byte-nmi":
    case "tsb-self-zero-then-cmp-byte-nmi":
    case "trb-self-zero-then-cmp-byte-nmi": {
      const predicate = op.facts_after.condition_value;
      if (predicate?.zero == null)
        throw new Error("Missing actual derived same-value zero test");
      predicate.zero = { kind: "bit-test", known_mask: 0, value: 0 };
      break;
    }
    default:
      mutateOperandCopy(g, name);
  }
}

function reject(report: SnesCodeDiscoveryReport, label: string) {
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, label).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
}
it("uses actual equal RAM logical operands without borrowing independent values, result flags or frame authority", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-logical-operands-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let probes = 0;
  try {
    expect(
      await verifyPackageSnesLogicalOperands(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-logical-operands-",
            "",
          );
        if (!name.includes("-cut-")) {
          const edits: ((g: SnesCodeDiscovery) => void)[] = [
            (g) => {
              const read = operation(g, name).data_reads[0];
              if (read?.source !== "ram" && read?.source !== "wram-port")
                throw new Error("Missing actual RAM read");
              read.cpu_address ^= 1;
            },
            (g) => {
              const flags = operation(g, name).facts_after.condition_flags;
              flags.zero = flags.zero === true ? false : true;
            },
            (g) => mutate(g, name),
          ];
          for (const [i, edit] of edits.entries()) {
            const forged = structuredClone(e.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(forged.discovery);
            expect(forged).not.toEqual(e.normalized_result);
            reject(forged, name + " semantic " + i);
            probes++;
          }
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 18, workflows: 26, cutoff_workflows: 8 });
    expect(probes).toBe(54);
  } finally {
    await service.close();
  }
}, 180_000);
