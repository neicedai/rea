import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesPlpPredicates } from "../../../scripts/verify-package-snes-plp-predicates.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const pull = (g: SnesCodeDiscovery, last = false) => {
  const all = g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    ),
    s = last ? all.at(-1) : all[0];
  if (s?.status !== "decoded") throw new Error("Missing PLP");
  return s;
};
const php = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "PHP",
  );
  if (s?.status !== "decoded") throw new Error("Missing original PHP");
  return s;
};
const comparison = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["CMP", "CPX", "CPY"].includes(s.instruction.mnemonic),
  );
  if (s?.status !== "decoded") throw new Error("Missing comparison");
  return s.facts_after.condition_compare;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "native-compare-only": [
    (g) => {
      delete php(g).facts_after.register_continuity;
    },
    (g) => {
      delete pull(g).facts.register_continuity;
    },
    (g) => {
      pull(g).facts.register_continuity!.x_low = {
        save_index: pull(g).facts.register_continuity!.head,
        register_byte: "y_low",
      };
    },
    (g) => {
      pull(g).facts_after.condition_compare = null;
    },
    (g) => {
      pull(g).facts_after.condition_compare = structuredClone(
        pull(g).facts.condition_compare,
      );
    },
    (g) => {
      pull(g).facts_after.register_continuity = structuredClone(
        pull(g).facts.register_continuity!,
      );
    },
  ],
  "native-nested-compare": [
    (g) => {
      delete g.stack_bytes.filter((b) => b.role === "status")[1]!
        .register_parent_index;
    },
    (g) => {
      pull(g).facts_after.register_continuity!.floor =
        pull(g).facts.register_continuity!.head;
    },
  ],
  "native-handler-php-compare": [
    (g) => {
      delete g.stack_bytes.find((b) => b.role === "status")!
        .register_parent_index;
    },
    (g) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
      );
      if (s?.status !== "decoded") throw new Error("Missing RTI");
      s.facts_after.condition_compare = null;
    },
  ],
  "native-reload-x": [
    (g) => {
      pull(g).facts.register_continuity!.x_low = {
        save_index: php(g).facts_after.register_continuity!.head,
        register_byte: "x_low",
      };
    },
    (g) => {
      pull(g).facts_after.condition_compare = structuredClone(comparison(g));
    },
  ],
  "native-reload-a": [
    (g) => {
      pull(g).facts.register_continuity!.a_low = {
        save_index: php(g).facts_after.register_continuity!.head,
        register_byte: "a_low",
      };
    },
    (g) => {
      pull(g).facts_after.condition_value = structuredClone(
        php(g).facts.condition_value,
      );
    },
  ],
  "native-word-flags-truncated": [
    (g) => {
      pull(g).facts.register_continuity!.x_high = {
        save_index: php(g).facts_after.register_continuity!.head,
        register_byte: "x_high",
      };
    },
  ],
  "native-cpx": [
    (g) => {
      pull(g).facts_after.condition_compare = null;
    },
    (g) => {
      pull(g).facts_after.condition_compare!.origin_state--;
    },
    (g) => {
      pull(g).facts_after.condition_compare!.register = "y";
    },
    (g) => {
      pull(g).facts_after.condition_compare!.width = false;
    },
    (g) => {
      pull(g).facts_after.condition_compare!.operand.value = 0x21;
    },
    (g) => {
      pull(g).facts_after.condition_compare!.active_flags.zero = false;
    },
    (g) => {
      php(g).facts.condition_compare = null;
    },
    (g) => {
      pull(g).facts.condition_compare = null;
    },
    (g) => {
      const b = pull(g).data_reads[0]!;
      if (b.source !== "ram") throw new Error("Missing physical P read");
      b.write_index = 0;
    },
    (g) => {
      g.call_frames[1]!.parent_frame = null;
    },
    (g) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.address === 0x800c00,
      );
      if (s?.status !== "decoded") throw new Error("Missing RAM callee");
      const b = s.instruction.source_bytes[0]!;
      if (!("source" in b) || b.source !== "ram")
        throw new Error("Missing RAM writer");
      b.write_index = 0;
    },
  ],
  "native-partial-flags": [
    (g) => {
      pull(g).facts_after.condition_value = structuredClone(
        pull(g).facts.condition_value,
      );
    },
  ],
  "native-nested-php": [
    (g) => {
      pull(g, true).facts_after.condition_compare = null;
    },
  ],
  "native-word-truncated": [
    (g) => {
      pull(g).facts_after.condition_compare = structuredClone(comparison(g));
    },
  ],
  "native-status-alias": [
    (g) => {
      pull(g).facts_after.condition_compare = structuredClone(comparison(g));
    },
    (g) => {
      pull(g).facts_after.frame_index = 0;
    },
  ],
  "native-raw-repush": [
    (g) => {
      pull(g).facts_after.condition_compare = structuredClone(comparison(g));
    },
  ],
  "native-data-status": [
    (g) => {
      pull(g).facts_after.condition_compare = structuredClone(comparison(g));
    },
  ],
  "native-opaque": [
    (g) => {
      g.stack_bytes.find((b) => b.role === "status")!.physical_address = 0x1f80;
    },
    (g) => {
      pull(g).facts_after.sp_value = 0x1f80;
    },
  ],
  "native-interrupt-status": [
    (g) => {
      pull(g).facts_after.condition_compare = null;
    },
    (g) => {
      pull(g).facts_after.frame_index = 1;
    },
    (g) => {
      g.call_frames[2]!.parent_frame = 1;
    },
    (g) => {
      g.call_frames[2]!.caller_stack_height = 3;
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.frame_index === 0,
      )!.frame_index = 1;
    },
  ],
  "native-handler-php": [
    (g) => {
      pull(g).facts_after.interrupt_disable = false;
    },
    (g) => {
      pull(g).facts_after.decimal_mode = true;
    },
    (g) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
      );
      if (s?.status !== "decoded") throw new Error("Missing RTI");
      s.facts_after.condition_compare = null;
    },
  ],
  "native-value-split": [
    (g) => {
      pull(g).facts_after.condition_value!.negative = false;
    },
  ],
  "native-zero": [
    (g) => {
      pull(g).facts_after.condition_value = null;
    },
  ],
  "native-interrupt-decimal": [
    (g) => {
      const e = g.edges.find(
        (e) => e.kind === "return" && e.frame_index === null,
      );
      if (e === undefined) throw new Error("Missing unproved decimal teardown");
      e.frame_index = 0;
    },
  ],
};

it("restores only owned PHP or interrupt P sources through PLP and preserves actual RAM call and return proofs", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-plp-predicates-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesPlpPredicates(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-plp-predicates-",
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
      programs: 35,
      workflows: 67,
      cutoff_workflows: 32,
      original_unchanged: true,
    });
    expect(rejected).toBe(46);
  } finally {
    await service.close();
  }
}, 90_000);
