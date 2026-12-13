import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesIndexWidth } from "../../../scripts/verify-package-snes-index-width.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const checkpoint = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.cause === "index-width",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing index checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, narrow: boolean) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address &&
      s.context.x === narrow,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing qualified indexed instruction");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "long-x")
    return [
      (g) => {
        checkpoint(g).flag = "m";
      },
      (g) => {
        checkpoint(g).cause = "instruction-width";
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0xaf;
      },
      (g) => {
        checkpoint(g).source_bytes.push(
          structuredClone(op(g, true).instruction.source_bytes[1]!),
        );
      },
      (g) => {
        checkpoint(g).facts_after.x_value = 0;
      },
      (g) => {
        const s = op(g, false);
        s.context.x = null;
        s.instruction.context_before.x = null;
      },
      (g) => {
        op(g, false).data_reads = structuredClone(op(g, true).data_reads);
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.cpu_address++;
      },
    ];
  if (name === "jsr")
    return [
      (g) => {
        g.indirect_pointers.find(
          (q) => q.target_address === 0x7e0700,
        )!.target_address = 0x7e0701;
      },
      (g) => {
        g.indirect_pointers
          .find((q) => q.target_address === 0x7e0700)!
          .source_bytes.reverse();
      },
    ];
  if (name === "late-alias")
    return [
      (g) => {
        g.indirect_pointers.find(
          (q) => q.target_address === 0x7e02fc,
        )!.target_address = 0x7e0700;
      },
      (g) => {
        g.indirect_pointers.find(
          (q) => q.target_address === 0x7e02fc,
        )!.source_bytes[1]!.value = 0;
      },
      (g) => {
        checkpoint(g).facts_after.sp_value = 0x0b00;
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        );
        if (s?.status !== "decoded") throw new Error("Missing RTI");
        s.instruction.context_after.x = true;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        );
        if (s?.status !== "decoded") throw new Error("Missing resumed caller");
        s.facts.frame_index = 1;
      },
    ];
  if (name === "port")
    return [
      (g) => {
        op(g, true).facts_after.wram_address_low = 2;
      },
      (g) => {
        op(g, true).data_reads[0]!.value = 0x60;
      },
    ];
  if (name === "bounded-store")
    return [
      (g) => {
        const invalidation = op(g, true).ram_invalidations[0]!;
        if (!("end" in invalidation))
          throw new Error("Missing bounded invalidation");
        invalidation.end = 0x701;
      },
    ];
  return [];
};

it("qualifies unknown address indices before reads, call pushes and RAM NMI/IRQ return effects", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-index-width-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesIndexWidth(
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
              "literal-index-width-",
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
      workflows: 30,
      programs: 26,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(19);
  } finally {
    await service.close();
  }
}, 60_000);
