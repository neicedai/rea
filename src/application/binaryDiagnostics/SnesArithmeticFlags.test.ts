import { expect, it } from "vitest";
import { basename } from "node:path";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { verifyPackageSnesArithmeticFlags } from "../../../scripts/verify-package-snes-arithmetic-flags.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const op = (g: SnesCodeDiscovery, mnemonic: string, last = false) => {
  const states = g.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    ),
    state = last ? states.at(-1) : states[0];
  if (state?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return state;
};
const restored = (g: SnesCodeDiscovery) => {
  const state = g.states
    .filter(
      (state) =>
        state.status === "decoded" &&
        ["RTI", "PLP"].includes(state.instruction.mnemonic),
    )
    .at(-1);
  if (state?.status !== "decoded") throw new Error("Missing restore");
  return state.facts_after;
};
const support = (g: SnesCodeDiscovery) => {
  const value = restored(g).condition_support;
  if (value === undefined) throw new Error("Missing arithmetic support");
  return value;
};
const branches = (g: SnesCodeDiscovery) =>
  g.states.filter(
    (state) =>
      state.status === "decoded" &&
      ["BCS", "BCC", "BMI", "BPL", "BEQ", "BNE", "BVS", "BVC"].includes(
        state.instruction.mnemonic,
      ),
  );
