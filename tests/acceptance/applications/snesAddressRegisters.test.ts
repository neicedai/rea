import { expect } from "vitest";
import { verifyPackageSnesAddressRegisters } from "../../../scripts/verify-package-snes-address-registers.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains partial D/DBR through interrupts, RAM code and named SDK schemas",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-address-registers-public-",
    );
    const client = await connectTestMcp(
      "snes-address-registers-literal-oracle",
    );
    const delivery = await createToolDelivery(client, cli, workspace);
    let checked = false;
    expect(
      await verifyPackageSnesAddressRegisters(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (!checked && report.discovery.status === "derived") {
          const graph = report.discovery,
            state = graph.states.find(
              (s) =>
                s.status === "decoded" &&
                s.facts_after.condition_value?.register === "dbr",
            );
          if (state?.status === "decoded") {
            const predicate = state.facts_after.condition_value!;
            const forged = {
              ...evidence,
              normalized_result: {
                ...report,
                discovery: {
                  ...graph,
                  states: graph.states.map((s) =>
                    s.index === state.index
                      ? {
                          ...state,
                          facts_after: {
                            ...state.facts_after,
                            condition_value: { ...predicate, width_flag: "m" },
                          },
                        }
                      : s,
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
    ).toMatchObject({ ok: true, workflows: 40, original_unchanged: true });
    expect(checked).toBe(true);
    await client.ping();
  },
  180_000,
);
