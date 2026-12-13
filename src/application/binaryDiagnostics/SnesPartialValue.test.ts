import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesPartialValue } from "../../../scripts/verify-package-snes-partial-value.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const restored = (g: SnesCodeDiscovery) => {
  const state = g.states
    .filter(
      (s) =>
        s.status === "decoded" &&
        ["RTI", "PLP"].includes(s.instruction.mnemonic),
    )
    .at(-1);
  if (state?.status !== "decoded") throw new Error("Missing restoration");
  return state.facts_after;
};
const source = (g: SnesCodeDiscovery) => {
  const value = restored(g).condition_value;
  if (value === null) throw new Error("Missing value");
  return value;
};
const original = (g: SnesCodeDiscovery) => {
  const entry = g.states.find((s) => s.status === "interrupt-entry");
  if (entry === undefined || entry.facts.condition_value === null)
    throw new Error("Missing saved value");
  restored(g).condition_value = {
    register: null,
    width: false,
    byte_sources: { low: "x_low", high: null },
    origin_state: entry.facts.condition_value.origin_state,
    negative: false,
    zero: entry.facts.condition_value.zero,
  };
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "nmi-zero-low": [
    (g) => {
      source(g).byte_sources!.high = "dbr";
    },
    (g) => {
      source(g).byte_sources!.low = "a_low";
    },
    (g) => {
      source(g).byte_sources!.low = "x_high";
    },
    (g) => {
      source(g).origin_state++;
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x8080 };
    },
    (g) => {
      source(g).negative = false;
    },
    (g) => {
      const p = source(g);
      restored(g).condition_value = {
        register: "a",
        width: false,
        origin_state: p.origin_state,
        negative: false,
        zero: p.zero,
      };
    },
    (g) => {
      restored(g).condition_value = null;
    },
  ],
  "nmi-zero-high": [
    (g) => {
      delete source(g).byte_swap;
    },
    (g) => {
      source(g).register = "a";
    },
    (g) => {
      source(g).negative = false;
    },
    (g) => {
      source(g).origin_state++;
    },
    (g) => {
      source(g).zero = null;
    },
  ],
  "nmi-bit-low": [
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x80 };
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 0xff00, value: 0x8000 };
    },
    (g) => {
      source(g).origin_state--;
    },
    (g) => {
      source(g).zero = { known_mask: 65535, value: 0 };
    },
    (g) => {
      source(g).negative_source = {
        register: "dbr",
        width: false,
        byte_swap: true,
        origin_state: source(g).origin_state - 1,
      };
    },
  ],
  "nmi-bit-high": [
    (g) => {
      source(g).negative_source!.origin_state = source(g).origin_state;
    },
    (g) => {
      delete source(g).negative_source;
    },
    (g) => {
      delete source(g).negative_source;
      source(g).negative = true;
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x8081 };
    },
  ],
  "partial-operand-high": [
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x8000 };
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 0xff00, value: 0 };
    },
    (g) => {
      source(g).zero = null;
    },
    (g) => {
      source(g).negative = true;
    },
  ],
  "nonzero-zero-low": [
    (g) => {
      const state = g.states.find((s) => s.status === "index-value-condition");
      if (
        state?.status !== "index-value-condition" ||
        state.facts.x_value !== null
      )
        throw new Error("Missing unresolved numeric X checkpoint");
      state.facts.x_value = 32;
    },
  ],
  "queried-high-lost": [
    (g) => {
      source(g).byte_sources!.high = "dbr";
    },
  ],
  "queried-low-lost": [
    (g) => {
      const p = source(g);
      restored(g).condition_value = {
        register: null,
        width: false,
        origin_state: p.origin_state,
        byte_sources: { low: "x_low", high: null },
        negative: false,
        zero: p.zero,
      };
    },
  ],
  "both-bytes-lost": [original],
  "overwritten-p": [original],
};
it("retains partial original Z/BIT byte dependencies and rejects invented interrupt/RAM proofs through native capture", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-partial-value-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesPartialValue(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-partial-value-",
            "",
          );
        if (!name.includes("-cut-"))
          for (const [index, edit] of (edits[name] ?? []).entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            expect(report).not.toEqual(evidence.normalized_result);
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
      programs: 18,
      workflows: 28,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(31);
  } finally {
    await service.close();
  }
}, 120_000);
