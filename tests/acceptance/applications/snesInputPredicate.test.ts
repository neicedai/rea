import { expect } from "vitest";
import { verifyPackageSnesInputPredicate } from "../../../scripts/verify-package-snes-input-predicate.mjs";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
type ToolDelivery = Awaited<ReturnType<typeof createToolDelivery>>;
type DeliveredEvidence = Awaited<ReturnType<ToolDelivery["invoke"]>>;
const arithmetic = (g: SnesCodeDiscovery, decimal?: boolean) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ADC", "CPX"].includes(s.instruction.mnemonic) &&
      (decimal === undefined || s.facts.decimal_mode === decimal),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing qualified arithmetic");
  return state;
};
const restoration = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (state?.status !== "decoded") throw new Error("Missing owned status");
  return state;
};
function verifyStructuralProbes(
  evidence: DeliveredEvidence,
  delivery: ToolDelivery,
): number {
  let count = 0;
  for (const record of [
    { origin_state: -1, allowed_mask: 0x1013 },
    { origin_state: 0.5, allowed_mask: 0x1013 },
    { allowed_mask: 0x1013 },
    { origin_state: 0, allowed_mask: 0 },
    { origin_state: 0, allowed_mask: 65536 },
    { origin_state: 0, allowed_mask: "1" },
    { origin_state: 0 },
    { origin_state: 0, allowed_mask: 0x1013, register: "a" },
  ]) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(evidence.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    (
      restoration(forged.normalized_result.discovery).facts_after as Record<
        string,
        unknown
      >
    ).condition_support = record;
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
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

const semanticProfiles = [
  "masked-bit-adc10",
  "cpx10-current-x-irq",
  "word-adc-lost-high-control",
  "adc10-unknown-decimal-control",
  "adc00-independent-bit-n-control",
  "word-snapshot-high-zero-adc",
];
function mutateSemanticProbe(
  g: SnesCodeDiscovery,
  profile: string,
  second: boolean,
): void {
  const op = arithmetic(
    g,
    profile === "adc10-unknown-decimal-control" ? second : undefined,
  );
  if (profile === "word-snapshot-high-zero-adc") verifySnapshotZeroInput(g);
  if (profile === "masked-bit-adc10") {
    const state = second ? restoration(g) : op;
    state.facts_after.condition_support = {
      origin_state: op.index,
      allowed_mask: 0x101b,
    };
  } else if (profile === "cpx10-current-x-irq") {
    if (second) op.facts_after.condition_compare!.register = "a";
    else op.facts.condition_value!.register = "a";
  } else if (profile === "word-adc-lost-high-control") {
    if (second)
      op.facts_after.condition_support = {
        origin_state: op.index,
        allowed_mask: 0x12,
      };
    else {
      const input = op.facts.condition_value;
      if (input?.register !== null)
        throw new Error("Missing old partial source");
      input.byte_sources.high = "a_high";
    }
  } else if (profile === "adc10-unknown-decimal-control") {
    if (second) op.facts.decimal_mode = false;
    else
      op.facts_after.condition_support = {
        origin_state: op.index,
        allowed_mask: 0x101b,
      };
  } else if (profile === "adc00-independent-bit-n-control") {
    if (second) op.facts_after.condition_flags.negative = false;
    else op.facts.condition_value!.negative = true;
  } else if (second) op.facts.a_high = 0;
  else op.facts.condition_value!.value_snapshot!.value = 0x4000;
}
function verifyRichProbes(normalizedResult: unknown, profile: string): number {
  let count = 0;
  for (const second of [false, true]) {
    const report = snesCodeDiscoveryReportSchema.parse(
      structuredClone(normalizedResult),
    );
    if (report.discovery.status !== "derived") throw new Error("Missing graph");
    mutateSemanticProbe(report.discovery, profile, second);
    expect(report).not.toEqual(normalizedResult);
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success, `${profile} ${second}`).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    count++;
  }
  return count;
}
cliTest(
  "preserves qualified arithmetic inputs and original status through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-input-predicate-public-",
      ),
      client = await connectTestMcp("snes-input-predicate-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesInputPredicate(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          path = String(input.path);
        if (path.endsWith("literal-input-predicate-masked-bit-adc10.smc"))
          structuralProbes += verifyStructuralProbes(evidence, delivery);
        const profile = semanticProfiles.find((name) =>
          path.endsWith(`literal-input-predicate-${name}.smc`),
        );
        if (profile !== undefined)
          semanticProbes += verifyRichProbes(
            evidence.normalized_result,
            profile,
          );
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 24,
      workflows: 34,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(structuralProbes).toBe(8);
    expect(semanticProbes).toBe(12);
    await client.ping();
  },
  240_000,
);
