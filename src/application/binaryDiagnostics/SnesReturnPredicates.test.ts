import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesReturnPredicates } from "../../../scripts/verify-package-snes-return-predicates.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const rti = (g: SnesCodeDiscovery, last = false) => {
  const states = g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  const s = last ? states.at(-1) : states[0];
  if (s?.status !== "decoded") throw new Error("Missing RTI");
  return s;
};
const entry = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "interrupt-entry");
  if (s?.status !== "interrupt-entry")
    throw new Error("Missing saved condition source");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "native-cpx-nmi": [
    (g) => {
      rti(g).facts_after.condition_compare = null;
    },
    (g) => {
      rti(g).facts_after.condition_compare!.origin_state--;
    },
    (g) => {
      rti(g).facts_after.condition_compare!.register = "y";
    },
    (g) => {
      rti(g).facts_after.condition_compare!.width = false;
    },
    (g) => {
      rti(g).facts_after.condition_compare!.operand.value = 0x21;
    },
    (g) => {
      rti(g).facts_after.condition_compare!.active_flags.zero = false;
    },
    (g) => {
      rti(g).facts.condition_compare = null;
    },
    (g) => {
      entry(g).facts.condition_compare = null;
    },
    (g) => {
      g.call_frames[2]!.parent_frame = 1;
    },
    (g) => {
      g.indirect_pointers[0]!.target_address = null;
    },
    (g) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.address === 0x800c00,
      );
      if (s?.status !== "decoded") throw new Error("Missing RAM return");
      const b = s.instruction.source_bytes[0]!;
      if (!("source" in b) || b.source !== "ram")
        throw new Error("Missing RAM writer");
      b.write_index = 0;
    },
  ],
  "native-nz-clobber": [
    (g) => {
      rti(g).facts_after.condition_compare!.active_flags.negative = false;
    },
    (g) => {
      rti(g).facts_after.condition_value = structuredClone(
        rti(g).facts.condition_value,
      );
    },
  ],
  "native-register-replaced": [
    (g) => {
      rti(g).facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
  ],
  "native-comparison-replaced": [
    (g) => {
      rti(g).facts_after.condition_compare = null;
    },
    (g) => {
      rti(g).facts_after.condition_compare = structuredClone(
        rti(g).facts.condition_compare,
      );
    },
  ],
  "native-status-alias": [
    (g) => {
      rti(g).facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.from_state === rti(g).index,
      )!.frame_index = 1;
    },
  ],
  "native-nested": [
    (g) => {
      rti(g, true).facts_after.condition_compare = null;
    },
    (g) => {
      rti(g).facts_after.condition_compare!.origin_state++;
    },
  ],
  "native-value-zero": [
    (g) => {
      rti(g).facts_after.condition_value = null;
    },
    (g) => {
      rti(g).facts_after.condition_value!.origin_state--;
    },
  ],
  "native-value-split": [
    (g) => {
      rti(g).facts_after.condition_value!.negative = false;
    },
  ],
  "native-bit-test": [
    (g) => {
      const z = rti(g).facts_after.condition_value!.zero;
      if (z === null || !("kind" in z) || z.kind !== "bit-test")
        throw new Error("Missing bit test");
      z.value = 0xf;
    },
  ],
  "native-word-truncated": [
    (g) => {
      rti(g).facts_after.condition_compare = structuredClone(
        entry(g).facts.condition_compare,
      );
    },
  ],
  "native-all-flags-clobbered": [
    (g) => {
      delete rti(g).facts.register_continuity;
    },
  ],
};

it("restores only live original register relations through intact nested RTI frames and discovers their indirect RAM callees", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-return-predicates-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesReturnPredicates(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const name = basename(String(input.path), ".smc").replace(
          "literal-return-predicates-",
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
      programs: 20,
      workflows: 38,
      cutoff_workflows: 18,
      original_unchanged: true,
    });
    expect(rejected).toBe(26);
  } finally {
    await service.close();
  }
}, 90_000);
