import { expect, it } from "vitest";
import { basename } from "node:path";
import { verifyPackageSnesStackArithmetic } from "../../../scripts/verify-package-snes-stack-arithmetic.mjs";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";

const named = (g: SnesCodeDiscovery, mnemonic: string, handler = false) => {
  const start = handler ? 0x7f0700 : 0x7f0900;
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= start &&
      s.address < start + 256 &&
      s.instruction.mnemonic === mnemonic,
  );
  if (s?.status !== "decoded") throw new Error("Missing arithmetic producer");
  return s;
};
type Mutation = (g: SnesCodeDiscovery) => void;
const forgedCopy = (g: SnesCodeDiscovery, mnemonic: string) => {
  const s = named(g, mnemonic);
  s.facts_after.stack_pointer_copies = s.facts.stack_pointer_copies;
};
const edits = (name: string): readonly Mutation[] => {
  if (name === "native-byte")
    return [
      (g) => {
        named(g, "DEC").facts_after.stack_pointer_copies!.a!.offset = 1;
      },
      (g) => {
        named(g, "INC").facts_after.stack_pointer_copies = null;
      },
      (g) => {
        named(g, "DEC").facts_after.stack_pointer_copies!.a!.origin_state = 0;
      },
      (g) => {
        named(g, "TCS").facts_after.frame_index = null;
      },
    ];
  if (name === "native-byte-wrap")
    return [
      (g) => {
        named(g, "DEC").facts_after.stack_pointer_copies!.a!.offset = 0;
      },
      (g) => {
        Object.assign(named(g, "DEC").facts_after.stack_pointer_copies!.a!, {
          width: 8,
          offset: 0,
        });
      },
    ];
  if (name === "carry-borrow")
    return [
      (g) => {
        named(g, "ADC").facts_after.stack_pointer_copies!.a!.offset = 1;
      },
      (g) => {
        named(g, "SBC").facts_after.stack_pointer_copies!.a!.offset = 2;
      },
    ];
  if (name === "unknown-decimal")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "ADC" &&
            s.facts.decimal_mode === true,
        );
        if (s?.status !== "decoded") throw new Error("Missing decimal path");
        s.facts_after.stack_pointer_copies = s.facts.stack_pointer_copies;
      },
    ];
  if (name === "unknown-carry")
    return [
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "ADC" &&
            s.context.c === true,
        );
        if (s?.status !== "decoded")
          throw new Error("Missing carry-set operation");
        s.facts_after.stack_pointer_copies!.a!.offset = 1;
      },
    ];
  if (name === "decimal-partial") return [(g) => forgedCopy(g, "ADC")];
  if (name === "decimal-known-low")
    return [
      (g) => {
        named(g, "ADC").facts_after.stack_pointer_copies!.a!.offset = 2;
      },
      (g) => {
        named(g, "SBC").facts_after.stack_pointer_copies!.a!.offset = 0;
      },
    ];
  if (name === "unknown-width-common")
    return [
      (g) => {
        named(g, "INC").facts_after.stack_pointer_copies!.a!.width = 8;
      },
    ];
  if (name === "unknown-width-wrap")
    return [
      (g) => {
        Object.assign(named(g, "INC").facts_after.stack_pointer_copies!.a!, {
          width: 8,
          offset: 0,
        });
      },
    ];
  if (name === "mvn-counter")
    return [
      (g) => {
        named(g, "MVN").facts_after.stack_pointer_copies!.a!.offset = 0;
      },
    ];
  if (name === "mvp-indices")
    return [
      (g) => {
        named(g, "MVP").facts_after.stack_pointer_copies!.y!.offset = 0;
      },
    ];
  if (name === "operand-low")
    return [
      (g) => {
        named(g, "ADC").facts_after.stack_pointer_copies!.a!.width = 16;
      },
    ];
  if (name === "neutral-byte")
    return [
      (g) => {
        named(g, "AND").facts_after.stack_pointer_copies = null;
      },
    ];
  if (name === "known-target")
    return [
      (g) => {
        named(g, "TCS").facts_after.sp_value = null;
      },
    ];
  if (name === "dma-alias" || name === "hdma-alias")
    return [
      (g) => {
        Object.assign(named(g, "TCS").facts_after, {
          frame_index: 0,
          stack_height: 3,
          stack_index: g.call_frames[0]!.stack_indices.at(-1)!,
        });
      },
    ];
  if (name === "native-irq")
    return [
      (g) => {
        named(g, "ADC", true).facts_after.stack_pointer_copies!.a!.offset = 1;
      },
      (g) => {
        named(g, "RTI", true).facts_after.decimal_mode = false;
      },
    ];
  return [];
};

it("preserves qualified arithmetic SP copies and RAM interrupt returns without guessing unknown translations", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-stack-arithmetic-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    expect(
      await verifyPackageSnesStackArithmetic(async (_command, input) => {
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const evidence = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 256) {
          if (typeof input.path !== "string")
            throw new Error("Missing literal path");
          const name = basename(input.path, ".smc").replace(
            "literal-stack-arithmetic-",
            "",
          );
          for (const edit of edits(name)) {
            const report = structuredClone(evidence.normalized_result);
            if (report.discovery.status !== "derived")
              throw new Error("Missing arithmetic graph");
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
    ).toMatchObject({ ok: true, workflows: 49, original_unchanged: true });
    expect(rejected).toBe(24);
  } finally {
    await service.close();
  }
});
