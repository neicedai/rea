import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesStackBinding } from "../../../scripts/verify-package-snes-stack-binding.mjs";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";

type Mutation = (g: SnesCodeDiscovery) => void;
const at = (g: SnesCodeDiscovery, address: number) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error("Missing literal decoded state");
  return state;
};
const read = (g: SnesCodeDiscovery, address: number, position = 0) => {
  const byte = at(g, address).data_reads[position];
  if (byte?.source !== "stack") throw new Error("Missing located stack read");
  return byte;
};
const stagedBirth = (g: SnesCodeDiscovery) => {
  const state = g.states.find(
    (s) => s.status === "stack-step" && s.stack_action === "push",
  );
  if (state?.status !== "stack-step")
    throw new Error("Missing staged source birth");
  return state;
};
const edits: Readonly<Record<string, readonly Mutation[]>> = {
  "native-rtl": [
    (g) => {
      read(g, 0x7f0907, 1).stack_index = read(g, 0x7f0907, 2).stack_index;
    },
    (g) => {
      read(g, 0x7f0907).ram_offset++;
    },
    (g) => {
      read(g, 0x7f0907).access = "wram-port";
    },
    (g) => {
      read(g, 0x7f0907).value!++;
    },
    (g) => {
      at(g, 0x7f0907).data_reads.pop();
    },
    (g) => {
      g.stack_bytes[read(g, 0x7f0907).stack_index]!.physical_address = 0x101;
    },
    (g) => {
      g.edges
        .find(
          (e) => e.from_state === at(g, 0x7f0907).index && e.kind === "return",
        )!
        .stack_reads.pop();
    },
    (g) => {
      const state = at(g, 0x7f0907),
        byte = read(g, 0x7f0907);
      state.data_reads[0] = {
        source: "ram",
        cpu_address: byte.cpu_address,
        ram_offset: byte.ram_offset,
        write_index: null,
        value: byte.value,
      };
    },
  ],
  "native-nmi": [
    (g) => {
      read(g, 0x7f070b).stack_index = g.call_frames[0]!.stack_indices.at(-1)!;
    },
    (g) => {
      at(g, 0x7f070b).facts_after.decimal_mode = false;
    },
    (g) => {
      at(g, 0x7f070b).facts_after.frame_index = null;
    },
  ],
  "read-port": [
    (g) => {
      read(g, 0x7f090a).ram_offset++;
    },
    (g) => {
      at(g, 0x7f090a).facts_after.wram_address_low = 1;
    },
  ],
  "sibling-positions": [
    (g) => {
      at(g, 0x7f0915).data_reads[0] = structuredClone(read(g, 0x7f090e));
    },
  ],
  "execute-stack": [
    (g) => {
      const byte = at(g, 0x101).instruction.source_bytes[0]!;
      if ("source" in byte && byte.source === "stack") byte.stack_index--;
    },
    (g) => {
      const byte = at(g, 0x101).instruction.source_bytes[0]!;
      if ("source" in byte && byte.source === "stack") byte.ram_offset++;
    },
    (g) => {
      const state = at(g, 0x102);
      const boundary = {
        reason: "unmapped-source" as const,
        message:
          "Cannot fetch CPU byte $000102: Missing or invalid retained instruction byte",
        source_bytes: [],
      };
      g.states[state.index] = {
        index: state.index,
        address: state.address,
        context: state.context,
        facts: state.facts,
        status: "frontier",
        ...boundary,
      };
      g.frontiers.push({
        state_index: state.index,
        address: state.address,
        ...boundary,
      });
      g.coverage.decoded_states--;
      g.coverage.frontier_states++;
    },
  ],
  "staged-pointer": [
    (g) => {
      delete stagedBirth(g).facts_after.stack_anchor!.created_state;
    },
    (g) => {
      stagedBirth(g).facts_after.stack_anchor!.created_state!--;
    },
    (g) => {
      stagedBirth(g).facts_after.stack_anchor!.created_state!++;
    },
    (g) => {
      stagedBirth(g).facts_after.stack_anchor!.origin_state++;
    },
    (g) => {
      const byte = g.indirect_pointers.find((p) => p.base_address === 0x101)!
        .source_bytes[0]!;
      if (byte.source !== "stack")
        throw new Error("Missing staged stack pointer");
      byte.cpu_address = byte.ram_offset = 0xff;
    },
  ],
  "partial-status": [
    (g) => {
      read(g, 0x7f0908).value = 0;
    },
    (g) => {
      at(g, 0x7f0908).facts_after.condition_flags.overflow = false;
    },
  ],
  "dma-stack-data": [
    (g) => {
      const state = g.states.find((s) => s.status === "dma-transfer")!;
      if (!("data_reads" in state)) throw new Error("Missing DMA reads");
      const byte = state.data_reads[0]!;
      if (byte.source === "stack") byte.stack_index--;
    },
  ],
  "hdma-stack-table": [
    (g) => {
      const state = g.states.find(
        (s) =>
          s.status === "hdma-step" &&
          s.data_reads.some((b) => b.source === "stack"),
      )!;
      if (!("data_reads" in state)) throw new Error("Missing HDMA reads");
      const byte = state.data_reads.find((b) => b.source === "stack")!;
      if (byte.source === "stack") byte.ram_offset++;
    },
  ],
  "prefetch-overwrite": [
    (g) => {
      const byte = g.prefetches.find(
        (p) => p.byte.source === "stack" && p.byte.cpu_address === 0x106,
      )!.byte;
      if (byte.source === "stack")
        byte.stack_index = g.stack_bytes.find(
          (b) => b.index !== byte.stack_index && b.value === 0xea,
        )!.index;
    },
    (g) => {
      const nop = at(g, 0x106),
        write = g.ram_writes.find(
          (w) => w.ram_offset === 0x106 && w.value === 0xdb,
        )!;
      nop.instruction.source_bytes[0] = {
        source: "ram",
        cpu_address: 0x106,
        ram_offset: 0x106,
        write_index: write.index,
        value: write.value!,
      };
    },
  ],
  "retired-byte": [
    (g) => {
      const byte = g.stack_bytes[2]!;
      at(g, 0x7f0912).data_reads[0] = {
        source: "stack",
        access: "ram",
        cpu_address: 0x7e0101,
        ram_offset: 0x101,
        stack_index: byte.index,
        value: byte.value,
      };
    },
  ],
};

it("locates still-owned opaque bytes for RAM code, interrupt returns and ordered bus reads", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-binding-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const result = await verifyPackageSnesStackBinding(
      async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 384) {
          const name = basename(input.path as string, ".smc").replace(
            "literal-stack-binding-",
            "",
          );
          for (const edit of edits[name] ?? []) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing discovery");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(
              parsed.success,
              `${name}: semantic mutation ${rejected + 1}`,
            ).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return evidence;
      },
      workspace,
    );
    expect(result).toMatchObject({
      ok: true,
      workflows: 36,
      original_unchanged: true,
    });
    expect(rejected).toBe(29);
  } finally {
    await service.close();
  }
}, 120_000);
