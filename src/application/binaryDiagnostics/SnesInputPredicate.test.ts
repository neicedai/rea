import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesInputPredicate } from "../../../scripts/verify-package-snes-input-predicate.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const arithmetic = (
  g: SnesCodeDiscovery,
  carry?: boolean,
  decimal?: boolean,
) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ADC", "SBC", "CMP", "CPX", "DEC", "DEY", "INC"].includes(
        s.instruction.mnemonic,
      ) &&
      (carry === undefined || s.context.c === carry) &&
      (decimal === undefined || s.facts.decimal_mode === decimal),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual arithmetic input");
  return state;
};
const decoded = (g: SnesCodeDiscovery, mnemonic: string) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (state?.status !== "decoded") throw new Error("Missing " + mnemonic);
  return state;
};
const restore = (g: SnesCodeDiscovery, decimal?: boolean) => {
  const states = g.states.filter(
    (s) =>
      s.status === "decoded" &&
      ["RTI", "PLP"].includes(s.instruction.mnemonic) &&
      (decimal === undefined || s.facts_after.decimal_mode === decimal),
  );
  const state =
    states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    ) ?? states.at(-1);
  if (state?.status !== "decoded")
    throw new Error("Missing original status restoration");
  return state;
};
const value = (g: SnesCodeDiscovery) => {
  const input = arithmetic(g).facts.condition_value;
  if (input === null) throw new Error("Missing old tested value");
  return input;
};
const zero = (g: SnesCodeDiscovery) => {
  const test = value(g).zero;
  if (test === null || !("kind" in test) || test.kind !== "bit-test")
    throw new Error("Missing masked old Z");
  return test;
};
const snapshot = (g: SnesCodeDiscovery) => {
  const bits = value(g).value_snapshot;
  if (bits === undefined)
    throw new Error("Missing original known high snapshot");
  return bits;
};
const requiredSplitSource = (g: SnesCodeDiscovery) => {
  const input = value(g);
  if (input.register !== null)
    throw new Error("Missing partial old byte source");
  return input.byte_sources;
};
const setSupport = (
  g: SnesCodeDiscovery,
  mask: number,
  atRestore = false,
  carry?: boolean,
  decimal?: boolean,
) => {
  const op = arithmetic(g, carry, decimal),
    state = atRestore ? restore(g, decimal) : op;
  state.facts_after.condition_support = {
    origin_state: op.index,
    allowed_mask: mask,
  };
};
const statusByte = (g: SnesCodeDiscovery, decimal?: boolean) => {
  const state = restore(g, decimal),
    edge = g.edges.find(
      (e) => e.kind === "return" && e.from_state === state.index,
    );
  const index =
    state.instruction.mnemonic === "RTI"
      ? edge?.stack_reads[0]
      : state.facts.stack_index;
  if (typeof index !== "number" || g.stack_bytes[index] === undefined)
    throw new Error("Missing physical original P");
  return g.stack_bytes[index];
};
const ramReadWrite = (g: SnesCodeDiscovery, bit = false) => {
  const read = (bit ? decoded(g, "BIT") : arithmetic(g)).data_reads[0];
  if (read?.source !== "ram" || read.write_index === null)
    throw new Error("Missing actual original RAM writer");
  const write = g.ram_writes[read.write_index];
  if (write === undefined) throw new Error("Missing actual original RAM write");
  return write;
};
const branchEdge = (g: SnesCodeDiscovery) => {
  const state = decoded(g, "BEQ"),
    edge = g.edges.find(
      (e) => e.from_state === state.index && e.kind === "branch-taken",
    );
  if (edge === undefined) throw new Error("Missing actual branch admission");
  return edge;
};
const verifySnapshotZeroInput = (g: SnesCodeDiscovery) => {
  const op = arithmetic(g),
    input = op.facts.condition_value,
    producer = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "BIT",
    );
  if (
    input === null ||
    input.zero === null ||
    !("kind" in input.zero) ||
    producer?.status !== "decoded"
  )
    throw new Error("Missing original masked snapshot source");
  expect(input.register).toBe(null);
  expect(input.byte_sources).toEqual({ low: "a_low", high: null });
  expect(input.width).toBe(false);
  expect(input.origin_state).toBe(producer.index);
  expect(input.zero).toEqual(producer.facts_after.condition_value!.zero);
  expect(input.value_snapshot).toEqual({ known_mask: 0xff00, value: 0 });
  expect(op.facts.a_high).toBe(0x40);
  expect(op.facts.condition_flags.zero).toBe(false);
  expect(producer.instruction.source_bytes.map((b) => b.value)).toEqual([
    0x89, 0x0f, 0x0f,
  ]);
  // A.high=40 is independent of the original known-zero high byte. It cannot satisfy old BIT.
  expect(0x0010 & 0x0f0f).toBe(0);
  expect(0x4010 & 0x400f).toBe(0x4000);
  expect((0x4010 + 0xbff0) & 65535).toBe(0);
  expect((0x4011 + 0xbff0) & 65535).toBe(1);
};

