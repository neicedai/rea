import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesDirectPage } from "../../../scripts/verify-package-snes-direct-page.mjs";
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
    (s) => s.status === "mode-condition" && s.cause === "direct-page",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing direct-page checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, emulation: boolean) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address &&
      s.context.e === emulation,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing qualified direct-page instruction");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "read-x")
    return [
      (g) => {
        checkpoint(g).flag = "m";
      },
      (g) => {
        checkpoint(g).cause = "operand-width";
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0xad;
      },
      (g) => {
        checkpoint(g).source_bytes[1]!.value = 0xfe;
      },
      (g) => {
        checkpoint(g).facts_after.d_value = 0;
      },
      (g) => {
        checkpoint(g).source_bytes[1]!.cpu_address++;
      },
      (g) => {
        const s = op(g, false);
        s.context.e = null;
        s.instruction.context_before.e = null;
      },
      (g) => {
        op(g, false).data_reads = structuredClone(op(g, true).data_reads);
      },
    ];
  if (name === "indexed-pointer")
    return [
      (g) => {
        op(g, false).data_pointer!.source_bytes.reverse();
      },
      (g) => {
        op(g, false).data_pointer!.source_bytes[1]!.cpu_address = 0x1200;
      },
      (g) => {
        op(g, false).data_pointer!.data_address = 0x800;
      },
    ];
  if (name === "bounded-index")
    return [
      (g) => {
        const r = op(g, true).ram_invalidations[0]!;
        if (!("end" in r)) throw new Error("Missing bounded range");
        r.end--;
      },
    ];
  if (name === "port-read")
    return [
      (g) => {
        op(g, true).facts_after.wram_address_low = 2;
      },
      (g) => {
        op(g, true).data_reads[0]!.value = 0x60;
      },
    ];
  if (name === "nmi-native" || name === "irq-emulation")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        );
        if (s?.status !== "decoded") throw new Error("Missing RTI");
        s.instruction.context_after.e = !s.context.e;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        );
        if (s?.status !== "decoded") throw new Error("Missing resumed caller");
        s.facts.frame_index = 1;
      },
    ];
  return [];
};

it("qualifies E-dependent direct-page reads, writes and pointers before RAM calls, devices and NMI/IRQ returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-direct-page-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesDirectPage(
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
              "literal-direct-page-",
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
      workflows: 31,
      programs: 27,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(19);
  } finally {
    await service.close();
  }
}, 60_000);
