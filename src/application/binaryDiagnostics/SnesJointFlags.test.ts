import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesJointFlags } from "../../../scripts/verify-package-snes-joint-flags.mjs";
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
  if (value === null) throw new Error("Missing condition value");
  return value;
};
const branch = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["BPL", "BMI", "BEQ", "BNE"].includes(s.instruction.mnemonic),
  );
  if (state?.status !== "decoded") throw new Error("Missing branch");
  return state;
};
const fakeOriginal = (g: SnesCodeDiscovery) => {
  const entry = g.states.find((s) => s.status === "interrupt-entry");
  if (entry === undefined || entry.facts.condition_value === null)
    throw new Error("Missing saved flags");
  restored(g).condition_value = {
    register: null,
    width: false,
    byte_sources: { low: "x_low", high: null },
    origin_state: entry.facts.condition_value.origin_state,
    value_snapshot: { known_mask: 0x7f7f, value: 0 },
    negative: true,
    zero: { known_mask: 65535, value: 0 },
  };
};
const contradiction = (g: SnesCodeDiscovery) => {
  const first = branch(g),
    second = g.states.find(
      (s) => s.status === "decoded" && s.address === first.address + 3,
    );
  if (second?.status !== "decoded") throw new Error("Missing second branch");
  const edge = g.edges.find(
    (e) => e.from_state === second.index && e.kind === "branch-taken",
  );
  if (edge === undefined) throw new Error("Missing second edge");
  return { second, edge };
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "nmi-low": [
    (g) => {
      source(g).negative = false;
    },
    (g) => {
      source(g).zero = null;
    },
    (g) => {
      source(g).origin_state++;
    },
    (g) => {
      source(g).value_snapshot!.known_mask = 0x7f;
    },
    (g) => {
      source(g).byte_sources!.high = "dbr";
    },
    (g) => {
      source(g).byte_sources!.low = "a_high";
    },
    (g) => {
      source(g).byte_sources = { low: null, high: "x_low" };
    },
    (g) => {
      source(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x8080 };
    },
    (g) => {
      const p = source(g);
      restored(g).condition_value = {
        register: "x",
        width: false,
        origin_state: p.origin_state,
        ...(p.value_snapshot === undefined
          ? {}
          : { value_snapshot: p.value_snapshot }),
        negative: true,
        zero: p.zero,
      };
    },
    (g) => {
      restored(g).condition_flags.negative = false;
    },
  ],
  "dbr-low": [
    (g) => {
      source(g).byte_swap = true;
    },
    (g) => {
      source(g).negative = false;
    },
    (g) => {
      source(g).negative_source = {
        register: "dbr",
        width: false,
        origin_state: source(g).origin_state,
        ...(source(g).value_snapshot === undefined
          ? {}
          : { value_snapshot: source(g).value_snapshot }),
      };
    },
  ],
  "high-physical-low": [
    (g) => {
      source(g).byte_sources!.low = "a_low";
    },
    (g) => {
      const p = source(g);
      restored(g).condition_value = {
        register: "a",
        width: false,
        byte_swap: true,
        origin_state: p.origin_state,
        ...(p.value_snapshot === undefined
          ? {}
          : { value_snapshot: p.value_snapshot }),
        negative: true,
        zero: p.zero,
      };
    },
    (g) => {
      restored(g).a_low = 0;
    },
  ],
  "resaved-joint": [
    (g) => {
      source(g).negative = false;
    },
    (g) => {
      const inner = g.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
      );
      if (inner?.status !== "decoded") throw new Error("Missing inner PLP");
      inner.facts_after.condition_value!.origin_state++;
    },
    (g) => {
      const inner = g.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
      );
      if (inner?.status !== "decoded") throw new Error("Missing inner PLP");
      inner.facts_after.condition_value!.negative = false;
    },
  ],
  "independent-bit": [
    (g) => {
      source(g).negative = true;
    },
    (g) => {
      source(g).zero = { known_mask: 65535, value: 0 };
      source(g).negative = true;
    },
    (g) => {
      const entry = g.states.find((s) => s.status === "interrupt-entry");
      if (
        entry === undefined ||
        entry.facts.condition_value?.negative_source === undefined
      )
        throw new Error("Missing independent N");
      source(g).origin_state =
        entry.facts.condition_value.negative_source.origin_state;
      source(g).zero = { known_mask: 65535, value: 0 };
      source(g).negative = true;
    },
  ],
  "overwritten-n": [
    (g) => {
      branch(g).facts.condition_value!.negative = true;
    },
  ],
  "overwritten-z": [
    (g) => {
      const saved = source(g);
      branch(g).facts.condition_value = structuredClone(saved);
    },
  ],
  "queried-low-replaced": [
    (g) => {
      const p = source(g);
      restored(g).condition_value = {
        register: null,
        width: false,
        origin_state: p.origin_state,
        ...(p.value_snapshot === undefined
          ? {}
          : { value_snapshot: p.value_snapshot }),
        byte_sources: { low: "x_low", high: null },
        negative: true,
        zero: p.zero,
      };
    },
  ],
  "both-bytes-lost": [fakeOriginal],
  "overwritten-p": [fakeOriginal],
  "zero-then-negative": [
    (g) => {
      contradiction(g).edge.admission = "followed";
    },
    (g) => {
      contradiction(g).second.facts.condition_flags.negative = true;
    },
  ],
  "negative-then-zero": [
    (g) => {
      contradiction(g).edge.admission = "followed";
    },
    (g) => {
      contradiction(g).second.facts.condition_flags.zero = true;
    },
  ],
};
it("preserves original joint N/Z ownership through lost sign bytes and rejects false RAM/return proofs", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-joint-flags-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesJointFlags(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-joint-flags-",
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
      programs: 20,
      workflows: 30,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(31);
  } finally {
    await service.close();
  }
}, 120_000);
