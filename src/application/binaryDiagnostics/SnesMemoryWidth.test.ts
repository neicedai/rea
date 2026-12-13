import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesMemoryWidth } from "../../../scripts/verify-package-snes-memory-width.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const checkpoint = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.cause === "operand-width",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing operand checkpoint");
  return s;
};
const operand = (g: SnesCodeDiscovery, narrow: boolean) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address &&
      s.context.m === narrow,
  );
  if (s?.status !== "decoded") throw new Error("Missing qualified operand");
  return s;
};
const edits = (name: string): readonly Edit[] => {
  if (name === "store")
    return [
      (g) => {
        checkpoint(g).flag = "x";
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).cause = "stack-width";
      },
      (g) => {
        checkpoint(g).facts_after.ram_version = operand(
          g,
          false,
        ).facts_after.ram_version;
      },
      (g) => {
        const s = operand(g, true);
        s.context.m = null;
        s.instruction.context_before.m = null;
      },
      (g) => {
        const s = operand(g, false);
        g.ram_writes[s.ram_writes[1]!]!.definite = false;
      },
    ];
  if (name === "larger")
    return [
      (g) => {
        operand(g, false).data_reads.pop();
      },
      (g) => {
        operand(g, true).data_reads.push(
          structuredClone(operand(g, false).data_reads[1]!),
        );
      },
    ];
  if (name === "indirect")
    return [
      (g) => {
        operand(g, false).data_pointer!.source_bytes.pop();
      },
    ];
  if (name === "port")
    return [
      (g) => {
        operand(g, true).facts_after.wram_address_low = 1;
      },
      (g) => {
        operand(g, false).data_reads[1]!.value = 0xdb;
      },
    ];
  if (name === "nmi" || name === "irq")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        );
        if (s?.status !== "decoded") throw new Error("Missing RTI");
        s.instruction.context_after.m = false;
      },
    ];
  return [];
};
it("qualifies memory width before reads/writes and retains RAM handler, child and RTI return ownership", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-memory-width-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesMemoryWidth(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 512)
          for (const edit of edits(
            basename(String(input.path), ".smc").replace(
              "literal-memory-width-",
              "",
            ),
          )) {
            const report = structuredClone(e.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        return e;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 12,
      programs: 8,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(13);
  } finally {
    await service.close();
  }
}, 60_000);
