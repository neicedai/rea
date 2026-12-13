import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesXbaSlices } from "../../../scripts/verify-package-snes-xba-slices.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

type Edit = (g: SnesCodeDiscovery) => void;
const exchanges = (g: SnesCodeDiscovery) =>
  g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "XBA",
  );
const first = (g: SnesCodeDiscovery) => {
  const s = exchanges(g)[0];
  if (s?.status !== "decoded") throw new Error("Missing exchange");
  return s;
};
const decoded = (g: SnesCodeDiscovery, mnemonic: string) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error(`Missing ${mnemonic}`);
  return s;
};
const finalPull = (g: SnesCodeDiscovery) => {
  const s = g.states.findLast(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "PLA",
  );
  if (s?.status !== "decoded") throw new Error("Missing final pull");
  return s;
};
const edits = (name: string): Edit[] => {
  if (name === "high-round-nmi")
    return [
      (g) => {
        Reflect.deleteProperty(
          first(g).facts_after.stack_pointer_copies!.a!,
          "byte_swapped",
        );
      },
      (g) => {
        Object.assign(first(g).facts_after.stack_pointer_copies!.a!, {
          width: 16,
        });
      },
      (g) => {
        first(g).facts_after.stack_pointer_copies!.a!.offset++;
      },
      (g) => {
        first(g).facts_after.stack_pointer_copies!.a!.origin_state++;
      },
      (g) => {
        first(g).facts_after.frame_index = null;
      },
      (g) => {
        Object.assign(finalPull(g).facts_after.stack_pointer_copies!.a_high!, {
          byte_swapped: true,
        });
      },
      (g) => {
        finalPull(g).facts_after.stack_pointer_copies!.a_high!.offset = 256;
      },
      (g) => {
        g.edges.find(
          (e) => e.kind === "return" && e.frame_index === 1,
        )!.frame_index = 0;
      },
    ];
  if (name === "keep-high-nmi")
    return [
      (g) => {
        const s = decoded(g, "NOP");
        Reflect.deleteProperty(
          s.facts_after.stack_pointer_copies!.a_high!,
          "byte_swapped",
        );
      },
      (g) => {
        decoded(g, "NOP").facts_after.stack_pointer_copies!.a_high!.offset = 1;
      },
      (g) => {
        const s = decoded(g, "NOP");
        s.facts_after.stack_pointer_copies!.a_high!.origin_state = s.index;
      },
      (g) => {
        const s = decoded(g, "NOP");
        s.facts_after.stack_pointer_copies!.a = {
          width: 16,
          offset: 0,
          origin_state: s.index,
        };
      },
    ];
  if (name === "high-byte-save")
    return [
      (g) => {
        Reflect.deleteProperty(
          decoded(g, "PLX").facts_after.stack_pointer_copies!.x!,
          "byte_swapped",
        );
      },
      (g) => {
        decoded(g, "PLX").facts_after.stack_pointer_copies!.x!.offset = 1;
      },
      (g) => {
        decoded(g, "PLX").facts_after.stack_pointer_copies!.x!.origin_state =
          first(g).index;
      },
    ];
  if (name === "low-only")
    return [
      (g) => {
        Reflect.deleteProperty(
          first(g).facts_after.stack_pointer_copies!.a_high!,
          "byte_swapped",
        );
      },
      (g) => {
        const s = first(g);
        s.facts_after.stack_pointer_copies!.a = {
          width: 8,
          offset: 0,
          origin_state: s.index,
        };
      },
    ];
  if (name === "adc-high-source")
    return [
      (g) => {
        decoded(g, "ADC").facts_after.stack_pointer_copies!.a_high!.offset = 0;
      },
      (g) => {
        decoded(g, "ADC").facts_after.stack_pointer_copies!.a!.offset = 256;
      },
      (g) => {
        const s = decoded(g, "ADC");
        s.facts_after.stack_pointer_copies = {
          a: {
            width: 16,
            offset: 32768,
            origin_state: s.index,
            byte_swapped: true,
          },
          x: null,
          y: null,
          d: null,
        };
      },
    ];
  if (name === "cross-word-pull")
    return [
      (g) => {
        decoded(g, "PLA").facts_after.frame_index = 1;
      },
      (g) => {
        const s = decoded(g, "RTI");
        g.edges.find(
          (e) => e.from_state === s.index && e.kind === "return",
        )!.frame_index = 1;
      },
      (g) => {
        finalPull(g).facts_after.stack_pointer_copies!.a_high!.offset = 255;
      },
    ];
  if (name === "overwritten-save" || name === "constant-no-witness")
    return [
      (g) => {
        const s = finalPull(g);
        s.facts_after.stack_pointer_copies = {
          a: null,
          x: null,
          y: null,
          d: null,
          a_high: { width: 16, offset: 0, origin_state: s.index },
        };
      },
    ];
  return [];
};

it("follows preserved exchanged byte sources through RAM pointers and returns while rejecting damaged frame credit", async () => {
  const workspace = await createTestTempDirectory(
      "rea-snes-xba-slices-source-",
    ),
    service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  const report = await verifyPackageSnesXbaSlices(async (command, input) => {
    expect(command).toBe("discover-snes-code");
    const result = await service.discover(input);
    if (!result.ok) throw result.error;
    const e = toolContract("discover_snes_code").outputSchema.parse(
      result.value,
    );
    if (input.max_work_items === 512)
      for (const edit of edits(
        basename(String(input.path), ".smc").replace("literal-xba-slices-", ""),
      )) {
        const changed = structuredClone(e.normalized_result);
        if (changed.discovery.status !== "derived")
          throw new Error("Missing graph");
        edit(changed.discovery);
        const parsed = snesCodeDiscoveryReportSchema.safeParse(changed);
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
  expect(report).toEqual({
    ok: true,
    programs: 18,
    workflows: 28,
    cutoff_workflows: 10,
    original_unchanged: true,
  });
  expect(rejected).toBe(25);
}, 60_000);