const second = (g: SnesCodeDiscovery) => {
  const state = branches(g)[1];
  if (state?.status !== "decoded") throw new Error("Missing second branch");
  return state;
};
const fake = (g: SnesCodeDiscovery, mnemonic = "ADC", mask = 0xa10) => {
  restored(g).condition_support = {
    origin_state: op(g, mnemonic).index,
    allowed_mask: mask,
  };
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, readonly Edit[]> = {
  "cmp-nmi-carry-negative": [
    (g) => {
      delete restored(g).condition_support;
    },
    (g) => {
      support(g).allowed_mask = 0x3a;
    },
    (g) => {
      support(g).allowed_mask = 0x18;
    },
    (g) => {
      support(g).origin_state = op(g, "TCD").index;
    },
    (g) => {
      support(g).origin_state = op(g, "PLB", true).index;
    },
    (g) => {
      restored(g).condition_flags.negative = false;
    },
    (g) => {
      op(g, "RTI").instruction.context_after.c = true;
    },
    (g) => {
      restored(g).x_value = 0x80;
    },
    (g) => {
      restored(g).condition_compare = {
        register: "d",
        width: true,
        operand: { known_mask: 255, value: 0x80 },
        active_flags: { negative: true, zero: true, carry: true },
        origin_state: op(g, "CMP").index,
      };
    },
    (g) => {
      const read = op(g, "RTI").data_reads[0];
      if (read?.source !== "ram" || read.write_index === null)
        throw new Error("Missing P");
      g.ram_writes[read.write_index]!.value = 0x31;
    },
  ],
  "adc-nmi-carry-no-overflow": [
    (g) => {
      support(g).allowed_mask = 0xa12;
    },
    (g) => {
      support(g).allowed_mask = 0xa00;
    },
    (g) => {
      support(g).origin_state = op(g, "TCD").index;
    },
    (g) => {
      restored(g).condition_flags.overflow = false;
    },
    (g) => {
      const edge = g.edges.find(
        (edge) =>
          edge.from_state === second(g).index && edge.kind === "branch-taken",
      );
      if (!edge) throw new Error("Missing edge");
      edge.admission = "followed";
    },
  ],
  "adc-php-overflow-negative": [
    (g) => {
      delete restored(g).condition_support;
    },
    (g) => {
      support(g).origin_state = op(g, "PHP").index;
    },
    (g) => {
      const byte = g.stack_bytes.find((byte) => byte.role === "status");
      if (!byte) throw new Error("Missing owned P");
      byte.role = "data";
    },
  ],
  "adc-resaved-zero-no-overflow": [
    (g) => {
      support(g).origin_state = op(g, "PHP", true).index;
    },
    (g) => {
      op(g, "REP", true).facts_after.condition_support = {
        origin_state: op(g, "ADC").index,
        allowed_mask: 0xa10,
      };
    },
    (g) => {
      const bytes = g.stack_bytes.filter((byte) => byte.role === "status");
      if (bytes.length !== 2) throw new Error("Missing saves");
      bytes[1]!.origin_state = bytes[0]!.origin_state;
    },
  ],
  "cmp-independent-index-flags": [
    (g) => {
      fake(g, "CMP", 0x1a);
    },
    (g) => {
      support(g).origin_state = op(g, "CMP").index;
    },
  ],
  "cmp-overwritten-carry": [
    (g) => {
      second(g).context.c = false;
    },
    (g) => {
      second(g).facts.condition_support = {
        origin_state: op(g, "CMP").index,
        allowed_mask: 0x1a,
      };
    },
  ],
  "cmp-overwritten-negative": [
    (g) => {
      second(g).facts.condition_flags.negative = false;
    },
  ],
  "adc-overwritten-overflow": [
    (g) => {
      second(g).facts.condition_flags.overflow = true;
    },
  ],
  "adc-overwritten-status": [
    (g) => {
      fake(g);
    },
    (g) => {
      const edge = g.edges.find(
        (edge) =>
          edge.kind === "return" && edge.from_state === op(g, "RTI").index,
      );
      if (!edge) throw new Error("Missing raw return");
      edge.frame_index = 1;
    },
  ],
  "adc-plain-status": [
    (g) => {
      fake(g);
    },
    (g) => {
      const byte = g.stack_bytes.find(
        (byte) => byte.origin_state === op(g, "PHA", true).index,
      );
      if (!byte) throw new Error("Missing raw P");
      byte.role = "status";
    },
  ],
  "adc-unknown-input-carry": [
    (g) => {
      support(g).allowed_mask = 0x100a;
    },
  ],
  "adc-unknown-operand": [
    (g) => {
      fake(g);
    },
    (g) => {
      op(g, "ADC").data_reads[0]!.cpu_address = 0x2140;
    },
  ],
  "adc-decimal-carry-no-overflow": [
    (g) => {
      fake(g);
    },
    (g) => {
      restored(g).decimal_mode = false;
    },
  ],
  "sbc-irq-borrow-no-overflow": [
    (g) => {
      support(g).allowed_mask = 0x100b;
    },
    (g) => {
      support(g).origin_state = op(g, "TCD").index;
    },
  ],
  "sbc-word-carry-overflow": [
    (g) => {
      support(g).allowed_mask = 0xa10;
    },
  ],
  "adc-overflow-cleared-carry-negative": [
    (g) => {
      support(g).origin_state = op(g, "ADC").index;
    },
    (g) => {
      support(g).allowed_mask = 0xa10;
    },
  ],
  "adc-memory-result-carry-no-overflow": [
    (g) => {
      support(g).origin_state = op(g, "ADC").index;
    },
    (g) => {
      support(g).allowed_mask = 0x2214;
    },
    (g) => {
      const write = g.ram_writes.find((write) => write.ram_offset === 0x900);
      if (!write) throw new Error("Missing memory result");
      write.value = 0;
    },
  ],
};
const returnEdge = (g: SnesCodeDiscovery) => {
  const edge = g.edges.find(
    (edge) => edge.from_state === op(g, "RTI").index && edge.kind === "return",
  );
  if (!edge) throw new Error("Missing interrupt return");
  return edge;
};
const returnTarget = (g: SnesCodeDiscovery) => {
  const edge = returnEdge(g);
  if (edge.to_state === null) throw new Error("Missing return target");
  return g.states[edge.to_state]!;
};
Object.assign(edits, {
  "index-byte-inx-nmi-zero-support": [
    (g: SnesCodeDiscovery) => {
      delete op(g, "INX").facts_after.condition_support;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "INX").facts_after.condition_support!.allowed_mask = 0x2a00;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x2a00;
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "PLB", true).index;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).y_value = 0x80;
    },
  ],
  "index-word-dey-irq-zero-support": [
    (g: SnesCodeDiscovery) => {
      op(g, "DEY").facts_after.condition_support!.origin_state = op(
        g,
        "TAY",
      ).index;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "DEY").facts_after.condition_support!.allowed_mask = 0x2a00;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_value = {
        register: "y",
        width: false,
        origin_state: op(g, "DEY").index,
        negative: true,
        zero: { known_mask: 65535, value: 0 },
      };
    },
    (g: SnesCodeDiscovery) => {
      const load = g.states.find(
        (state) =>
          state.status === "decoded" &&
          state.data_reads.some((read) => read.cpu_address === 0x2140),
      );
      if (load?.status !== "decoded") throw new Error("Missing original input");
      load.data_reads[0]!.cpu_address = 0x2142;
    },
  ],
  "rti-nmi-qualified-compare-carry": [
    (g: SnesCodeDiscovery) => {
      returnTarget(g).context.c = null;
    },
    (g: SnesCodeDiscovery) => {
      returnTarget(g).context.c = false;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "RTI").instruction.context_after.c = null;
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).stack_reads.reverse();
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_compare!.operand.value = 0x81;
    },
    (g: SnesCodeDiscovery) => {
      const edge = g.edges.find(
        (edge) =>
          edge.from_state === op(g, "BCC").index &&
          edge.kind === "branch-taken",
      );
      if (!edge) throw new Error("Missing excluded carry branch");
      edge.admission = "followed";
    },
  ],
  "rti-irq-qualified-compare-unknown-overflow": [
    (g: SnesCodeDiscovery) => {
      restored(g).condition_flags.overflow = false;
    },
    (g: SnesCodeDiscovery) => {
      const edge = returnEdge(g);
      edge.frame_index = null;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_compare!.origin_state = op(g, "TCD").index;
    },
    (g: SnesCodeDiscovery) => {
      const read = op(g, "RTI").data_reads[0];
      if (read?.source !== "ram" || read.write_index === null)
        throw new Error("Missing saved P");
      g.ram_writes[read.write_index]!.value = 0x31;
    },
  ],
});
const copyValue = (g: SnesCodeDiscovery, mnemonic: string, last = false) => {
  const value = op(g, mnemonic, last).facts_after.condition_value;
  if (value === null) throw new Error("Missing retested value");
  return value;
};
const dropCopyAlias = (
  g: SnesCodeDiscovery,
  mnemonic: string,
  field: "x_low" | "d_low",
) => {
  const aliases = op(g, mnemonic).facts_after.register_aliases;
  if (aliases?.[field] === undefined) throw new Error("Missing copy identity");
  delete aliases[field];
};
Object.assign(edits, {
  "tax-byte-nmi": [
    (g: SnesCodeDiscovery) => {
      delete op(g, "TAX").facts_after.condition_support;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "TAX").facts_after.condition_support!.allowed_mask = 0x2a15;
    },
    (g: SnesCodeDiscovery) => {
      dropCopyAlias(g, "TAX", "x_low");
    },
  ],
  "tay-byte-irq": [
    (g: SnesCodeDiscovery) => {
      restored(g).y_value = 0x80;
    },
  ],
  "tax-txa-byte-nmi": [
    (g: SnesCodeDiscovery) => {
      copyValue(g, "TXA").byte_swap = true;
    },
  ],
  "tcd-word-nmi": [
    (g: SnesCodeDiscovery) => {
      copyValue(g, "TCD", true).width = true;
    },
  ],
  "tcd-tdc-word-irq": [
    (g: SnesCodeDiscovery) => {
      dropCopyAlias(g, "TDC", "d_low");
    },
  ],
  "xba-word-sign-php": [
    (g: SnesCodeDiscovery) => {
      copyValue(g, "XBA").byte_swap = true;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x2a15;
    },
  ],
  "bit-byte-zero-nmi": [
    (g: SnesCodeDiscovery) => {
      op(g, "BIT").facts_after.condition_flags.zero = false;
    },
  ],
  "tsb-byte-zero-php": [
    (g: SnesCodeDiscovery) => {
      op(g, "TSB").data_reads[0]!.value = 0x7f;
    },
  ],
  "trb-word-zero-nmi": [
    (g: SnesCodeDiscovery) => {
      const index = op(g, "TRB").ram_writes[0];
      if (index === undefined) throw new Error("Missing TRB write");
      g.ram_writes[index]!.value = 0xff;
    },
  ],
  "pha-pla-byte-nmi": [
    (g: SnesCodeDiscovery) => {
      const byte = g.stack_bytes.find(
        (byte) => byte.origin_state === op(g, "PHA").index,
      );
      if (!byte) throw new Error("Missing original pushed value");
      byte.role = "status";
    },
  ],
  "pha-plx-byte-irq": [
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "PHA").index;
    },
  ],
  "pha-plb-byte-php": [
    (g: SnesCodeDiscovery) => {
      copyValue(g, "PLB").width = false;
    },
  ],
  "and-byte-identity-nmi": [
    (g: SnesCodeDiscovery) => {
      op(g, "AND").instruction.source_bytes[1]!.value = 0x7f;
    },
  ],
  "ora-word-identity-php": [
    (g: SnesCodeDiscovery) => {
      op(g, "ORA").instruction.source_bytes[1]!.value = 1;
    },
  ],
  "tax-word-to-byte-control": [
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa10;
    },
  ],
  "tcd-byte-to-word-control": [
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa10;
    },
  ],
  "bit-byte-different-mask-control": [
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa10;
    },
  ],
  "independent-index-control": [
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa10;
    },
  ],
  "overwritten-p-control": [
    (g: SnesCodeDiscovery) => {
      fake(g, "TAX");
    },
  ],
  "xba-changed-zero-control": [
    (g: SnesCodeDiscovery) => {
      restored(g).condition_flags.zero = false;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x210;
    },
  ],
});
const ownedStatusSlot = (g: SnesCodeDiscovery) => {
  const index = returnEdge(g).stack_reads[0];
  if (index === undefined) throw new Error("Missing owned status slot");
  return g.stack_bytes[index]!;
};
Object.assign(edits, {
  "cmp-byte-native-nmi-pc": [
    (g: SnesCodeDiscovery) => {
      delete restored(g).condition_support;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x3a;
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "LDA", true).index;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "RTI").data_reads[0]!.cpu_address = 0x1feb;
    },
    (g: SnesCodeDiscovery) => {
      ownedStatusSlot(g).role = "data";
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).frame_index = 1;
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).stack_reads = [g.call_frames[1]!.stack_indices[0]!];
    },
    (g: SnesCodeDiscovery) => {
      const read = op(g, "RTI").data_reads[0];
      if (read?.source !== "ram" || read.write_index === null)
        throw new Error("Missing original P witness");
      g.ram_writes[read.write_index]!.byte_facts!.origin_state = op(
        g,
        "LDA",
        true,
      ).index;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_flags.negative = false;
    },
  ],
  "adc-byte-native-nmi-pbr": [
    (g: SnesCodeDiscovery) => {
      returnEdge(g).target_address = 0x800900;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "RTI").data_reads[3]!.cpu_address = 0x1fec;
    },
    (g: SnesCodeDiscovery) => {
      ownedStatusSlot(g).origin_state = op(g, "LDA", true).index;
    },
  ],
  "adc-byte-native-nmi-owned-php": [
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "PHP").index;
    },
    (g: SnesCodeDiscovery) => {
      ownedStatusSlot(g).role = "data";
    },
    (g: SnesCodeDiscovery) => {
      delete op(g, "PLP").facts_after.condition_support;
    },
  ],
  "adc-byte-native-nmi-changed-p-control": [
    (g: SnesCodeDiscovery) => {
      fake(g);
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).frame_index = 1;
    },
  ],
  "cmp-byte-native-nmi-forged-data-p-control": [
    (g: SnesCodeDiscovery) => {
      ownedStatusSlot(g).role = "status";
    },
    (g: SnesCodeDiscovery) => {
      fake(g, "CMP", 0x1a);
    },
  ],
  "adc-byte-native-nmi-independent-php-control": [
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa10;
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "ADC").index;
    },
  ],
  "adc-word-native-irq-to-emulation-pc": [
    (g: SnesCodeDiscovery) => {
      op(g, "RTI").data_reads.reverse();
    },
    (g: SnesCodeDiscovery) => {
      op(g, "RTI").instruction.context_after.e = false;
    },
  ],
  "cmp-byte-emulation-nmi-to-native-pc": [
    (g: SnesCodeDiscovery) => {
      op(g, "RTI").instruction.context_after.x = true;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa;
    },
  ],
  "adc-byte-owned-php-unknown-pc": [
    (g: SnesCodeDiscovery) => {
      delete restored(g).condition_support;
    },
    (g: SnesCodeDiscovery) => {
      ownedStatusSlot(g).role = "data";
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).target_address = 0x808000;
    },
  ],
  "cmp-byte-native-irq-pc": [
    (g: SnesCodeDiscovery) => {
      const predicate = restored(g).condition_compare;
      if (predicate === null) throw new Error("Missing retained X comparison");
      predicate.register = "a";
    },
    (g: SnesCodeDiscovery) => {
      restored(g).x_value = 0x80;
    },
  ],
});
Object.assign(edits, {
  "cmp-word-native-nmi-pc": [
    (g: SnesCodeDiscovery) => {
      restored(g).condition_compare!.byte_sources!.high = "a_low";
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_compare!.operand.value = 0x80;
    },
  ],
  "adc-word-native-nmi-pc": [
    (g: SnesCodeDiscovery) => {
      restored(g).condition_value!.byte_sources!.high = "a_low";
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_value!.zero = {
        kind: "bit-test",
        known_mask: 255,
        value: 0,
      };
    },
  ],
});
const transitionState = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" && ["EOR", "ASL"].includes(s.instruction.mnemonic),
  );
  if (state?.status !== "decoded") throw new Error("Missing flag transform");
  return state;
};
const transitionSupport = (g: SnesCodeDiscovery) => {
  const pair = transitionState(g).facts_after.condition_support;
  if (pair === undefined) throw new Error("Missing transform support");
  return pair;
};
const partialOperandWrite = (g: SnesCodeDiscovery) => {
  const read = transitionState(g).data_reads[0];
  if (read?.source !== "ram" || read.write_index === null)
    throw new Error("Missing partial operand write");
  return g.ram_writes[read.write_index]!;
};
Object.assign(edits, {
  "eor-byte-nmi-carry-positive": [
    (g: SnesCodeDiscovery) => {
      delete transitionState(g).facts_after.condition_support;
    },
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0xa10;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xa10;
    },
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).origin_state = op(g, "ADC").index;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").instruction.source_bytes[1]!.value = 0;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").facts_after.condition_value!.negative = false;
    },
    (g: SnesCodeDiscovery) => {
      g.edges.find(
        (e) => e.from_state === second(g).index && e.kind === "branch-taken",
      )!.admission = "followed";
    },
  ],
  "eor-word-irq-borrow-negative": [
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").facts_after.condition_value!.width = true;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").instruction.source_bytes[2]!.value = 0;
    },
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x2a15;
    },
  ],
  "asl-byte-nmi-carry-overflow": [
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x3f3f;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x3f3f;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "ASL").facts_after.condition_flags.overflow = false;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "ASL").instruction.context_after.c = true;
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "ADC").index;
    },
  ],
  "asl-word-irq-borrow-no-overflow": [
    (g: SnesCodeDiscovery) => {
      delete op(g, "ASL").facts_after.condition_value!.value_snapshot;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "ASL").facts_after.condition_value!.byte_swap = true;
    },
    (g: SnesCodeDiscovery) => {
      second(g).facts.condition_flags.overflow = false;
    },
  ],
  "asl-compound-byte-nmi-zero-overflow": [
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x3f3f;
    },
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x1000;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_flags.overflow = false;
    },
    (g: SnesCodeDiscovery) => {
      second(g).facts.condition_flags.overflow = true;
    },
    (g: SnesCodeDiscovery) => {
      g.edges.find(
        (e) => e.from_state === second(g).index && e.kind === "branch-taken",
      )!.admission = "followed";
    },
  ],
  "asl-compound-word-owned-php": [
    (g: SnesCodeDiscovery) => {
      g.stack_bytes.find((b) => b.origin_state === op(g, "PHP").index)!.role =
        "data";
    },
    (g: SnesCodeDiscovery) => {
      delete restored(g).condition_support;
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "PHP").index;
    },
  ],
  "eor-byte-raw-rti-positive": [
    (g: SnesCodeDiscovery) => {
      returnEdge(g).frame_index = 1;
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).stack_reads = [g.call_frames[1]!.stack_indices[0]!];
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "LDA", true).index;
    },
  ],
  "eor-byte-partial-operand-sign-zero": [
    (g: SnesCodeDiscovery) => {
      transitionState(g).data_reads[0]!.cpu_address = 0x2142;
    },
    (g: SnesCodeDiscovery) => {
      partialOperandWrite(g).byte_facts!.value = 0x80;
    },
  ],
  "eor-byte-partial-operand-sign-one": [
    (g: SnesCodeDiscovery) => {
      transitionState(g).data_reads[0]!.cpu_address = 0x2142;
    },
    (g: SnesCodeDiscovery) => {
      partialOperandWrite(g).byte_facts!.value = 0;
    },
  ],
  "eor-word-to-byte-control": [
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x2005;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").facts_after.condition_value!.width = false;
    },
  ],
  "eor-byte-independent-owner-control": [
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x2005;
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "ADC").index;
    },
  ],
  "asl-bit-extra-mask-control": [
    (g: SnesCodeDiscovery) => {
      transitionSupport(g).allowed_mask = 0x2a;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "BIT").facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 255,
        value: 0x80,
      };
    },
  ],
  "eor-extra-zero-mask-control": [
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").facts_after.condition_flags.zero = true;
    },
    (g: SnesCodeDiscovery) => {
      op(g, "EOR").facts_after.condition_value!.zero = {
        kind: "bit-test",
        known_mask: 255,
        value: 0,
      };
    },
  ],
  "eor-byte-unknown-operand-control": [
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x2005;
    },
    (g: SnesCodeDiscovery) => {
      transitionState(g).data_reads[0]!.cpu_address = 0x2140;
    },
  ],
});
const wordOperation = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ASL", "LSR", "ROL", "ROR", "EOR", "AND"].includes(
        s.instruction.mnemonic,
      ),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing aliased word operation");
  return state;
};
const wordSupport = (g: SnesCodeDiscovery) => {
  const value = wordOperation(g).facts_after.condition_support;
  if (value === undefined) throw new Error("Missing word joint support");
  return value;
};
const savedAliasByte = (g: SnesCodeDiscovery) => {
  const byte = g.stack_bytes.find((b) => b.origin_state === op(g, "PHA").index);
  if (!byte) throw new Error("Missing original eight-bit save");
  return byte;
};
Object.assign(edits, {
  "asl-word-nmi-carry-zero": [
    (g: SnesCodeDiscovery) => {
      delete wordOperation(g).facts.register_aliases;
    },
    (g: SnesCodeDiscovery) => {
      wordSupport(g).allowed_mask = 0x3f;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0x3f;
    },
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts.a_high = 0;
    },
    (g: SnesCodeDiscovery) => {
      savedAliasByte(g).register_identity!.register_byte = "a_high";
    },
    (g: SnesCodeDiscovery) => {
      op(g, "PLA").data_reads[0]!.cpu_address = 0x1fee;
    },
    (g: SnesCodeDiscovery) => {
      wordSupport(g).origin_state = op(g, "LDX").index;
    },
  ],
  "lsr-word-irq-carry-zero": [
    (g: SnesCodeDiscovery) => {
      delete wordOperation(g).facts_after.condition_support;
    },
    (g: SnesCodeDiscovery) => {
      wordSupport(g).allowed_mask = 0xf;
    },
    (g: SnesCodeDiscovery) => {
      support(g).allowed_mask = 0xf;
    },
    (g: SnesCodeDiscovery) => {
      wordOperation(g).instruction.context_before.m = true;
    },
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts.condition_value!.register = "a";
    },
  ],
  "rol-word-raw-rti-carry-zero": [
    (g: SnesCodeDiscovery) => {
      wordOperation(g).instruction.context_before.c = true;
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).frame_index = 1;
    },
    (g: SnesCodeDiscovery) => {
      wordSupport(g).allowed_mask = 7;
    },
    (g: SnesCodeDiscovery) => {
      returnEdge(g).stack_reads = [savedAliasByte(g).index];
    },
  ],
  "ror-word-irq-carry-zero": [
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts_after.condition_flags.negative = true;
    },
    (g: SnesCodeDiscovery) => {
      wordSupport(g).allowed_mask = 0xf;
    },
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts_after.condition_value!.byte_swap = true;
    },
    (g: SnesCodeDiscovery) => {
      savedAliasByte(g).role = "status";
    },
  ],
  "asl-word-owned-php-carry-zero": [
    (g: SnesCodeDiscovery) => {
      g.stack_bytes.find((b) => b.origin_state === op(g, "PHP").index)!.role =
        "data";
    },
    (g: SnesCodeDiscovery) => {
      support(g).origin_state = op(g, "PHA").index;
    },
    (g: SnesCodeDiscovery) => {
      delete restored(g).condition_support;
    },
  ],
  "eor-unequal-byte-mask-zero": [
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts_after.condition_flags.zero = null;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_flags.zero = true;
    },
    (g: SnesCodeDiscovery) => {
      restored(g).condition_support = {
        origin_state: wordOperation(g).index,
        allowed_mask: 0x11,
      };
    },
  ],
  "and-sign-byte-mask-positive-nonzero": [
    (g: SnesCodeDiscovery) => {
      wordSupport(g).allowed_mask = 0x15;
    },
    (g: SnesCodeDiscovery) => {
      second(g).facts.condition_flags.zero = false;
    },
    (g: SnesCodeDiscovery) => {
      delete wordOperation(g).facts.register_aliases;
    },
  ],
  "asl-independent-word-control": [
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g: SnesCodeDiscovery) => {
      wordSupport(g).allowed_mask = 0x37;
    },
  ],
  "ror-replaced-low-control": [
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts.register_aliases = { a_high: "a_low" };
    },
    (g: SnesCodeDiscovery) => {
      const replacement = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "LDA" &&
          s.data_reads[0]?.cpu_address === 0x2141,
      );
      if (replacement?.status !== "decoded")
        throw new Error("Missing independent replacement");
      replacement.data_reads[0]!.cpu_address = 0x2140;
    },
  ],
  "ror-input-carry-control": [
    (g: SnesCodeDiscovery) => {
      wordOperation(g).instruction.context_before.c = false;
    },
    (g: SnesCodeDiscovery) => {
      wordOperation(g).facts_after.condition_flags.negative = false;
    },
  ],
  "eor-equal-byte-mask-owned-php-control": [
    (g: SnesCodeDiscovery) => {
      restored(g).condition_flags.zero = false;
    },
  ],
});
it("preserves arithmetic support after carrier loss and propagates qualified interrupt return context", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-arithmetic-flags-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesArithmeticFlags(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-arithmetic-flags-",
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
      programs: 138,
      workflows: 200,
      cutoff_workflows: 62,
      original_unchanged: true,
    });
    expect(rejected).toBe(200);
  } finally {
    await service.close();
  }
}, 120_000);
