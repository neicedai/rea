import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesRegisterWidth } from "../../../scripts/verify-package-snes-register-width.mjs";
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
    (s) => s.status === "mode-condition" && s.cause === "register-width",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing register checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, narrow: boolean) => {
  const checkpoint = check(g),
    flag = checkpoint.flag;
  if (flag !== "m" && flag !== "x")
    throw new Error("Missing M/X register-width flag");
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint.address &&
      s.context[flag] === narrow,
  );
  if (s?.status !== "decoded")
    throw new Error("Missing qualified register operation");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "txa")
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
  if (name === "inx")
    return [
      (g) => {
        op(g, true).instruction.context_after.c = true;
      },
      (g) => {
        op(g, false).facts_after.condition_flags.negative = true;
      },
    ];
  if (name === "mvn")
    return [
      (g) => {
        check(g).source_bytes.pop();
      },
      (g) => {
        check(g).source_bytes[2]!.value = 0x80;
      },
      (g) => {
        check(g).flag = "m";
      },
      (g) => {
        const s = g.states.find(
          (s) =>
            s.status === "decoded" &&
            s.instruction.mnemonic === "MVN" &&
            s.context.x === false &&
            s.facts.a_low === 0,
        );
        if (s?.status !== "decoded")
          throw new Error("Missing word second copy");
        s.facts_after.x_value = 1;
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
        resumed.facts.condition_flags.zero = true;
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
            s.context.x === false,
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
it("keeps register result/high-byte/copy alternatives through RAM code and NMI/IRQ RTI", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-register-width-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesRegisterWidth(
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
              "literal-register-width-",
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
      workflows: 21,
      programs: 17,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(18);
  } finally {
    await service.close();
  }
}, 60_000);
