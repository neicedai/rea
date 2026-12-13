import { basename } from "node:path";
import { expect } from "vitest";
import { verifyPackageSnesComparisonOperands } from "../../../scripts/verify-package-snes-comparison-operands.mjs";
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

function comparison(g: SnesCodeDiscovery) {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["CMP", "CPX", "CPY"].includes(s.instruction.mnemonic) &&
      s.data_reads.some((r) => r.source === "ram" && r.ram_offset === 0x900),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual RAM comparison");
  return state;
}
function requiredPredicate(g: SnesCodeDiscovery) {
  const predicate = comparison(g).facts_after.condition_compare;
  if (!predicate) throw new Error("Missing original comparison predicate");
  return predicate;
}
function immediateA(g: SnesCodeDiscovery) {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "CMP" &&
      s.instruction.addressing_mode === "immediate-m",
  );
  if (state?.status !== "decoded")
    throw new Error("Missing actual immediate A comparison");
  return state;
}
function overwriteSavedRead(g: SnesCodeDiscovery) {
  const pull = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    ),
    writer = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === "STA" &&
        s.ram_writes.some((i) => g.ram_writes[i]?.value === 1),
    );
  const read = pull?.status === "decoded" ? pull.data_reads[0] : undefined;
  if (read?.source !== "ram" || writer?.status !== "decoded")
    throw new Error("Missing actual owned P and replacement writer");
  read.write_index = writer.ram_writes[0]!;
}
function restoreMissingLow(g: SnesCodeDiscovery) {
  const pull = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    ),
    saved =
      pull?.status === "decoded" ? pull.facts_after.condition_compare : null;
  if (!saved || saved.register !== null || saved.byte_sources?.low !== null)
    throw new Error("Missing real lost original low byte");
  Object.assign(saved, { register: "a" });
  Reflect.deleteProperty(saved, "byte_sources");
}
function specific(g: SnesCodeDiscovery, name: string) {
  const op = comparison(g),
    relation = requiredPredicate(g);
  switch (name) {
    case "cmp-cross-high-to-low-beq-cmp-zero-nmi":
      immediateA(g).facts.a_low = 1;
      break;
    case "cpx-cross-owned-irq-beq-zero":
      relation.register = "a";
      break;
    case "cpy-cross-owned-nmi-beq-zero":
      relation.register = "x";
      break;
    case "cmp-low-self-zero-high-control":
      immediateA(g).facts.a_low = 0;
      break;
    case "cmp-swapped-equality-nonzero-control":
      relation.operand_partition = [0, 0, 0, 0];
      break;
    case "cmp-independent-same-mask-control":
      op.facts.register_ram_aliases = {
        ...op.facts.register_ram_aliases,
        a_low: 0x900,
      };
      break;
    case "cmp-historical-rhs-overwrite-php":
      overwriteSavedRead(g);
      break;
    case "cmp-lost-low-replacement-control":
      restoreMissingLow(g);
      break;
    default:
      throw new Error("Unexpected comparison profile");
  }
}
function reject(report: SnesCodeDiscoveryReport, label: string) {
  const result = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(result.success, label).toBe(false);
  if (!result.success)
    expect(
      result.error.issues.every((issue) => issue.code === "custom"),
      JSON.stringify(result.error.issues),
    ).toBe(true);
}

function structural(evidence: Evidence, delivery: Delivery) {
  let count = 0;
  for (const value of [
    null,
    {},
    [0, 1, 1],
    [0, 1, 1, 2, 3],
    [0, 1, 1, 4],
    [0, 1, 1, -1],
    [0, 1, 1, 1.5],
    [0, 1, 1, "2"],
  ]) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(evidence.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    Object.assign(requiredPredicate(forged.normalized_result.discovery), {
      operand_partition: value,
    });
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
function rich(report: SnesCodeDiscoveryReport, name: string) {
  const forged = structuredClone(report);
  if (forged.discovery.status !== "derived") throw new Error("Missing graph");
  specific(forged.discovery, name);
  expect(forged).not.toEqual(report);
  reject(forged, name);
  return 1;
}
cliTest(
  "preserves original CMP/CPX/CPY operand classes, historical reads and real returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-comparison-operands-public-",
      ),
      client = await connectTestMcp("snes-comparison-operands-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let richCount = 0,
      shapeCount = 0;
    expect(
      await verifyPackageSnesComparisonOperands(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = basename(String(input.path), ".smc").replace(
            "literal-comparison-operands-",
            "",
          );
        if (!name.includes("-cut-")) {
          richCount += rich(
            snesCodeDiscoveryReportSchema.parse(
              structuredClone(evidence.normalized_result),
            ),
            name,
          );
          if (name === "cmp-cross-high-to-low-beq-cmp-zero-nmi")
            shapeCount += structural(evidence, delivery);
        }
        return evidence;
      }, workspace),
    ).toEqual({ ok: true, programs: 8, workflows: 16, cutoff_workflows: 8 });
    expect(richCount).toBe(8);
    expect(shapeCount).toBe(8);
    await client.ping();
  },
  180_000,
);
