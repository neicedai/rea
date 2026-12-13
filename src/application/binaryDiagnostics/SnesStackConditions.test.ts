import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesStackConditions } from "../../../scripts/verify-package-snes-stack-conditions.mjs";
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
    throw new Error("Missing literal instruction");
  return state;
};
const read = (g: SnesCodeDiscovery, address: number, position = 0) => {
  const byte = at(g, address).data_reads[position];
  if (byte?.source !== "stack") throw new Error("Missing located stack value");
  return byte;
};
const edits: Readonly<
  Record<string, readonly ((g: SnesCodeDiscovery) => void)[]>
> = {
  "a-native": [
    (g) => {
      at(g, 0x7f0906).facts.sp_value = null;
    },
    (g) => {
      at(g, 0x7f0903).facts_after.sp_value = 0x100;
    },
    (g) => {
      g.stack_bytes[0]!.physical_address = 0x103;
    },
    (g) => {
      read(g, 0x7f0906).stack_index = read(g, 0x7f0906, 1).stack_index;
    },
    (g) => {
      read(g, 0x7f0906).ram_offset++;
    },
    (g) => {
      at(g, 0x7f0906).facts.stack_pointer_copies!.a!.offset++;
    },
    (g) => {
      at(g, 0x7f0906).facts_after.sp_value = 0x100;
    },
  ],
  "translated-domain": [
    (g) => {
      at(g, 0x7f0906).facts.sp_value = 0;
    },
  ],
  "offset-push": [
    (g) => {
      at(g, 0x7f0907).facts.sp_value = 0x100;
    },
    (g) => {
      read(g, 0x7f0907).stack_index = g.call_frames[0]!.stack_indices[0]!;
    },
  ],
  "native-nmi": [
    (g) => {
      read(g, 0x7f070a).stack_index = g.call_frames[0]!.stack_indices[0]!;
    },
    (g) => {
      at(g, 0x7f070a).facts_after.decimal_mode = false;
    },
    (g) => {
      at(g, 0x7f070a).facts_after.frame_index = null;
    },
    (g) => {
      at(g, 0x7f0706).facts.sp_value = null;
    },
  ],
  siblings: [
    (g) => {
      at(g, 0x7f0906).facts.sp_value = 0x100;
    },
  ],
  "retired-frame": [
    (g) => {
      at(g, 0x7f090c).facts.frame_index = 0;
    },
  ],
  "ram-pointer": [
    (g) => {
      read(g, 0x7f090f).value = 0;
    },
    (g) => {
      g.indirect_pointers[0]!.target_address!++;
    },
    (g) => {
      g.stack_bytes.find((b) => b.role === "data")!.physical_address = 0x101;
    },
  ],
  "later-push": [
    (g) => {
      g.stack_bytes.find((b) => b.role === "status")!.physical_address = null;
    },
  ],
  "feedback-a-native": [
    (g) => {
      at(g, 0x7f0906).facts.a_low = null;
    },
    (g) => {
      g.ram_writes.find((w) => w.ram_offset === 0x10)!.value = 4;
    },
    (g) => {
      g.indirect_pointers[0]!.target_address!++;
    },
    (g) => {
      g.stack_bytes[0]!.physical_address = 0xa03;
    },
    (g) => {
      g.edges.find(
        (e) => e.from_state === at(g, 0x7f0a03).index && e.kind === "return",
      )!.frame_index = null;
    },
  ],
  "feedback-x-word": [
    (g) => {
      at(g, 0x7f0909).facts.x_value = null;
    },
  ],
  "feedback-d-word": [
    (g) => {
      at(g, 0x7f0908).facts.d_value = 0xa01;
    },
  ],
  "feedback-partial": [
    (g) => {
      at(g, 0x7f0904).facts.register_byte_facts!.a_low!.origin_state = 0;
    },
    (g) => {
      g.ram_writes.find((w) => w.ram_offset === 0x20)!.byte_facts!.value = 3;
    },
  ],
  "feedback-independent": [
    (g) => {
      at(g, 0x7f090a).facts.a_low = 3;
    },
  ],
  "feedback-siblings": [
    (g) => {
      at(g, 0x7f090a).facts.a_low = 3;
    },
  ],
  "feedback-native-nmi": [
    (g) => {
      at(g, 0x7f0706).facts.a_low = 0x16;
    },
    (g) => {
      at(g, 0x7f0713).instruction.context_after.c = true;
    },
  ],
  "feedback-emulation-page-wrap": [
    (g) => {
      g.edges.find(
        (e) => e.from_state === at(g, 0x7f0106).index && e.kind === "return",
      )!.frame_index = 0;
    },
  ],
};

it("qualifies live SP copies for RAM pointers and NMI/IRQ return chains without moving SP", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-conditions-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const result = await verifyPackageSnesStackConditions(
      async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 384) {
          const name = basename(input.path as string, ".smc").replace(
            "literal-stack-conditions-",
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
      workflows: 53,
      original_unchanged: true,
    });
    expect(rejected).toBe(34);
  } finally {
    await service.close();
  }
}, 120_000);
