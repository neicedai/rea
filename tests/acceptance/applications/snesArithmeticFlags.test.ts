import { expect } from "vitest";
import { verifyPackageSnesArithmeticFlags } from "../../../scripts/verify-package-snes-arithmetic-flags.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
type ToolDelivery = Awaited<ReturnType<typeof createToolDelivery>>;
type DeliveredEvidence = Awaited<ReturnType<ToolDelivery["invoke"]>>;
function verifySupportRecordProbes(
  evidence: DeliveredEvidence,
  delivery: ToolDelivery,
): number {
  let probes = 0;
  for (const record of [
    { origin_state: -1, allowed_mask: 7 },
    { origin_state: 0.5, allowed_mask: 7 },
    { origin_state: "0", allowed_mask: 7 },
    { origin_state: 0, allowed_mask: 0 },
    { origin_state: 0, allowed_mask: 65536 },
    { origin_state: 0, allowed_mask: 1.5 },
    { origin_state: 0, allowed_mask: "7" },
    { origin_state: 0 },
    { allowed_mask: 7 },
    { origin_state: 0, allowed_mask: 7, register: "a" },
    null,
    true,
  ]) {
    const forged = {
        ...structuredClone(evidence),
        normalized_result: snesCodeDiscoveryReportSchema.parse(
          structuredClone(evidence.normalized_result),
        ),
      },
      g = forged.normalized_result.discovery;
    if (g.status !== "derived") throw new Error("Missing graph");
    const state = g.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "RTI",
    );
    if (state?.status !== "decoded") throw new Error("Missing RTI");
    (state.facts_after as Record<string, unknown>).condition_support = record;
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    probes++;
  }
  return probes;
}
function verifyQualifiedReturnProbes(normalizedResult: unknown): number {
  let probes = 0;
  for (const change of ["return-context", "saved-byte"] as const) {
    const report = snesCodeDiscoveryReportSchema.parse(
        structuredClone(normalizedResult),
      ),
      g = report.discovery;
    if (g.status !== "derived") throw new Error("Missing graph");
    const state = g.states.find(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === "RTI",
    );
    if (state?.status !== "decoded") throw new Error("Missing RTI");
    if (change === "return-context") {
      const edge = g.edges.find(
        (edge) => edge.from_state === state.index && edge.kind === "return",
      );
      if (!edge || edge.to_state === null)
        throw new Error("Missing return target");
      g.states[edge.to_state]!.context.c = null;
    } else {
      const read = state.data_reads[0];
      if (read?.source !== "ram" || read.write_index === null)
        throw new Error("Missing saved P");
      g.ram_writes[read.write_index]!.value = 0x31;
    }
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    probes++;
  }
  return probes;
}
const copyProbeProfiles = [
  "tax-byte-nmi",
  "xba-word-sign-php",
  "tax-word-to-byte-control",
  "bit-byte-different-mask-control",
  "xba-changed-zero-control",
];
function verifyCopyFlagProbes(
  normalizedResult: unknown,
  profile: string,
): number {
  let probes = 0;
  for (const change of ["first", "second"] as const) {
    const report = snesCodeDiscoveryReportSchema.parse(
        structuredClone(normalizedResult),
      ),
      g = report.discovery;
    if (g.status !== "derived") throw new Error("Missing graph");
    const restore = g.states
      .filter(
        (state) =>
          state.status === "decoded" &&
          ["RTI", "PLP"].includes(state.instruction.mnemonic),
      )
      .at(-1);
    if (
      restore?.status !== "decoded" ||
      restore.facts_after.condition_support === undefined
    )
      throw new Error("Missing restored copy support");
    if (profile === "xba-word-sign-php") {
      if (change === "first") {
        const swap = g.states.find(
          (state) =>
            state.status === "decoded" && state.instruction.mnemonic === "XBA",
        );
        if (
          swap?.status !== "decoded" ||
          swap.facts_after.condition_value === null
        )
          throw new Error("Missing swapped value");
        swap.facts_after.condition_value.byte_swap = true;
      } else delete restore.facts_after.condition_support;
    } else if (profile === "xba-changed-zero-control") {
      if (change === "first") restore.facts_after.condition_flags.zero = false;
      else restore.facts_after.condition_support.allowed_mask = 0x210;
    } else if (profile === "bit-byte-different-mask-control") {
      if (change === "first")
        restore.facts_after.condition_support.allowed_mask = 0xa10;
      else restore.facts_after.condition_flags.zero = false;
    } else if (change === "first")
      restore.facts_after.condition_support.allowed_mask =
        profile === "tax-byte-nmi" ? 0x2a15 : 0xa10;
    else {
      const adc = g.states.find(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === "ADC",
      );
      if (!adc) throw new Error("Missing arithmetic producer");
      restore.facts_after.condition_support.origin_state = adc.index;
    }
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    probes++;
  }
  return probes;
}
const ownerProbeProfiles = [
  "cmp-byte-native-nmi-pc",
  "adc-byte-native-nmi-pbr",
  "adc-byte-native-nmi-owned-php",
  "adc-byte-native-nmi-changed-p-control",
  "adc-byte-owned-php-unknown-pc",
];
function verifyOwnerStatusProbes(
  normalizedResult: unknown,
  profile: string,
): number {
  let probes = 0;
  for (const change of ["first", "second"] as const) {
    const report = snesCodeDiscoveryReportSchema.parse(
        structuredClone(normalizedResult),
      ),
      g = report.discovery;
    if (g.status !== "derived") throw new Error("Missing owner graph");
    const restore = g.states.find(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
    );
    if (restore?.status !== "decoded") throw new Error("Missing owner RTI");
    const edge = g.edges.find(
      (e) => e.from_state === restore.index && e.kind === "return",
    );
    if (!edge) throw new Error("Missing owner return");
    if (profile.endsWith("changed-p-control")) {
      if (change === "first") {
        const producer = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "ADC",
        );
        if (!producer) throw new Error("Missing saved ADC");
        restore.facts_after.condition_support = {
          origin_state: producer.index,
          allowed_mask: 0xa10,
        };
      } else edge.frame_index = 1;
    } else {
      const pair = restore.facts_after.condition_support;
      if (pair === undefined)
        throw new Error("Missing independently owned status support");
      if (profile.endsWith("nmi-pc")) {
        if (change === "first") pair.allowed_mask = 0x3a;
        else edge.frame_index = 1;
      } else if (profile.endsWith("nmi-pbr")) {
        if (change === "first") restore.data_reads[0]!.cpu_address = 0x1feb;
        else {
          const handler = g.states
            .filter(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "LDA",
            )
            .at(-1);
          if (!handler) throw new Error("Missing handler replacement");
          pair.origin_state = handler.index;
        }
      } else if (change === "first")
        delete restore.facts_after.condition_support;
      else if (profile.endsWith("unknown-pc")) edge.target_address = 0x808000;
      else {
        const slot = edge.stack_reads[0];
        if (slot === undefined) throw new Error("Missing owned PHP slot");
        g.stack_bytes[slot]!.role = "data";
      }
    }
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    probes++;
  }
  return probes;
}
const transitionProbeProfiles = [
  "eor-byte-nmi-carry-positive",
  "asl-byte-nmi-carry-overflow",
  "asl-compound-byte-nmi-zero-overflow",
  "asl-compound-word-owned-php",
  "eor-byte-raw-rti-positive",
  "eor-byte-partial-operand-sign-zero",
];
function verifyTransitionProbes(
  normalizedResult: unknown,
  profile: string,
): number {
  let probes = 0;
  for (const change of ["first", "second"] as const) {
    const report = snesCodeDiscoveryReportSchema.parse(
        structuredClone(normalizedResult),
      ),
      g = report.discovery;
    if (g.status !== "derived") throw new Error("Missing transition graph");
    const restore = g.states
      .filter(
        (s) =>
          s.status === "decoded" &&
          ["RTI", "PLP"].includes(s.instruction.mnemonic),
      )
      .at(-1);
    if (
      restore?.status !== "decoded" ||
      restore.facts_after.condition_support === undefined
    )
      throw new Error("Missing saved transform support");
    if (profile === "eor-byte-nmi-carry-positive") {
      if (change === "first")
        restore.facts_after.condition_support.allowed_mask = 0xa10;
      else delete restore.facts_after.condition_support;
    } else if (profile === "asl-byte-nmi-carry-overflow") {
      if (change === "first")
        restore.facts_after.condition_support.allowed_mask = 0x3f3f;
      else {
        const adc = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "ADC",
        );
        if (!adc) throw new Error("Missing old ADC producer");
        restore.facts_after.condition_support.origin_state = adc.index;
      }
    } else if (profile === "asl-compound-byte-nmi-zero-overflow") {
      const branch = g.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "BVS",
      );
      if (branch?.status !== "decoded")
        throw new Error("Missing compound branch");
      if (change === "first") branch.facts.condition_flags.overflow = true;
      else {
        const edge = g.edges.find(
          (e) => e.from_state === branch.index && e.kind === "branch-taken",
        );
        if (!edge) throw new Error("Missing compound excluded edge");
        edge.admission = "followed";
      }
    } else if (profile === "asl-compound-word-owned-php") {
      if (change === "first") {
        const slot = g.stack_bytes.find((b) => b.role === "status");
        if (!slot) throw new Error("Missing owned PHP");
        slot.role = "data";
      } else delete restore.facts_after.condition_support;
    } else if (profile === "eor-byte-raw-rti-positive") {
      if (change === "first") {
        const edge = g.edges.find(
          (e) => e.from_state === restore.index && e.kind === "return",
        );
        if (!edge) throw new Error("Missing raw interrupt return");
        edge.frame_index = 1;
      } else restore.data_reads[0]!.cpu_address = 0x1feb;
    } else {
      const transform = g.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "EOR",
      );
      if (transform?.status !== "decoded")
        throw new Error("Missing partial operand EOR");
      const read = transform.data_reads[0];
      if (read?.source !== "ram" || read.write_index === null)
        throw new Error("Missing retained operand");
      if (change === "first")
        g.ram_writes[read.write_index]!.byte_facts!.value = 0x80;
      else read.cpu_address = 0x2142;
    }
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    probes++;
  }
  return probes;
}
const wordAliasProbeProfiles = [
  "asl-word-nmi-carry-zero",
  "lsr-word-irq-carry-zero",
  "eor-unequal-byte-mask-zero",
  "and-sign-byte-mask-positive-nonzero",
  "rol-word-raw-rti-carry-zero",
  "asl-independent-word-control",
];
function verifyWordAliasProbes(
  normalizedResult: unknown,
  profile: string,
): number {
  let probes = 0;
  for (const change of ["first", "second"] as const) {
    const report = snesCodeDiscoveryReportSchema.parse(
        structuredClone(normalizedResult),
      ),
      g = report.discovery;
    if (g.status !== "derived") throw new Error("Missing word-alias graph");
    const operation = g.states.find(
        (s) =>
          s.status === "decoded" &&
          ["ASL", "LSR", "ROL", "ROR", "EOR", "AND"].includes(
            s.instruction.mnemonic,
          ),
      ),
      restore = g.states
        .filter(
          (s) =>
            s.status === "decoded" &&
            ["RTI", "PLP"].includes(s.instruction.mnemonic),
        )
        .at(-1);
    if (operation?.status !== "decoded" || restore?.status !== "decoded")
      throw new Error("Missing word operation or restore");
    if (profile === "eor-unequal-byte-mask-zero") {
      if (change === "first") operation.facts_after.condition_flags.zero = null;
      else
        restore.facts_after.condition_support = {
          origin_state: operation.index,
          allowed_mask: 0x11,
        };
    } else if (profile === "rol-word-raw-rti-carry-zero") {
      if (change === "first") {
        const edge = g.edges.find(
          (e) => e.kind === "return" && e.from_state === restore.index,
        );
        if (!edge) throw new Error("Missing raw RTI return");
        edge.frame_index = 1;
      } else restore.data_reads[0]!.cpu_address = 0x1feb;
    } else if (profile === "lsr-word-irq-carry-zero") {
      if (restore.facts_after.condition_support === undefined)
        throw new Error("Missing LSR carry/zero support");
      if (change === "first")
        restore.facts_after.condition_support.allowed_mask = 0xf;
      else delete restore.facts_after.condition_support;
    } else if (profile === "and-sign-byte-mask-positive-nonzero") {
      if (operation.facts_after.condition_support === undefined)
        throw new Error("Missing logical sign/zero support");
      if (change === "first")
        operation.facts_after.condition_support.allowed_mask = 0x15;
      else {
        const branch = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "BNE",
        );
        if (branch?.status !== "decoded")
          throw new Error("Missing nonzero branch");
        branch.facts.condition_flags.zero = false;
      }
    } else if (change === "first") {
      if (profile === "asl-word-nmi-carry-zero")
        delete operation.facts.register_aliases;
      else operation.facts.register_aliases = { a_high: "a_low" };
    } else {
      if (operation.facts_after.condition_support === undefined)
        throw new Error("Missing ASL joint support");
      operation.facts_after.condition_support.allowed_mask =
        profile === "asl-word-nmi-carry-zero" ? 0x3f : 0x37;
    }
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success, `${profile} ${change}`).toBe(false);
    if (!parsed.success)
      expect(
        parsed.error.issues.every((issue) => issue.code === "custom"),
        JSON.stringify(parsed.error.issues),
      ).toBe(true);
    probes++;
  }
  return probes;
}
function verifyDeliveredWordAliasProbes(
  normalizedResult: unknown,
  name: string,
  budget: unknown,
): number {
  const profile = wordAliasProbeProfiles.find((profile) =>
    name.endsWith(`literal-arithmetic-flags-${profile}.smc`),
  );
  return budget === 256 && profile !== undefined
    ? verifyWordAliasProbes(normalizedResult, profile)
    : 0;
}

