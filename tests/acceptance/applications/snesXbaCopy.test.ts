import { expect } from "vitest";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { verifyPackageSnesXbaCopy } from "../../../scripts/verify-package-snes-xba-copy.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves complete exchanged SP values, RAM pointers and original NMI/IRQ returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-xba-copy-public-",
      ),
      client = await connectTestMcp("snes-xba-copy-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let schemaProbes = 0;
    expect(
      await verifyPackageSnesXbaCopy(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        if (
          String(input.path).endsWith("literal-xba-copy-nmi.smc") &&
          input.max_work_items === 512
        ) {
          const { output } = delivery.contract("discover_snes_code");
          for (const edit of [
            (copy: object) => Object.assign(copy, { byte_swapped: false }),
            (copy: object) => Object.assign(copy, { byte_swapped: null }),
            (copy: object) => Object.assign(copy, { width: 8, offset: 65536 }),
            (copy: object, facts: object) =>
              Object.assign(facts, {
                stack_pointer_copies: {
                  a: null,
                  x: null,
                  y: null,
                  d: null,
                  a_high: { ...copy, offset: 256 },
                },
              }),
          ]) {
            const changed = {
              ...evidence,
              normalized_result: snesCodeDiscoveryReportSchema.parse(
                structuredClone(evidence.normalized_result),
              ),
            };
            const graph = changed.normalized_result.discovery;
            if (graph.status !== "derived")
              throw new Error("Missing exchanged copy graph");
            const state = graph.states.find(
              (s) => s.status === "decoded" && s.instruction.mnemonic === "XBA",
            );
            if (
              state?.status !== "decoded" ||
              state.facts_after.stack_pointer_copies?.a?.width !== 16
            )
              throw new Error("Missing exchanged word");
            edit(state.facts_after.stack_pointer_copies.a, state.facts_after);
            expect(output(changed)).toBe(false);
            schemaProbes++;
          }
        }
        return evidence;
      }, workspace),
    ).toEqual({
      ok: true,
      programs: 19,
      workflows: 25,
      cutoff_workflows: 6,
      original_unchanged: true,
    });
    expect(schemaProbes).toBe(4);
    await client.ping();
  },
  180_000,
);