const edits: Record<string, ((g: SnesCodeDiscovery) => void)[]> = {
  "masked-bit-adc10": [
    (g) => {
      zero(g).value = 14;
    },
    (g) => {
      setSupport(g, 0x101b);
    },
    (g) => {
      setSupport(g, 0x101b, true);
    },
    (g) => {
      arithmetic(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      branchEdge(g).admission = "followed";
    },
  ],
  "masked-bit-adc01-control": [
    (g) => {
      setSupport(g, 0x1013);
    },
    (g) => {
      const edge = g.edges.find((e) => {
        const state = g.states[e.from_state];
        return (
          e.kind === "return" &&
          state?.status === "decoded" &&
          state.instruction.mnemonic === "RTS"
        );
      });
      if (!edge) throw new Error("Missing child return");
      edge.frame_index = null;
    },
  ],
  "word-adc0010-irq": [
    (g) => {
      value(g).width = true;
    },
    (g) => {
      setSupport(g, 0x101b);
    },
    (g) => {
      restore(g).data_reads[0]!.cpu_address = 0x1feb;
    },
  ],
  "sbc10-irq": [
    (g) => {
      arithmetic(g).instruction.context_before.c = false;
    },
    (g) => {
      setSupport(g, 0x23a);
    },
    (g) => {
      restore(g).facts_after.condition_flags.zero = null;
    },
  ],
  "cmp10-native-nmi": [
    (g) => {
      arithmetic(g).facts_after.condition_compare!.register = "x";
    },
    (g) => {
      setSupport(g, 0x3a);
    },
  ],
  "cpx10-current-x-irq": [
    (g) => {
      value(g).register = "a";
    },
    (g) => {
      arithmetic(g).facts_after.condition_compare!.register = "a";
    },
    (g) => {
      const op = arithmetic(g),
        replacement = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.index < op.index &&
            s.data_reads[0]?.cpu_address === 0x2142,
        );
      if (replacement?.status !== "decoded")
        throw new Error("Missing independent current A");
      replacement.data_reads[0]!.cpu_address = 0x2140;
    },
    (g) => {
      arithmetic(g).instruction.context_before.c = true;
    },
  ],
  "acc-dec-input-mask0e": [
    (g) => {
      arithmetic(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      setSupport(g, 0x15);
    },
    (g) => {
      arithmetic(g).instruction.context_after.c = true;
    },
  ],
  "dey-input-mask0e-irq": [
    (g) => {
      value(g).register = "a";
    },
    (g) => {
      arithmetic(g).facts_after.condition_flags.zero = null;
    },
    (g) => {
      arithmetic(g).facts.y_value = 1;
    },
  ],
  "adc10-owned-php": [
    (g) => {
      statusByte(g).role = "data";
    },
    (g) => {
      restore(g).data_reads[0]!.cpu_address = 0x1fee;
    },
    (g) => {
      restore(g).facts_after.condition_support!.origin_state = restore(g).index;
    },
  ],
  "adc10-unknown-carry-control": [
    (g) => {
      setSupport(g, 0x101b, false, false);
    },
    (g) => {
      setSupport(g, 0x1013, false, true);
    },
    (g) => {
      statusByte(g).status_context!.c = false;
    },
  ],
  "adc10-decimal-irq-control": [
    (g) => {
      arithmetic(g).facts.decimal_mode = false;
    },
    (g) => {
      setSupport(g, 0x1013);
    },
  ],
  "adc10-unknown-decimal-control": [
    (g) => {
      arithmetic(g, undefined, true).facts.decimal_mode = false;
    },
    (g) => {
      setSupport(g, 0x101b, false, undefined, false);
    },
    (g) => {
      restore(g, true).facts_after.condition_flags.zero = false;
    },
  ],
  "adc10-current-a-replaced-control": [
    (g) => {
      arithmetic(g).facts.a_low = 1;
    },
    (g) => {
      value(g).register = "a";
    },
    (g) => {
      arithmetic(g).facts_after.a_low = 1;
    },
  ],
  "word-adc-lost-high-control": [
    (g) => {
      requiredSplitSource(g).high = "a_high";
    },
    (g) => {
      zero(g).value = 15;
    },
    (g) => {
      setSupport(g, 0x12);
    },
  ],
  "adc10-hidden-high-control": [
    (g) => {
      delete value(g).byte_swap;
    },
    (g) => {
      arithmetic(g).facts.a_high = 0;
    },
    (g) => {
      setSupport(g, 0x1013);
    },
  ],
  "adc10-optional-bit-operand-control": [
    (g) => {
      const facts = ramReadWrite(g, true).byte_facts;
      if (facts === null) throw new Error("Missing optional RAM operand bits");
      facts.known_mask = 255;
    },
    (g) => {
      decoded(g, "BIT").data_reads[0]!.cpu_address = 0x901;
    },
    (g) => {
      value(g).zero = { kind: "bit-test", known_mask: 255, value: 1 };
    },
  ],
  "adc00-independent-bit-n-control": [
    (g) => {
      value(g).negative = true;
    },
    (g) => {
      arithmetic(g).facts_after.condition_flags.negative = false;
    },
    (g) => {
      arithmetic(g).facts_after.condition_flags.zero = null;
    },
  ],
  "adc10-overwritten-z-control": [
    (g) => {
      value(g).zero = { kind: "bit-test", known_mask: 255, value: 15 };
    },
    (g) => {
      setSupport(g, 0x1013);
    },
  ],
  "memory-dec-independent-a-control": [
    (g) => {
      arithmetic(g).data_reads[0]!.cpu_address = 0x2140;
    },
    (g) => {
      const index = arithmetic(g).ram_writes[0];
      if (index === undefined) throw new Error("Missing memory DEC write");
      g.ram_writes[index]!.value = 1;
    },
    (g) => {
      arithmetic(g).facts_after.a_low = 0;
    },
  ],
  "cmp01-legal-zero-control": [
    (g) => {
      arithmetic(g).facts_after.condition_compare!.operand.value = 0x10;
    },
    (g) => {
      setSupport(g, 0x32);
    },
  ],
  "sbc10-decimal-irq": [
    (g) => {
      arithmetic(g).facts.decimal_mode = false;
    },
    (g) => {
      setSupport(g, 0x23a);
    },
    (g) => {
      restore(g).facts_after.decimal_mode = false;
    },
  ],
  "sbc10-unknown-decimal": [
    (g) => {
      arithmetic(g, undefined, true).facts.decimal_mode = false;
    },
    (g) => {
      setSupport(g, 0x23a, false, undefined, false);
    },
    (g) => {
      statusByte(g, true).status_decimal_mode = false;
    },
  ],
  "acc-inc-preserves-cv-control": [
    (g) => {
      arithmetic(g).instruction.context_before.c = false;
    },
    (g) => {
      arithmetic(g).instruction.context_after.c = false;
    },
    (g) => {
      arithmetic(g).facts_after.condition_flags.overflow = false;
    },
  ],
  "word-snapshot-high-zero-adc": [
    (g) => {
      snapshot(g).known_mask = 0x0f00;
    },
    (g) => {
      snapshot(g).value = 0x4000;
    },
    (g) => {
      // Borrowing replacement A.high=40 would incorrectly admit the zero preimage4010.
      value(g).zero = { kind: "bit-test", known_mask: 65535, value: 0x400f };
    },
    (g) => {
      setSupport(g, 0x1a);
    },
    (g) => {
      arithmetic(g).facts.a_high = 0;
    },
  ],
};
it("preserves qualified arithmetic input tests through original status and RAM call frames", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-input-predicate-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesInputPredicate(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const name = basename(String(input.path), ".smc").replace(
          "literal-input-predicate-",
          "",
        );
        if (name === "word-snapshot-high-zero-adc") {
          const graph = evidence.normalized_result.discovery;
          if (graph.status !== "derived")
            throw new Error("Missing snapshot graph");
          verifySnapshotZeroInput(graph);
        }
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
      programs: 24,
      workflows: 34,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(72);
  } finally {
    await service.close();
  }
}, 180_000);
