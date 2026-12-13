import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesAccumulatorCopy } from "../../../scripts/verify-package-snes-accumulator-copy.mjs";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { toolContract } from "../../contracts/toolContracts.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

const at = (g: SnesCodeDiscovery, address: number) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error(
      `Missing accumulator-copy instruction ${address.toString(16)}: ${JSON.stringify(g.states.slice(-3).map((s) => [s.address, s.status]))}`,
    );
  return state;
};
type Edit = (g: SnesCodeDiscovery) => void;
const savedHighMutations = (name: string): readonly Edit[] => {
  if (name === "saved-high-nmi")
    return [
      (g) => {
        at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a_high!.offset++;
      },
      (g) => {
        at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a_high!.origin_state =
          at(g, 0x7e0a02).index;
      },
      (g) => {
        delete at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a_high;
      },
      (g) => {
        const copies = at(g, 0x7e0a06).facts_after.stack_pointer_copies!;
        copies.a = {
          width: 16,
          offset: 4,
          origin_state: at(g, 0x7e0a06).index,
        };
        delete copies.a_high;
      },
      (g) => {
        at(g, 0x7e0a07).facts_after.stack_pointer_copies!.a_high!.offset = 4;
      },
      (g) => {
        at(g, 0x7e0909).facts_after.stack_pointer_copies!.a!.width = 8;
      },
    ];
  if (name === "saved-high-split")
    return [
      (g) => {
        at(g, 0x7e0a0c).facts_after.stack_pointer_copies!.a!.width = 8;
      },
      (g) => {
        const push = at(g, 0x7e0a02);
        const high = g.stack_bytes.find(
          (b) =>
            b.origin_state === push.index &&
            b.parent_index === push.facts.stack_index,
        );
        if (high === undefined) throw new Error("Missing saved high byte");
        high.origin_state = at(g, 0x7e0a06).index;
      },
    ];
  if (name === "saved-high-mismatch")
    return [
      (g) => {
        const copies = at(g, 0x7e0a0c).facts_after.stack_pointer_copies!;
        copies.a = {
          width: 16,
          offset: 4,
          origin_state: at(g, 0x7e0a0c).index,
        };
        delete copies.a_high;
      },
      (g) => {
        at(g, 0x7e0a0c).facts_after.stack_pointer_copies!.a_high!.offset = 5;
      },
    ];
  if (name === "saved-high-constant")
    return [
      (g) => {
        at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a_high = {
          width: 16,
          offset: 4,
          origin_state: at(g, 0x7e0a06).index,
        };
      },
    ];
  if (name === "saved-high-overwrite")
    return [
      (g) => {
        at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a_high = {
          width: 16,
          offset: 6,
          origin_state: at(g, 0x7e0a02).index,
        };
      },
      (g) => {
        const s = at(g, 0x7e0a06);
        Object.assign(s.facts_after, {
          frame_index: s.facts.frame_index,
          stack_index: s.facts.stack_index,
          stack_height: s.facts.stack_height,
        });
      },
    ];
  return [];
};

const mutations = (name: string): readonly Edit[] => {
  if (name.startsWith("saved-high-")) return savedHighMutations(name);
  if (name === "nmi")
    return [
      (g) => {
        at(g, 0x7e0a03).facts_after.stack_pointer_copies!.a_high!.offset++;
      },
      (g) => {
        at(g, 0x7e0a03).facts_after.stack_pointer_copies!.a_high!.origin_state =
          0;
      },
      (g) => {
        at(g, 0x7e0a03).facts_after.stack_pointer_copies = null;
      },
      (g) => {
        at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a!.width = 8;
      },
      (g) => {
        at(g, 0x7e0a06).facts_after.stack_pointer_copies!.a_high = {
          width: 16,
          offset: 4,
          origin_state: at(g, 0x7e0a06).index,
        };
      },
    ];
  if (name === "word-clobber")
    return [
      (g) => {
        at(g, 0x7e0a0d).facts_after.stack_pointer_copies!.a!.width = 16;
      },
      (g) => {
        at(g, 0x7e0a08).facts_after.stack_pointer_copies = {
          a: null,
          x: null,
          y: null,
          d: null,
          a_high: { width: 16, offset: 5, origin_state: at(g, 0x7e0a03).index },
        };
      },
    ];
  if (name === "constant-low")
    return [
      (g) => {
        const state = at(g, 0x7e0a08);
        state.facts_after.stack_pointer_copies = {
          a: { width: 16, offset: 4, origin_state: state.index },
          x: null,
          y: null,
          d: null,
        };
      },
    ];
  if (name === "page-uncompensated")
    return [
      (g) => {
        at(g, 0x7e0a0e).facts_after.stack_pointer_copies!.a!.offset = 4;
      },
    ];
  if (name === "low-alias")
    return [
      (g) => {
        const state = at(g, 0x7e0a08);
        state.facts_after.stack_pointer_copies = {
          a: { width: 16, offset: 5, origin_state: state.index },
          x: null,
          y: null,
          d: null,
        };
      },
      (g) => {
        Object.assign(at(g, 0x7e0a08).facts_after, {
          frame_index: 0,
          stack_height: 3,
          stack_index: g.call_frames[0]!.stack_indices.at(-1)!,
        });
      },
    ];
  if (name === "root-origin")
    return [
      (g) => {
        const borrowed = {
          a: null,
          x: null,
          y: null,
          d: null,
          a_high: { width: 16 as const, offset: 0, origin_state: 0 },
        };
        for (const address of [0x808100, 0x808101]) {
          const state = at(g, address);
          state.facts.stack_pointer_copies = structuredClone(borrowed);
          state.facts_after.stack_pointer_copies = structuredClone(borrowed);
        }
      },
    ];
  return [];
};

it("restores accumulator halves across native RAM interrupts and rejects borrowed or lost identities", async () => {
  const workspace = await createTestTempDirectory("rea-snes-accumulator-copy-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesAccumulatorCopy(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        const name = basename(String(input.path))
          .replace("literal-accumulator-", "")
          .replace(".smc", "");
        if (input.max_work_items === (name === "root-origin" ? 32 : 256))
          for (const edit of mutations(name)) {
            const forged = structuredClone(evidence.normalized_result);
            if (forged.discovery.status !== "derived")
              throw new Error("Missing accumulator-copy graph");
            edit(forged.discovery);
            const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
            expect(parsed.success, name).toBe(false);
            if (!parsed.success)
              expect(
                parsed.error.issues.every((issue) => issue.code === "custom"),
                JSON.stringify(parsed.error.issues),
              ).toBe(true);
            rejected++;
          }
        return evidence;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 35,
      programs: 28,
      cutoff_workflows: 7,
      original_unchanged: true,
    });
    expect(rejected).toBe(25);
  } finally {
    await service.close();
  }
}, 60_000);
