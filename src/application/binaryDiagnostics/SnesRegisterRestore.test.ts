import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesRegisterRestore } from "../../../scripts/verify-package-snes-register-restore.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const op = (g: SnesCodeDiscovery, mnemonic: string, last = false) => {
  const matches = g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
    ),
    s = last ? matches.at(-1) : matches[0];
  if (s?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return s;
};
const entry = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "interrupt-entry");
  if (s?.status !== "interrupt-entry") throw new Error("Missing interrupt");
  return s;
};
const saved = (g: SnesCodeDiscovery, field: "x_low" | "a_low") => {
  const b = g.stack_bytes.find((b) => b.register_source === field);
  if (b === undefined) throw new Error("Missing register save");
  return b;
};
const original = (
  g: SnesCodeDiscovery,
  register_byte: "x_low" | "x_high" | "a_low" | "d_low",
) => ({ save_index: g.call_frames[1]!.stack_indices.at(-1)!, register_byte });
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "native-x-saved": [
    (g) => {
      delete op(g, "PLX").facts_after.register_continuity!.x_low;
    },
    (g) => {
      op(g, "PLX").facts_after.register_continuity!.x_low = original(
        g,
        "a_low",
      );
    },
    (g) => {
      saved(g, "x_low").register_source = "y_low";
    },
    (g) => {
      delete saved(g, "x_low").register_source;
    },
    (g) => {
      delete saved(g, "x_low").register_parent_index;
    },
    (g) => {
      const b = op(g, "PLX").data_reads[0]!;
      if (b.source !== "ram") throw new Error("Missing RAM read");
      b.write_index = 0;
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare = null;
    },
    (g) => {
      g.call_frames[2]!.parent_frame = 1;
    },
    (g) => {
      op(g, "PLX").facts.register_continuity!.x_low = original(g, "x_low");
    },
  ],
  "native-transfer-saved": [
    (g) => {
      op(g, "TXA").facts_after.register_continuity!.a_low = original(
        g,
        "a_low",
      );
    },
    (g) => {
      saved(g, "a_low").register_source = "x_low";
    },
    (g) => {
      op(g, "PLA").facts_after.register_continuity!.a_low = {
        save_index: saved(g, "a_low").index,
        register_byte: "a_low",
      };
    },
    (g) => {
      op(g, "TAX").facts_after.register_continuity!.x_low = original(
        g,
        "a_low",
      );
    },
  ],
  "native-saved-unrelated": [
    (g) => {
      op(g, "RTI").facts.register_continuity!.x_low = original(g, "x_low");
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
  ],
  "native-saved-truncated": [
    (g) => {
      op(g, "PLX").facts_after.register_continuity!.x_high = original(
        g,
        "x_high",
      );
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
  ],
  "native-swap-saved": [
    (g) => {
      op(g, "XBA").facts_after.register_continuity!.a_low = original(
        g,
        "a_low",
      );
    },
    (g) => {
      saved(g, "a_low").register_source = "a_high";
    },
  ],
  "native-nested-saved": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_compare = null;
    },
    (g) => {
      g.stack_bytes.filter(
        (b) => b.register_source === "x_low",
      )[1]!.register_parent_index = saved(g, "x_low").index;
    },
  ],
  "native-dbr-saved": [
    (g) => {
      op(g, "PLB", true).facts_after.register_continuity!.dbr = original(
        g,
        "x_low",
      );
    },
  ],
  "native-d-saved": [
    (g) => {
      op(g, "PLD", true).facts_after.register_continuity!.d_high = original(
        g,
        "d_low",
      );
    },
  ],
};
it("restores original register-byte identities through interrupt saves, transfers and owned pulls without borrowing equal masks or frame credit", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-register-restore-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesRegisterRestore(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-register-restore-",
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
      programs: 24,
      workflows: 34,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(23);
  } finally {
    await service.close();
  }
}, 90000);