cliTest(
  "retains only proved arithmetic C/N/Z/V support and rejects malformed status records through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-arithmetic-flags-public-",
      ),
      client = await connectTestMcp("snes-arithmetic-flags-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesArithmeticFlags(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          name = String(input.path),
          cmp = name.endsWith(
            "literal-arithmetic-flags-cmp-nmi-carry-negative.smc",
          ),
          adc = name.endsWith(
            "literal-arithmetic-flags-adc-nmi-carry-no-overflow.smc",
          );
        if (input.max_work_items === 512 && (cmp || adc)) {
          structuralProbes += verifySupportRecordProbes(evidence, delivery);
          for (const change of [
            "mask",
            "origin",
            "omission",
            "scalar",
          ] as const) {
            const report = snesCodeDiscoveryReportSchema.parse(
                structuredClone(evidence.normalized_result),
              ),
              g = report.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const state = g.states.find(
              (state) =>
                state.status === "decoded" &&
                state.instruction.mnemonic === "RTI",
            );
            if (
              state?.status !== "decoded" ||
              state.facts_after.condition_support === undefined
            )
              throw new Error("Missing arithmetic flag support");
            if (change === "mask")
              state.facts_after.condition_support.allowed_mask = cmp
                ? 0x3a
                : 0xa12;
            else if (change === "origin")
              state.facts_after.condition_support.origin_state = 0;
            else if (change === "omission")
              delete state.facts_after.condition_support;
            else state.facts_after.condition_flags.negative = false;
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            semanticProbes++;
          }
        }
        if (
          input.max_work_items === 512 &&
          (name.endsWith(
            "literal-arithmetic-flags-rti-nmi-qualified-compare-carry.smc",
          ) ||
            name.endsWith(
              "literal-arithmetic-flags-rti-irq-qualified-compare-unknown-overflow.smc",
            ))
        ) {
          semanticProbes += verifyQualifiedReturnProbes(
            evidence.normalized_result,
          );
        }
        const copyProfile = copyProbeProfiles.find((profile) =>
          name.endsWith(`literal-arithmetic-flags-${profile}.smc`),
        );
        if (input.max_work_items === 512 && copyProfile !== undefined)
          semanticProbes += verifyCopyFlagProbes(
            evidence.normalized_result,
            copyProfile,
          );
        const ownerProfile = ownerProbeProfiles.find((profile) =>
          name.endsWith(`literal-arithmetic-flags-${profile}.smc`),
        );
        if (input.max_work_items === 256 && ownerProfile !== undefined)
          semanticProbes += verifyOwnerStatusProbes(
            evidence.normalized_result,
            ownerProfile,
          );
        const transitionProfile = transitionProbeProfiles.find((profile) =>
          name.endsWith(`literal-arithmetic-flags-${profile}.smc`),
        );
        if (input.max_work_items === 256 && transitionProfile !== undefined)
          semanticProbes += verifyTransitionProbes(
            evidence.normalized_result,
            transitionProfile,
          );
        semanticProbes += verifyDeliveredWordAliasProbes(
          evidence.normalized_result,
          name,
          input.max_work_items,
        );
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 138,
      workflows: 200,
      cutoff_workflows: 62,
      original_unchanged: true,
    });
    expect(structuralProbes).toBe(24);
    expect(semanticProbes).toBe(56);
    await client.ping();
  },
  660_000,
);
