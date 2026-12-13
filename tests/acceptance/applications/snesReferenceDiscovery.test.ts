import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { expect } from "vitest";
import {
  qualifySnesReferenceArtifacts,
  verifySnesReferenceDiscovery,
} from "../../../scripts/lib/snes-reference-discovery.mjs";
import { assertSnesReferenceInterruptSlice } from "../../../scripts/lib/snes-reference-interrupts.mjs";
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

// These controls test the independent source gate, not the production validator.
function rejectForgedInterruptSlices(
  graph: SnesCodeDiscovery,
  software: boolean,
) {
  const rom = software ? "basic" : "full",
    id = software ? "00b6" : "0448";
  assertSnesReferenceInterruptSlice(graph, rom, id);
  const state = (g: SnesCodeDiscovery) => {
    const value = g.states.find(
      (s) => s.status === "decoded" && s.address === 0x7e8000,
    );
    if (value?.status !== "decoded")
      throw new Error("Missing reference RAM opcode");
    return value;
  };
  const edits: Array<(g: SnesCodeDiscovery) => void> = software
    ? [
        (g) => {
          g.states = g.states.slice(0, 21);
        },
        (g) => {
          g.states.at(-1)!.address++;
        },
        (g) => {
          g.ram_writes[state(g).ram_writes.at(-1)!]!.value = 0x0f;
        },
        (g) => {
          g.call_frames[state(g).software_interrupt!.interrupt_frame!]!
            .return_address++;
        },
        (g) => {
          const edge = g.edges.find(
            (e) =>
              e.from_state === state(g).index &&
              e.kind === "interrupt-continuation",
          )!;
          edge.admission = "followed";
          edge.to_state = 0;
        },
        (g) => {
          const handler = g.states.find(
            (s) => s.status === "decoded" && s.address === 0x1000,
          );
          if (handler?.status !== "decoded")
            throw new Error("Missing reference RAM handler");
          handler.instruction.source_bytes[0]!.value = 0;
        },
      ]
    : [
        (g) => {
          g.edges.find(
            (e) => e.from_state === state(g).index && e.kind === "return",
          )!.frame_index = 0;
        },
        (g) => {
          g.edges.find(
            (e) => e.from_state === state(g).index && e.kind === "return",
          )!.target_address = 0x7e0001;
        },
        (g) => {
          state(g).data_reads[0]!.value = 0x98;
        },
        (g) => {
          state(g).facts_after.decimal_mode = false;
        },
        (g) => {
          state(g).instruction.context_after.e = false;
        },
        (g) => {
          g.states.at(-1)!.facts.frame_index = 0;
        },
      ];
  for (const edit of edits) {
    const forged = structuredClone(graph);
    edit(forged);
    expect(() => assertSnesReferenceInterruptSlice(forged, rom, id)).toThrow();
  }
  return edits.length;
}

// No implicit cache fallback or download: absence explicitly skips this lane.
cliTest.skipIf(directory === undefined)(
  "checks pinned independent SFC RAM code and return slices through actual CLI/default SDK",
  async ({ cli }) => {
    if (directory === undefined)
      throw new Error("Missing REA_SNES_REFERENCE_DIRECTORY");
    const workspace = await createTestTempDirectory(
      "rea-snes-reference-public-",
    );
    const client = await connectTestMcp("snes-reference-discovery-default-sdk");
    const delivery = await createToolDelivery(client, cli, workspace);
    let workflows = 0;
    let forgedSlices = 0;
    const report = await verifySnesReferenceDiscovery({
      directory,
      invoke: async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        const entry =
          discoverSnesCodeInputSchema.parse(input).roots[0]!.address;
        if (report.discovery.status !== "derived")
          throw new Error("Missing reference graph");
        if (entry === 0x00bd8f || entry === 0x03ade0)
          forgedSlices += rejectForgedInterruptSlices(
            report.discovery,
            entry === 0x00bd8f,
          );
        workflows++;
        return evidence;
      },
    });
    expect(report).toMatchObject({
      ok: true,
      workflows: 15,
      original_unchanged: true,
      observed_execution: false,
      full_rom_pass: false,
      hardware_interrupts_verified: false,
    });
    expect(workflows).toBe(15);
    expect(report.interrupt_slices).toHaveLength(9);
    expect(forgedSlices).toBe(12);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    // Reject source/ROM tampering independently of the analysis implementation.
    const names = [
      "LICENSE",
      "cputest/main.asm",
      "cputest/tests-basic.map",
      "cputest/tests-basic.inc",
      "cputest/tests-basic.txt",
      "cputest/tests-full.map",
      "cputest/tests-full.inc",
      "cputest/tests-full.txt",
      "cputest/cputest-basic.sfc",
      "cputest/cputest-full.sfc",
    ];
    const files = new Map(
      await Promise.all(
        names.map(
          async (name) =>
            [name, await readFile(join(resolve(directory), name))] as const,
        ),
      ),
    );
    for (const name of [
      "cputest/main.asm",
      "cputest/tests-basic.map",
      "cputest/cputest-basic.sfc",
    ]) {
      const changed = new Map(files);
      const bytes = Buffer.from(changed.get(name)!);
      bytes[0] = bytes[0]! ^ 1;
      changed.set(name, bytes);
      expect(() => qualifySnesReferenceArtifacts(changed)).toThrow(
        /Reference SHA-256/u,
      );
    }
    await client.ping();
  },
  120_000,
);
