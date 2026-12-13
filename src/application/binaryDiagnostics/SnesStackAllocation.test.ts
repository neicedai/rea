import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStackAllocation } from "../../../scripts/verify-package-snes-stack-allocation.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const ram = (g: SnesCodeDiscovery, mnemonic: string, last = false) => {
  const matches = g.states.filter(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x7f0c00 &&
      s.address < 0x7f0d00 &&
      s.instruction.mnemonic === mnemonic,
  );
  const state = last ? matches.at(-1) : matches[0];
  if (state?.status !== "decoded") throw new Error(`Missing RAM ${mnemonic}`);
  return state;
};
const relativeLoad = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "LDA" &&
      s.instruction.addressing_mode === "stack-relative",
  );
  if (state?.status !== "decoded") throw new Error("Missing relative load");
  expect(
    state.data_reads.length,
    JSON.stringify({ effects: state.effects, facts: state.facts }),
  ).toBe(2);
  return state;
};
const edits: Record<string, readonly Edit[]> = {
  "partial-nmi": [
    (g) => {
      delete ram(g, "TCS").facts_after.stack_gap;
    },
    (g) => {
      ram(g, "TCS").facts_after.stack_gap = 7;
    },
    (g) => {
      ram(g, "TCS").facts_after.stack_height--;
    },
    (g) => {
      ram(g, "TCS").facts_after.frame_index = null;
    },
    (g) => {
      ram(g, "TCS", true).facts_after.stack_gap = 8;
    },
    (g) => {
      ram(g, "RTI").instruction.context_after.m = false;
    },
    (g) => {
      ram(g, "RTI").facts_after.decimal_mode = false;
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.frame_index === 1,
      )!.frame_index = 0;
    },
  ],
  "partial-child": [
    (g) => {
      delete g.stack_bytes[6]!.parent_gap;
    },
    (g) => {
      g.stack_bytes[6]!.parent_gap = 7;
    },
    (g) => {
      g.stack_bytes[7]!.parent_gap = 8;
    },
    (g) => {
      g.call_frames[2]!.parent_frame = null;
    },
    (g) => {
      g.call_frames[2]!.caller_stack_height = 0;
    },
  ],
  "partial-locals": [
    (g) => {
      const v = ram(g, "STA").ram_invalidations[0]!;
      delete v.stack_relative_displacement;
    },
    (g) => {
      ram(g, "STA").ram_invalidations[0]!.stack_relative_displacement = 9;
    },
    (g) => {
      relativeLoad(g).data_reads[0]!.value = 0;
    },
    (g) => {
      const b = relativeLoad(g).data_reads[0]!;
      if (b.source !== "stack-relative")
        throw new Error("Missing relative source");
      b.displacement--;
    },
  ],
  "same-value-status": [
    (g) => {
      Object.assign(ram(g, "STA").facts_after, {
        stack_index: 5,
        stack_height: 6,
        frame_index: 1,
        stack_gap: 8,
      });
    },
    (g) => {
      ram(g, "STA").ram_invalidations[0]!.stack_relative_displacement = 1;
    },
  ],
  unreleased: [
    (g) => {
      g.edges.find((e) => e.kind === "return")!.frame_index = 1;
    },
    (g) => {
      ram(g, "RTI").facts_after.stack_gap = 8;
    },
  ],
  "native-underflow": [
    (g) => {
      Object.assign(ram(g, "TCS").facts_after, {
        stack_index: 5,
        stack_height: 6,
        frame_index: 1,
        stack_gap: 8,
      });
    },
  ],
};

it("keeps sparse stack ownership across RAM interrupts and rejects forged holes, aliases and original returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-allocation-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const result = await verifyPackageSnesStackAllocation(
    async (command, input) => {
      expect(command).toBe("discover-snes-code");
      const result = await service.discover(input);
      if (!result.ok) throw result.error;
      const e = toolContract("discover_snes_code").outputSchema.parse(
        result.value,
      );
      const name = basename(String(input.path), ".smc").replace(
        "literal-stack-allocation-",
        "",
      );
      if (input.max_work_items === 512)
        for (const [editIndex, edit] of (edits[name] ?? []).entries()) {
          const changed = structuredClone(e.normalized_result);
          if (changed.discovery.status !== "derived")
            throw new Error("Missing graph");
          edit(changed.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(changed);
          expect(parsed.success, `${name} edit ${editIndex}`).toBe(false);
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
  expect(result).toEqual({
    ok: true,
    programs: 20,
    workflows: 48,
    cutoff_workflows: 28,
    original_unchanged: true,
  });
  expect(rejected).toBe(22);
}, 60_000);
