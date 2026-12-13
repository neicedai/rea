import { expect } from "vitest";
import { verifyPackageSnesReadKnowledge } from "../../../scripts/verify-package-snes-read-knowledge.mjs";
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
const decoded = (
  g: SnesCodeDiscovery,
  test: (
    s: Extract<SnesCodeDiscovery["states"][number], { status: "decoded" }>,
  ) => boolean,
) => {
  const s = g.states.find((s) => s.status === "decoded" && test(s));
  if (s?.status !== "decoded")
    throw new Error("Missing actual pointer/read consumer");
  return s;
};
function pendingReport(original: SnesCodeDiscoveryReport) {
  const report = structuredClone(original);
  if (report.discovery.status !== "derived") throw new Error("Missing graph");
  const g = report.discovery,
    first = g.states[0];
  if (!first) throw new Error("Missing root");
  g.states = [
    {
      index: 0,
      address: first.address,
      context: structuredClone(first.context),
      facts: structuredClone(first.facts),
      status: "pending",
    },
  ];
  g.roots = [{ input_index: 0, entry_source: "caller", state_index: 0 }];
  g.termination = "work-limit";
  for (const field of [
    "edges",
    "stack_bytes",
    "call_frames",
    "indirect_pointers",
    "ram_writes",
    "ram_versions",
    "dma_register_writes",
    "dma_versions",
    "dma_triggers",
    "dma_cursors",
    "prefetches",
    "stack_bus_cursors",
    "hdma_versions",
    "hdma_cursors",
    "frontiers",
  ] as const)
    g[field] = [];
  g.coverage = {
    examined_states: 0,
    decoded_states: 0,
    dma_states: 0,
    prefetch_states: 0,
    stack_states: 0,
    hdma_states: 0,
    interrupt_states: 0,
    mode_states: 0,
    pending_states: 1,
    frontier_states: 0,
    unresolved_edges: 0,
    excluded_edges: 0,
  };
  return report;
}
function storeReport(original: SnesCodeDiscoveryReport, alias: boolean) {
  const report = pendingReport(original);
  if (
    report.discovery.status !== "derived" ||
    original.discovery.status !== "derived"
  )
    throw new Error("Missing graph");
  const g = report.discovery,
    store = decoded(
      original.discovery,
      (s) => s.instruction.mnemonic === "STA" && s.ram_writes.length === 2,
    ),
    root = g.states[0]!;
  const facts = structuredClone(root.facts);
  if (alias) facts.register_aliases = { a_high: "a_low" };
  const originalGraph = original.discovery;
  const writes = store.ram_writes.map((index, i) => {
    const write = originalGraph.ram_writes[index];
    if (!write) throw new Error("Missing exact physical store");
    return { ...structuredClone(write), index: i, state_index: 0 };
  });
  const after = {
    ...structuredClone(facts),
    register_ram_aliases: alias ? { a_low: 0 } : { a_low: 0, a_high: 1 },
    ram_version: 0,
  };
  g.states = [
    {
      ...structuredClone(store),
      index: 0,
      facts,
      facts_after: after,
      ram_writes: [0, 1],
    },
    {
      index: 1,
      address: store.instruction.next_address,
      context: structuredClone(store.context),
      facts: structuredClone(after),
      status: "pending",
    },
  ];
  g.ram_writes = writes;
  g.ram_versions = [{ index: 0, parent_index: null, origin_state: 0 }];
  g.edges = [
    {
      index: 0,
      from_state: 0,
      to_state: 1,
      target_address: store.instruction.next_address,
      kind: "fallthrough",
      admission: "followed",
      reason: null,
      frame_index: null,
      pointer_index: null,
      stack_reads: [],
    },
  ];
  g.coverage.examined_states = 1;
  g.coverage.decoded_states = 1;
  return report;
}

