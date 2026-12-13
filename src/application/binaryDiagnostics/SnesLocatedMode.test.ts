import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesLocatedMode } from "../../../scripts/verify-package-snes-located-mode.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const operation = (g: SnesCodeDiscovery, mnemonic: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error("Missing literal operation");
  return s;
};
const returned = (g: SnesCodeDiscovery, frame: number | null) => {
  const e = g.edges.find((e) => e.kind === "return" && e.frame_index === frame);
  if (!e) throw new Error("Missing return");
  return e;
};
const edits = (name: string): readonly Edit[] => {
  if (name === "native-emulation")
    return [
      (g) => {
        Object.assign(operation(g, "XCE").facts_after, {
          stack_index: null,
          stack_height: 0,
          frame_index: null,
        });
      },
      (g) => {
        operation(g, "XCE").facts_after.frame_index = null;
      },
      (g) => {
        operation(g, "XCE").facts_after.sp_value = 0x1f5;
      },
      (g) => {
        operation(g, "XCE").instruction.context_after.e = false;
      },
      (g) => {
        g.call_frames[0]!.model = "physical-wram";
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x1f9;
      },
    ];
  if (name === "mixed-nmi")
    return [
      (g) => {
        operation(g, "XCE").facts_after.stack_height = 4;
      },
      (g) => {
        g.call_frames[2]!.caller_stack_height = 4;
      },
      (g) => {
        operation(g, "RTI").facts_after.frame_index = null;
      },
      (g) => {
        returned(g, 0).frame_index = null;
      },
      (g) => {
        g.call_frames[1]!.parent_frame = null;
      },
    ];
  if (name === "native-nmi")
    return [
      (g) => {
        returned(g, 0).frame_index = null;
      },
      (g) => {
        operation(g, "RTI").facts_after.decimal_mode = false;
      },
      (g) => {
        operation(g, "RTI").facts_after.interrupt_disable = true;
      },
      (g) => {
        returned(g, 0).target_address!++;
      },
    ];
  if (name === "straddle" || name === "ring")
    return [
      (g) => {
        operation(g, "XCE").facts_after.stack_anchor = null;
      },
      (g) => {
        returned(g, null).frame_index = 0;
      },
    ];
  if (name === "anchored")
    return [
      (g) => {
        operation(g, "XCE").facts_after.stack_anchor = null;
      },
      (g) => {
        operation(g, "XCE").facts_after.stack_anchor!.sp_value = 1;
      },
      (g) => {
        operation(g, "XCE").facts_after.stack_height = 505;
      },
      (g) => {
        returned(g, 0).frame_index = null;
      },
    ];
  if (name === "anchored-same")
    return [
      (g) => {
        Object.assign(operation(g, "XCE").facts_after, {
          stack_index: g.call_frames[0]!.stack_indices.at(-1),
          stack_height: 2,
          frame_index: 0,
        });
      },
      (g) => {
        returned(g, null).frame_index = 0;
      },
    ];
  return [];
};

it("preserves source-owned opaque bytes after exact SP qualification across XCE, RAM children and NMI/IRQ RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-located-mode-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesLocatedMode(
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
            "literal-located-mode-",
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
  expect(verified).toEqual({
    ok: true,
    programs: 13,
    workflows: 19,
    cutoff_workflows: 6,
    original_unchanged: true,
  });
  expect(rejected).toBe(25);
}, 60_000);
