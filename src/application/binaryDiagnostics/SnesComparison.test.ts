import { expect, it } from "vitest";
import { verifyPackageSnesComparison } from "../../../scripts/verify-package-snes-comparison.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";

const op = (g: SnesCodeDiscovery, name: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === name,
  );
  if (s?.status !== "decoded") throw new Error(`Missing ${name}`);
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const forgeries = (name: string): readonly Edit[] => {
  if (name === "cpx")
    return [
      (g) => {
        op(g, "CPX").facts_after.condition_compare!.origin_state++;
      },
      (g) => {
        op(g, "CPX").facts_after.condition_compare!.operand.value = 0;
      },
      (g) => {
        op(g, "CPX").facts_after.condition_compare!.active_flags.carry = false;
      },
      (g) => {
        op(g, "CPX").facts_after.condition_compare!.width = false;
      },
      (g) => {
        op(g, "CPX").facts_after.condition_compare!.register = "a";
      },
    ];
  if (name === "partial-cz")
    return [
      (g) => {
        op(g, "CMP").facts_after.condition_compare!.operand = {
          known_mask: 255,
          value: 1,
        };
      },
      (g) => {
        const b = op(g, "CMP").data_reads[0]!;
        if (b.source !== "ram") throw new Error("Missing RAM operand");
        g.ram_writes[b.write_index!]!.byte_facts!.known_mask = 255;
      },
    ];
  if (name === "bit-preserves-n")
    return [
      (g) => {
        op(g, "BIT").facts_after.condition_compare!.active_flags.zero = true;
      },
    ];
  if (name === "unknown-m")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "CMP" &&
            s.context.m === false,
        );
        if (s?.status !== "decoded") throw new Error("Missing word comparison");
        s.data_reads.pop();
      },
    ];
  if (name === "retired-m")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "mode-condition" && s.cause === "operand-width",
        );
        if (s?.status !== "mode-condition")
          throw new Error("Missing operand checkpoint");
        s.cause = "instruction-width";
      },
    ];
  if (name === "nmi" || name === "irq")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        )!;
        s.facts.condition_compare = {
          ...op(g, "CPX").facts_after.condition_compare!,
          active_flags: { negative: false, zero: false, carry: true },
        };
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        )!;
        s.context.c = true;
      },
    ];
  return [];
};

it("derives joint comparison constraints for RAM code, indexed writes and nested NMI/IRQ returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-comparison-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesComparison(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 512) {
          const name = basename(String(input.path), ".smc").replace(
            "literal-comparison-",
            "",
          );
          for (const edit of forgeries(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing comparison graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, name).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return evidence;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 24,
      programs: 20,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(14);
  } finally {
    await service.close();
  }
}, 60_000);
