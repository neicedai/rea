import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesByteProjection } from "../../../scripts/verify-package-snes-byte-projection.mjs";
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
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "word-nmi": [
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_value!.byte_swap;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.width = true;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.origin_state++;
    },
    (g) => {
      op(g, "RTI", true).facts.register_continuity!.a_low =
        entry(g).facts_after.register_continuity!.a_low!;
    },
  ],
  "byte-nmi": [
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_value!.byte_swap;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.width = false;
    },
  ],
  "word-bit": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 65535,
        value: 0x80,
      };
    },
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_value!.byte_swap;
    },
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_value!.negative_source!
        .byte_swap;
    },
  ],
  "word-compare-order": [
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_compare!.byte_swap;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_compare!.operand.value = 0x0180;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_compare!.width = true;
    },
  ],
  "byte-compare": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_compare!.width = false;
    },
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_compare!.byte_swap;
    },
  ],
  "word-sign-dbr": [
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_value!.byte_swap;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.zero = {
        known_mask: 65535,
        value: 0,
      };
    },
    (g) => {
      op(g, "RTI", true).facts.register_continuity!.dbr =
        entry(g).facts_after.register_continuity!.a_low!;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.register = "a";
    },
  ],
  "reloaded-sign": [
    (g) => {
      const saved = entry(g).facts.condition_value;
      if (saved == null || saved.register === null)
        throw new Error("Missing complete source");
      op(g, "RTI", true).facts_after.condition_value = {
        ...saved,
        byte_swap: true,
      };
    },
  ],
  "overwritten-p": [
    (g) => {
      const saved = entry(g).facts.condition_value;
      if (saved == null || saved.register === null)
        throw new Error("Missing complete source");
      op(g, "RTI", true).facts_after.condition_value = {
        ...saved,
        byte_swap: true,
      };
    },
  ],
  "incomplete-word": [
    (g) => {
      const saved = entry(g).facts.condition_compare;
      if (saved == null || saved.register === null)
        throw new Error("Missing complete source");
      op(g, "RTI", true).facts_after.condition_compare = {
        ...saved,
        byte_swap: true,
      };
    },
  ],
  "live-carry-swap": [
    (g) => {
      delete op(g, "XBA").facts_after.condition_compare!.byte_swap;
    },
    (g) => {
      op(g, "XBA").facts_after.condition_compare!.active_flags.carry = false;
    },
    (g) => {
      op(g, "XBA").facts_after.condition_compare!.origin_state++;
    },
  ],
  "repeated-nmi": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.byte_swap = true;
    },
  ],
};
it("projects real copied bytes while preserving actual flag widths, operands and original P/frame identities", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-byte-projection-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesByteProjection(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-byte-projection-",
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
      programs: 22,
      workflows: 32,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(25);
  } finally {
    await service.close();
  }
}, 90000);
