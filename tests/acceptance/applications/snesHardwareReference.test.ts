import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import {
  assertSnesHardwareReferenceGraph,
  verifySnesHardwareReference,
} from "../../../scripts/lib/snes-hardware-reference.mjs";
import {
  discoverSnesCodeInputSchema,
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

const romPath = process.env.REA_SNES_HARDWARE_REFERENCE_ROM;
const sourceDirectory = process.env.REA_SNES_HARDWARE_REFERENCE_SOURCE;

function rejectForgedHardwareGraphs(graph: SnesCodeDiscovery, cutoff: boolean) {
  const profile = cutoff ? "before-entry" : "nmi-irq";
  assertSnesHardwareReferenceGraph(graph, profile);
  const entry = (g: SnesCodeDiscovery, kind: "nmi" | "irq") => {
    const found = g.states.find(
      (s) => s.status === "interrupt-entry" && s.interrupt_kind === kind,
    );
    if (found?.status !== "interrupt-entry")
      throw new Error("Missing public hardware entry");
    return found;
  };
  const returned = (g: SnesCodeDiscovery, kind: "nmi" | "irq") => {
    const edge = g.edges.find(
      (e) =>
        e.kind === "return" && e.frame_index === entry(g, kind).interrupt_frame,
    );
    if (edge === undefined) throw new Error("Missing public hardware return");
    const state = g.states[edge.from_state];
    if (state?.status !== "decoded") throw new Error("Missing public RTI");
    return { edge, state };
  };
  const edits: Array<(g: SnesCodeDiscovery) => void> = cutoff
    ? [
        (g) => {
          g.states.at(-1)!.facts.interrupt_event_index = 1;
        },
        (g) => {
          g.states.at(-1)!.facts.frame_index = 0;
        },
        (g) => {
          g.states.at(-1)!.facts.sp_value = 0x1ffb;
        },
      ]
    : [
        (g) => {
          entry(g, "nmi").handler_address = 0;
        },
        (g) => {
          g.ram_writes[entry(g, "nmi").ram_writes.at(-1)!]!.value = 0xb4;
        },
        (g) => {
          g.call_frames[entry(g, "nmi").interrupt_frame!]!.return_address =
            0x8069;
        },
        (g) => {
          returned(g, "nmi").edge.frame_index = null;
        },
        (g) => {
          const branch = g.states.find(
            (s) => s.status === "decoded" && s.address === 0x80800a,
          )!;
          g.edges.find(
            (e) => e.from_state === branch.index && e.kind === "branch-taken",
          )!.admission = "excluded";
        },
        (g) => {
          returned(g, "nmi").state.facts_after.a_low = 0x7f;
        },
        (g) => {
          returned(g, "irq").state.facts_after.interrupt_disable = true;
        },
        (g) => {
          g.ram_writes.find((w) => w.ram_offset === 0x100)!.value = 0;
        },
        (g) => {
          g.frontiers = [];
        },
        (g) => {
          entry(g, "irq").data_reads[0]!.value = 0xa8;
        },
      ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(() => assertSnesHardwareReferenceGraph(forged, profile)).toThrow();
  }
  return edits.length;
}

// No implicit download, build or cache fallback; supplying either path requires both.
cliTest.skipIf(romPath === undefined && sourceDirectory === undefined)(
  "checks independent reset-derived NMI/IRQ, RAM and RTI witnesses through actual CLI/default SDK",
  async ({ cli }) => {
    if (romPath === undefined || sourceDirectory === undefined)
      throw new Error(
        "Provide both REA_SNES_HARDWARE_REFERENCE_ROM and REA_SNES_HARDWARE_REFERENCE_SOURCE",
      );
    const workspace = await createTestTempDirectory(
      "rea-snes-hardware-reference-",
    );
    const client = await connectTestMcp("snes-hardware-reference-default-sdk");
    const delivery = await createToolDelivery(client, cli, workspace);
    let workflows = 0,
      rejected = 0;
    const report = await verifySnesHardwareReference({
      romPath,
      sourceDirectory,
      invoke: async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (report.discovery.status !== "derived")
          throw new Error("Missing public hardware graph");
        const selected = discoverSnesCodeInputSchema.parse(input);
        if (
          selected.max_work_items === 485 ||
          selected.roots[0]!.interrupt_events?.length === 2
        )
          rejected += rejectForgedHardwareGraphs(
            report.discovery,
            selected.max_work_items === 485,
          );
        workflows++;
        return evidence;
      },
    });
    expect(report).toMatchObject({
      ok: true,
      workflows: 5,
      original_unchanged: true,
      observed_execution: false,
      device_timing_verified: false,
      full_rom_pass: false,
    });
    expect(workflows).toBe(5);
    expect(rejected).toBe(13);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    const original = await readFile(romPath);
    const changed = Buffer.from(original);
    changed[0] = changed[0]! ^ 1;
    let attempts = 0;
    for (const [name, bytes, message] of [
      ["changed.sfc", changed, /Reference SHA-256/u],
      [
        "oversize.sfc",
        Buffer.concat([original, Buffer.from([0])]),
        /Reference size/u,
      ],
    ] as const) {
      const path = join(workspace, name);
      await writeFile(path, bytes);
      await expect(
        verifySnesHardwareReference({
          romPath: path,
          sourceDirectory,
          invoke: async () => {
            attempts++;
            throw new Error("Changed source must fail before invoking REA");
          },
        }),
      ).rejects.toThrow(message);
    }
    expect(attempts).toBe(0);
    await client.ping();
  },
  120_000,
);
