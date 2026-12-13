import { expect } from "vitest";
import { verifyPackageSnesOperandModes } from "../../../scripts/verify-package-snes-operand-modes.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains operand width and qualified byte/word writes through interrupt RAM calls",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-operand-modes-public-",
    );
    const client = await connectTestMcp("snes-operand-modes-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let checked = false;
    expect(
      await verifyPackageSnesOperandModes(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (!checked && report.discovery.status === "derived") {
          const graph = report.discovery;
          const state = graph.states.find(
            (s) =>
              s.status === "decoded" &&
              s.instruction.mnemonic === "STA" &&
              s.instruction.addressing_mode === "direct" &&
              s.context.m === false &&
              s.ram_writes.some((i) => graph.ram_writes[i]!.byte_index === 1),
          );
          if (state?.status === "decoded") {
            const index = state.ram_writes.find(
              (i) => graph.ram_writes[i]!.byte_index === 1,
            )!;
            expect(graph.ram_writes[index]!.definite).toBe(true);
            const forged = {
              ...evidence,
              normalized_result: {
                ...report,
                discovery: {
                  ...graph,
                  ram_writes: graph.ram_writes.map((w, i) =>
                    i === index ? { ...w, definite: "conditional" } : w,
                  ),
                },
              },
            };
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            checked = true;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 25, original_unchanged: true });
    expect(checked).toBe(true);
    await client.ping();
  },
  180_000,
);
