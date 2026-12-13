import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesMultiAnchor } from "../../../scripts/verify-package-snes-multi-anchor.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const composite = (g: SnesCodeDiscovery, depth = 1) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.facts_after.stack_anchor?.older_positions?.length === depth,
  );
  if (s?.status !== "decoded") throw new Error("Missing source extension");
  return s;
};
const returned = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x7f0d00 &&
      s.address < 0x7f0e00 &&
      s.instruction.mnemonic === "RTL",
  );
  if (s?.status !== "decoded") throw new Error("Missing RAM caller return");
  return s;
};
const read = (g: SnesCodeDiscovery, source: "stack" | "stack-relative") => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x7f0e00 &&
      s.data_reads.some((b) => b.source === source),
  );
  if (s?.status !== "decoded") throw new Error("Missing copied stack byte");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "native-opaque": [
    (g) => {
      const s = composite(g);
      s.facts_after.stack_anchor!.created_state = s.index;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.sp_value--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.e = true;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.stack_index--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.stack_height--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.stack_height = 9;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.origin_state--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.opaque_tail_index = 7;
    },
    (g) => {
      delete composite(g).facts_after.stack_anchor!.opaque_tail_index;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.older_positions![0]!.sp_value--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.older_positions![0]!.e = true;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.older_positions![0]!.stack_index--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.older_positions![0]!
        .stack_height--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.older_positions![0]!
        .origin_state--;
    },
    (g) => {
      composite(g).facts_after.stack_anchor!.older_positions![0]!.head_gap = 1;
    },
    (g) => {
      delete composite(g).facts_after.stack_anchor!.older_positions;
    },
    (g) => {
      returned(g).facts_after.stack_anchor = structuredClone(
        composite(g).facts_after.stack_anchor,
      );
    },
    (g) => {
      g.call_frames[3]!.parent_frame = null;
    },
    (g) => {
      g.call_frames[3]!.caller_stack_height = 0;
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.frame_index === 1,
      )!.frame_index = null;
    },
  ],
  "native-triple": [
    (g) => {
      composite(g, 2).facts_after.stack_anchor!.older_positions![0]!.sp_value--;
    },
    (g) => {
      composite(g, 2).facts_after.stack_anchor!.older_positions!.pop();
    },
    (g) => {
      composite(g, 2).facts_after.stack_anchor!.older_positions!.reverse();
    },
    (g) => {
      composite(
        g,
        2,
      ).facts_after.stack_anchor!.older_positions![1]!.opaque_tail_index = 1;
    },
  ],
  "native-gap": [
    (g) => {
      composite(g).facts_after.stack_anchor!.head_gap!--;
    },
  ],
  "native-relative": [
    (g) => {
      const b = read(g, "stack").data_reads[0]!;
      if (b.source !== "stack") throw new Error("Missing addressed read");
      b.stack_index = 8;
    },
    (g) => {
      const b = read(g, "stack-relative").data_reads[0]!;
      if (b.source !== "stack-relative")
        throw new Error("Missing relative read");
      b.displacement = 2;
    },
    (g) => {
      const b = read(g, "stack-relative").data_reads[0]!;
      if (b.source !== "stack-relative")
        throw new Error("Missing relative read");
      b.stack_index = 5;
    },
    (g) => {
      g.call_frames[4]!.parent_frame = 2;
    },
    (g) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.address === 0x7f1000,
      );
      if (s?.status !== "decoded") throw new Error("Missing RAM opcode");
      const b = s.instruction.source_bytes[0]!;
      if (!("source" in b) || b.source !== "ram")
        throw new Error("Missing RAM writer");
      b.write_index = 0;
    },
  ],
  "native-old-alias": [
    (g) => {
      const s = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "STA" &&
          s.address >= 0x7f0d00 &&
          s.address < 0x7f0e00,
      );
      if (s?.status !== "decoded") throw new Error("Missing alias");
      s.facts_after.stack_height = 9;
    },
  ],
  "native-unlocated": [
    (g) => {
      const s = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address >= 0x7f0d00 &&
          s.address < 0x7f0e00 &&
          s.instruction.mnemonic === "TCS",
      );
      if (s?.status !== "decoded") throw new Error("Missing unlocated pivot");
      Object.assign(s.facts_after, {
        stack_index: 8,
        stack_height: 9,
        frame_index: 2,
        stack_anchor: {
          sp_value: 0x10ed,
          e: false,
          stack_index: 8,
          stack_height: 3,
          origin_state: s.index,
          opaque_tail_index: 6,
          older_positions: [s.facts.stack_anchor],
        },
      });
    },
  ],
};

it("preserves separately located interrupt and RAM caller spans across repeated stack pivots", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-multi-anchor-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesMultiAnchor(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const name = basename(String(input.path), ".smc").replace(
          "literal-multi-anchor-",
          "",
        );
        if (!name.includes("-cut-"))
          for (const [i, edit] of (edits[name] ?? []).entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name} edit ${i}`).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 19,
      workflows: 31,
      cutoff_workflows: 12,
      original_unchanged: true,
    });
    expect(rejected).toBe(32);
  } finally {
    await service.close();
  }
}, 90_000);
