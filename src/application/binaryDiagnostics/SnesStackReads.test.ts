import { expect, it } from "vitest";
import { verifyPackageSnesStackReads } from "../../../scripts/verify-package-snes-stack-reads.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";

type Mutation = (graph: SnesCodeDiscovery) => void;
const selected = (graph: SnesCodeDiscovery, pointer = false, pull = false) => {
  const state = graph.states.find(
    (s) =>
      s.status === "decoded" &&
      (pull
        ? s.instruction.mnemonic === "PLA"
        : s.instruction.addressing_mode ===
          (pointer ? "stack-relative-indirect-y" : "stack-relative")),
  );
  if (state?.status !== "decoded")
    throw new Error("Missing selected stack read");
  return state;
};
const phantom = (graph: SnesCodeDiscovery, pointer = false, pull = false) => {
  const facts = selected(graph, pointer, pull).facts_after;
  facts.wram_address_low = null;
  facts.wram_address_mid = 6;
  facts.wram_address_high = 0;
  facts.wram_address_domain = { known_mask: 0x1fffe, offset: 0x600, span: 0 };
};
const inventedRead = (graph: SnesCodeDiscovery) => ({
  source: "wram-port" as const,
  cpu_address: 0x2180,
  ram_offset: 0x600,
  value: graph.ram_writes.find((w) => w.ram_offset === 0x600)!.value,
  write_index: graph.ram_writes.find((w) => w.ram_offset === 0x600)!.index,
  reason: null,
});
const mutations = (name: string): readonly Mutation[] => {
  if (name === "data-byte")
    return [
      (g) => phantom(g),
      (g) => {
        selected(g).data_reads.push(inventedRead(g));
      },
      (g) => {
        selected(g).facts.sp_domain = null;
      },
    ];
  if (name === "pointer-byte")
    return [
      (g) => phantom(g, true),
      (g) => {
        selected(g, true).data_pointer!.source_bytes.push(inventedRead(g));
      },
    ];
  if (name === "data-first-possible")
    return [
      (g) => {
        const facts = selected(g).facts_after;
        facts.wram_address_low = 0;
        facts.wram_address_domain = null;
      },
    ];
  if (name === "pla-optional")
    return [
      (g) => phantom(g, false, true),
      (g) => {
        selected(g, false, true).data_reads.push(inventedRead(g));
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === null,
        )!.frame_index = 0;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 1,
        )!.frame_index = 0;
      },
    ];
  if (name === "dma" || name === "hdma")
    return [
      (g) => {
        g.ram_writes.find((w) => w.ram_offset === 0x600)!.value = 0x60;
      },
    ];
  return [];
};

const mandatoryMutations = (name: string): readonly Mutation[] => {
  if (name === "data-word-always")
    return [
      (g) => {
        selected(g).facts_after.wram_address_low = 0;
      },
      (g) => phantom(g),
      (g) => {
        selected(g).facts_after.wram_address_low = 2;
      },
    ];
  if (name === "pointer-always")
    return [
      (g) => {
        selected(g, true).data_pointer!.source_bytes.push(inventedRead(g));
      },
    ];
  if (name === "pla-optional-overlap")
    return [
      (g) => {
        const facts = selected(g, false, true).facts_after;
        facts.wram_address_low = 1;
        facts.wram_address_domain = null;
      },
    ];
  if (name === "pld-always")
    return [
      (g) => {
        const state = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "PLD",
        );
        if (state?.status !== "decoded")
          throw new Error("Missing mandatory PLD");
        state.data_reads.push(inventedRead(g));
      },
    ];
  if (name === "nmi-always")
    return [
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === null,
        )!.frame_index = 0;
      },
    ];
  if (name === "dma-always")
    return [
      (g) => {
        g.ram_writes.find((w) => w.ram_offset === 0x601)!.value = 0x60;
      },
    ];
  return [];
};

it("qualifies correlated-SP stack and data reads before copying RAM callees via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-reads-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackReads(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing ROM path");
          const name = basename(input.path, ".smc").replace(
            "literal-stack-reads-",
            "",
          );
          for (const edit of [
            ...mutations(name),
            ...mandatoryMutations(name),
          ]) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing read graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name}: mutation ${rejected + 1}`).toBe(
              false,
            );
            if (!parsed.success)
              expect(
                parsed.error.issues.every((i) => i.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 64, original_unchanged: true });
    expect(rejected).toBe(20);
  } finally {
    await service.close();
  }
});
import { basename } from "node:path";
