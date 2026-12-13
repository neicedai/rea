import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStackCollision } from "../../../scripts/verify-package-snes-stack-collision.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const state = (g: SnesCodeDiscovery, mnemonic: string, height?: number) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === mnemonic &&
      (height === undefined || s.facts.stack_height === height),
  );
  if (s?.status !== "decoded") throw new Error("Missing literal operation");
  return s;
};
const edge = (g: SnesCodeDiscovery, frame: number | null) => {
  const e = g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.admission === "followed" &&
      e.frame_index === frame,
  );
  if (!e) throw new Error("Missing literal return");
  return e;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "phd")
    return [
      (g) => {
        state(g, "PHD", 255).facts_after.stack_height = 256;
      },
      (g) => {
        state(g, "PHD", 255).facts_after.frame_index = null;
      },
      (g) => {
        state(g, "PHD", 255).facts_after.sp_value = 0xfe;
      },
      (g) => {
        g.stack_bytes[
          state(g, "PHD", 255).facts_after.stack_index!
        ]!.physical_address = 0x1ff;
      },
      (g) => {
        state(g, "TCS").facts_after.stack_height = 4;
      },
      (g) => {
        edge(g, 0).frame_index = null;
      },
      (g) => {
        g.call_frames[1]!.parent_frame = null;
      },
      (g) => {
        g.call_frames[1]!.caller_stack_height = 2;
      },
    ];
  if (name === "same")
    return [
      (g) => {
        state(g, "PHA", 256).facts_after.frame_index = 0;
      },
      (g) => {
        state(g, "TCS").facts_after.frame_index = 0;
      },
      (g) => {
        edge(g, null).frame_index = 0;
      },
      (g) => {
        state(g, "PHA", 256).facts_after.stack_index =
          g.call_frames[0]!.stack_indices[0]!;
      },
    ];
  if (name === "fresh-call")
    return [
      (g) => {
        g.call_frames[1]!.parent_frame = 0;
      },
      (g) => {
        g.call_frames[1]!.caller_stack_height = 255;
      },
      (g) => {
        g.call_frames[1]!.caller_stack_index = null;
      },
      (g) => {
        const s = g.states[g.call_frames[1]!.call_state];
        if (s?.status !== "decoded") throw new Error("Missing call");
        s.facts_after.frame_index = 0;
      },
    ];
  if (name === "fresh-opaque")
    return [
      (g) => {
        g.call_frames[1]!.model = "physical-wram";
      },
      (g) => {
        g.stack_bytes[g.call_frames[1]!.stack_indices[0]!]!.physical_address =
          0x1ff;
      },
    ];
  if (name === "nmi-fresh")
    return [
      (g) => {
        g.call_frames[1]!.parent_frame = 0;
      },
      (g) => {
        g.call_frames[1]!.caller_stack_height = 255;
      },
      (g) => {
        edge(g, 1).frame_index = 0;
      },
      (g) => {
        state(g, "RTI").facts_after.frame_index = 0;
      },
    ];
  if (name === "ram-long")
    return [
      (g) => {
        g.call_frames[1]!.caller_stack_height = 256;
      },
      (g) => {
        g.stack_bytes[g.call_frames[1]!.stack_indices[1]!]!.physical_address =
          0x1ff;
      },
    ];
  if (name === "native-handoff")
    return [
      (g) => {
        state(g, "PHA", 256).facts_after.stack_height = 256;
      },
      (g) => {
        g.call_frames[1]!.parent_frame = null;
      },
    ];
  return [];
};

it("keeps actual distinct saved slots and only retires overwritten ancestors through RAM calls and NMI/IRQ RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-collision-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesStackCollision(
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
              "literal-stack-collision-",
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
      workflows: 24,
      programs: 18,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(rejected).toBe(26);
  } finally {
    await service.close();
  }
}, 60_000);
