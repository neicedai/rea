import { expect, it } from "vitest";
import { verifyPackageSnesHighStack } from "../../../scripts/verify-package-snes-high-stack.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { basename } from "node:path";

const at = (g: SnesCodeDiscovery, address: number) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error("Missing high-stack instruction");
  return state;
};
type Edit = (g: SnesCodeDiscovery) => void;
const mutations = (name: string): readonly Edit[] => {
  if (name === "late-nmi")
    return [
      (g) => {
        at(g, 0x7e0b0b).facts.sp_value = 0x13a7;
      },
      (g) => {
        const read = at(g, 0x7e0b0b).data_reads[0]!;
        if (read.source !== "stack")
          throw new Error("Missing bound stack byte");
        read.stack_index = 1;
      },
      (g) => {
        g.stack_bytes[2]!.physical_address = 0x1301;
      },
      (g) => {
        const copies = at(g, 0x7e0b0b).facts.stack_pointer_copies!;
        copies.a = {
          width: 16,
          offset: 4,
          origin_state: copies.a_high!.origin_state,
        };
        delete copies.a_high;
      },
      (g) => {
        at(g, 0x7e0b0b).facts.stack_pointer_copies!.a_high!.origin_state = at(
          g,
          0x7e0b04,
        ).index;
      },
      (g) => {
        at(g, 0x7e0b0b).data_reads[0]!.value = 0xea;
      },
    ];
  if (name === "early-nmi")
    return [
      (g) => {
        g.call_frames[1]!.model = "opaque-native";
      },
    ];
  if (name === "partial-sign")
    return [
      (g) => {
        at(g, 0x7e0b0b).facts.a_high = 0;
      },
    ];
  if (name === "constant")
    return [
      (g) => {
        at(g, 0x7e0b0b).facts.sp_value = 0x12fc;
      },
    ];
  if (name === "inconsistent")
    return [
      (g) => {
        const edge = g.edges.find(
          (e) =>
            e.from_state === at(g, 0x7e0b07).index &&
            e.kind === "branch-not-taken",
        )!;
        edge.admission = "unresolved";
        edge.reason = "Forged high constraint admission";
      },
    ];
  if (name === "alias")
    return [
      (g) => {
        at(g, 0x7e0b0e).facts_after.stack_height = 7;
      },
      (g) => {
        Object.assign(at(g, 0x7e0b19).facts_after, {
          frame_index: 0,
          stack_index: 2,
          stack_height: 3,
        });
      },
    ];
  return [];
};

it("qualifies hidden high copies for late stack-derived RAM code and nested interrupt returns", async () => {
  const workspace = await createTestTempDirectory("rea-snes-high-stack-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesHighStack(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 512) {
          const name = basename(String(input.path), ".smc").replace(
            "literal-high-stack-",
            "",
          );
          for (const edit of mutations(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing high-stack graph");
            edit(report.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
            expect(parsed.success, name).toBe(false);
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
    expect(verified).toMatchObject({
      ok: true,
      workflows: 24,
      programs: 16,
      cutoff_workflows: 8,
      original_unchanged: true,
    });
    expect(rejected).toBe(12);
  } finally {
    await service.close();
  }
}, 60_000);
