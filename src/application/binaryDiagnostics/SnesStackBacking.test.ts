import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStackBacking } from "../../../scripts/verify-package-snes-stack-backing.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const restored = (g: SnesCodeDiscovery) => {
  const s = g.states.findLast(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "TCS",
  );
  if (s?.status !== "decoded") throw new Error("Missing restoring TCS");
  return s;
};
const unqualified = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      "other_writes" in s &&
      s.facts.frame_index === 0 &&
      s.other_writes.some((w) => w.admission === "rom-ignored"),
  );
  if (s === undefined || !("facts_after" in s))
    throw new Error("Missing unqualified save");
  return s;
};
const returned = (g: SnesCodeDiscovery, frame: number | null) => {
  const edge = g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.admission === "followed" &&
      e.frame_index === frame,
  );
  if (!edge) throw new Error("Missing return");
  return edge;
};
const edits = (name: string): readonly Edit[] => {
  if (name === "compact" || name === "word-save")
    return [
      (g) => {
        unqualified(g).facts_after.stack_height = 0;
        unqualified(g).facts_after.stack_index = null;
        unqualified(g).facts_after.frame_index = null;
      },
      (g) => {
        restored(g).facts_after.frame_index = null;
      },
      (g) => {
        returned(g, 0).frame_index = null;
      },
    ];
  if (name === "filled-nmi")
    return [
      (g) => {
        g.call_frames[1]!.parent_frame = null;
      },
      (g) => {
        g.call_frames[1]!.caller_stack_height = 511;
      },
      (g) => {
        restored(g).facts_after.stack_height = 511;
      },
      (g) => {
        unqualified(g).facts_after.interrupt_disable = false;
      },
    ];
  if (name === "opaque")
    return [
      (g) => {
        unqualified(g).facts_after.stack_anchor = null;
      },
      (g) => {
        unqualified(g).facts_after.stack_anchor!.sp_value = 1;
      },
      (g) => {
        unqualified(g).facts_after.stack_anchor!.e = true;
      },
      (g) => {
        unqualified(g).facts_after.stack_anchor!.stack_index = 0;
      },
      (g) => {
        unqualified(g).facts_after.stack_anchor!.stack_height = 1;
      },
      (g) => {
        unqualified(g).facts_after.stack_anchor!.origin_state =
          g.states.length - 1;
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 1;
      },
      (g) => {
        g.call_frames[0]!.model = "physical-wram";
      },
    ];
  if (name === "opaque-same" || name === "same")
    return [
      (g) => {
        restored(g).facts_after.frame_index = 0;
      },
      (g) => {
        const edge = g.edges.find((e) => e.kind === "return");
        if (!edge) throw new Error("Missing constructed/unresolved return");
        edge.frame_index = 0;
      },
    ];
  if (name === "rti-irq")
    return [
      (g) => {
        returned(g, 0).target_address!++;
      },
      (g) => {
        const s = g.states[returned(g, 0).from_state];
        if (s?.status !== "decoded") throw new Error("Missing RTI");
        s.facts_after.interrupt_disable = true;
      },
      (g) => {
        const s = g.states[returned(g, 0).from_state];
        if (s?.status !== "decoded") throw new Error("Missing RTI");
        s.facts_after.decimal_mode = false;
      },
    ];
  return [];
};

it("preserves intact callers across ignored saves and authenticates opaque anchors, RAM calls and interrupt RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-backing-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesStackBacking(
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
            "literal-stack-backing-",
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
    workflows: 23,
    programs: 17,
    cutoff_workflows: 6,
    original_unchanged: true,
  });
  expect(rejected).toBe(25);
}, 60_000);
