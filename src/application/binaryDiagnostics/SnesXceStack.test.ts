import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesXceStack } from "../../../scripts/verify-package-snes-xce-stack.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const xce = (g: SnesCodeDiscovery, last = false) => {
  const list = g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
  );
  const s = last ? list.at(-1) : list[0];
  if (s?.status !== "decoded") throw new Error("Missing XCE");
  return s;
};
const opcode = (g: SnesCodeDiscovery, name: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === name,
  );
  if (s?.status !== "decoded") throw new Error(`Missing ${name}`);
  return s;
};
const alias = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "STA" &&
      s.address >= 0x7f0c00 &&
      s.address < 0x7f1000,
  );
  if (s?.status !== "decoded") throw new Error("Missing RAM alias");
  return s;
};
const edits: Record<string, readonly Edit[]> = {
  "partial-native-nmi": [
    (g) => {
      xce(g).facts_after.stack_anchor = null;
    },
    (g) => {
      xce(g).facts_after.stack_anchor!.sp_value--;
    },
    (g) => {
      xce(g).facts_after.stack_anchor!.e = true;
    },
    (g) => {
      xce(g).facts_after.stack_anchor!.origin_state--;
    },
    (g) => {
      xce(g).facts_after.frame_index = null;
    },
    (g) => {
      xce(g).facts_after.stack_height = 0;
      xce(g).facts_after.stack_index = null;
      xce(g).facts_after.frame_index = null;
      xce(g).facts_after.stack_anchor = null;
    },
    (g) => {
      g.call_frames[2]!.parent_frame = null;
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.frame_index === 1,
      )!.frame_index = 0;
    },
  ],
  "partial-native-irq-gap": [
    (g) => {
      delete xce(g).facts_after.stack_anchor!.head_gap;
    },
    (g) => {
      xce(g).facts_after.stack_anchor!.head_gap = 7;
    },
    (g) => {
      xce(g, true).facts_after.stack_anchor = null;
    },
    (g) => {
      opcode(g, "RTI").facts_after.decimal_mode = false;
    },
  ],
  "partial-emulation-nmi": [
    (g) => {
      xce(g).facts_after.stack_height = 4;
      xce(g).facts_after.frame_index = 1;
    },
    (g) => {
      xce(g).facts_after.stack_anchor!.e = false;
    },
    (g) => {
      g.call_frames[2]!.caller_stack_height = 4;
    },
    (g) => {
      opcode(g, "RTI").facts_after.frame_index = null;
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
  "partial-status-alias": [
    (g) => {
      Object.assign(alias(g).facts_after, {
        frame_index: 1,
        stack_height: 6,
        stack_index: 5,
        stack_anchor: structuredClone(xce(g).facts_after.stack_anchor),
      });
    },
  ],
  unreturned: [
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.from_state === opcode(g, "RTI").index,
      )!.frame_index = 1;
    },
  ],
  unlocated: [
    (g) => {
      Object.assign(xce(g).facts_after, {
        frame_index: 1,
        stack_height: 6,
        stack_index: 5,
        stack_anchor: {
          sp_value: 0x1fea,
          e: false,
          stack_index: 5,
          stack_height: 6,
          origin_state: xce(g).index,
        },
      });
    },
  ],
  "large-partial": [
    (g) => {
      xce(g).facts_after.stack_height = 256;
      xce(g).facts_after.frame_index = null;
    },
    (g) => {
      xce(g).facts_after.stack_anchor!.stack_height = 256;
    },
  ],
};

it("preserves fixed saved coordinates across XCE without inventing unknown positions, stale status or return credit", async () => {
  const workspace = await createTestTempDirectory("rea-snes-xce-stack-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const result = await verifyPackageSnesXceStack(async (command, input) => {
    expect(command).toBe("discover-snes-code");
    const result = await service.discover(input);
    if (!result.ok) throw result.error;
    const e = toolContract("discover_snes_code").outputSchema.parse(
      result.value,
    );
    const name = basename(String(input.path), ".smc").replace(
      "literal-xce-stack-",
      "",
    );
    if (!name.includes("-cut-"))
      for (const [index, edit] of (edits[name] ?? []).entries()) {
        const report = structuredClone(e.normalized_result);
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        edit(report.discovery);
        const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
        expect(parsed.success, `${name} edit ${index}`).toBe(false);
        if (!parsed.success)
          expect(
            parsed.error.issues.every((i) => i.code === "custom"),
            JSON.stringify(parsed.error.issues),
          ).toBe(true);
        rejected++;
      }
    return e;
  }, workspace);
  expect(result).toEqual({
    ok: true,
    programs: 15,
    workflows: 37,
    cutoff_workflows: 22,
    original_unchanged: true,
  });
  expect(rejected).toBe(22);
}, 90_000);
