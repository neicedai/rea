import { expect } from "vitest";
import { verifyPackageSnesXbaSlices } from "../../../scripts/verify-package-snes-xba-slices.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves exchanged byte sources, partial RAM pointers and original or constructed interrupt returns through CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
        "rea-snes-xba-slices-public-",
      ),
      client = await connectTestMcp("snes-xba-slices-literal-oracle"),
      delivery = await createToolDelivery(client, cli, workspace);
    let probes = 0;
    const result = await verifyPackageSnesXbaSlices(async (command, input) => {
      const e = await delivery.invoke(command, input);
      if (
        String(input.path).endsWith("literal-xba-slices-high-round-nmi.smc") &&
        input.max_work_items === 512
      ) {
        const { output } = delivery.contract("discover_snes_code");
        for (const edit of [
          (c: object) => Object.assign(c, { byte_swapped: false }),
          (c: object) => Object.assign(c, { byte_swapped: null }),
          (c: object) => {
            Reflect.deleteProperty(c, "byte_swapped");
            Object.assign(c, { offset: 256 });
          },
          (c: object) => Object.assign(c, { offset: 65536 }),
          (c: object, f: object) =>
            Object.assign(f, {
              stack_pointer_copies: {
                a: null,
                x: null,
                y: null,
                d: null,
                a_high: { ...c, width: 16, offset: 256 },
              },
            }),
          (c: object) => Object.assign(c, { origin_state: -1 }),
        ]) {
          const changed = {
              ...e,
              normalized_result: snesCodeDiscoveryReportSchema.parse(
                structuredClone(e.normalized_result),
              ),
            },
            g = changed.normalized_result.discovery;
          if (g.status !== "derived") throw new Error("Missing graph");
          const s = g.states.find(
            (s) => s.status === "decoded" && s.instruction.mnemonic === "XBA",
          );
          if (
            s?.status !== "decoded" ||
            s.facts_after.stack_pointer_copies?.a?.width !== 8
          )
            throw new Error("Missing exchanged high source");
          edit(s.facts_after.stack_pointer_copies.a, s.facts_after);
          expect(output(changed)).toBe(false);
          probes++;
        }
      }
      return e;
    }, workspace);
    expect(result).toEqual({
      ok: true,
      programs: 18,
      workflows: 28,
      cutoff_workflows: 10,
      original_unchanged: true,
    });
    expect(probes).toBe(6);
    await client.ping();
  },
  180_000,
);
