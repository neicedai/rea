import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import type { SnesRegisterByte } from "../../domain/snesRegisterByte.js";
import { verifyPackageSnesPartialCompare } from "../../../scripts/verify-package-snes-partial-compare.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const op = (g: SnesCodeDiscovery, mnemonic: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return s;
};
const restored = (g: SnesCodeDiscovery) => {
  const s = g.states
    .filter(
      (s) =>
        s.status === "decoded" &&
        ["RTI", "PLP"].includes(s.instruction.mnemonic),
    )
    .at(-1);
  if (s?.status !== "decoded") throw new Error("Missing restoration");
  return s.facts_after;
};
const head = (
  p: NonNullable<
    SnesCodeDiscovery["states"][number]["facts"]["condition_compare"]
  >,
) => ({
  width: false as const,
  origin_state: p.origin_state,
  operand: p.operand,
  active_flags: p.active_flags,
  ...(p.input_snapshot === undefined
    ? {}
    : { input_snapshot: p.input_snapshot }),
});
const setPair = (
  g: SnesCodeDiscovery,
  low: SnesRegisterByte | null,
  high: SnesRegisterByte | null,
) => {
  const p = restored(g).condition_compare;
  if (p === null || (low === null && high === null))
    throw new Error("Missing carrier");
  restored(g).condition_compare = {
    ...head(p),
    register: null,
    byte_sources: low === null ? { low, high: high! } : { low, high },
  };
};
const fakeOriginal = (g: SnesCodeDiscovery, php = false) => {
  const state = php
    ? op(g, "PHP")
    : g.states.find((s) => s.status === "interrupt-entry");
  if (state === undefined) throw new Error("Missing saved state");
  const p = state.facts.condition_compare;
  if (p === null) throw new Error("Missing saved comparison");
  restored(g).condition_compare = {
    ...head(p),
    register: null,
    byte_sources: { low: "x_low", high: null },
  };
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "nmi-low": [
    (g) => {
      restored(g).condition_compare!.byte_sources!.high = "dbr";
    },
    (g) => {
      restored(g).condition_compare!.byte_sources!.low = "a_high";
    },
    (g) => {
      setPair(g, null, "x_low");
    },
    (g) => {
      delete restored(g).condition_compare!.input_snapshot;
    },
    (g) => {
      restored(g).condition_compare!.input_snapshot = {
        known_mask: 65535,
        value: 0x8081,
      };
    },
    (g) => {
      restored(g).condition_compare!.input_snapshot!.value = 0;
    },
    (g) => {
      restored(g).condition_compare!.operand.value = 0x8180;
    },
  ],
  "nmi-high": [
    (g) => {
      delete restored(g).condition_compare!.byte_swap;
    },
    (g) => {
      restored(g).condition_compare!.register = "a";
    },
    (g) => {
      setPair(g, "x_low", "dbr");
    },
    (g) => {
      restored(g).condition_compare!.input_snapshot = {
        known_mask: 0x7fff,
        value: 1,
      };
    },
  ],
  "live-low": [
    (g) => {
      op(g, "BCS").facts.condition_compare!.active_flags.negative = true;
    },
    (g) => {
      op(g, "BCS").facts.condition_compare!.byte_sources!.high = "dbr";
    },
    (g) => {
      op(g, "BCS").facts.dbr_value = 128;
    },
  ],
  "unknown-high-bound": [
    (g) => {
      restored(g).condition_compare!.input_snapshot = {
        known_mask: 0x7f7f,
        value: 1,
      };
    },
    (g) => {
      const checkpoint = g.states.find(
        (s) => s.status === "index-value-condition",
      );
      if (
        checkpoint?.status !== "index-value-condition" ||
        checkpoint.facts.x_value !== null
      )
        throw new Error("Missing unresolved numeric X checkpoint");
      checkpoint.facts.x_value = 32;
    },
  ],
  "unknown-operand": [
    (g) => {
      restored(g).condition_compare!.operand = {
        known_mask: 65535,
        value: 0x8081,
      };
    },
  ],
  "lost-query": [
    (g) => {
      setPair(g, "x_low", null);
    },
  ],
  "overwritten-p": [(g) => fakeOriginal(g)],
  "lost-both": [(g) => fakeOriginal(g, true)],
  "fake-rejoin": [
    (g) => {
      const p = op(g, "BCS").facts.condition_compare;
      if (p === null) throw new Error("Missing comparison");
      op(g, "BCS").facts.condition_compare = { ...head(p), register: "a" };
    },
    (g) => {
      op(g, "BCS").facts.condition_compare!.operand.value = 0x8180;
    },
  ],
  "dbr-low-only": [
    (g) => {
      const p = restored(g).condition_compare;
      if (p === null || p.register === null) throw new Error("Missing DBR");
      p.byte_swap = true;
    },
    (g) => {
      restored(g).condition_compare!.input_snapshot = {
        known_mask: 0xff7f,
        value: 1,
      };
    },
  ],
  "carry-high": [
    (g) => {
      restored(g).condition_compare!.input_snapshot!.value = 0;
    },
  ],
};

it("retains original comparison input bounds and only continuous bytes through RAM interrupt returns", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-partial-compare-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesPartialCompare(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-partial-compare-",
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
      programs: 16,
      workflows: 26,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(25);
  } finally {
    await service.close();
  }
}, 120_000);
