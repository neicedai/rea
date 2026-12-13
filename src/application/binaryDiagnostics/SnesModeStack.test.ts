import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesModeStack } from "../../../scripts/verify-package-snes-mode-stack.mjs";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

type Mutation = (g: SnesCodeDiscovery) => void;
const instruction = (g: SnesCodeDiscovery, mnemonic: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error("Missing literal instruction");
  return s;
};
const reviveIncompatibleExchange: Mutation = (g) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "XCE" &&
      s.facts_after.stack_height < s.facts.stack_height,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing incompatible mode transition");
  Object.assign(s.facts_after, {
    stack_index: s.facts.stack_index,
    stack_height: s.facts.stack_height,
    frame_index: s.facts.frame_index,
  });
};
const edits = (name: string): readonly Mutation[] => {
  if (name === "native-emulation")
    return [
      (g) => {
        instruction(g, "XCE").facts_after.frame_index = null;
      },
      (g) => {
        instruction(g, "XCE").facts_after.stack_height = 0;
      },
      (g) => {
        instruction(g, "XCE").facts_after.sp_value = 0x1e0;
      },
      (g) => {
        instruction(g, "XCE").facts_after.sp_domain!.offset ^= 1;
      },
      (g) => {
        g.call_frames[0]!.model = "opaque-emulation";
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x1ef;
      },
    ];
  if (name === "common-calls")
    return [
      (g) => {
        g.call_frames[0]!.model = "opaque-emulation";
      },
      (g) => {
        g.call_frames.find((f) => f.parent_frame !== null)!.parent_frame = null;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 0,
        )!.frame_index = null;
      },
      (g) => {
        g.stack_bytes.find((b) => b.role === "status")!.status_context!.e =
          true;
      },
    ];
  if (name === "partial-interrupt")
    return [
      (g) => {
        instruction(g, "XCE").facts_after.stack_height = 2;
      },
      (g) => {
        instruction(g, "XCE").facts_after.frame_index = 0;
      },
      (g) => {
        g.call_frames[1]!.parent_frame = 0;
      },
      (g) => {
        instruction(g, "PLP").facts_after.decimal_mode = false;
      },
    ];
  if (name === "lost-mode-correlation") return [reviveIncompatibleExchange];
  if (name === "projected-status")
    return [
      (g) => {
        instruction(g, "PLP").facts_after.decimal_mode = false;
      },
    ];
  if (name === "rti-emulation-mismatch")
    return [
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = 0;
      },
    ];
  if (name === "rti-native-mismatch")
    return [
      (g) => {
        g.edges.find((e) => e.kind === "return")!.target_address =
          g.call_frames[0]!.return_address;
      },
    ];
  if (name === "dma-alias" || name === "hdma-alias")
    return [
      (g) => {
        const s = g.states.find((s) =>
          name === "dma-alias"
            ? s.status === "dma-transfer"
            : s.status === "hdma-step" && s.hdma_step.kind === "transfer",
        );
        if (s === undefined || !("facts_after" in s))
          throw new Error("Missing alias transfer");
        Object.assign(s.facts_after, {
          frame_index: s.facts.frame_index,
          stack_index: s.facts.stack_index,
          stack_height: s.facts.stack_height,
        });
      },
    ];
  if (name === "physical-wrap")
    return [
      (g) => {
        instruction(g, "XCE").facts_after.sp_value = 0xff;
      },
    ];
  if (name === "common-nmi")
    return [
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.target_address === 0x7e0900,
        )!.frame_index = 0;
      },
    ];
  if (name === "independent-pivot")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "TCS" &&
            s.address >= 0x7e0900 &&
            s.address < 0x7e0a00,
        );
        if (s?.status !== "decoded")
          throw new Error("Missing independent pivot");
        Object.assign(s.facts_after, {
          stack_index: s.facts.stack_index,
          stack_height: s.facts.stack_height,
          frame_index: s.facts.frame_index,
        });
      },
    ];
  if (name === "common-bank-alias")
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808207,
        );
        if (s?.status !== "decoded") throw new Error("Missing bank alias");
        s.facts_after.stack_height = 3;
      },
    ];
  return [];
};

it("preserves compatible opaque E-mode stack bytes and RAM returns through native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-mode-stack-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesModeStack(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing literal path");
          const name = basename(input.path, ".smc").replace(
            "literal-mode-stack-",
            "",
          );
          for (const edit of edits(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name}: mutation ${rejected + 1}`).toBe(
              false,
            );
            if (!parsed.success)
              expect(
                parsed.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    expect(rejected).toBe(24);
  } finally {
    await service.close();
  }
});
