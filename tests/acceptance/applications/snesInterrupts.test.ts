import { expect } from "vitest";
import { join } from "node:path";
import { verifyPackageSnesInterrupts } from "../../../scripts/verify-package-snes-interrupts.mjs";
import { verifyPackageSnesIrqCondition } from "../../../scripts/verify-package-snes-irq-condition.mjs";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "traces qualified NMI/IRQ/RTI and RAM/transfer effects through real CLI and default SDK with complete retained output",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory(
      "rea-snes-interrupt-public-",
    );
    const client = await connectTestMcp("snes-interrupt-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    expect(
      await verifyPackageSnesInterrupts(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 26, original_unchanged: true });
    expect(
      await verifyPackageSnesIrqCondition(async (command, input) => {
        const evidence = await delivery.invoke(command, input);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 24, original_unchanged: true });
    const { definition, input } = delivery.contract("discover_snes_code");
    for (const events of [
      [{ kind: "nmi" }],
      [{ kind: "reset", before_address: 0x8000 }],
      [{ kind: "irq", before_address: -1 }],
      [{ kind: "nmi", before_address: 0x1000000 }],
      [{ kind: "nmi", before_address: 0x8000, extra: true }],
      null,
    ]) {
      const args = {
        path: join(workspace, "literal-interrupt-native.smc"),
        roots: [{ address: 0x8000, interrupt_events: events }],
      };
      expect(input(args)).toBe(false);
      expect(
        (await client.callTool({ name: definition.name, arguments: args }))
          .isError,
      ).toBe(true);
    }
    await client.ping();
  },
  240_000,
);
