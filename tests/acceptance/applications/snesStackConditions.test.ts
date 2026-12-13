import { expect } from "vitest";
import { verifyPackageSnesStackConditions } from "../../../scripts/verify-package-snes-stack-conditions.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  connectTestMcp,
  createToolDelivery,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "qualifies SP copies for RAM code and NMI/IRQ returns through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-conditions-public-",
    );
    const client = await connectTestMcp("snes-stack-conditions-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    let rejected = 0;
    const probes: readonly ((facts: Record<string, unknown>) => void)[] = [
      (facts) => {
        facts.sp_value = 65536;
      },
      (facts) => {
        facts.sp_bits = { known_mask: 0, value: 0, origin_state: 0 };
      },
      (facts) => {
        facts.stack_pointer_copies = {
          a: { width: 32, offset: 0, origin_state: 0 },
          x: null,
          y: null,
          d: null,
        };
      },
      (facts) => {
        facts.stack_pointer_copies = {
          a: { width: 8, offset: 256, origin_state: 0 },
          x: null,
          y: null,
          d: null,
        };
      },
      (facts) => {
        facts.stack_pointer_copies = {
          a: { width: 16, offset: 0 },
          x: null,
          y: null,
          d: null,
        };
      },
      (facts) => {
        facts.stack_pointer_copies = {
          a: null,
          x: null,
          y: null,
          d: null,
          sp: 0,
        };
      },
    ];
    const partialProbes: readonly ((byte: Record<string, unknown>) => void)[] =
      [
        (byte) => {
          byte.known_mask = 0;
        },
        (byte) => {
          byte.value = 256;
        },
        (byte) => {
          byte.origin_byte = 2;
        },
        (byte) => {
          delete byte.origin_state;
        },
      ];
    expect(
      await verifyPackageSnesStackConditions(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (
          typeof input.path === "string" &&
          input.max_work_items === 384 &&
          (input.path.endsWith("literal-stack-conditions-a-native.smc") ||
            input.path.endsWith(
              "literal-stack-conditions-feedback-partial.smc",
            ))
        ) {
          const partial = input.path.endsWith(
            "literal-stack-conditions-feedback-partial.smc",
          );
          for (const edit of partial ? partialProbes : probes) {
            const forged = structuredClone(evidence) as typeof evidence & {
              normalized_result: typeof report;
            };
            const g = forged.normalized_result.discovery;
            if (g.status !== "derived") throw new Error("Missing discovery");
            const state = g.states.find(
              (s) =>
                s.status === "decoded" &&
                s.address === (partial ? 0x7f0904 : 0x7f0906),
            );
            if (state?.status !== "decoded")
              throw new Error("Missing qualified return");
            const facts = partial
              ? state.facts.register_byte_facts?.a_low
              : state.facts;
            if (facts == null)
              throw new Error("Missing projected partial facts");
            edit(facts);
            expect(delivery.contract("discover_snes_code").output(forged)).toBe(
              false,
            );
            rejected++;
          }
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 53, original_unchanged: true });
    expect(rejected).toBe(10);
    await client.ping();
  },
  240_000,
);
