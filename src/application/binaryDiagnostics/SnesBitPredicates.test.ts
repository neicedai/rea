import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesBitPredicates } from "../../../scripts/verify-package-snes-bit-predicates.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";

const op = (g: SnesCodeDiscovery, mnemonic: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const forgeries = (name: string): readonly Edit[] => {
  if (name === "split-n-z")
    return [
      (g) => {
        op(
          g,
          "BIT",
        ).facts_after.condition_value!.negative_source!.origin_state = op(
          g,
          "BIT",
        ).index;
      },
      (g) => {
        op(g, "BIT").facts_after.condition_value!.zero = {
          known_mask: 65535,
          value: 0,
        };
      },
      (g) => {
        op(g, "BIT").facts_after.condition_value!.negative_source!.register =
          "a";
      },
      (g) => {
        op(g, "BIT").facts_after.condition_value!.negative_source!.width =
          false;
      },
      (g) => {
        op(g, "BEQ").facts_after.register_byte_facts!.x_low!.value = 0;
      },
    ];
  if (name === "split-nmi-rti" || name === "split-irq-rti")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        )!;
        s.facts.condition_flags.negative = true;
      },
      (g) => {
        op(g, "RTI").facts_after.condition_value = {
          register: "x",
          width: true,
          origin_state: op(g, "LDX").index,
          negative: true,
          zero: null,
        };
      },
    ];
  if (name === "memory-unknown-nonzero")
    return [
      (g) => {
        const read = op(g, "BIT").data_reads[0]!;
        if (read.source !== "ram") throw new Error("Expected RAM operand");
        const write = g.ram_writes[read.write_index!]!;
        write.byte_facts!.known_mask = 255;
        write.byte_facts!.value = 1;
      },
    ];
  return [];
};

it("tracks masked Z and independent N through RAM calls, mode changes and NMI/IRQ RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-bit-predicate-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesBitPredicates(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 512) {
          const name = basename(String(input.path), ".smc").replace(
            "literal-bit-predicate-",
            "",
          );
          for (const edit of forgeries(name)) {
            const report = structuredClone(e.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing discovery");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, name).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return e;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 19,
      programs: 16,
      cutoff_workflows: 3,
      original_unchanged: true,
    });
    expect(rejected).toBe(10);
  } finally {
    await service.close();
  }
}, 60_000);
