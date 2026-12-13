import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesValueSnapshot } from "../../../scripts/verify-package-snes-value-snapshot.mjs";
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
const fakeSource = (g: SnesCodeDiscovery) => {
  const producer = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "TCD",
  );
  if (producer === undefined) throw new Error("Missing producer");
  restored(g).condition_value = {
    register: null,
    width: false,
    byte_sources: { low: "x_low", high: null },
    origin_state: producer.index,
    value_snapshot: { known_mask: 0xff7f, value: 0 },
    negative: false,
    zero: { known_mask: 65535, value: 0 },
  };
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "nmi-zero-low": [
    (g) => {
      delete source(g).value_snapshot;
    },
    (g) => {
      source(g).value_snapshot!.known_mask = 0x7f7f;
    },
    (g) => {
      source(g).value_snapshot!.value = 0x100;
    },
    (g) => {
      source(g).value_snapshot = { known_mask: 65535, value: 0x80 };
    },
    (g) => {
      source(g).value_snapshot = { known_mask: 65535, value: 0 };
    },
    (g) => {
      source(g).byte_sources!.high = "dbr";
    },
    (g) => {
      source(g).origin_state++;
    },
    (g) => {
      source(g).negative = true;
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x8080 };
    },
  ],
  "nmi-zero-high": [
    (g) => {
      delete source(g).value_snapshot;
    },
    (g) => {
      source(g).value_snapshot!.known_mask = 0x7f00;
    },
    (g) => {
      source(g).value_snapshot!.value = 1;
    },
    (g) => {
      source(g).negative = false;
    },
    (g) => {
      delete source(g).byte_swap;
    },
  ],
  "nmi-bit-low": [
    (g) => {
      source(g).value_snapshot!.known_mask = 0x7f7f;
    },
    (g) => {
      source(g).value_snapshot!.value = 0x8101;
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x8081 };
    },
    (g) => {
      source(g).value_snapshot = { known_mask: 65535, value: 0x181 };
    },
  ],
  "nmi-bit-high": [
    (g) => {
      source(g).negative_source!.value_snapshot!.value = 0x100;
    },
    (g) => {
      source(g).negative_source!.value_snapshot!.known_mask = 0x7f7f;
    },
    (g) => {
      source(g).value_snapshot!.value = 0x100;
    },
    (g) => {
      source(g).negative_source!.origin_state = source(g).origin_state;
    },
    (g) => {
      delete source(g).negative_source;
    },
  ],
  "scalar-n-low-replaced": [
    (g) => {
      source(g).value_snapshot!.known_mask = 0x7f7f;
    },
    (g) => {
      delete source(g).value_snapshot;
    },
    (g) => {
      source(g).value_snapshot!.value = 1;
    },
    (g) => {
      restored(g).a_low = 0;
    },
    (g) => {
      source(g).negative = false;
    },
  ],
  "known-replacement-high": [
    (g) => {
      restored(g).dbr_value = 0;
    },
    (g) => {
      restored(g).x_value = 0x80;
    },
  ],
  "partial-operand-high": [
    (g) => {
      source(g).value_snapshot!.value = 0x101;
    },
    (g) => {
      const producer = g.states.find(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === "BIT",
      );
      if (producer?.status !== "decoded")
        throw new Error("Missing original BIT");
      const read = producer.data_reads.find(
        (byte) => byte.cpu_address === 0x900,
      );
      if (read === undefined || read.value !== null)
        throw new Error("Missing original unknown BIT operand read");
      read.value = 0;
    },
  ],
  "unknown-lost-high": [
    (g) => {
      source(g).value_snapshot!.known_mask = 0xff7f;
    },
  ],
  "unknown-operand-low": [
    (g) => {
      source(g).value_snapshot!.value = 0x100;
    },
  ],
  "nonzero-lost-high": [fakeSource],
  "both-bytes-lost": [fakeSource],
  "overwritten-p": [fakeSource],
};
it("preserves immutable tested-value snapshots and rejects counterfeit historical/current interrupt proofs", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-value-snapshot-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesValueSnapshot(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-value-snapshot-",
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
      programs: 20,
      workflows: 30,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(37);
  } finally {
    await service.close();
  }
}, 120_000);
