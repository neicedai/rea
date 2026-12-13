import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesStackAccessMode } from "../../../scripts/verify-package-snes-stack-access-mode.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const checkpoint = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.cause === "stack-mode",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing stack mode checkpoint");
  return s;
};
const call = (g: SnesCodeDiscovery, e = false) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address &&
      s.context.e === e,
  );
  if (s?.status !== "decoded") throw new Error("Missing qualified call");
  return s;
};
const control = (g: SnesCodeDiscovery, e = false) => {
  const s = g.states.find(
    (s) =>
      s.status === "stack-step" &&
      s.stack_action === "control" &&
      s.address === checkpoint(g).address &&
      s.context.e === e,
  );
  if (s?.status !== "stack-step" || s.stack_instruction === null)
    throw new Error("Missing qualified staged call");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "jsr-wrap")
    return [
      (g) => {
        checkpoint(g).cause = "operand-width";
      },
      (g) => {
        checkpoint(g).flag = "m";
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0x22;
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).facts_after.sp_value = 0xfe;
      },
      (g) => {
        checkpoint(g).facts_after.frame_index = 0;
      },
      (g) => {
        checkpoint(g).context.e = false;
      },
      (g) => {
        const s = call(g);
        s.context.e = null;
        s.instruction.context_before.e = null;
      },
      (g) => {
        call(g).facts_after.sp_value = 0x1fe;
      },
      (g) => {
        call(g).facts_after.frame_index = 1;
      },
      (g) => {
        call(g, true).facts_after.sp_value = 0xfe;
      },
      (g) => {
        call(g, true).facts_after.stack_height = 0;
      },
      (g) => {
        g.stack_bytes[g.call_frames[0]!.stack_indices[1]!]!.physical_address =
          0x1ff;
      },
      (g) => {
        g.call_frames[0]!.model = "opaque-emulation";
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 0,
        )!.frame_index = 1;
      },
    ];
  if (name === "late-jsl")
    return [
      (g) => {
        checkpoint(g).source_bytes.push(
          structuredClone(checkpoint(g).source_bytes[0]!),
        );
      },
      (g) => {
        checkpoint(g).facts_after.ram_version =
          control(g).facts_after.ram_version;
      },
      (g) => {
        control(g).stack_instruction!.source_bytes[3]!.value = 0x80;
      },
      (g) => {
        g.edges.find(
          (e) =>
            e.kind === "return" &&
            e.frame_index === null &&
            e.admission === "followed",
        )!.frame_index = 1;
      },
    ];
  if (name === "late-indexed")
    return [
      (g) => {
        const s = control(g),
          byte = s.stack_instruction!.source_bytes[1]!;
        const push = g.states.find(
          (p) =>
            p.status === "stack-step" &&
            p.context.e === false &&
            p.stack_action === "push" &&
            p.facts_after.sp_value === 0xfe,
        );
        if (
          push?.status !== "stack-step" ||
          !("source" in byte) ||
          byte.source !== "ram"
        )
          throw new Error("Missing same-value overwritten prefix");
        byte.write_index = push.ram_writes[0]!;
      },
    ];
  if (name === "nmi-push")
    return [
      (g) => {
        g.call_frames.find((f) => f.kind === "rti")!.parent_frame = null;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 0,
        )!.frame_index = 3;
      },
      (g) => {
        g.stack_bytes.find(
          (b) => b.role === "interrupt-status" && b.status_context!.e === false,
        )!.status_context!.e = true;
      },
    ];
  if (name === "push-opaque")
    return [
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x100;
      },
    ];
  if (name === "jsr-opaque")
    return [
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x100;
      },
    ];
  return [];
};

it("keeps divergent stack buses, late operand writers and RAM NMI/IRQ return frames separate until proven compatible", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-access-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesStackAccessMode(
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
              "literal-stack-access-",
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
      workflows: 40,
      programs: 34,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(rejected).toBe(25);
  } finally {
    await service.close();
  }
}, 60_000);
