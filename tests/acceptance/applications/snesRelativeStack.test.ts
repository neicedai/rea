import { expect } from "vitest";
import { verifyPackageSnesRelativeStack } from "../../../scripts/verify-package-snes-relative-stack.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "traces partial-SP native-style operations and RAM interrupt prologues via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-relative-stack-public-",
    );
    const client = await connectTestMcp("snes-relative-stack-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const probed = new Set<number>();
    let probes = 0;
    expect(
      await verifyPackageSnesRelativeStack(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (report.discovery.status === "derived")
          for (const width of [8, 16] as const) {
            if (probed.has(width)) continue;
            const state = report.discovery.states.find(
              (s) =>
                "facts_after" in s && s.facts_after.sp_domain?.width === width,
            );
            if (state === undefined) continue;
            const maximum = width === 8 ? 255 : 65535;
            const edits: ((domain: Record<string, unknown>) => void)[] = [
              (d) => {
                d.width = 24;
              },
              (d) => {
                d.known_mask = maximum + 1;
              },
              (d) => {
                d.offset = maximum + 1;
              },
              (d) => {
                d.span = maximum + 1;
              },
              (d) => {
                d.known_mask = 0;
              },
              (d) => {
                d.origin_state = -1;
              },
              (d) => {
                delete d.offset;
              },
              (d) => {
                d.value = 0;
              },
            ];
            for (const edit of edits) {
              const forged = structuredClone(evidence) as typeof evidence & {
                normalized_result: typeof report;
              };
              const graph = forged.normalized_result.discovery;
              if (graph.status !== "derived")
                throw new Error("Missing public correlated SP graph");
              const selected = graph.states[state.index];
              if (selected === undefined || !("facts_after" in selected))
                throw new Error("Missing public SP state");
              const domain = selected.facts_after.sp_domain;
              if (domain === null) throw new Error("Missing public SP domain");
              edit(domain as Record<string, unknown>);
              expect(
                delivery.contract("discover_snes_code").output(forged),
              ).toBe(false);
              probes++;
            }
            probed.add(width);
          }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 57, original_unchanged: true });
    expect(probes).toBe(16);
    await client.ping();
  },
  240_000,
);
