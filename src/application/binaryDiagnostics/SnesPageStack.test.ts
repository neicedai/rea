import { join } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesPageStack } from "../../../scripts/verify-package-snes-page-stack.mjs";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

type Mutation = (g: SnesCodeDiscovery) => void;
const call = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "decoded" && s.address === 0x108);
  if (s?.status !== "decoded") throw new Error("Missing page-01 call");
  return s;
};
const page = (g: SnesCodeDiscovery) => {
  const f = call(g).ram_invalidations[0]!;
  if (!("page_01_domain" in f)) throw new Error("Missing wrapped page domain");
  return f.page_01_domain;
};
const entry = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "interrupt-entry");
  if (s?.status !== "interrupt-entry")
    throw new Error("Missing page-01 interrupt entry");
  return s;
};
const writing = (g: SnesCodeDiscovery) => {
  const s = g.states.find((s) => s.status === "decoded" && s.address === 0x702);
  if (s?.status !== "decoded") throw new Error("Missing opaque-frame store");
  return s;
};
const opaquePreservationMutations: readonly Mutation[] = [
  (g) => {
    writing(g).facts_after.stack_height--;
  },
  (g) => {
    writing(g).facts_after.frame_index = null;
  },
  (g) => {
    writing(g).facts_after.sp_bits = null;
  },
  (g) => {
    g.stack_bytes[0]!.physical_address = 0x100;
  },
];
const mutations = (
  input: Record<string, unknown>,
  workspace: string,
): readonly Mutation[] => {
  if (input.max_work_items !== 256) return [];
  const named = (name: string) =>
    input.path === join(workspace, `literal-page-stack-${name}.smc`);
  if (named("opaque-cpu") || named("opaque-nmi"))
    return opaquePreservationMutations;
  if (
    named("opaque-older-alias") ||
    named("opaque-same-value") ||
    named("opaque-interrupt-alias")
  )
    return [
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x702,
        );
        if (s?.status !== "decoded") throw new Error("Missing opaque alias");
        s.facts_after.stack_height = s.facts.stack_height;
        s.facts_after.frame_index = s.facts.frame_index;
      },
    ];
  if (named("jsr"))
    return [
      (g) => {
        page(g).offset = 13;
      },
      (g) => {
        page(g).known_mask = 12;
      },
      (g) => {
        page(g).span = 1;
      },
      (g) => {
        call(g).ram_invalidations = [];
      },
      (g) => {
        const f = call(g).ram_invalidations[0]!;
        call(g).ram_invalidations = [
          {
            domain: { known_mask: 0x1ff0e, offset: 0x10f, span: 0 },
            write_position: f.write_position,
            reason: f.reason,
          },
        ];
      },
      (g) => {
        call(g).facts_after.wram_address_low = null;
      },
      (g) => {
        call(g).facts_after.sp_bits = null;
      },
      (g) => {
        call(g).ram_writes.push(g.ram_writes[0]!.index);
      },
    ];
  if (named("split-range")) {
    const selected = (g: SnesCodeDiscovery) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.address === 0x102,
      );
      if (s?.status !== "decoded") throw new Error("Missing split wrap");
      return s;
    };
    return [
      (g) => {
        const f = selected(g).ram_invalidations[0]!;
        if ("end" in f) f.end++;
      },
      (g) => {
        selected(g).ram_invalidations.pop();
      },
      (g) => {
        const f = selected(g).ram_invalidations[1]!;
        if ("start" in f) f.start--;
      },
      (g) => {
        selected(g).ram_invalidations[1]!.write_position = 1;
      },
    ];
  }
  if (named("nmi"))
    return [
      (g) => {
        const f = entry(g).ram_invalidations[0]!;
        if ("page_01_domain" in f) f.page_01_domain.offset = 15;
      },
      (g) => {
        entry(g).facts_after.interrupt_event_index = 0;
      },
      (g) => {
        entry(g).facts_after.frame_index = null;
      },
      (g) => {
        g.call_frames[1]!.parent_frame = null;
      },
      (g) => {
        const rti = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        )!;
        g.edges.find(
          (e) => e.from_state === rti.index && e.kind === "return",
        )!.frame_index = 1;
      },
      (g) => {
        g.stack_bytes[0]!.physical_address = 0x100;
      },
    ];
  if (named("pointer"))
    return [
      (g) => {
        const b = g.indirect_pointers[0]!.source_bytes[0]!;
        if (b.source === "ram") b.write_index = null;
      },
      (g) => {
        g.indirect_pointers[0]!.target_address = 0x901;
      },
      (g) => {
        call(g).facts.sp_bits!.known_mask ^= 8;
      },
      (g) => {
        const byte = g.indirect_pointers[0]!.source_bytes[0]!;
        if (byte.cpu_address === null)
          throw new Error("Expected addressed pointer");
        byte.cpu_address++;
      },
    ];
  if (named("dma"))
    return [
      (g) => {
        const b = call(g).instruction.source_bytes[0]!;
        if ("source" in b && b.source === "ram") b.ram_offset++;
      },
      (g) => {
        call(g).facts_after.dma_version = null;
      },
    ];
  return [];
};

it("preserves sparse page-01 wrap holes through RAM code and returns via native capture", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-page-stack-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesPageStack(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const checked = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        for (const edit of mutations(input, workspace)) {
          const forged = structuredClone(checked.normalized_result);
          if (forged.discovery.status !== "derived")
            throw new Error("Missing page wrap graph");
          edit(forged.discovery);
          const parsed = snesCodeDiscoveryReportSchema.safeParse(forged);
          expect(
            parsed.success,
            `${String(input.path)}: page mutation ${rejected + 1}`,
          ).toBe(false);
          if (!parsed.success)
            expect(
              parsed.error.issues.every((i) => i.code === "custom"),
              JSON.stringify(parsed.error.issues),
            ).toBe(true);
          rejected++;
        }
        return checked;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 48, original_unchanged: true });
    expect(rejected).toBe(35);
  } finally {
    await service.close();
  }
});
