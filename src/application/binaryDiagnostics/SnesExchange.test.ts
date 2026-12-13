import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesExchange } from "../../../scripts/verify-package-snes-exchange.mjs";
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
    (s) => s.status === "mode-condition" && s.cause === "xce",
  );
  if (s?.status !== "mode-condition") throw new Error("Missing XCE checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, first = true) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address + Number(!first) &&
      s.context.c === false &&
      s.context.e === false,
  );
  if (s?.status !== "decoded") throw new Error("Missing native XCE");
  return s;
};
const rti = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing RTI");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "native")
    return [
      (g) => {
        checkpoint(g).flag = "d";
      },
      (g) => {
        checkpoint(g).cause = "carry-input";
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0x18;
      },
      (g) => {
        checkpoint(g).source_bytes.push(
          structuredClone(checkpoint(g).source_bytes[0]!),
        );
      },
      (g) => {
        checkpoint(g).facts_after.sp_value = 0x1ed;
      },
      (g) => {
        checkpoint(g).facts_after.frame_index = null;
      },
      (g) => {
        checkpoint(g).context.c = false;
      },
      (g) => {
        op(g).context.e = true;
      },
      (g) => {
        op(g).instruction.context_after.c = true;
      },
      (g) => {
        op(g).facts_after.sp_value = 0x1ed;
      },
      (g) => {
        op(g).facts_after.frame_index = null;
      },
      (g) => {
        op(g, false).context.c = true;
      },
    ];
  if (name === "unknown-both")
    return [
      (g) => {
        checkpoint(g).flag = "c";
      },
      (g) => {
        checkpoint(g).facts_after.frame_index = null;
      },
    ];
  if (name === "index-x")
    return [
      (g) => {
        op(g).facts_after.x_value = 0;
      },
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e0700,
        )!.target_address = 0x7e0600;
      },
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e0700,
        )!.source_bytes[1]!.value = 6;
      },
    ];
  if (name === "nmi-native")
    return [
      (g) => {
        rti(g).instruction.context_after.c = true;
      },
      (g) => {
        g.stack_bytes.find(
          (b) => b.frame_index === 1 && b.role === "interrupt-status",
        )!.status_context!.c = true;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        );
        if (s?.status !== "decoded") throw new Error("Missing resumed caller");
        s.facts.frame_index = 1;
      },
    ];
  if (name === "irq-emulation")
    return [
      (g) => {
        rti(g).instruction.context_after.e = false;
      },
    ];
  return [];
};

it("qualifies original XCE E/C before SP and width effects, preserving only compatible RAM and interrupt returns", async () => {
  const workspace = await createTestTempDirectory("rea-snes-exchange-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesExchange(async (command, input) => {
      expect(command).toBe("discover-snes-code");
      const result = await service.discover(input);
      if (!result.ok) throw result.error;
      const e = toolContract("discover_snes_code").outputSchema.parse(
        result.value,
      );
      if (input.max_work_items === 512)
        for (const edit of edits(
          basename(String(input.path), ".smc").replace("literal-exchange-", ""),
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
    }, workspace);
    expect(verified).toMatchObject({
      ok: true,
      workflows: 27,
      programs: 23,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(21);
  } finally {
    await service.close();
  }
}, 60_000);
