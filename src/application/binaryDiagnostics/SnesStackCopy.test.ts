import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesStackCopy } from "../../../scripts/verify-package-snes-stack-copy.mjs";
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
    throw new Error("Missing literal instruction");
  return state;
};
type Mutation = (g: SnesCodeDiscovery) => void;
const revive = (g: SnesCodeDiscovery, address: number) => {
  const state = at(g, address);
  const frame = g.call_frames[0]!;
  Object.assign(state.facts_after, {
    frame_index: 0,
    stack_height: 3,
    stack_index: frame.stack_indices.at(-1)!,
  });
};
const savedEdits = (name: string): readonly Mutation[] => {
  if (name === "saved-a-word")
    return [
      (g) => {
        at(g, 0x7e0907).facts_after.stack_pointer_copies = null;
      },
      (g) => {
        at(g, 0x7e0907).facts_after.stack_pointer_copies!.a!.offset++;
      },
      (g) => {
        at(g, 0x7e0907).facts_after.stack_pointer_copies!.a!.origin_state = 0;
      },
      (g) => {
        at(g, 0x7e0903).facts.stack_pointer_copies = null;
      },
      (g) => {
        g.stack_bytes.find(
          (b) => b.origin_state === at(g, 0x7e0903).index,
        )!.origin_state = at(g, 0x7e0904).index;
      },
      (g) => {
        g.stack_bytes.find(
          (b) => b.origin_state === at(g, 0x7e0903).index,
        )!.parent_index = null;
      },
      (g) => {
        at(g, 0x7e0908).facts_after.frame_index = null;
      },
    ];
  if (name === "saved-x-to-a")
    return [
      (g) => {
        at(g, 0x7e0907).facts_after.stack_pointer_copies!.a!.width = 8;
      },
    ];
  if (name === "saved-emulation-x")
    return [
      (g) => {
        at(g, 0x7e0904).facts_after.stack_pointer_copies!.x!.width = 16;
      },
    ];
  if (name === "saved-high-only")
    return [
      (g) => {
        at(g, 0x7e090a).facts_after.stack_pointer_copies = at(
          g,
          0x7e0909,
        ).facts_after.stack_pointer_copies;
      },
    ];
  if (name === "saved-byte-to-word")
    return [
      (g) => {
        at(g, 0x7e0906).facts_after.stack_pointer_copies!.a!.width = 16;
      },
      (g) => {
        at(g, 0x7e0906).facts_after.stack_pointer_copies!.a!.offset = 0;
      },
    ];
  if (name === "saved-constant")
    return [
      (g) => {
        at(g, 0x7e0905).facts_after.stack_pointer_copies = {
          a: { width: 16, offset: 0, origin_state: at(g, 0x7e0905).index },
          x: null,
          y: null,
          d: null,
        };
      },
    ];
  if (name === "saved-pld-projection")
    return [
      (g) => {
        at(g, 0x7e0909).facts_after.stack_pointer_copies!.d!.offset = 0;
      },
    ];
  if (name === "saved-physical-high-overwrite")
    return [
      (g) => {
        at(g, 0x7e090c).facts_after.stack_pointer_copies!.a!.width = 16;
      },
      (g) => {
        g.edges.find(
          (e) => e.from_state === at(g, 0x7e090e).index && e.kind === "return",
        )!.frame_index = 0;
      },
    ];
  if (name === "saved-native-nmi")
    return [
      (g) => {
        at(g, 0x7e070b).facts_after.stack_pointer_copies!.a!.offset = 2;
      },
      (g) => {
        g.edges.find(
          (e) => e.from_state === at(g, 0x7e070f).index && e.kind === "return",
        )!.frame_index = 0;
      },
    ];
  return [];
};
const edits = (name: string): readonly Mutation[] => {
  if (name.startsWith("saved-")) return savedEdits(name);
  if (name === "native-a")
    return [
      (g) => {
        at(g, 0x7e0900).facts_after.stack_pointer_copies!.a!.offset = 1;
      },
      (g) => {
        at(g, 0x7e0901).facts_after.frame_index = null;
      },
      (g) => {
        at(g, 0x7e0901).facts_after.sp_domain!.offset ^= 1;
      },
      (g) => {
        at(g, 0x7e0900).facts_after.stack_pointer_copies!.a!.origin_state = 0;
      },
    ];
  if (name === "balanced-status")
    return [
      (g) => {
        at(g, 0x7e0901).facts_after.stack_pointer_copies!.a!.offset = 0;
      },
      (g) => {
        at(g, 0x7e0902).facts_after.stack_pointer_copies = null;
      },
    ];
  if (name === "nested-call")
    return [
      (g) => {
        at(g, 0x7e0901).facts_after.stack_pointer_copies!.a!.offset = 0;
      },
      (g) => {
        at(g, 0x7e0905).facts_after.frame_index = 1;
      },
    ];
  if (name === "direct-page")
    return [
      (g) => {
        at(g, 0x7e0901).facts_after.stack_pointer_copies = null;
      },
    ];
  if (name === "a-clobber")
    return [
      (g) => {
        const state = at(g, 0x7e0901);
        state.facts_after.stack_pointer_copies =
          state.facts.stack_pointer_copies;
      },
    ];
  if (name === "native-byte-x")
    return [
      (g) => {
        at(g, 0x7e0900).facts_after.stack_pointer_copies!.x!.width = 16;
      },
    ];
  if (name === "independent-mask") return [(g) => revive(g, 0x7e090d)];
  if (name === "nonzero-offset")
    return [
      (g) => {
        at(g, 0x7e0902).facts_after.stack_height = 4;
      },
    ];
  if (name === "native-nmi")
    return [
      (g) => {
        at(g, 0x7e0706).facts_after.stack_pointer_copies!.d!.offset = 4;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.from_state === at(g, 0x7e0706).index,
        )!.frame_index = 0;
      },
    ];
  if (name === "emulation-cop")
    return [
      (g) => {
        at(g, 0x7e0706).facts_after.stack_pointer_copies!.a!.offset ^= 1;
      },
    ];
  if (name === "dma-alias" || name === "hdma-alias")
    return [
      (g) => {
        const state = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address >= 0x7e0902 &&
            s.address < 0x7e0a00 &&
            s.instruction.mnemonic === "TCS",
        );
        if (state?.status !== "decoded")
          throw new Error("Missing post-alias copy");
        revive(g, state.address);
      },
    ];
  if (name === "hdma-code")
    return [
      (g) => {
        const transfer = g.states.find(
          (s) => s.status === "hdma-step" && s.hdma_step.kind === "transfer",
        );
        if (transfer?.status !== "hdma-step")
          throw new Error("Missing HDMA transfer");
        transfer.facts_after.stack_pointer_copies = null;
      },
    ];
  if (name === "native-emulation")
    return [
      (g) => {
        at(g, 0x7e0902).facts_after.stack_pointer_copies!.a!.width = 8;
      },
    ];
  return [];
};

it("retains dynamic SP copies through RAM calls, transfers and interrupt returns without reviving retired frames", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-copy-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackCopy(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing literal path");
          const name = basename(input.path, ".smc").replace(
            "literal-stack-copy-",
            "",
          );
          for (const edit of edits(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing graph");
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
    ).toMatchObject({ ok: true, workflows: 73, original_unchanged: true });
    expect(rejected).toBe(38);
  } finally {
    await service.close();
  }
});
