import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesRelativeValues } from "../../../scripts/verify-package-snes-relative-values.mjs";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";

const at = (g: SnesCodeDiscovery, address: number) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error("Missing relative value state");
  return state;
};
const byte = (
  g: SnesCodeDiscovery,
  address: number,
  pointer = false,
  position = 0,
) => {
  const state = at(g, address);
  const result = (
    pointer ? state.data_pointer?.source_bytes : state.data_reads
  )?.[position];
  if (result?.source !== "stack-relative")
    throw new Error("Missing relative stack witness");
  return result;
};
type Mutation = (g: SnesCodeDiscovery) => void;
const edits: Readonly<Record<string, readonly Mutation[]>> = {
  pointer: [
    (g) => {
      byte(g, 0x7f0903).displacement = 2;
    },
    (g) => {
      byte(g, 0x7f0903).stack_index = 3;
    },
    (g) => {
      byte(g, 0x7f0903).value = 1;
    },
    (g) => {
      at(g, 0x7f0903).data_reads.pop();
    },
    (g) => {
      g.stack_bytes[4]!.physical_address = 0x1df;
    },
    (g) => {
      const read = byte(g, 0x7f0903);
      at(g, 0x7f0903).data_reads[0] = {
        source: "stack",
        access: "ram",
        cpu_address: 0x1df,
        ram_offset: 0x1df,
        stack_index: read.stack_index,
        value: read.value,
      };
    },
    (g) => {
      at(g, 0x7f0903).facts_after.a_low = null;
    },
    (g) => {
      g.indirect_pointers[0]!.target_address = null;
    },
  ],
  "indirect-native": [
    (g) => {
      byte(g, 0x7f0905, true).displacement = 2;
    },
    (g) => {
      at(g, 0x7f0905).data_pointer!.base_address = 0x1df;
    },
    (g) => {
      at(g, 0x7f0905).data_pointer!.value = 0x0b00;
    },
  ],
  "partial-pointer": [
    (g) => {
      byte(g, 0x7f0907, true).displacement = 0;
    },
    (g) => {
      const footprint = at(g, 0x7f0907).ram_invalidations[0]!;
      if ("start" in footprint) footprint.start = 0x10900;
    },
  ],
  "partial-status": [
    (g) => {
      g.ram_writes.find(
        (w) => w.state_index === at(g, 0x7f0903).index,
      )!.byte_facts!.known_mask = 255;
    },
    (g) => {
      g.ram_writes.find((w) => w.state_index === at(g, 0x7f0903).index)!
        .byte_facts!.origin_state++;
    },
  ],
  "adc-relative-sp": [
    (g) => {
      at(g, 0x7f0905).facts_after.stack_pointer_copies!.a!.offset = 0;
    },
  ],
  "emulation-word-crossing": [
    (g) => {
      at(g, 0x7f0903).data_reads.push({
        source: "stack-relative",
        cpu_address: null,
        ram_offset: null,
        displacement: 1,
        stack_index: 0,
        value: 0x6b,
      });
    },
  ],
  "emulation-overflow": [
    (g) => {
      at(g, 0x809107).data_reads.push({
        source: "stack-relative",
        cpu_address: null,
        ram_offset: null,
        displacement: 0,
        stack_index: 0,
        value: 0x11,
      });
    },
  ],
  "native-high-position-256": [
    (g) => {
      byte(g, 0x809106).stack_index++;
    },
  ],
  "native-nmi": [
    (g) => {
      byte(g, 0x7f0703).displacement = 2;
    },
    (g) => {
      at(g, 0x7f070f).facts_after.decimal_mode = false;
    },
  ],
  "unknown-width-query": [
    (g) => {
      const state = at(g, 0x7f090d);
      state.data_pointer!.source_bytes.push(
        structuredClone(state.data_pointer!.source_bytes[0]!),
      );
    },
  ],
};

it("retains relative stack values for copied RAM pointers and returns without selecting SP", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-relative-values-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesRelativeValues(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 384 && typeof input.path === "string") {
          const name = basename(input.path, ".smc").replace(
            "literal-relative-values-",
            "",
          );
          for (const edit of edits[name] ?? []) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing relative graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, `${name}: mutation ${rejected + 1}`).toBe(
              false,
            );
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    expect(rejected).toBe(22);
  } finally {
    await service.close();
  }
});
