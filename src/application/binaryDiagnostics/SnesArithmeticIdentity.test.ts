import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesArithmeticIdentity } from "../../../scripts/verify-package-snes-arithmetic-identity.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const decoded = (g: SnesCodeDiscovery, mnemonic: string) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return state;
};
const producer = (g: SnesCodeDiscovery, carry?: boolean, decimal?: boolean) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ADC", "SBC", "CMP", "CPX", "DEX", "DEY", "DEC"].includes(
        s.instruction.mnemonic,
      ) &&
      (carry === undefined || s.context.c === carry) &&
      (decimal === undefined || s.facts.decimal_mode === decimal),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing arithmetic producer");
  return state;
};
const restore = (g: SnesCodeDiscovery, decimal?: boolean) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["RTI", "PLP"].includes(s.instruction.mnemonic) &&
      (decimal === undefined || s.facts_after.decimal_mode === decimal),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing status restoration");
  return state;
};
const support = (
  g: SnesCodeDiscovery,
  atRestore = false,
  decimal?: boolean,
) => {
  const value = (
    atRestore ? restore(g, decimal) : producer(g, undefined, decimal)
  ).facts_after.condition_support;
  if (value === undefined) throw new Error("Missing arithmetic support");
  return value;
};
const savedByte = (g: SnesCodeDiscovery, mnemonic: string) => {
  const value = g.stack_bytes.find(
    (b) => b.origin_state === decoded(g, mnemonic).index,
  );
  if (!value) throw new Error("Missing original " + mnemonic + " byte");
  return value;
};
const returnEdge = (g: SnesCodeDiscovery) => {
  const edge = g.edges.find(
    (e) => e.kind === "return" && e.from_state === restore(g).index,
  );
  if (!edge) throw new Error("Missing interrupt return");
  return edge;
};
const memoryWrite = (g: SnesCodeDiscovery, index = 0) => {
  const read = producer(g).data_reads[index];
  if (read?.source !== "ram" || read.write_index === null)
    throw new Error("Missing original RAM operand");
  return g.ram_writes[read.write_index]!;
};
const edits: Record<string, ((g: SnesCodeDiscovery) => void)[]> = {
  "adc-word-nmi-zero": [
    (g) => {
      delete producer(g).facts.register_aliases;
    },
    (g) => {
      support(g).allowed_mask = 0x101b;
    },
    (g) => {
      support(g, true).allowed_mask = 0x101b;
    },
    (g) => {
      producer(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      producer(g).facts_after.condition_flags.overflow = null;
    },
    (g) => {
      savedByte(g, "PHA").register_identity!.register_byte = "a_high";
    },
    (g) => {
      decoded(g, "PLA").data_reads[0]!.cpu_address = 0x1fee;
    },
    (g) => {
      support(g).origin_state = decoded(g, "LDX").index;
    },
  ],
  "adc-word-irq-overflow": [
    (g) => {
      producer(g).facts_after.condition_flags.overflow = true;
    },
    (g) => {
      decoded(g, "BVS").facts.condition_flags.overflow = true;
    },
    (g) => {
      const edge = g.edges.find(
        (e) =>
          e.from_state === decoded(g, "BVS").index && e.kind === "branch-taken",
      );
      if (!edge) throw new Error("Missing excluded overflow edge");
      edge.admission = "followed";
    },
  ],
  "sbc-word-irq-zero": [
    (g) => {
      producer(g).facts.a_high = 0;
    },
    (g) => {
      support(g).allowed_mask = 0x23a;
    },
    (g) => {
      restore(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      producer(g).instruction.context_before.c = false;
    },
  ],
  "sbc-word-nmi-overflow": [
    (g) => {
      restore(g).facts_after.condition_flags.overflow = true;
    },
    (g) => {
      support(g, true).origin_state = decoded(g, "LDA").index;
    },
  ],
  "adc-word-owned-php-zero": [
    (g) => {
      savedByte(g, "PHP").role = "data";
    },
    (g) => {
      restore(g).data_reads[0]!.cpu_address = 0x1fee;
    },
    (g) => {
      support(g, true).origin_state = restore(g).index - 1;
    },
  ],
  "sbc-word-owned-php-overflow": [
    (g) => {
      delete producer(g).facts.register_aliases;
    },
    (g) => {
      delete restore(g).facts_after.condition_support;
    },
  ],
  "adc-word-raw-rti-overflow": [
    (g) => {
      returnEdge(g).frame_index = 1;
    },
    (g) => {
      returnEdge(g).stack_reads = [savedByte(g, "PHA").index];
    },
    (g) => {
      restore(g).data_reads[0]!.cpu_address = 0x1feb;
    },
  ],
  "sbc-word-raw-rti-zero": [
    (g) => {
      returnEdge(g).target_address = g.call_frames[1]!.return_address;
    },
    (g) => {
      support(g, true).origin_state = restore(g).index - 1;
    },
  ],
  "adc-independent-word-control": [
    (g) => {
      producer(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g) => {
      support(g).allowed_mask = 0x13;
    },
    (g) => {
      producer(g).facts_after.condition_flags.zero = false;
    },
  ],
  "sbc-independent-word-control": [
    (g) => {
      producer(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g) => {
      support(g, true).allowed_mask = 0x32;
    },
  ],
  "adc-replaced-low-control": [
    (g) => {
      producer(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g) => {
      const state = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "LDA" &&
          s.data_reads[0]?.cpu_address === 0x2141,
      );
      if (state?.status !== "decoded")
        throw new Error("Missing independent A.low replacement");
      state.data_reads[0]!.cpu_address = 0x2140;
    },
    (g) => {
      support(g).allowed_mask = 0x13;
    },
  ],
  "sbc-replaced-low-owned-php-control": [
    (g) => {
      producer(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g) => {
      support(g, true).allowed_mask = 0x32;
    },
  ],
  "adc-byte-width-control": [
    (g) => {
      producer(g).instruction.context_before.m = false;
    },
    (g) => {
      support(g).allowed_mask = 0x13;
    },
    (g) => {
      producer(g).facts_after.condition_flags.negative = true;
    },
  ],
  "sbc-byte-width-control": [
    (g) => {
      producer(g).instruction.context_before.m = false;
    },
    (g) => {
      support(g, true).allowed_mask = 0x32;
    },
  ],
  "adc-independent-operand-control": [
    (g) => {
      producer(g).data_reads[1]!.cpu_address = 0x900;
    },
    (g) => {
      memoryWrite(g).byte_facts!.known_mask = 255;
    },
    (g) => {
      support(g).allowed_mask = 0x13;
    },
  ],
  "sbc-independent-operand-control": [
    (g) => {
      const reads = producer(g).data_reads;
      if (reads[0]?.source !== "ram" || reads[1]?.source !== "ram")
        throw new Error("Missing independent operand lanes");
      reads[1].write_index = reads[0].write_index;
    },
    (g) => {
      support(g).allowed_mask = 0x32;
    },
  ],
  "adc-unknown-carry-overflow-control": [
    (g) => {
      producer(g, true).instruction.context_before.c = false;
    },
    (g) => {
      producer(g, true).facts_after.condition_support!.allowed_mask = 0x13;
    },
    (g) => {
      const state = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "RTI" &&
          s.facts_after.condition_support?.allowed_mask === 0x1013,
      );
      if (state?.status !== "decoded")
        throw new Error("Missing input C1 status");
      state.facts_after.condition_support!.allowed_mask = 0x13;
    },
  ],
  "sbc-unknown-carry-overflow-control": [
    (g) => {
      producer(g, false).facts_after.condition_support!.allowed_mask = 0x32;
    },
    (g) => {
      producer(g, false).instruction.context_before.c = true;
    },
  ],
  "adc-set-carry-overflow-control": [
    (g) => {
      producer(g).instruction.context_before.c = false;
    },
    (g) => {
      producer(g).facts_after.condition_flags.overflow = false;
    },
  ],
  "sbc-clear-carry-overflow-control": [
    (g) => {
      producer(g).instruction.context_before.c = true;
    },
    (g) => {
      support(g, true).allowed_mask = 0x32;
    },
  ],
  "adc-decimal-overflow-control": [
    (g) => {
      producer(g).facts.decimal_mode = false;
    },
    (g) => {
      support(g).allowed_mask = 0x13;
    },
    (g) => {
      support(g, true).allowed_mask = 0x13;
    },
  ],
  "adc-unknown-decimal-overflow-control": [
    (g) => {
      producer(g, undefined, true).facts.decimal_mode = false;
    },
    (g) => {
      support(g, false, true).allowed_mask = 0x13;
    },
    (g) => {
      restore(g, true).facts_after.decimal_mode = false;
    },
  ],
  "sbc-decimal-precorrection-overflow-control": [
    (g) => {
      support(g).allowed_mask = 0x100b;
    },
    (g) => {
      support(g, true).allowed_mask = 0x100b;
    },
    (g) => {
      producer(g).facts_after.condition_flags.negative = true;
    },
  ],
  "sbc-unknown-decimal-precorrection-overflow-control": [
    (g) => {
      support(g, false, true).allowed_mask = 0x100b;
    },
    (g) => {
      support(g, true, true).allowed_mask = 0x100b;
    },
    (g) => {
      producer(g, undefined, true).facts.decimal_mode = false;
    },
  ],
  "adc-decimal-zero": [
    (g) => {
      producer(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      restore(g).facts_after.condition_flags.zero = true;
    },
  ],
  "adc-unknown-decimal-zero": [
    (g) => {
      producer(g, undefined, false).facts_after.condition_flags.overflow = true;
    },
    (g) => {
      restore(g, true).facts_after.condition_flags.zero = null;
    },
  ],
  "sbc-decimal-zero": [
    (g) => {
      support(g).allowed_mask = 0x23a;
    },
    (g) => {
      restore(g).facts_after.condition_flags.zero = true;
    },
  ],
  "sbc-unknown-decimal-zero": [
    (g) => {
      support(g, false, true).allowed_mask = 0x23a;
    },
    (g) => {
      restore(g, false).facts_after.condition_flags.zero = null;
    },
  ],
  "cmp-word-alias-zero": [
    (g) => {
      delete producer(g).facts.register_aliases;
    },
    (g) => {
      support(g).allowed_mask = 0x3a;
    },
    (g) => {
      producer(g).facts_after.condition_compare!.register = "x";
    },
    (g) => {
      restore(g).facts_after.condition_compare = structuredClone(
        producer(g).facts_after.condition_compare,
      );
    },
  ],
  "dex-word-nmi-zero": [
    (g) => {
      delete producer(g).facts.register_aliases;
    },
    (g) => {
      producer(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      producer(g).facts_after.condition_support = {
        origin_state: producer(g).index,
        allowed_mask: 0x11,
      };
    },
    (g) => {
      restore(g).facts_after.condition_support = {
        origin_state: producer(g).index,
        allowed_mask: 0x15,
      };
    },
  ],
  "dey-word-irq-zero": [
    (g) => {
      producer(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g) => {
      producer(g).facts_after.condition_flags.zero = true;
    },
    (g) => {
      producer(g).facts.y_value = 1;
    },
  ],
  "cpx-word-independent-a-zero": [
    (g) => {
      delete producer(g).facts.register_aliases;
    },
    (g) => {
      producer(g).facts.register_aliases = { a_high: "a_low", x_high: "x_low" };
    },
    (g) => {
      support(g).allowed_mask = 0x3a;
    },
    (g) => {
      producer(g).facts_after.condition_compare!.register = "a";
    },
  ],
  "memory-dec-independent-control": [
    (g) => {
      support(g).allowed_mask = 0x11;
    },
    (g) => {
      producer(g).data_reads[1]!.cpu_address = 0x2141;
    },
    (g) => {
      memoryWrite(g).value = 0;
    },
  ],
};
it("proves actual byte-identity arithmetic through saved status without borrowing independent operands or frame credit", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-arithmetic-identity-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesArithmeticIdentity(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-arithmetic-identity-",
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
      programs: 33,
      workflows: 57,
      cutoff_workflows: 24,
      original_unchanged: true,
    });
    expect(rejected).toBe(94);
  } finally {
    await service.close();
  }
}, 180_000);
