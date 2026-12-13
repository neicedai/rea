import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesNativeStack } from "../../../scripts/verify-package-snes-native-stack.mjs";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

type Mutation = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Mutation[] => {
  if (name === "jsl")
    return [
      (g) => {
        g.call_frames[0]!.model = "opaque-emulation";
      },
      (g) => {
        g.call_frames[0]!.model = "physical-wram";
      },
      (g) => {
        g.call_frames[0]!.sp_after = 0x1efd;
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x1f00;
      },
      (g) => {
        g.stack_bytes[0]!.value = 0x81;
      },
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = null;
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        g.call_frames[0]!.stack_indices.pop();
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 0,
        )!.frame_index = 1;
      },
      (g) => {
        const b = g.stack_bytes[g.call_frames[0]!.stack_indices.at(-1)!]!;
        b.status_emulation_break = true;
      },
    ];
  if (name === "bank-alias" || name === "high-alias")
    return [
      (g) => {
        const state = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808202,
        );
        if (state?.status !== "decoded") throw new Error("Missing alias write");
        state.facts_after.stack_height++;
      },
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = 0;
      },
    ];
  if (name === "dma-alias" || name === "hdma-alias")
    return [
      (g) => {
        const state = g.states.find(
          (s) =>
            s.status ===
              (name === "dma-alias" ? "dma-transfer" : "hdma-step") &&
            "facts_after" in s &&
            s.facts_after.frame_index === null,
        );
        if (state === undefined || !("facts_after" in state))
          throw new Error("Missing transfer");
        state.facts_after.frame_index = 0;
      },
    ];
  if (name === "port-bank-alias")
    return [
      (g) => {
        const state = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x80820a,
        );
        if (state?.status !== "decoded")
          throw new Error("Missing translated port write");
        state.facts_after.stack_height = 3;
      },
      (g) => {
        g.edges.find((e) => e.kind === "return")!.frame_index = 0;
      },
    ];
  if (name === "nmi-hdma")
    return [
      (g) => {
        g.ram_writes.find((w) => w.ram_offset === 0x900)!.value = 0x6b;
      },
    ];
  if (name === "nmi-hdma-alias")
    return [
      (g) => {
        const state = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x7e0709,
        );
        g.edges.find(
          (e) => e.kind === "return" && e.from_state === state!.index,
        )!.frame_index = 0;
      },
    ];
  return [];
};

it("tracks native partial-SP calls, RAM interrupt handlers and alias retirement through native capture", async () => {
  const workspace = await createTestTempDirectory("rea-native-stack-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesNativeStack(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing ROM path");
          const name = basename(input.path, ".smc").replace(
            "literal-native-stack-",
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
    ).toMatchObject({ ok: true, workflows: 42, original_unchanged: true });
    expect(rejected).toBe(19);
  } finally {
    await service.close();
  }
});
