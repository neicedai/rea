import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesReadKnowledge } from "../../../scripts/verify-package-snes-read-knowledge.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
  type SnesCodeDiscoveryReport,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
const decoded = (
  g: SnesCodeDiscovery,
  test: (
    s: Extract<SnesCodeDiscovery["states"][number], { status: "decoded" }>,
  ) => boolean,
) => {
  const s = g.states.find((s) => s.status === "decoded" && test(s));
  if (s?.status !== "decoded") throw new Error("Missing actual read consumer");
  return s;
};
const pei = (g: SnesCodeDiscovery) =>
  decoded(g, (s) => s.instruction.mnemonic === "PEI");
const pointer = (g: SnesCodeDiscovery) => {
  const p = pei(g).data_pointer;
  if (p === null) throw new Error("Missing actual PEI pointer");
  return p;
};
const consumer = (g: SnesCodeDiscovery, name: string) =>
  name.startsWith("pei-")
    ? pei(g)
    : name === "qualified-control-pointer"
      ? decoded(g, (s) => s.instruction.mnemonic === "JSR")
      : name === "qualified-data-pointer"
        ? decoded(
            g,
            (s) => s.instruction.mnemonic === "LDA" && s.data_pointer !== null,
          )
        : decoded(
            g,
            (s) =>
              s.instruction.mnemonic === "LDA" &&
              s.data_reads.some(
                (r) => r.source === "ram" || r.source === "wram-port",
              ),
          );
const selected = (g: SnesCodeDiscovery, name: string) => {
  if (name === "qualified-control-pointer") {
    const p = g.indirect_pointers[0];
    if (!p) throw new Error("Missing resolved control pointer");
    return p.source_bytes[0]!;
  }
  const s = consumer(g, name);
  return s.data_pointer?.source_bytes[0] ?? s.data_reads[0]!;
};
const takenReturn = (g: SnesCodeDiscovery, mnemonic: string) => {
  const e = g.edges.find((e) => {
    const s = g.states[e.from_state];
    return (
      e.kind === "return" &&
      e.admission === "followed" &&
      s?.status === "decoded" &&
      s.instruction.mnemonic === mnemonic
    );
  });
  if (!e) throw new Error("Missing actual " + mnemonic + " return");
  return e;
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
const rejects = (report: SnesCodeDiscoveryReport, label: string) => {
  const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
  expect(parsed.success, label).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.every((i) => i.code === "custom"),
      JSON.stringify(parsed.error.issues),
    ).toBe(true);
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits: Record<string, Edit[]> = {
  "qualified-partial-mask-control": [
    (g) => {
      const r = selected(g, "qualified-partial-mask-control");
      if (!("write_index" in r) || r.write_index === null)
        throw new Error("Missing old writer");
      const w = g.ram_writes[r.write_index];
      if (!w?.byte_facts) throw new Error("Missing original partial bits");
      w.byte_facts.known_mask = 0xf1;
      w.byte_facts.value = 0xa1;
    },
  ],
  "qualified-port-advanced-control": [
    (g) => {
      const r = selected(g, "qualified-port-advanced-control");
      if (!("ram_offset" in r)) throw new Error("Missing port offset");
      r.ram_offset = 0x901;
    },
  ],
  "pei-pointer-low-overwritten-by-high-push": [
    (g) => {
      const p = pointer(g),
        s = pei(g),
        r = p.source_bytes[0];
      if (r?.source !== "ram") throw new Error("Missing latched low");
      r.write_index = s.ram_writes[0]!;
    },
  ],
  "pei-pointer-high-overwritten-by-low-push": [
    (g) => {
      const p = pointer(g),
        s = pei(g),
        r = p.source_bytes[1];
      if (r?.source !== "ram") throw new Error("Missing latched high");
      r.write_index = s.ram_writes[1]!;
    },
  ],
  "pei-rom-independent-control": [
    (g) => {
      pointer(g).source_bytes[0]!.value = 0x35;
    },
  ],
  "pei-missing-high-pointer-control": [
    (g) => {
      pointer(g).source_bytes[1]!.cpu_address = 0x1fff;
    },
  ],
  "qualified-control-pointer": [
    (g) => {
      g.indirect_pointers[0]!.target_address = 0x800c01;
    },
  ],
  "qualified-data-pointer": [
    (g) => {
      const s = consumer(g, "qualified-data-pointer");
      if (!s.data_pointer) throw new Error("Missing actual pointer");
      s.data_pointer.value = 0x1221;
    },
  ],
  "qualified-independent-overwrite-control": [
    (g) => {
      takenReturn(g, "RTS").frame_index = null;
    },
  ],
  "qualified-word-to-byte-irq": [
    (g) => {
      takenReturn(g, "RTI").frame_index = null;
    },
  ],
  "pei-unknown-sp-boundary-control": [
    (g) => {
      pei(g).facts_after.frame_index = 0;
    },
  ],
};
it("keeps qualified current read knowledge and latched PEI bytes independent of root and frame authority", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-read-knowledge-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesReadKnowledge(async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
            result.value,
          ),
          name = basename(String(input.path), ".smc").replace(
            "literal-read-knowledge-",
            "",
          );
        if (!name.includes("-cut-")) {
          const mutations: Edit[] = [
            (g) => {
              const read = selected(g, name);
              if (read.cpu_address === null)
                throw new Error("Missing actual located read");
              read.cpu_address ^= 1;
            },
            (g) => {
              const flags = consumer(g, name).facts_after.condition_flags;
              flags.zero = flags.zero === true ? false : true;
            },
            ...(edits[name] ?? []),
          ];
          for (const [i, edit] of mutations.entries()) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
            edit(report.discovery);
            expect(report).not.toEqual(evidence.normalized_result);
            rejects(report, `${name} edit ${i}`);
            rejected++;
          }
          if (name === "qualified-reload") {
            const baseline = pendingReport(evidence.normalized_result);
            expect(
              snesCodeDiscoveryReportSchema.safeParse(baseline).success,
            ).toBe(true);
            for (const kind of ["register", "ram", "continuity"]) {
              const report = structuredClone(baseline);
              if (report.discovery.status !== "derived")
                throw new Error("Missing root");
              const facts = report.discovery.states[0]!.facts;
              if (kind === "register")
                facts.register_aliases = { a_high: "a_low" };
              else if (kind === "ram")
                facts.register_ram_aliases = { a_low: 0x900 };
              else
                facts.register_continuity = {
                  head: 0,
                  floor: 0,
                  a_low: { save_index: 0, register_byte: "a_low" },
                };
              rejects(report, kind + " root injection");
              rejected++;
            }
          }
          if (name === "pei-word-copy") {
            expect(
              snesCodeDiscoveryReportSchema.safeParse(
                storeReport(evidence.normalized_result, false),
              ).success,
            ).toBe(true);
            rejects(
              storeReport(evidence.normalized_result, true),
              "root alias cannot become a RAM class via a genuine STA",
            );
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 14,
      workflows: 24,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(rejected).toBe(43);
  } finally {
    await service.close();
  }
}, 180_000);
