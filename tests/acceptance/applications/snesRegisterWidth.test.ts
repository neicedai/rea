import { expect } from "vitest";
import { verifyPackageSnesRegisterWidth } from "../../../scripts/verify-package-snes-register-width.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves register destination/index width alternatives through RAM NMI/IRQ calls and RTI using actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-register-width-public-",
    );
    const client = await connectTestMcp("snes-register-width-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const verified = await verifyPackageSnesRegisterWidth(
      async (command, input) => {
        const e = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-register-width-txa.smc") &&
          input.max_work_items === 512
        ) {
          const report = snesCodeDiscoveryReportSchema.parse(
            e.normalized_result,
          );
          for (const field of [
            "cause",
            "flag",
            "byte",
            "capacity",
            "nullable-width",
            "legacy-link",
          ]) {
            const forged = structuredClone(e) as typeof e & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing graph");
            const s = g.states.find(
              (s) =>
                s.status === "mode-condition" && s.cause === "register-width",
            );
            if (s?.status !== "mode-condition")
              throw new Error("Missing register checkpoint");
            if (field === "cause")
              (s as Record<string, unknown>).cause = "historical-width";
            else if (field === "flag")
              (s as Record<string, unknown>).flag = "a";
            else if (field === "byte") s.source_bytes[0]!.value = 256;
            else if (field === "nullable-width" || field === "legacy-link") {
              const facts = g.states
                .map((s) => ("facts_after" in s ? s.facts_after : s.facts))
                .find((f) => f.condition_value !== null);
              if (facts?.condition_value == null)
                throw new Error("Missing fixed value producer");
              const predicate = facts.condition_value as unknown as Record<
                string,
                unknown
              >;
              if (field === "nullable-width") predicate.width = null;
              else predicate.width_flag = "m";
            } else
              while (s.source_bytes.length < 5)
                s.source_bytes.push(structuredClone(s.source_bytes[0]!));
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            probes++;
          }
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
    expect(probes).toBe(6);
    await client.ping();
  },
  180_000,
);
