import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesFlagBytes } from "../../../scripts/verify-package-snes-flag-bytes.mjs";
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
  "native-nmi": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value = null;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.width = true;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.origin_state++;
    },
    (g) => {
      op(g, "RTI", true).facts.register_continuity!.a_high =
        entry(g).facts_after.register_continuity!.a_low!;
    },
    (g) => {
      delete op(g, "RTI", true).facts.register_continuity!.a_high;
    },
    (g) => {
      delete op(g, "RTI", true).facts.register_aliases;
    },
  ],
  "native-split-nz": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.negative = false;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.register = "a";
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 65535,
        value: 0x8000,
      };
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.origin_state++;
    },
  ],
  "native-bit-high": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 65535,
        value: 0x80,
      };
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 0xff00,
        value: 0x8000,
      };
    },
    (g) => {
      delete op(g, "RTI", true).facts_after.condition_value!.negative_source;
    },
  ],
  "native-bit-low-lost": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value = structuredClone(
        entry(g).facts.condition_value,
      );
    },
  ],
  "native-bit-low-high-changed": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.negative = true;
    },
    (g) => {
      op(g, "RTI", true).facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 65535,
        value: 0x8000,
      };
    },
  ],
  "native-compare-low": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
  ],
  "native-high-reload": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value = structuredClone(
        entry(g).facts.condition_value,
      );
    },
  ],
  "native-overwritten-p": [
    (g) => {
      op(g, "RTI", true).facts_after.condition_value = structuredClone(
        entry(g).facts.condition_value,
      );
    },
  ],
  "native-php": [
    (g) => {
      op(g, "PLP", true).facts_after.condition_value!.width = true;
    },
  ],
};
it("restores only the saved flag bytes required by each original N/Z owner through native capture and the named contract", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-flag-bytes-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesFlagBytes(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-flag-bytes-",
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
      programs: 16,
      workflows: 26,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(20);
  } finally {
    await service.close();
  }
}, 90000);
