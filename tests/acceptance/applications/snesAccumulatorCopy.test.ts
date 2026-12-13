import { expect } from "vitest";
import { verifyPackageSnesAccumulatorCopy } from "../../../scripts/verify-package-snes-accumulator-copy.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains independent accumulator halves through RAM interrupt returns in actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-accumulator-copy-public-",
    );
    const client = await connectTestMcp("snes-accumulator-copy-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesAccumulatorCopy(
      async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          typeof input.path === "string" &&
          (input.path.endsWith("literal-accumulator-nmi.smc") ||
            input.path.endsWith("literal-accumulator-saved-high-nmi.smc")) &&
          input.max_work_items === 256
        ) {
          const edits: Array<(value: Record<string, unknown>) => void> = [
            (value) => {
              value.width = 8;
            },
            (value) => {
              delete value.offset;
            },
            (value) => {
              value.offset = -1;
            },
            (value) => {
              value.offset = 65536;
            },
            (value) => {
              delete value.origin_state;
            },
            (value) => {
              value.origin_state = -1;
            },
            (value) => {
              value.unowned = true;
            },
          ];
          for (const edit of [...edits, null]) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const graph = forged.normalized_result.discovery;
            if (graph.status !== "derived")
              throw new Error("Missing accumulator-copy graph");
            const state = graph.states.find(
              (s) =>
                s.status === "decoded" &&
                s.address ===
                  (String(input.path).endsWith("saved-high-nmi.smc")
                    ? 0x7e0a06
                    : 0x7e0a03),
            );
            if (state?.status !== "decoded")
              throw new Error("Missing retained accumulator high byte");
            const copies = state.facts_after.stack_pointer_copies!;
            if (edit === null)
              (copies as Record<string, unknown>).a_high = null;
            else edit(copies.a_high as Record<string, unknown>);
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
        }
        return evidence;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 35,
      programs: 28,
      cutoff_workflows: 7,
      original_unchanged: true,
    });
    expect(probes).toBe(16);
    await client.ping();
  },
  120_000,
);