function structural(evidence: Evidence, delivery: Delivery) {
  let count = 0;
  for (const edit of [
    (b: Record<string, unknown>) => {
      b.ram_offset = -1;
    },
    (b: Record<string, unknown>) => {
      b.ram_offset = 131072;
    },
    (b: Record<string, unknown>) => {
      b.ram_offset = 0.5;
    },
    (b: Record<string, unknown>) => {
      b.ram_offset = "2304";
    },
    (b: Record<string, unknown>) => {
      delete b.write_index;
    },
    (b: Record<string, unknown>) => {
      b.value = 256;
    },
    (b: Record<string, unknown>) => {
      b.value = "0";
    },
    (b: Record<string, unknown>) => {
      b.extra_field = true;
    },
  ]) {
    const forged = {
      ...structuredClone(evidence),
      normalized_result: snesCodeDiscoveryReportSchema.parse(
        structuredClone(evidence.normalized_result),
      ),
    };
    if (forged.normalized_result.discovery.status !== "derived")
      throw new Error("Missing graph");
    const byte =
      forged.normalized_result.discovery.indirect_pointers[0]?.source_bytes[0];
    if (!byte) throw new Error("Missing positive actual control pointer");
    edit(byte as Record<string, unknown>);
    expect(delivery.contract("discover_snes_code").output(forged)).toBe(false);
    count++;
  }
  return count;
}
function reject(report: SnesCodeDiscoveryReport, label: string) {
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, label).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
}
function rich(original: SnesCodeDiscoveryReport, name: string) {
  let count = 0;
  const edits: ((report: SnesCodeDiscoveryReport) => void)[] = [];
  if (name === "qualified-reload") {
    edits.push((report) => {
      if (report.discovery.status !== "derived")
        throw new Error("Missing graph");
      const s = decoded(
          report.discovery,
          (s) =>
            s.instruction.mnemonic === "LDA" &&
            s.data_reads[0]?.source === "ram",
        ),
        read = s.data_reads[0];
      if (read?.source !== "ram") throw new Error("Missing actual RAM reload");
      read.cpu_address ^= 1;
    });
    const root = pendingReport(original);
    if (root.discovery.status !== "derived") throw new Error("Missing root");
    root.discovery.states[0]!.facts.register_aliases = { a_high: "a_low" };
    reject(root, "public root register alias");
    count++;
  }
  if (name === "pei-word-copy") {
    reject(
      storeReport(original, true),
      "public root alias cannot seed real RAM store",
    );
    count++;
  }
  if (name === "qualified-partial-mask-control")
    edits.push((report) => {
      if (report.discovery.status !== "derived")
        throw new Error("Missing graph");
      const g = report.discovery,
        s = decoded(
          g,
          (s) =>
            s.instruction.mnemonic === "LDA" &&
            s.data_reads[0]?.source === "ram",
        ),
        r = s.data_reads[0];
      if (r?.source !== "ram" || r.write_index === null)
        throw new Error("Missing original partial writer");
      const w = g.ram_writes[r.write_index];
      if (!w?.byte_facts) throw new Error("Missing original mask");
      w.byte_facts.known_mask = 0xf1;
      w.byte_facts.value = 0xa1;
    });
  if (name === "pei-pointer-low-overwritten-by-high-push")
    edits.push(
      (report) => {
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        const s = decoded(
            report.discovery,
            (s) => s.instruction.mnemonic === "PEI",
          ),
          r = s.data_pointer?.source_bytes[0];
        if (r?.source !== "ram") throw new Error("Missing latched low");
        r.write_index = s.ram_writes[0]!;
      },
      (report) => {
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        const g = report.discovery,
          s = decoded(g, (s) => s.instruction.mnemonic === "PEI");
        g.ram_writes[s.ram_writes[0]!]!.value = 0;
      },
    );
  if (name === "qualified-control-pointer")
    edits.push(
      (report) => {
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        report.discovery.indirect_pointers[0]!.target_address = 0x800c01;
      },
      (report) => {
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        const read = report.discovery.indirect_pointers[0]?.source_bytes[0];
        if (read?.source !== "ram")
          throw new Error("Missing actual RAM control-pointer read");
        read.cpu_address ^= 1;
      },
    );
  if (name === "qualified-data-pointer")
    edits.push(
      (report) => {
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        const s = decoded(
          report.discovery,
          (s) => s.instruction.mnemonic === "LDA" && s.data_pointer !== null,
        );
        s.data_pointer!.value = 0x1221;
      },
      (report) => {
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        const s = decoded(
            report.discovery,
            (s) => s.instruction.mnemonic === "LDA" && s.data_pointer !== null,
          ),
          r = s.data_pointer?.source_bytes[0];
        if (r?.source !== "ram")
          throw new Error("Missing current data-pointer byte");
        r.ram_offset = 0x901;
      },
    );
  for (const [i, edit] of edits.entries()) {
    const report = structuredClone(original);
    edit(report);
    expect(report).not.toEqual(original);
    reject(report, name + " rich " + i);
    count++;
  }
  return count;
}
cliTest(
  "retains qualified read knowledge and actual PEI/pointer witnesses through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-read-knowledge-public-",
      ),
      client = await connectTestMcp("snes-read-knowledge-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let structuralProbes = 0,
      richProbes = 0;
    expect(
      await verifyPackageSnesReadKnowledge(async (command, input) => {
        const e = await delivery.invoke(command, input),
          path = String(input.path);
        if (
          path.endsWith("literal-read-knowledge-qualified-control-pointer.smc")
        )
          structuralProbes += structural(e, delivery);
        if (!path.includes("-cut-")) {
          const profile = path
            .split("literal-read-knowledge-")[1]
            ?.replace(/\.smc$/u, "");
          if (profile)
            richProbes += rich(
              snesCodeDiscoveryReportSchema.parse(
                structuredClone(e.normalized_result),
              ),
              profile,
            );
        }
        return e;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 14,
      workflows: 24,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(structuralProbes).toBe(8);
    expect(richProbes).toBe(10);
    await client.ping();
  },
  180_000,
);
