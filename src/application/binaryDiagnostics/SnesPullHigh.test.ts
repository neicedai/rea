import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesPullHigh } from "../../../scripts/verify-package-snes-pull-high.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const pulled = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.address === 0x808603,
  );
  if (s?.status !== "decoded") throw new Error("Missing literal PLA");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): Edit[] => {
  const forgedHigh: Edit = (g) => {
    const s = pulled(g);
    s.facts_after.stack_pointer_copies = {
      a: null,
      x: null,
      y: null,
      d: null,
      ...s.facts_after.stack_pointer_copies,
      a_high: { width: 16, offset: 0, origin_state: s.index },
    };
  };
  if (name === "unrelated" || name === "overwritten") return [forgedHigh];
  if (name !== "nmi") return [];
  return [
    (g) => {
      delete pulled(g).facts_after.stack_pointer_copies!.a_high;
    },
    (g) => {
      pulled(g).facts_after.stack_pointer_copies!.a_high!.offset = 1;
    },
    (g) => {
      const s = pulled(g);
      s.facts_after.stack_pointer_copies!.a = {
        width: 8,
        offset: 0,
        origin_state: s.index,
      };
    },
    (g) => {
      const s = pulled(g);
      delete s.facts_after.stack_pointer_copies!.a_high;
      s.facts_after.stack_pointer_copies!.a = {
        width: 16,
        offset: 0,
        origin_state: s.index,
      };
    },
    (g) => {
      const s = pulled(g);
      s.facts_after.a_high = 0;
      s.facts_after.register_byte_facts!.a_high = null;
    },
    (g) => {
      pulled(g).facts_after.frame_index = null;
    },
    (g) => {
      pulled(g).facts_after.stack_height--;
    },
    (g) => {
      pulled(g).data_reads[1]!.value = 0;
    },
    (g) => {
      const s = pulled(g),
        b = s.data_reads[1]!;
      if (b.source !== "stack") throw new Error("Missing saved high byte");
      g.stack_bytes[b.stack_index]!.origin_state = s.index;
    },
    (g) => {
      g.edges.find(
        (e) => e.kind === "return" && e.frame_index === 1,
      )!.frame_index = 0;
    },
    (g) => {
      const s = g.states.find(
        (s) => s.status === "decoded" && s.address === 0x7f0c80,
      );
      if (s?.status !== "decoded") throw new Error("Missing RTI");
      s.facts_after.interrupt_disable = true;
    },
  ];
};

it("restores an independently owned saved high byte across a raw low read and rejects invented copies and interrupt returns", async () => {
  const workspace = await createTestTempDirectory("rea-snes-pull-high-source-");
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesPullHigh(async (command, input) => {
    expect(command).toBe("discover-snes-code");
    const result = await service.discover(input);
    if (!result.ok) throw result.error;
    const e = toolContract("discover_snes_code").outputSchema.parse(
      result.value,
    );
    if (input.max_work_items === 512)
      for (const edit of edits(
        basename(String(input.path), ".smc").replace("literal-pull-high-", ""),
      )) {
        const report = structuredClone(e.normalized_result);
        if (report.discovery.status !== "derived")
          throw new Error("Missing graph");
        edit(report.discovery);
        const parsed = snesCodeDiscoveryReportSchema.safeParse(report);
        expect(parsed.success).toBe(false);
        if (!parsed.success)
          expect(
            parsed.error.issues.every((i) => i.code === "custom"),
            JSON.stringify(parsed.error.issues),
          ).toBe(true);
        rejected++;
      }
    return e;
  }, workspace);
  expect(verified).toEqual({
    ok: true,
    programs: 9,
    workflows: 13,
    cutoff_workflows: 4,
    original_unchanged: true,
  });
  expect(rejected).toBe(13);
}, 60_000);
