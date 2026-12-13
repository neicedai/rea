import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesStackUnwind } from "../../../scripts/verify-package-snes-stack-unwind.mjs";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

const at = (g: SnesCodeDiscovery, address: number) => {
  const state = g.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  if (state?.status !== "decoded")
    throw new Error("Missing literal unwind instruction");
  return state;
};
type Mutation = (g: SnesCodeDiscovery) => void;
const revive = (g: SnesCodeDiscovery, address: number) => {
  Object.assign(at(g, address).facts_after, {
    frame_index: 0,
    stack_height: 3,
    stack_index: g.call_frames[0]!.stack_indices.at(-1)!,
  });
};
const edits = (name: string): readonly Mutation[] => {
  if (name === "native-locals")
    return [
      (g) => {
        at(g, 0x7e0904).facts_after.stack_height = 7;
      },
      (g) => {
        const s = at(g, 0x7e0904);
        s.facts_after.stack_index = s.facts.stack_index;
      },
      (g) => {
        at(g, 0x7e0904).facts_after.frame_index = null;
      },
      (g) => {
        at(g, 0x7e0904).facts_after.sp_domain!.offset ^= 1;
      },
      (g) => {
        at(g, 0x7e0904).facts_after.stack_pointer_copies!.a!.offset = 4;
      },
    ];
  if (name === "emulation-wrap")
    return [
      (g) => {
        at(g, 0x7e0903).facts_after.sp_value = 0x1ff;
      },
      (g) => {
        const s = at(g, 0x7e0903);
        s.facts_after.stack_index = s.facts.stack_index;
      },
    ];
  if (name === "ancestor")
    return [
      (g) => {
        at(g, 0x7e0a02).facts_after.frame_index = 1;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.from_state === at(g, 0x7e0a03).index,
        )!.frame_index = 1;
      },
      (g) => {
        g.call_frames[1]!.parent_frame = null;
      },
    ];
  if (name === "partial-frame-rewind")
    return [
      (g) => {
        at(g, 0x7e0905).facts_after.frame_index = 0;
      },
      (g) => revive(g, 0x7e0909),
    ];
  if (name === "whole-frame") return [(g) => revive(g, 0x7e0902)];
  if (name === "dma-alias" || name === "hdma-alias")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address >= 0x7e0900 &&
            s.address < 0x7e0a00 &&
            s.instruction.mnemonic === "TCS",
        );
        if (s?.status !== "decoded") throw new Error("Missing alias unwind");
        revive(g, s.address);
      },
    ];
  if (name === "unknown-mode-loss")
    return [
      (g) => {
        const s = at(g, 0x7e0903);
        s.facts_after.frame_index = 1;
        s.facts_after.stack_index = g.call_frames[1]!.stack_indices.at(-1)!;
      },
    ];
  if (name === "native-nmi")
    return [
      (g) => {
        at(g, 0x7e0703).facts_after.frame_index = 0;
      },
      (g) => {
        at(g, 0x7e0708).facts_after.decimal_mode = false;
      },
    ];
  if (name === "nmi-escape")
    return [
      (g) => {
        Object.assign(at(g, 0x7e0702).facts_after, {
          interrupt_disable: false,
          decimal_mode: true,
        });
      },
      (g) => {
        at(g, 0x7e0702).facts_after.frame_index = 1;
      },
    ];
  if (name === "child-to-rti")
    return [
      (g) => {
        at(g, 0x7e0a02).facts_after.frame_index = 2;
      },
      (g) => {
        at(g, 0x7e0a03).facts_after.decimal_mode = false;
      },
    ];
  return [];
};

it("discards live local stack bytes and preserves only complete current ancestors through RAM interrupt returns", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-unwind-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackUnwind(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing literal path");
          const name = basename(input.path, ".smc").replace(
            "literal-stack-unwind-",
            "",
          );
          for (const edit of edits(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing unwind graph");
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
    ).toMatchObject({ ok: true, workflows: 38, original_unchanged: true });
    expect(rejected).toBe(22);
  } finally {
    await service.close();
  }
});
