import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesRegisterAliases } from "../../../scripts/verify-package-snes-register-aliases.mjs";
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
  "same-byte-word": [
    (g) => {
      const s = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "PHA" &&
          s.context.m === false,
      )!;
      const low = g.stack_bytes.find(
        (b) => b.origin_state === s.index && b.register_source === "a_low",
      )!;
      low.register_identity = { save_index: low.index, register_byte: "a_low" };
    },
    (g) => {
      const s = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "PHA" &&
          s.context.m === false,
      )!;
      g.stack_bytes.find(
        (b) => b.origin_state === s.index && b.register_source === "a_high",
      )!.register_identity!.register_byte = "a_low";
    },
  ],
  "cmp-a-to-x": [
    (g) => {
      delete op(g, "TAX").facts_after.register_aliases;
    },
    (g) => {
      op(g, "TAX").facts_after.register_aliases = { x_low: "a_high" };
    },
    (g) => {
      delete saved(g, "x_low").register_identity;
    },
    (g) => {
      const b = saved(g, "x_low");
      b.register_identity = { save_index: b.index, register_byte: "x_low" };
    },
    (g) => {
      op(g, "PLX").facts_after.register_aliases = { x_low: "a_low" };
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare!.register = "a";
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare!.origin_state = op(
        g,
        "TAX",
      ).index;
    },
    (g) => {
      op(g, "RTI").facts.register_continuity!.x_low = original(g, "x_low");
    },
  ],
  "cmp-word-a-to-d": [
    (g) => {
      const b = g.stack_bytes.find((b) => b.register_source === "d_low")!;
      b.register_identity = { save_index: b.index, register_byte: "d_low" };
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare!.width = true;
    },
    (g) => {
      op(g, "RTI").facts_after.condition_compare!.operand.value = 0x40;
    },
  ],
  "cmp-a-to-dbr": [
    (g) => {
      delete op(g, "PLB").facts_after.register_aliases;
    },
    (g) => {
      saved(g, "a_low").register_identity!.register_byte = "dbr";
    },
  ],
  "narrowed-copy": [
    (g) => {
      op(g, "RTI").facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
  ],
  "reloaded-copy": [
    (g) => {
      op(g, "RTI").facts_after.register_aliases = { x_low: "a_low" };
    },
  ],
  "overwritten-p": [
    (g) => {
      g.edges.find((e) => e.kind === "return")!.frame_index = 1;
    },
  ],
  "php-a-to-x": [
    (g) => {
      op(g, "PLP").facts_after.condition_compare!.register = "a";
    },
  ],
  "php-a-to-dbr": [
    (g) => {
      op(g, "PLP").facts_after.condition_compare!.origin_state = op(
        g,
        "PLP",
      ).index;
    },
  ],
};
it("restores saved flag views through copied register values while preserving literal producers, RAM writers and original frame ownership", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-register-aliases-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesRegisterAliases(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-register-aliases-",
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
      programs: 14,
      workflows: 24,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(20);
  } finally {
    await service.close();
  }
}, 90000);
