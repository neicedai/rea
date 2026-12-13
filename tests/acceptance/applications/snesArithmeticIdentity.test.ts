import { expect } from "vitest";
import { verifyPackageSnesArithmeticIdentity } from "../../../scripts/verify-package-snes-arithmetic-identity.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../../src/domain/snesCodeDiscovery.js";
type ToolDelivery = Awaited<ReturnType<typeof createToolDelivery>>;
type DeliveredEvidence = Awaited<ReturnType<ToolDelivery["invoke"]>>;
function verifyStructuralProbes(
  evidence: DeliveredEvidence,
  delivery: ToolDelivery,
): number {
  let probes = 0;
  for (const record of [
    { origin_state: -1, allowed_mask: 0x13 },
    { origin_state: 0.5, allowed_mask: 0x13 },
    { origin_state: "0", allowed_mask: 0x13 },
    { origin_state: 0, allowed_mask: 0 },
    { origin_state: 0, allowed_mask: 65536 },
    { origin_state: 0, allowed_mask: 1.5 },
    { origin_state: 0 },
    { origin_state: 0, allowed_mask: 0x13, register: "a" },
  ]) {
    const forged = {
        ...structuredClone(evidence),
        normalized_result: snesCodeDiscoveryReportSchema.parse(
          structuredClone(evidence.normalized_result),
        ),
      },
      g = forged.normalized_result.discovery;
    if (g.status !== "derived") throw new Error("Missing arithmetic graph");
    const state = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    );
    if (state?.status !== "decoded") throw new Error("Missing arithmetic RTI");
    (state.facts_after as Record<string, unknown>).condition_support = record;
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    probes++;
  }
  return probes;
}
const semanticProfiles = [
  "adc-word-nmi-zero",
  "sbc-independent-operand-control",
  "adc-unknown-carry-overflow-control",
  "adc-decimal-overflow-control",
  "sbc-unknown-decimal-precorrection-overflow-control",
  "dex-word-nmi-zero",
  "cpx-word-independent-a-zero",
  "sbc-word-raw-rti-zero",
];
const arithmetic = (
  g: SnesCodeDiscovery,
  carry?: boolean,
  decimal?: boolean,
) => {
  const state = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ADC", "SBC", "CPX", "DEX"].includes(s.instruction.mnemonic) &&
      (carry === undefined || s.context.c === carry) &&
      (decimal === undefined || s.facts.decimal_mode === decimal),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing qualified arithmetic producer");
  return state;
};
function mutateSemanticProbe(
  g: SnesCodeDiscovery,
  profile: string,
  second: boolean,
): void {
  const op =
    profile === "adc-unknown-carry-overflow-control"
      ? arithmetic(g, true)
      : profile === "sbc-unknown-decimal-precorrection-overflow-control"
        ? arithmetic(g, undefined, true)
        : profile === "sbc-word-raw-rti-zero"
          ? undefined
          : arithmetic(g);
  if (profile === "sbc-word-raw-rti-zero") {
    const rti = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    );
    if (rti?.status !== "decoded") throw new Error("Missing raw RTI");
    if (second) rti.data_reads[0]!.cpu_address = 0x1feb;
    else {
      const edge = g.edges.find(
        (e) => e.kind === "return" && e.from_state === rti.index,
      );
      if (!edge) throw new Error("Missing raw return");
      edge.frame_index = 1;
    }
    return;
  }
  if (!op) throw new Error("Missing arithmetic input");
  if (profile === "dex-word-nmi-zero") {
    if (second)
      op.facts_after.condition_support = {
        origin_state: op.index,
        allowed_mask: 0x11,
      };
    else op.facts_after.condition_flags.zero = null;
  } else if (profile === "cpx-word-independent-a-zero") {
    if (second) op.facts_after.condition_compare!.register = "a";
    else op.facts.register_aliases = { a_high: "a_low", x_high: "x_low" };
  } else if (profile === "adc-word-nmi-zero") {
    if (second) op.facts_after.condition_support!.allowed_mask = 0x101b;
    else delete op.facts.register_aliases;
  } else if (profile === "sbc-independent-operand-control") {
    if (second) op.facts_after.condition_support!.allowed_mask = 0x32;
    else op.data_reads[1]!.cpu_address = 0x900;
  } else if (profile === "adc-unknown-carry-overflow-control") {
    if (second) op.instruction.context_before.c = false;
    else op.facts_after.condition_support!.allowed_mask = 0x13;
  } else if (profile === "adc-decimal-overflow-control") {
    if (second) op.facts.decimal_mode = false;
    else op.facts_after.condition_support!.allowed_mask = 0x13;
  } else if (second) {
    const branch = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === "BVS" &&
        s.facts.decimal_mode === false,
    );
    if (branch?.status !== "decoded")
      throw new Error("Missing binary excluded alternative");
    const edge = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    );
    if (!edge) throw new Error("Missing binary overflow edge");
    edge.admission = "followed";
  } else op.facts_after.condition_support!.allowed_mask = 0x100b;
}
function verifyRichProbes(normalizedResult: unknown, profile: string): number {
  let probes = 0;
  for (const second of [false, true]) {
    const report = snesCodeDiscoveryReportSchema.parse(
      structuredClone(normalizedResult),
    );
    if (report.discovery.status !== "derived")
      throw new Error("Missing arithmetic graph");
    mutateSemanticProbe(report.discovery, profile, second);
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success, `${profile} ${second}`).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    probes++;
  }
  return probes;
}
cliTest(
  "proves actual byte-identity arithmetic and status restoration through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-arithmetic-identity-public-",
      ),
      client = await connectTestMcp("snes-arithmetic-identity-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesArithmeticIdentity(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path);
        if (input.max_work_items === 256) {
          if (
            name.endsWith("literal-arithmetic-identity-adc-word-nmi-zero.smc")
          )
            structuralProbes += verifyStructuralProbes(evidence, delivery);
          const profile = semanticProfiles.find((profile) =>
            name.endsWith(`literal-arithmetic-identity-${profile}.smc`),
          );
          if (profile !== undefined)
            semanticProbes += verifyRichProbes(
              evidence.normalized_result,
              profile,
            );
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
    expect(structuralProbes).toBe(8);
    expect(semanticProbes).toBe(16);
    await client.ping();
  },
  210_000,
);
