import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesAccumulatorWidth } from "../../../scripts/verify-package-snes-accumulator-width.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const check = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.cause === "accumulator-width",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing accumulator checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, narrow: boolean) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === check(g).address &&
      s.context.m === narrow,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing qualified accumulator operation");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "inc")
    return [
      (g) => {
        check(g).flag = "x";
      },
      (g) => {
        check(g).cause = "instruction-width";
      },
      (g) => {
        check(g).source_bytes.pop();
      },
      (g) => {
        const spill = g.states.find(
          (s) => s.status === "decoded" && s.address === check(g).address + 1,
        );
        if (spill?.status !== "decoded") throw new Error("Missing spill");
        check(g).source_bytes.push(
          structuredClone(spill.instruction.source_bytes[0]!),
        );
      },
      (g) => {
        check(g).source_bytes[0]!.value = 0xea;
      },
      (g) => {
        check(g).facts_after.a_high = 0x13;
      },
      (g) => {
        const s = op(g, false);
        s.context.m = null;
        s.instruction.context_before.m = null;
      },
      (g) => {
        op(g, false).facts_after.a_high = 0x12;
      },
      (g) => {
        op(g, true).facts_after.a_high = 0x13;
      },
    ];
  if (name === "asl")
    return [
      (g) => {
        op(g, true).instruction.context_after.c = false;
      },
      (g) => {
        op(g, false).facts_after.condition_flags.negative = false;
      },
    ];
  if (name === "nmi")
    return [
      (g) => {
        const rti = g.states.find(
          (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
        );
        if (rti?.status !== "decoded") throw new Error("Missing RTI");
        rti.instruction.context_after.m = false;
      },
      (g) => {
        const resumed = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        );
        if (resumed?.status !== "decoded")
          throw new Error("Missing resumed caller");
        resumed.facts.condition_flags.zero = false;
      },
    ];
  if (name === "irq")
    return [
      (g) => {
        const child = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address === 0x7e0600 &&
            s.instruction.mnemonic === "RTL",
        );
        const spill = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.address === check(g).address + 1 &&
            s.context.m === false,
        );
        if (child?.status !== "decoded" || spill?.status !== "decoded")
          throw new Error("Missing generated word callee");
        const b = child.instruction.source_bytes[0]!;
        if (!("source" in b) || b.source !== "ram")
          throw new Error("Missing RAM opcode witness");
        b.write_index = spill.ram_writes[1]!;
      },
    ];
  return [];
};
it("keeps accumulator result/carry/high-byte alternatives through RAM code and NMI/IRQ RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-accumulator-width-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesAccumulatorWidth(
      async (command, input) => {
        expect(command).toBe("discover-snes-code");
        const result = await service.discover(input);
        if (!result.ok) throw result.error;
        const e = toolContract("discover_snes_code").outputSchema.parse(
          result.value,
        );
        if (input.max_work_items === 512)
          for (const edit of edits(
            basename(String(input.path), ".smc").replace(
              "literal-accumulator-width-",
              "",
            ),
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
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 14,
      programs: 10,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(14);
  } finally {
    await service.close();
  }
}, 60_000);
