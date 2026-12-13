import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesStackBus } from "../../../scripts/verify-package-snes-stack-bus.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "retains physical unowned stack writes and known-zero MDMA controls through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-stack-bus-public-",
    );
    const client = await connectTestMcp("snes-stack-bus-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { output } = delivery.contract("discover_snes_code");
    let schemaChecked = false;
    expect(
      await verifyPackageSnesStackBus(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (input.path === join(workspace, "literal-stack-bus-port-nmi.smc")) {
          for (const kind of ["index", "count", "source"] as const) {
            const bad = structuredClone(report);
            if (bad.discovery.status !== "derived")
              throw new Error("Missing stack bus graph");
            const state = bad.discovery.states.find(
              (s) => s.status === "interrupt-entry",
            );
            if (state?.status !== "interrupt-entry")
              throw new Error("Missing stack port entry");
            if (kind === "index") state.io_writes[3]!.byte_index = 4;
            else if (kind === "count")
              state.io_writes.push(structuredClone(state.io_writes[3]!));
            else {
              const forged = { kind: "unowned-stack" as const, stack_index: 0 };
              state.io_writes[0]!.source = forged;
            }
            expect(output({ ...evidence, normalized_result: bad }), kind).toBe(
              false,
            );
          }
          schemaChecked = true;
        }
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 25, original_unchanged: true });
    expect(schemaChecked).toBe(true);
    await client.ping();
  },
  240_000,
);
