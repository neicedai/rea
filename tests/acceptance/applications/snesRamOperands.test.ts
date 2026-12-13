import { expect } from "vitest";
import { verifyPackageSnesRamOperands } from "../../../scripts/verify-package-snes-ram-operands.mjs";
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
type Delivery = Awaited<ReturnType<typeof createToolDelivery>>;
type Evidence = Awaited<ReturnType<Delivery["invoke"]>>;
const operation = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      ["ADC", "SBC", "CMP", "CPX", "CPY"].includes(s.instruction.mnemonic),
  );
  if (s?.status !== "decoded") throw new Error("Missing actual RAM operand");
  return s;
};
const restore = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" && ["RTI", "PLP"].includes(s.instruction.mnemonic),
  );
  if (s?.status !== "decoded")
    throw new Error("Missing original P restoration");
  return s;
};
const read = (g: SnesCodeDiscovery) => {
  const r = operation(g).data_reads[0];
  if (r?.source !== "ram" && r?.source !== "wram-port")
    throw new Error("Missing actual selected memory read");
  return r;
};
const actualWrite = (g: SnesCodeDiscovery, latest = false) => {
  const r = read(g),
    op = operation(g),
    w = latest
      ? g.ram_writes
          .filter(
            (w) => w.state_index < op.index && w.ram_offset === r.ram_offset,
          )
          .at(-1)
      : r.write_index === null
        ? undefined
        : g.ram_writes[r.write_index];
  if (!w) throw new Error("Missing selected actual memory witness");
  return w;
};
function structural(evidence: Evidence, delivery: Delivery) {
  let count = 0;
  for (const record of [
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
    (
      restore(forged.normalized_result.discovery).facts_after as Record<
        string,
        unknown
      >
    ).register_ram_aliases = record;
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
const semanticProfiles = [
  "same-word-sbc-ram",
  "same-mask-overwrite-byte-control",
  "ram-high-overwrite-word-control",
  "wram-port-advanced-byte-control",
  "ram-only-word-reload",
  "cpx-word-current-x-irq",
];
function mutate(g: SnesCodeDiscovery, profile: string, second: boolean) {
  const op = operation(g);
  if (profile === "same-word-sbc-ram") {
    if (second) restore(g).data_reads[0]!.cpu_address = 0x1feb;
    else op.facts_after.condition_flags.zero = false;
  } else if (profile === "same-mask-overwrite-byte-control") {
    if (second) read(g).write_index = actualWrite(g, true).index;
    else {
      const source = actualWrite(g, true).source;
      if (source.kind !== "register")
        throw new Error("Missing independent replacement store");
      operation(g).facts.register_ram_aliases = {
        ...operation(g).facts.register_ram_aliases,
        a_low: 0x900,
      };
    }
  } else if (profile === "ram-high-overwrite-word-control") {
    if (second) op.facts.a_high = 0;
    else {
      op.facts_after.a_low = null;
      if (op.facts_after.register_byte_facts)
        op.facts_after.register_byte_facts.a_low = null;
    }
  } else if (profile === "wram-port-advanced-byte-control") {
    if (second) read(g).value = 0;
    else read(g).ram_offset = 0x900;
  } else if (profile === "ram-only-word-reload") {
    if (second) {
      const source = actualWrite(g).source;
      if (source.kind !== "register")
        throw new Error("Missing RAM-only second store");
      source.part = "high";
    } else {
      const reload = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.index < op.index &&
          s.data_reads[0]?.cpu_address === 0x7e0900,
      );
      if (reload?.status !== "decoded")
        throw new Error("Missing RAM-only reconnect");
      reload.data_reads[0]!.cpu_address = 0x7e0902;
    }
  } else if (second) op.instruction.context_before.c = true;
  else {
    expect(op.instruction.mnemonic).toBe("CPX");
    expect(op.facts_after.condition_compare).toBeNull();
    expect(op.instruction.context_after.c).toBe(true);
    expect(op.facts_after.condition_flags).toEqual({
      negative: false,
      zero: true,
      overflow: false,
    });
    expect(op.facts_after.condition_support).toBeUndefined();
    for (const [field, offset] of [
      ["x_low", 0x900],
      ["x_high", 0x901],
    ] as const)
      expect(
        op.facts.register_ram_aliases?.[
          op.facts.register_aliases?.[field] ?? field
        ],
      ).toBe(offset);
    op.facts.register_ram_aliases = {
      ...op.facts.register_ram_aliases,
      a_low: 0x900,
    };
  }
}
function rich(normalizedResult: unknown, profile: string) {
  let count = 0;
  for (const second of [false, true]) {
    const report = snesCodeDiscoveryReportSchema.parse(
      structuredClone(normalizedResult),
    );
    if (report.discovery.status !== "derived") throw new Error("Missing graph");
    mutate(report.discovery, profile, second);
    expect(report).not.toEqual(normalizedResult);
    const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
    expect(parsed.success, `${profile} semantic ${second}`).toBe(false);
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
  "preserves actual current RAM operand identity and independent saved status through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-ram-operands-public-",
      ),
      client = await connectTestMcp("snes-ram-operands-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      semanticProbes = 0;
    expect(
      await verifyPackageSnesRamOperands(async (command, input) => {
        const evidence = await delivery.invoke(command, input),
          path = String(input.path);
        if (path.endsWith("literal-ram-operands-same-word-sbc-ram.smc"))
          structuralProbes += structural(evidence, delivery);
        const profile = semanticProfiles.find((name) =>
          path.endsWith(`literal-ram-operands-${name}.smc`),
        );
        if (profile !== undefined)
          semanticProbes += rich(evidence.normalized_result, profile);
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
