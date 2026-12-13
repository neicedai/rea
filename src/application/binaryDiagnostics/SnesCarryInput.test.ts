import { basename } from "node:path";
import { expect, it } from "vitest";
import { verifyPackageSnesCarryInput } from "../../../scripts/verify-package-snes-carry-input.mjs";
import { createTestTempDirectory } from "../../../tests/fixtures/temporaryDirectory.js";
import { toolContract } from "../../contracts/toolContracts.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscovery,
} from "../../domain/snesCodeDiscovery.js";
import { SnesCartridgeProvider } from "../../native/snes/SnesCartridgeProvider.js";
import { SnesCodeDiscoveryService } from "./SnesCodeDiscoveryService.js";

const checkpoint = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "mode-condition" && s.cause === "carry-input",
  );
  if (s?.status !== "mode-condition")
    throw new Error("Missing carry checkpoint");
  return s;
};
const op = (g: SnesCodeDiscovery, carry: boolean) => {
  const s = g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address === checkpoint(g).address &&
      s.context.c === carry,
  );
  if (s?.status !== "decoded") throw new Error("Missing qualified operation");
  return s;
};
const rti = (g: SnesCodeDiscovery) => {
  const s = g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
  );
  if (s?.status !== "decoded") throw new Error("Missing RTI");
  return s;
};
type Edit = (g: SnesCodeDiscovery) => void;
const edits = (name: string): readonly Edit[] => {
  if (name === "adc-clear")
    return [
      (g) => {
        checkpoint(g).flag = "e";
      },
      (g) => {
        checkpoint(g).cause = "operand-width";
      },
      (g) => {
        checkpoint(g).source_bytes.pop();
      },
      (g) => {
        checkpoint(g).source_bytes[0]!.value = 0xc9;
      },
      (g) => {
        checkpoint(g).source_bytes[1]!.value = 2;
      },
      (g) => {
        checkpoint(g).facts_after.a_low = 0x6c;
      },
      (g) => {
        checkpoint(g).facts_after.ram_version = null;
      },
      (g) => {
        op(g, false).context.c = null;
      },
      (g) => {
        op(g, false).facts_after.a_low = 0x6c;
      },
      (g) => {
        g.edges.find((e) => e.from_state === checkpoint(g).index)!.kind =
          "carry-set";
      },
      (g) => {
        op(g, false).instruction.context_after.c = true;
      },
    ];
  if (name === "rol-port")
    return [
      (g) => {
        op(g, false).facts_after.wram_address_low = 1;
      },
      (g) => {
        op(g, false).data_reads[0]!.value = 0x6b;
      },
    ];
  if (name === "pointer")
    return [
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e060a,
        )!.target_address = 0x7e060b;
      },
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e060a,
        )!.source_bytes[0]!.value = 0x0b;
      },
    ];
  if (name === "nmi-native-set")
    return [
      (g) => {
        rti(g).instruction.context_after.c = true;
      },
      (g) => {
        const s = g.states.find(
          (s) => s.status === "decoded" && s.address === 0x808100,
        );
        if (s?.status !== "decoded") throw new Error("Missing resumed caller");
        s.facts.frame_index = 1;
      },
    ];
  if (name === "irq-emulation-clear")
    return [
      (g) => {
        rti(g).instruction.context_after.c = false;
      },
      (g) => {
        const frame = rti(g).facts.frame_index;
        g.stack_bytes.find(
          (b) => b.frame_index === frame && b.role === "interrupt-status",
        )!.status_context!.c = false;
      },
    ];
  if (name === "jsr")
    return [
      (g) => {
        g.indirect_pointers.find(
          (p) => p.target_address === 0x7e0700,
        )!.target_address = 0x7e0807;
      },
    ];
  if (name === "compared")
    return [
      (g) => {
        op(g, false).facts.a_low = null;
      },
      (g) => {
        op(g, false).facts_after.a_low = 0x6c;
      },
    ];
  if (name === "memory-rol-word")
    return [
      (g) => {
        op(g, false).ram_writes.reverse();
      },
    ];
  return [];
};

it("keeps incoming carry paths distinct from ALU output and saved native/emulation interrupt status through RAM calls", async () => {
  const workspace = await createTestTempDirectory(
    "rea-snes-carry-input-source-",
  );
  const service = new SnesCodeDiscoveryService(new SnesCartridgeProvider());
  let rejected = 0;
  try {
    const verified = await verifyPackageSnesCarryInput(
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
              "literal-carry-input-",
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
      workflows: 45,
      programs: 41,
      cutoff_workflows: 4,
      original_unchanged: true,
    });
    expect(rejected).toBe(23);
  } finally {
    await service.close();
  }
}, 60_000);
