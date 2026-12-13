import { expect } from "vitest";
import { assertSnesReferenceControlSlice } from "../../../scripts/lib/snes-reference-control.mjs";
import { verifySnesReferenceDiscovery } from "../../../scripts/lib/snes-reference-discovery.mjs";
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

const directory = process.env.REA_SNES_REFERENCE_DIRECTORY;

// Attack the independent source gate after the production schema accepted the
// real report. These controls must not be satisfied by a matching RAM prefix.
function rejectForgedControlSlices(graph: SnesCodeDiscovery, id: string) {
  assertSnesReferenceControlSlice(graph, id);
  const decoded = (g: SnesCodeDiscovery, address: number) => {
    const s = g.states.find(
      (s) => s.status === "decoded" && s.address === address,
    );
    if (s?.status !== "decoded")
      throw new Error("Missing original RAM instruction");
    return s;
  };
  const landingWriter = (g: SnesCodeDiscovery) => {
    const byte = decoded(g, 0x7e8000).instruction.source_bytes[0]!;
    if (!("source" in byte) || byte.source !== "ram")
      throw new Error("Missing original RAM opcode writer");
    return g.ram_writes[byte.write_index]!;
  };
  const edits: Array<(g: SnesCodeDiscovery) => void> =
    id === "026c"
      ? [
          (g) => {
            g.states = g.states.slice(0, 30);
          },
          (g) => {
            g.states.at(-1)!.address++;
          },
          (g) => {
            g.indirect_pointers[0]!.source_bytes[0]!.cpu_address = 0x7fffa2;
          },
          (g) => {
            g.indirect_pointers[0]!.target_address = 0x7f8000;
          },
          (g) => {
            landingWriter(g).value = 0x4c;
          },
        ]
      : id === "0274"
        ? [
            (g) => {
              decoded(g, 0x7f7000).instruction.source_bytes[3]!.value = 0xfe;
            },
            (g) => {
              g.ram_writes[decoded(g, 0x7f7000).ram_writes[1]!]!.cpu_address =
                0x1ff;
            },
            (g) => {
              g.call_frames[0]!.return_address++;
            },
            (g) => {
              g.edges.find(
                (e) =>
                  e.kind === "call-continuation" &&
                  e.target_address === 0x7f7004,
              )!.admission = "followed";
            },
            (g) => {
              g.states.at(-1)!.facts.frame_index = null;
            },
            (g) => {
              g.states.at(-1)!.facts.stack_gap = 15;
            },
          ]
        : [
            (g) => {
              g.indirect_pointers[0]!.base_address = 0x7f0080;
            },
            (g) => {
              const byte = g.indirect_pointers[0]!.source_bytes[0]!;
              if (byte.source !== "ram")
                throw new Error("Missing RAM pointer writer");
              byte.write_index = null;
            },
            (g) => {
              g.ram_writes[decoded(g, 0x7e7000).ram_writes[1]!]!.cpu_address =
                0x1ff;
            },
            (g) => {
              g.edges.find(
                (e) => e.kind === "return" && e.target_address === 0x028ef0,
              )!.frame_index = 1;
            },
            (g) => {
              g.call_frames[2]!.parent_frame = null;
            },
            (g) => {
              g.states.at(-1)!.facts.stack_height = 0;
            },
          ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(() => assertSnesReferenceControlSlice(forged, id)).toThrow();
  }
  return edits.length;
}

cliTest.skipIf(directory === undefined)(
  "checks original SFC RAM transfers, physical call stacks and unproven continuations through CLI/default SDK",
  async ({ cli }) => {
    if (directory === undefined)
      throw new Error("Missing REA_SNES_REFERENCE_DIRECTORY");
    const workspace = await createTestTempDirectory(
      "rea-snes-reference-control-",
    );
    const client = await connectTestMcp("snes-reference-control-default-sdk");
    const delivery = await createToolDelivery(client, cli, workspace);
    let workflows = 0,
      forgeries = 0;
    const selected = new Map([
      [0x0288e7, "026c"],
      [0x028cd7, "0274"],
      [0x028e94, "0277"],
    ]);
    const report = await verifySnesReferenceDiscovery({
      directory,
      scope: "control-transfers",
      invoke: async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (report.discovery.status !== "derived")
          throw new Error("Missing original control-transfer graph");
        const address =
          discoverSnesCodeInputSchema.parse(input).roots[0]!.address;
        const id =
          typeof address === "number" ? selected.get(address) : undefined;
        if (id !== undefined)
          forgeries += rejectForgedControlSlices(report.discovery, id);
        workflows++;
        return evidence;
      },
    });
    expect(report).toMatchObject({
      ok: true,
      scope: "control-transfers",
      workflows: 14,
      original_unchanged: true,
      observed_execution: false,
      full_rom_pass: false,
      hardware_interrupts_verified: false,
      interrupt_slices: [],
    });
    expect(report.control_slices).toHaveLength(14);
    expect(
      report.control_slices.reduce((n, s) => n + s.examined_states, 0),
    ).toBe(1295);
    expect(
      report.control_slices.filter(
        (s) => s.unproven_call_continuation !== null,
      ),
    ).toHaveLength(7);
    expect(workflows).toBe(14);
    expect(forgeries).toBe(17);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    await client.ping();
  },
  120_000,
);
