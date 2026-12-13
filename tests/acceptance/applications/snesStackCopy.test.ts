import { expect } from "vitest";
import { verifyPackageSnesStackCopy } from "../../../scripts/verify-package-snes-stack-copy.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains proved SP copies and RAM interrupt returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-copy-public-",
    );
    const client = await connectTestMcp("snes-stack-copy-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesStackCopy(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          typeof input.path === "string" &&
          (input.path.endsWith("literal-stack-copy-native-a.smc") ||
            input.path.endsWith("literal-stack-copy-saved-a-word.smc")) &&
          input.max_work_items === 256
        ) {
          const restored = input.path.endsWith(
            "literal-stack-copy-saved-a-word.smc",
          );
          for (const edit of restored
            ? [
                (value: Record<string, unknown>) => {
                  delete value.origin_state;
                },
                (value: Record<string, unknown>) => {
                  value.origin_state = -1;
                },
              ]
            : [
                (value: Record<string, unknown>) => {
                  value.width = 24;
                },
                (value: Record<string, unknown>) => {
                  delete value.offset;
                },
                (value: Record<string, unknown>) => {
                  value.offset = 65536;
                },
                (value: Record<string, unknown>) => {
                  value.value = 0;
                },
                (value: Record<string, unknown>) => {
                  value.width = 8;
                  value.offset = 256;
                },
              ]) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const graph = forged.normalized_result.discovery;
            if (graph.status !== "derived")
              throw new Error("Missing SP copy graph");
            const state = graph.states.find(
              (s) =>
                s.status === "decoded" &&
                s.address === (restored ? 0x7e0907 : 0x7e0900),
            );
            if (state?.status !== "decoded")
              throw new Error("Missing SP copy producer");
            edit(
              state.facts_after.stack_pointer_copies!.a as Record<
                string,
                unknown
              >,
            );
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 73, original_unchanged: true });
    expect(probes).toBe(7);
    await client.ping();
  },
  240_000,
);
