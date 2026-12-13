import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStackPivot } from "../../../scripts/verify-package-snes-stack-pivot.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const at = (g: SnesCodeDiscovery, address: number) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (s?.status !== "decoded") throw new Error("Missing literal instruction");
  return s;
};
const pivot = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ((s.address >= 0x7f0e00 && s.address < 0x7f0f00) ||
        (s.address >= 0xe00 && s.address < 0xf00)) &&
      ["TCS", "TXS"].includes(s.instruction.mnemonic) &&
      s.facts_after.sp_value === null,
  );
  if (s?.status !== "decoded") throw new Error("Missing pointer replacement");
  return s;
};
const rti = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing RTI");
  return s;
};
const alias = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "STA" &&
      s.address >= 0x7f0e00 &&
      s.address < 0x7f0f00,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing saved status overwrite");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "native-located-tcs": [
    (g) => {
      pivot(g).facts_after.stack_anchor = null;
    },
    (g) => {
      pivot(g).facts_after.stack_anchor!.sp_value--;
    },
    (g) => {
      pivot(g).facts_after.stack_anchor!.e = true;
    },
    (g) => {
      pivot(g).facts_after.stack_anchor!.origin_state--;
    },
    (g) => {
      pivot(g).facts_after.stack_anchor!.stack_height = 5;
    },
    (g) => {
      pivot(g).facts_after.frame_index = null;
    },
    (g) => {
      Object.assign(pivot(g).facts_after, {
        stack_height: 0,
        stack_index: null,
        frame_index: null,
        stack_anchor: null,
      });
    },
    (g) => {
      g.call_frames[2]!.parent_frame = null;
    },
  ],
  "native-located-gap": [
    (g) => {
      delete pivot(g).facts_after.stack_anchor!.head_gap;
    },
    (g) => {
      pivot(g).facts_after.stack_anchor!.head_gap = 7;
    },
  ],
  "native-located-relative": [
    (g) => {
      at(g, 0x7f0f02).data_reads[0]!.value = 0x60;
    },
    (g) => {
      const b = at(g, 0x7f0f02).data_reads[0]!;
      if (b.source !== "stack-relative")
        throw new Error("Missing relative read");
      b.displacement = 2;
    },
    (g) => {
      const b = at(g, 0x7f0f02).data_reads[0]!;
      if (b.source !== "stack-relative")
        throw new Error("Missing relative read");
      b.stack_index = 5;
    },
    (g) => {
      g.call_frames[3]!.parent_frame = null;
    },
    (g) => {
      g.call_frames[3]!.caller_stack_height = 6;
    },
    (g) => {
      const b = at(g, 0x7f1000).instruction.source_bytes[0]!;
      if (!("source" in b) || b.source !== "ram")
        throw new Error("Missing RAM opcode");
      b.write_index = 0;
    },
  ],
  "physical-status-alias": [
    (g) => {
      Object.assign(alias(g).facts_after, {
        frame_index: 1,
        stack_height: 6,
        stack_index: 5,
      });
    },
  ],
  "located-status-alias": [
    (g) => {
      Object.assign(alias(g).facts_after, {
        frame_index: 1,
        stack_height: 6,
        stack_index: 5,
        stack_anchor: structuredClone(pivot(g).facts_after.stack_anchor),
      });
    },
  ],
  "physical-unreturned": [
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.from_state === rti(g).index,
      )!.frame_index = 1;
    },
  ],
  "emulation-located-txs": [
    (g) => {
      pivot(g).facts_after.stack_anchor!.e = false;
    },
    (g) => {
      rti(g).facts_after.decimal_mode = false;
    },
  ],
  "native-unlocated": [
    (g) => {
      Object.assign(pivot(g).facts_after, {
        frame_index: 1,
        stack_height: 6,
        stack_index: 5,
        stack_anchor: {
          sp_value: 0x1fea,
          e: false,
          stack_index: 5,
          stack_height: 6,
          origin_state: pivot(g).index,
        },
      });
    },
    (g) => {
      g.call_frames[2]!.parent_frame = 1;
    },
  ],
  "large-located": [
    (g) => {
      pivot(g).facts_after.stack_height = 256;
      pivot(g).facts_after.frame_index = null;
    },
    (g) => {
      pivot(g).facts_after.stack_anchor!.stack_height = 256;
    },
  ],
  "existing-anchor": [
    (g) => {
      pivot(g).facts_after.stack_anchor!.origin_state = pivot(g).index;
    },
  ],
};

it("keeps source-owned saves across TCS/TXS replacement and correlated RAM child stacks without inventing old positions or returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-pivot-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesStackPivot(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const name = basename(String(input.path), ".smc").replace(
          "literal-stack-pivot-",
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
      },
      workspace,
    );
    expect(verified).toEqual({
      ok: true,
      programs: 23,
      workflows: 43,
      cutoff_workflows: 20,
      original_unchanged: true,
    });
    expect(rejected).toBe(26);
  } finally {
    await service.close();
  }
}, 90_000);
