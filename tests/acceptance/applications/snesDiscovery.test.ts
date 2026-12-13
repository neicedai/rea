import { join } from "node:path";
import { expect } from "vitest";
import { snesCodeDiscoveryReportSchema } from "../../../src/domain/snesCodeDiscovery.js";
import { verifyPackageSnesDiscovery } from "../../../scripts/verify-package-snes-discovery.mjs";
import { verifyPackageSnesControlFlow } from "../../../scripts/verify-package-snes-control-flow.mjs";
import { verifyPackageSnesPointerReads } from "../../../scripts/verify-package-snes-pointer-reads.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "discovers SFC width-qualified control flow and calls through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-discovery-");
    const client = await connectTestMcp("snes-discovery-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { definition, input, output } =
      delivery.contract("discover_snes_code");
    expect(definition.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: false,
    });
    let outputChecked = false;
    const result = await verifyPackageSnesDiscovery(
      async (command, arguments_) => {
        const evidence = await delivery.invoke(command, arguments_);
        const report = snesCodeDiscoveryReportSchema.parse(
          evidence.normalized_result,
        );
        if (!outputChecked && report.discovery.status === "derived") {
          report.discovery.coverage.examined_states = -1;
          expect(output({ ...evidence, normalized_result: report })).toBe(
            false,
          );
          outputChecked = true;
        }
        return evidence;
      },
      workspace,
    );
    expect(result).toMatchObject({
      ok: true,
      workflows: 15,
      original_unchanged: true,
    });
    expect(outputChecked).toBe(true);
    const path = join(workspace, "literal-snes-discovery.smc");
    for (const arguments_ of [
      { path, roots: [] },
      { path, roots: [{ address: 0x1000000 }] },
      { path, roots: [{ address: "nmi" }] },
      {
        path,
        roots: [{ address: "reset", initial_cpu: { e: true, m: false } }],
      },
      {
        path,
        roots: [{ address: 0x8000, initial_cpu: { e: true, x: false } }],
      },
      { path, roots: [{ address: 0x8000, unknown: true }] },
      { path, max_work_items: 0 },
      { path, max_work_items: 1.5 },
      { path, extra: true },
    ]) {
      expect(input(arguments_), JSON.stringify(arguments_)).toBe(false);
      expect(
        (
          await client.callTool({
            name: definition.name,
            arguments: arguments_,
          })
        ).isError,
      ).toBe(true);
    }
    expect(
      (
        await client.callTool({
          name: definition.name,
          arguments: { path: "relative.sfc" },
        })
      ).isError,
    ).toBe(true);
    await client.ping();
  },
  180_000,
);

cliTest(
  "matches SFC returns and complete indirect reads through actual CLI/default SDK with complete retained capacity output",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-control-flow-");
    const client = await connectTestMcp("snes-control-flow-literal-oracle");
    const delivery = await createToolDelivery(client, cli, workspace);
    const { definition, input } = delivery.contract("discover_snes_code");
    expect(
      await verifyPackageSnesControlFlow(async (command, arguments_) => {
        const evidence = await delivery.invoke(command, arguments_);
        snesCodeDiscoveryReportSchema.parse(evidence.normalized_result);
        return evidence;
      }, workspace),
    ).toMatchObject({ ok: true, workflows: 10, original_unchanged: true });
    expect(
      await verifyPackageSnesPointerReads(
        (command, arguments_) => delivery.invoke(command, arguments_),
        workspace,
      ),
    ).toMatchObject({ ok: true, workflows: 16, original_unchanged: true });
    const path = join(workspace, "literal-snes-control-flow.smc");
    for (const root of [
      { address: "reset", initial_stack_pointer: 0x200 },
      {
        address: 0x8000,
        initial_cpu: { e: true },
        initial_stack_pointer: 0xff,
      },
      { address: 0x8000, initial_stack_pointer: -1 },
      { address: 0x8000, initial_stack_pointer: 65536 },
      { address: 0x8000, initial_stack_pointer: 1.5 },
    ]) {
      const arguments_ = { path, roots: [root] };
      expect(input(arguments_), JSON.stringify(arguments_)).toBe(false);
      expect(
        (
          await client.callTool({
            name: definition.name,
            arguments: arguments_,
          })
        ).isError,
      ).toBe(true);
    }
    await client.ping();
  },
  180_000,
);
