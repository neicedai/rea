import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStatusMask } from "../../../scripts/verify-package-snes-status-mask.mjs";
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
    (s) => s.status === "mode-condition" && s.cause === "status-mask",
  );
  if (s?.status !== "mode-condition") throw new Error("Missing REP checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, address = 0x7e0b02, e = false) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.address === address && s.context.e === e,
  );
  if (s?.status !== "decoded") throw new Error("Missing qualified operation");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "pair")
    return [
      (g) => {
        checkpoint(g).flag = "m";
      },
      (g) => {
        checkpoint(g).cause = "stack-mode";
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).source_bytes.push(
          structuredClone(checkpoint(g).source_bytes[0]!),
        );
      },
      (g) => {
        checkpoint(g).source_bytes[1]!.value = 9;
      },
      (g) => {
        checkpoint(g).facts_after.decimal_mode = false;
      },
      (g) => {
        checkpoint(g).facts_after.interrupt_disable = true;
      },
      (g) => {
        checkpoint(g).facts_after.sp_value = 0x1f0;
      },
      (g) => {
        checkpoint(g).facts_after.frame_index = null;
      },
      (g) => {
        const s = op(g);
        s.context.e = null;
        s.instruction.context_before.e = null;
      },
      (g) => {
        op(g).instruction.context_after.m = true;
      },
      (g) => {
        op(g, 0x7e0b02, true).instruction.context_after.x = false;
      },
      (g) => {
        op(g, 0x7e0b04).facts_after.sp_value = 0x1ec;
      },
      (g) => {
        op(g, 0x7e0b05).facts_after.a_high = 1;
      },
      (g) => {
        const b = op(g, 0x7e0800).instruction.source_bytes[0]!;
        if (!("source" in b) || b.source !== "ram")
          throw new Error("Missing RAM opcode");
        b.write_index = 0;
      },
      (g) => {
        g.edges.find(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === 0,
        )!.frame_index = null;
      },
    ];
  if (name === "all-flags")
    return [
      (g) => {
        op(g).facts_after.decimal_mode = true;
      },
      (g) => {
        op(g).facts_after.interrupt_disable = true;
      },
      (g) => {
        op(g).instruction.context_after.c = true;
      },
      (g) => {
        op(g).facts_after.condition_flags.negative = true;
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        op(g, 0x7e0c0d).instruction.context_after.m = true;
      },
      (g) => {
        op(g, 0x7e0c0d).instruction.context_after.x = true;
      },
      (g) => {
        op(g, 0x7e0c0d).facts_after.decimal_mode = false;
      },
      (g) => {
        const s = op(g, 0x7e0c0d);
        g.edges.find(
          (e) => e.from_state === s.index && e.kind === "return",
        )!.frame_index = 0;
      },
    ];
  return [];
};

it("preserves REP E/M/X correlations, real RAM writers and child/RTI/original-call ownership", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-status-mask-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesStatusMask(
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
              "literal-status-mask-",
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
      workflows: 27,
      programs: 21,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(rejected).toBe(24);
  } finally {
    await service.close();
  }
}, 60_000);
