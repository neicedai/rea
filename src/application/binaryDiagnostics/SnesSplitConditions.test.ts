import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesSplitConditions } from "../../../scripts/verify-package-snes-split-conditions.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const decoded = (g: SnesCodeDiscovery, mnemonic: string, last = false) => {
  const states = g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
    ),
    state = last ? states.at(-1) : states[0];
  if (state?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return state;
};
const restored = (g: SnesCodeDiscovery) => decoded(g, "RTI", true).facts_after;
const entry = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "interrupt-entry");
  if (s?.status !== "interrupt-entry") throw new Error("Missing interrupt");
  return s;
};
const fakePair = (g: SnesCodeDiscovery) => {
  const saved = entry(g).facts.condition_compare;
  if (saved === null) throw new Error("Missing original compare");
  restored(g).condition_compare = {
    register: null,
    width: false,
    origin_state: saved.origin_state,
    byte_sources: { low: "x_low", high: "dbr" },
    operand: saved.operand,
    active_flags: saved.active_flags,
  };
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "nmi-compare-low": [
    (g) => {
      restored(g).condition_compare!.byte_sources = {
        low: "dbr",
        high: "x_low",
      };
    },
    (g) => {
      restored(g).condition_compare!.byte_sources!.low = "a_low";
    },
    (g) => {
      restored(g).condition_compare!.byte_sources!.high = "a_high";
    },
    (g) => {
      restored(g).condition_compare!.byte_sources!.low = "x_high";
    },
    (g) => {
      restored(g).condition_compare!.byte_sources!.high = "y_low";
    },
    (g) => {
      restored(g).condition_compare!.origin_state++;
    },
    (g) => {
      restored(g).condition_compare!.operand.value = 0x8180;
    },
    (g) => {
      restored(g).condition_compare!.active_flags.carry = false;
    },
    (g) => {
      restored(g).condition_compare!.operand = {
        known_mask: 0xff7f,
        value: 0x8001,
      };
    },
  ],
  "nmi-zero": [
    (g) => {
      restored(g).condition_value!.byte_sources!.low = "a_high";
    },
    (g) => {
      restored(g).condition_value!.byte_sources!.high = "x_low";
    },
    (g) => {
      restored(g).condition_value!.origin_state++;
    },
    (g) => {
      restored(g).condition_value!.negative = false;
    },
    (g) => {
      restored(g).condition_value!.zero = {
        kind: "bit-test",
        known_mask: 65535,
        value: 0x8080,
      };
    },
  ],
  "nmi-bit": [
    (g) => {
      restored(g).condition_value!.zero = {
        kind: "bit-test",
        known_mask: 65535,
        value: 0x80,
      };
    },
    (g) => {
      restored(g).condition_value!.zero = {
        kind: "bit-test",
        known_mask: 0xff7f,
        value: 0x8000,
      };
    },
    (g) => {
      restored(g).condition_value!.negative_source!.origin_state =
        restored(g).condition_value!.origin_state;
    },
  ],
  "live-carry": [
    (g) => {
      decoded(g, "BCS").facts.condition_compare!.active_flags.negative = true;
    },
    (g) => {
      decoded(g, "BCS").facts.condition_compare!.active_flags = {
        negative: true,
        zero: false,
        carry: false,
      };
    },
    (g) => {
      decoded(g, "BCS").facts.condition_compare!.byte_sources = {
        low: "dbr",
        high: "x_low",
      };
    },
  ],
  "nmi-rejoin": [
    (g) => {
      const s = decoded(g, "BCS").facts.condition_compare;
      if (s === null) throw new Error("Missing comparison");
      decoded(g, "BCS").facts.condition_compare = {
        register: null,
        width: false,
        origin_state: s.origin_state,
        byte_sources: { low: "x_low", high: "dbr" },
        operand: s.operand,
        active_flags: s.active_flags,
      };
    },
  ],
  "reloaded-low": [fakePair],
  "reloaded-high": [fakePair],
  "overwritten-p": [fakePair],
  "unknown-operand": [
    (g) => {
      restored(g).condition_compare!.operand = {
        known_mask: 65535,
        value: 0x8081,
      };
    },
  ],
  "carry-low-unknown": [
    (g) => {
      const call = decoded(g, "JSR");
      if (call.facts.x_value !== 32)
        throw new Error("Missing clear-bit dispatch child");
      call.facts.x_value = 0xa0;
    },
  ],
};

it("restores original word conditions across split physical bytes and RAM callers through native capture", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-split-condition-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesSplitConditions(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const name = basename(String(input.path), ".smc").replace(
          "literal-split-condition-",
          "",
        );
        if (!name.includes("-cut-"))
          for (const [index, edit] of (edits[name] ?? []).entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name} edit ${index}`).toBe(false);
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
    expect(rejected).toBe(26);
  } finally {
    await service.close();
  }
}, 120_000);
