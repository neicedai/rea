import { expect } from "vitest";
import { verifyPackageSnesPortDomains } from "../../../scripts/verify-package-snes-port-domains.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains partial port streams and interrupt returns through CLI and named SDK contracts",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-port-domains-public-",
    );
    const client = await connectTestMcp("snes-port-domains-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let checked = false;
    expect(
      await verifyPackageSnesPortDomains(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (!checked && report.discovery.status === "derived") {
          const state = report.discovery.states.find(
            (s) =>
              "facts_after" in s && s.facts_after.wram_address_domain !== null,
          );
          if (state && "facts_after" in state) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            if (forged.normalized_result.discovery.status !== "derived")
              throw new Error("Missing port graph");
            const target =
              forged.normalized_result.discovery.states[state.index];
            if (
              !target ||
              !("facts_after" in target) ||
              target.facts_after.wram_address_domain === null
            )
              throw new Error("Missing port domain");
            target.facts_after.wram_address_domain.known_mask = 0x20000;
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            checked = true;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 27, original_unchanged: true });
    expect(checked).toBe(true);
    await client.ping();
  },
  180_000,
);
