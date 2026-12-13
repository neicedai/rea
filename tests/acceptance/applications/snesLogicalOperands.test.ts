import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesLogicalOperands } from "../../../scripts/verify-package-snes-logical-operands.mjs";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
type Evidence = Awaited<ReturnType<Delivery["invoke"]>>;
const operation = (g: SnesCodeDiscovery, name: string) => {
  const mnemonic = name.startsWith("eor-")
      ? "EOR"
      : name.startsWith("and-")
        ? "AND"
        : name.startsWith("ora-")
          ? "ORA"
          : name.startsWith("bit-")
            ? "BIT"
            : name.startsWith("tsb-")
              ? "TSB"
              : "TRB",
    s = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === mnemonic &&
        s.data_reads.some(
          (r) =>
            (r.source === "ram" || r.source === "wram-port") &&
            r.ram_offset === 0x900,
        ),
    );
  if (s?.status !== "decoded")
    throw new Error("Missing actual " + mnemonic + " RAM producer");
  return s;
};

function mutateOperandCopy(g: SnesCodeDiscovery, name: string) {
  const op = operation(g, name),
    aliases = op.facts_after.register_ram_aliases;
  if (!aliases) throw new Error("Missing actual RHS result relation");
  switch (name) {
    case "and-byte-rhs-eor-nmi":
      delete op.facts_after.register_ram_aliases;
      break;
    case "ora-word-rhs-eor-irq":
      aliases.a_high = 0x900;
      break;
    case "eor-byte-rhs-eor-nmi":
      op.facts_after.a_low = 0;
      break;
    case "ora-byte-independent-overwrite-control": {
      const consumer = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "EOR" &&
          s.data_reads.some(
            (r) => r.source === "ram" && r.ram_offset === 0x900,
          ),
      );
      if (consumer?.status !== "decoded")
        throw new Error("Missing actual independent replacement consumer");
      consumer.facts.register_ram_aliases = {
        ...consumer.facts.register_ram_aliases,
        a_low: 0x900,
      };
      break;
    }
    case "and-word-partial-copy-control":
      aliases.a_high = 0x901;
      break;
    case "ora-wram-port-actual-read-nmi":
      aliases.a_low = 0x901;
      break;
    case "ora-rhs-reconnects-carry-negative-irq": {
      const support = op.facts_after.condition_support;
      if (!support) throw new Error("Missing actual joined C/N support");
      support.allowed_mask = 0x2a15;
      break;
    }
    default:
      throw new Error("Unexpected RHS copy profile");
  }
}

function mutate(g: SnesCodeDiscovery, name: string) {
  const op = operation(g, name);
  switch (name) {
    case "eor-self-word-nmi":
      op.facts_after.a_low = 1;
      break;
    case "trb-self-word-irq": {
      const index = op.ram_writes.at(-1),
        write = index === undefined ? undefined : g.ram_writes[index];
      if (!write) throw new Error("Missing actual low RMW writer");
      write.value = 1;
      break;
    }
    case "eor-independent-overwrite-word-control": {
      const first = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "STA" &&
            s.ram_writes.some((i) => g.ram_writes[i]?.ram_offset === 0x900),
        ),
        r = op.data_reads[0];
      if (first?.status !== "decoded" || r?.source !== "ram")
        throw new Error("Missing overwritten original source");
      r.write_index = first.ram_writes[0]!;
      break;
    }
    case "and-self-nonzero-byte-nmi":
      delete op.facts_after.register_ram_aliases;
      break;
    case "ora-self-word-compare-nmi": {
      const aliases = op.facts_after.register_ram_aliases;
      if (!aliases) throw new Error("Missing actual ORA copy relation");
      aliases.a_low = 0x902;
      break;
    }
    case "bit-self-nonzero-byte-nmi": {
      const aliases = op.facts.register_ram_aliases;
      if (!aliases) throw new Error("Missing actual BIT operand relation");
      aliases.a_low = 0x902;
      break;
    }
    case "tsb-self-nonzero-byte-irq": {
      const edge = g.edges.find((e) => {
        const source = g.states[e.from_state];
        return (
          e.kind === "return" &&
          e.admission === "followed" &&
          source?.status === "decoded" &&
          source.instruction.mnemonic === "RTI"
        );
      });
      if (!edge) throw new Error("Missing actual IRQ return");
      edge.frame_index = null;
      break;
    }
    case "trb-self-nonzero-byte-flags-nmi": {
      const rti = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        ),
        read = rti?.status === "decoded" ? rti.data_reads[0] : undefined;
      if (read?.source !== "ram")
        throw new Error("Missing actual original P read");
      const operand = op.data_reads[0];
      if (operand?.source !== "ram")
        throw new Error("Missing original RAM operand");
      read.write_index = operand.write_index;
      break;
    }
    case "bit-self-zero-then-cmp-byte-nmi":
    case "tsb-self-zero-then-cmp-byte-nmi":
    case "trb-self-zero-then-cmp-byte-nmi": {
      const predicate = op.facts_after.condition_value;
      if (predicate?.zero == null)
        throw new Error("Missing actual derived same-value zero test");
      predicate.zero = { kind: "bit-test", known_mask: 0, value: 0 };
      break;
    }
    default:
      mutateOperandCopy(g, name);
  }
}

function rich(original: SnesCodeDiscoveryReport, name: string) {
  const report = structuredClone(original);
  if (report.discovery.status !== "derived") throw new Error("Missing graph");
  mutate(report.discovery, name);
  expect(report).not.toEqual(original);
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, name).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
  return 1;
}
function structural(evidence: Evidence, delivery: Delivery) {
  let probes = 0;
  for (const value of [
    null,
    [],
    { a_low: -1 },
    { a_low: 131072 },
    { a_low: 0.5 },
    { a_low: "2304" },
    { a_low: null },
    { a_low: 2304, unknown: 1 },
  ]) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(evidence.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    const op = operation(
      forged.normalized_result.discovery,
      "ora-self-word-compare-nmi",
    );
    Object.assign(op.facts_after, { register_ram_aliases: value });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    probes++;
  }
  return probes;
}
cliTest(
  "retains logical RAM operand identity, writes and actual returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-logical-operands-public-",
      ),
      client = await connectTestMcp("snes-logical-operands-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richProbes = 0,
      structuralProbes = 0;
    expect(
      await verifyPackageSnesLogicalOperands(async (command, input) => {
        const e = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc").replace(
            "literal-logical-operands-",
            "",
          );
        if (!name.includes("-cut-")) {
          richProbes += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(e.normalized_result),
            ),
            name,
          );
          if (name === "ora-self-word-compare-nmi")
            structuralProbes += structural(e, delivery);
        }
        return e;
      }, workspace),
    ).toEqual({ ok: true, programs: 18, workflows: 26, cutoff_workflows: 8 });
    expect(richProbes).toBe(18);
    expect(structuralProbes).toBe(8);
    await client.ping();
  },
  180_000,
);
