import { expect } from "vitest";
import { verifyPackageSnesPageStack } from "../../../scripts/verify-package-snes-page-stack.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves sparse emulation wrap holes through RAM calls and interrupts via actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-page-stack-public-",
    );
    const client = await connectTestMcp("snes-page-stack-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    expect(
      await verifyPackageSnesPageStack(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (probes === 0 && report.discovery.status === "derived") {
          const state = report.discovery.states.find(
            (s) =>
              "ram_invalidations" in s &&
              s.ram_invalidations.some((f) => "page_01_domain" in f),
          );
          if (state !== undefined && "ram_invalidations" in state) {
            const offset = state.ram_invalidations.findIndex(
              (f) => "page_01_domain" in f,
            );
            const edits: ((
              invalidation: Record<string, unknown>,
              domain: Record<string, unknown>,
            ) => void)[] = [
              (_f, d) => {
                d.known_mask = 256;
              },
              (_f, d) => {
                d.offset = 256;
              },
              (_f, d) => {
                d.span = 256;
              },
              (_f, d) => {
                d.known_mask = 0;
              },
              (_f, d) => {
                d.span = -1;
              },
              (_f, d) => {
                delete d.offset;
              },
              (_f, d) => {
                d.value = 0;
              },
              (f) => {
                f.start = 0x100;
                f.end = 0x200;
              },
            ];
            for (const edit of edits) {
              const forged = structuredClone(evidence) as typeof evidence & {
                normalized_result: typeof report;
              };
              const graph = forged.normalized_result.discovery;
              if (graph.status !== "derived")
                throw new Error("Missing public page graph");
              const selected = graph.states[state.index];
              if (selected === undefined || !("ram_invalidations" in selected))
                throw new Error("Missing public page state");
              const invalidation = selected.ram_invalidations[offset]!;
              if (!("page_01_domain" in invalidation))
                throw new Error("Missing public page domain");
              edit(
                invalidation as Record<string, unknown>,
                invalidation.page_01_domain as Record<string, unknown>,
              );
              expect(
                delivery.contract("discover_snes_code").output(forged),
              ).toBe(false);
              probes++;
            }
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 48, original_unchanged: true });
    expect(probes).toBe(8);
    await client.ping();
  },
  300_000,
);
