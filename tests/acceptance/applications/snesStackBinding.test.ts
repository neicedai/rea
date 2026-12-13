import { expect } from "vitest";
import { verifyPackageSnesStackBinding } from "../../../scripts/verify-package-snes-stack-binding.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

type Probe = (byte: Record<string, unknown>) => void;
const dataProbes: readonly Probe[] = [
  (byte) => {
    delete byte.stack_index;
  },
  (byte) => {
    byte.ram_offset = 0x2000;
  },
  (byte) => {
    byte.value = 256;
  },
  (byte) => {
    byte.access = "rom";
  },
  (byte) => {
    byte.write_index = 0;
  },
];
const instructionProbes: readonly Probe[] = [
  (byte) => {
    byte.access = "wram-port";
  },
  (byte) => {
    byte.value = null;
  },
  (byte) => {
    byte.stack_index = -1;
  },
  (byte) => {
    delete byte.access;
  },
];

cliTest(
  "locates live stack values for RAM execution and NMI/IRQ returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-binding-public-",
    );
    const client = await connectTestMcp("snes-stack-binding-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let rejected = 0;
    expect(
      await verifyPackageSnesStackBinding(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (typeof input.path === "string" && input.max_work_items === 384) {
          const data = input.path.endsWith(
            "literal-stack-binding-native-rtl.smc",
          );
          const code = input.path.endsWith(
            "literal-stack-binding-execute-stack.smc",
          );
          for (const edit of data
            ? dataProbes
            : code
              ? instructionProbes
              : []) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived")
              throw new Error("Missing stack binding graph");
            const state = g.states.find(
              (s) =>
                s.status === "decoded" &&
                s.address === (data ? 0x7f0907 : 0x101),
            );
            if (state?.status !== "decoded")
              throw new Error("Missing stack source state");
            edit(
              (data
                ? state.data_reads[0]
                : state.instruction.source_bytes[0]) as Record<string, unknown>,
            );
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 36, original_unchanged: true });
    expect(rejected).toBe(9);
    await client.ping();
  },
  240_000,
);
