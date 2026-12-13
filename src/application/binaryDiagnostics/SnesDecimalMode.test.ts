import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesDecimalMode } from "../../../scripts/verify-package-snes-decimal-mode.mjs";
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
    (s) => s.status === "mode-condition" && s.cause === "decimal-mode",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing decimal checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, decimal: boolean) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address &&
      s.facts.decimal_mode === decimal,
  );
  if (s?.status !== "decoded") throw new Error("Missing qualified arithmetic");
  return s;
};
const rti = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing RTI");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "adc-binary")
    return [
      (g) => {
        checkpoint(g).flag = "e";
      },
      (g) => {
        checkpoint(g).cause = "operand-width";
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0xc9;
      },
      (g) => {
        checkpoint(g).source_bytes[1]!.value = 2;
      },
      (g) => {
        checkpoint(g).facts_after.decimal_mode = false;
      },
      (g) => {
        checkpoint(g).facts_after.ram_version = null;
      },
      (g) => {
        op(g, false).facts.decimal_mode = null;
      },
      (g) => {
        op(g, false).facts_after.a_low = 0x10;
      },
      (g) => {
        g.edges.find((e) => e.from_state === checkpoint(g).index)!.kind =
          "mode-decimal";
      },
    ];
  if (name === "port")
    return [
      (g) => {
        op(g, false).facts_after.wram_address_low = 2;
      },
      (g) => {
        op(g, false).data_reads[0]!.value = 2;
      },
    ];
  if (name === "pointer")
    return [
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e060a,
        )!.target_address = 0x7e060b;
      },
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e060a,
        )!.source_bytes[0]!.value = 0x10;
      },
    ];
  if (name === "nmi-native-binary")
    return [
      (g) => {
        rti(g).facts_after.decimal_mode = false;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        );
        if (s?.status !== "decoded") throw new Error("Missing resumed caller");
        s.facts.frame_index = 1;
      },
    ];
  if (name === "irq-emulation-decimal")
    return [
      (g) => {
        rti(g).facts_after.decimal_mode = true;
      },
      (g) => {
        const f = rti(g).facts.frame_index;
        g.stack_bytes.find(
          (b) => b.frame_index === f && b.role === "interrupt-status",
        )!.status_decimal_mode = true;
      },
    ];
  if (name === "jsr")
    return [
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e0700,
        )!.target_address = 0x7e0800;
      },
    ];
  return [];
};

it("keeps binary/decimal arithmetic paths through RAM calls, pointers and native/emulation RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-decimal-mode-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesDecimalMode(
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
              "literal-decimal-mode-",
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
      workflows: 42,
      programs: 38,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(19);
  } finally {
    await service.close();
  }
}, 60_000);
