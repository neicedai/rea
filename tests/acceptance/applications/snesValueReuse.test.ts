import { expect } from "vitest";
import { verifyPackageSnesValueReuse } from "../../../scripts/verify-package-snes-value-reuse.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "converges repeated partial RAM writes while preserving physical events and stack identity",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-value-reuse-public-",
    );
    const client = await connectTestMcp("snes-value-reuse-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let checked = false;
    expect(
      await verifyPackageSnesValueReuse(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (!checked && report.discovery.status === "derived") {
          const graph = report.discovery;
          const index = graph.ram_writes.findIndex(
            (w) => w.source.kind !== "stack" && w.byte_facts !== null,
          );
          if (index !== -1) {
            const forged = {
              ...evidence,
              normalized_result: {
                ...report,
                discovery: {
                  ...graph,
                  ram_writes: graph.ram_writes.map((w, i) =>
                    i === index
                      ? {
                          ...w,
                          byte_facts: {
                            ...w.byte_facts!,
                            known_mask: 0,
                            value: 0,
                          },
                        }
                      : w,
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
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    expect(checked).toBe(true);
    await client.ping();
  },
  180_000,
);
