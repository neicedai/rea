import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesXbaCopy } from "../../../scripts/verify-package-snes-xba-copy.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const exchanges = (g: SnesCodeDiscovery) =>
  g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "XBA",
  );
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): Edit[] => {
  const first = (g: SnesCodeDiscovery) => {
    const s = exchanges(g)[0];
    if (s?.status !== "decoded") throw new Error("Missing XBA");
    return s;
  };
  const second = (g: SnesCodeDiscovery) => {
    const s = exchanges(g)[1];
    if (s?.status !== "decoded") throw new Error("Missing second XBA");
    return s;
  };
  const swapped = (g: SnesCodeDiscovery) => {
    const c = first(g).facts_after.stack_pointer_copies!.a;
    if (c?.width !== 16) throw new Error("Missing word");
    return c;
  };
  if (name === "nmi")
    return [
      (g) => {
        delete swapped(g).byte_swapped;
      },
      (g) => {
        swapped(g).offset++;
      },
      (g) => {
        swapped(g).origin_state++;
      },
      (g) => {
        first(g).facts_after.frame_index = null;
      },
      (g) => {
        Object.assign(first(g).facts_after, {
          sp_value: 1,
          sp_bits: null,
          sp_domain: null,
        });
      },
      (g) => {
        first(g).facts_after.stack_pointer_copies!.a_high = {
          width: 16,
          offset: 0,
          origin_state: first(g).index,
        };
      },
      (g) => {
        const c = second(g).facts_after.stack_pointer_copies!.a;
        if (c?.width !== 16) throw new Error("Missing restored word");
        c.byte_swapped = true;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 1,
        )!.frame_index = 0;
      },
    ];
  if (name === "save-a")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "PLA" &&
            s.facts_after.stack_pointer_copies?.a?.width === 16,
        );
        if (
          s?.status !== "decoded" ||
          s.facts_after.stack_pointer_copies?.a?.width !== 16
        )
          throw new Error("Missing saved exchange");
        delete s.facts_after.stack_pointer_copies.a.byte_swapped;
      },
    ];
  if (["word-x", "word-y", "word-d"].includes(name))
    return [
      (g) => {
        const r = name.at(-1) as "x" | "y" | "d",
          s = g.states.find(
            (s) =>
              s.status === "decoded" &&
              s.instruction.mnemonic === { x: "TAX", y: "TAY", d: "TCD" }[r],
          );
        if (s?.status !== "decoded") throw new Error("Missing word transfer");
        const c = s.facts_after.stack_pointer_copies?.[r];
        if (c?.width !== 16) throw new Error("Missing exchanged transfer");
        delete c.byte_swapped;
      },
    ];
  if (
    [
      "clobber",
      "unrelated",
      "byte-write",
      "index-truncate",
      "nonneutral",
      "pivot",
    ].includes(name)
  )
    return [
      (g) => {
        const s = second(g);
        s.facts_after.stack_pointer_copies = {
          a: { width: 16, offset: 0, origin_state: s.index },
          x: null,
          y: null,
          d: null,
        };
      },
    ];
  return [];
};

it("retains complete byte-swapped SP values through words, saves and original RAM interrupt returns without granting affine movement", async () => {
  const workspace = await createTestTempDirectory("rea-snes-xba-copy-source-"),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const verified = await verifyPackageSnesXbaCopy(async (command, input) => {
    expect(command).toBe("discover-snes-code");
    const result = await service.discover(input);
    if (!result.ok) throw result.error;
    const e = toolContract("discover_snes_code").outputSchema.parse(
      result.value,
    );
    if (input.max_work_items === 512)
      for (const edit of edits(
        basename(String(input.path), ".smc").replace("literal-xba-copy-", ""),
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
    programs: 19,
    workflows: 25,
    cutoff_workflows: 6,
    original_unchanged: true,
  });
  expect(rejected).toBe(18);
}, 60_000);
