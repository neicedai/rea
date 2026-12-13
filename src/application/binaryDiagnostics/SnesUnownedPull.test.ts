import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesUnownedPull } from "../../../scripts/verify-package-snes-unowned-pull.mjs";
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
const returned = (g: SnesCodeDiscovery, last = false) => {
  const edges = g.edges.filter((e) => e.kind === "return"),
    e = last ? edges.at(-1) : edges[0];
  if (!e) throw new Error("Missing return");
  return e;
};
const edits = (name: string): readonly Edit[] => {
  if (name === "rts")
    return [
      (g) => {
        Object.assign(operation(g, "RTS").facts_after, {
          stack_index: null,
          stack_height: 0,
          frame_index: null,
        });
      },
      (g) => {
        returned(g).frame_index = 0;
      },
      (g) => {
        returned(g).stack_reads = [
          ...g.call_frames[0]!.stack_indices,
        ].reverse();
      },
      (g) => {
        operation(g, "RTS").facts_after.sp_value = 0;
      },
      (g) => {
        operation(g, "RTS").data_reads[0]!.value! ^= 1;
      },
    ];
  if (name === "opaque")
    return [
      (g) => {
        operation(g, "RTS").facts_after.stack_anchor = null;
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 1;
      },
      (g) => {
        operation(g, "RTS").facts_after.stack_anchor!.origin_state = 0;
      },
    ];
  if (name === "emulation")
    return [
      (g) => {
        operation(g, "PLD").facts_after.frame_index = null;
      },
      (g) => {
        operation(g, "PLD").facts_after.stack_anchor!.sp_value = 0x101;
      },
      (g) => {
        operation(g, "PLD").facts_after.stack_anchor!.head_gap = 1;
      },
      (g) => {
        Object.assign(operation(g, "TXS").facts_after, {
          stack_index: null,
          stack_height: 0,
          frame_index: null,
          stack_anchor: null,
        });
      },
    ];
  if (name === "plp")
    return [
      (g) => {
        operation(g, "PLP").instruction.context_after.m = true;
      },
      (g) => {
        operation(g, "PLP").facts_after.interrupt_disable = false;
      },
      (g) => {
        operation(g, "PLP").facts_after.decimal_mode = true;
      },
    ];
  if (name === "copy-slot")
    return [
      (g) => {
        const s = operation(g, "PLA");
        s.facts_after.stack_pointer_copies = {
          ...s.facts_after.stack_pointer_copies!,
          a: { width: 8, offset: 0, origin_state: s.index },
        };
      },
      (g) => {
        const s = operation(g, "PLA");
        s.facts_after.stack_pointer_copies = {
          ...s.facts_after.stack_pointer_copies!,
          a_high: { width: 16, offset: 0, origin_state: s.index },
        };
      },
      (g) => {
        operation(g, "PLA").facts_after.a_high = 0;
      },
    ];
  if (name === "partial-pop")
    return [
      (g) => {
        operation(g, "PLD").facts_after.frame_index = 0;
      },
      (g) => {
        returned(g, true).frame_index = 0;
      },
      (g) => {
        returned(g, true).stack_reads = [
          ...g.call_frames[0]!.stack_indices,
        ].reverse();
      },
    ];
  if (name === "raw-rti")
    return [
      (g) => {
        returned(g).frame_index = 0;
      },
      (g) => {
        Object.assign(operation(g, "RTI").facts_after, {
          stack_height: 0,
          stack_index: null,
        });
      },
      (g) => {
        operation(g, "RTI").facts_after.interrupt_disable = false;
      },
    ];
  if (name === "unknown-target")
    return [
      (g) => {
        operation(g, "RTL").facts_after.frame_index = null;
      },
      (g) => {
        returned(g).frame_index = 0;
      },
    ];
  if (name === "same" || name === "opaque-same")
    return [
      (g) => {
        returned(g, true).frame_index = 0;
      },
    ];
  return [];
};
it("retains untouched callers across actual unowned pulls, consumes only owned slots and rejects borrowed copies or frames", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-unowned-pull-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesUnownedPull(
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
            "literal-unowned-pull-",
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
    programs: 16,
    workflows: 22,
    cutoff_workflows: 6,
    original_unchanged: true,
  });
  expect(rejected).toBe(28);
}, 60_000);
