import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStatusPointerMode } from "../../../scripts/verify-package-snes-status-pointer-mode.mjs";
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
    (s) => s.status === "mode-condition" && s.cause === "stack-mode",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing stack mode checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, e = false, offset = 0) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address + offset &&
      s.context.e === e,
  );
  if (s?.status !== "decoded") throw new Error("Missing qualified operation");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "txs")
    return [
      (g) => {
        checkpoint(g).cause = "xce";
      },
      (g) => {
        checkpoint(g).flag = "c";
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0x1b;
      },
      (g) => {
        checkpoint(g).source_bytes.push(
          structuredClone(checkpoint(g).source_bytes[0]!),
        );
      },
      (g) => {
        checkpoint(g).facts_after.sp_value = 0xed;
      },
      (g) => {
        checkpoint(g).facts_after.frame_index = null;
      },
      (g) => {
        checkpoint(g).context.e = false;
      },
      (g) => {
        const s = op(g);
        s.context.e = null;
        s.instruction.context_before.e = null;
      },
      (g) => {
        op(g).facts_after.sp_value = 0x1ed;
      },
      (g) => {
        op(g).facts_after.frame_index = null;
      },
      (g) => {
        op(g, true).facts_after.frame_index = null;
      },
    ];
  if (name === "byte-copy")
    return [
      (g) => {
        checkpoint(g).facts.stack_pointer_copies!.x!.width = 16;
      },
    ];
  if (name === "php-pair")
    return [
      (g) => {
        g.stack_bytes.find((b) => b.role === "status")!.status_context!.e =
          true;
      },
      (g) => {
        g.stack_bytes.find(
          (b) => b.role === "status" && b.status_context!.e,
        )!.status_emulation_break = false;
      },
      (g) => {
        op(g, true, 1).instruction.context_after.e = false;
      },
    ];
  if (name === "plp-zero")
    return [
      (g) => {
        op(g).instruction.context_after.m = true;
      },
      (g) => {
        op(g, true).instruction.context_after.x = false;
      },
      (g) => {
        op(g).data_reads[0]!.value = 0x30;
      },
    ];
  if (name === "port-pull")
    return [
      (g) => {
        op(g, false, 1).facts_after.wram_address_low = 0;
      },
      (g) => {
        op(g, true, 1).facts_after.wram_address_low = 1;
      },
    ];
  if (name === "nmi-txs")
    return [
      (g) => {
        g.call_frames.find(
          (f) => f.kind === "rti" && f.parent_frame === 0,
        )!.parent_frame = null;
      },
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "RTI" &&
            s.context.e,
        );
        if (s?.status !== "decoded") throw new Error("Missing RTI");
        s.facts_after.decimal_mode = false;
      },
    ];
  return [];
};

it("qualifies PHP/PLP and SP replacement modes while retaining RAM and interrupt return ownership", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-status-pointer-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesStatusPointerMode(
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
              "literal-status-pointer-",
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
    expect(rejected).toBe(22);
  } finally {
    await service.close();
  }
}, 60_000);
