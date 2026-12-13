import { join } from "node:path";
import { expect } from "vitest";
import { snesCodeReportSchema } from "../../../src/domain/snesCode.js";
import { verifyPackageSnesCode } from "../../../scripts/verify-package-snes-code.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "preserves 65C816 decode widths and explicit frontiers through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-code-");
    const client = await connectTestMcp("snes-code-literal-oracle");
    const delivery = await createToolDelivery(client, cli);
    const { definition, input, output } = delivery.contract(
      "disassemble_snes_code",
    );
    expect(definition.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: false,
    });
    let checkedMalformedOutput = false;
    const verified = await verifyPackageSnesCode(
      async (command, arguments_) => {
        const evidence = await delivery.invoke(command, arguments_);
        if (!checkedMalformedOutput) {
          const malformed = snesCodeReportSchema.parse(
            evidence.normalized_result,
          );
          if (malformed.disassembly.status !== "derived")
            throw new Error("Expected the literal reset code to decode");
          malformed.disassembly.instructions[0]!.source_bytes[0]!.file_offset =
            -1;
          expect(output({ ...evidence, normalized_result: malformed })).toBe(
            false,
          );
          checkedMalformedOutput = true;
        }
        return evidence;
      },
      workspace,
    );
    expect(verified).toMatchObject({
      ok: true,
      workflows: 15,
      original_unchanged: true,
    });
    expect(checkedMalformedOutput).toBe(true);
    const path = join(workspace, "literal-code.sfc");
    for (const arguments_ of [
      { path, start_address: 0x1000000 },
      { path, instruction_count: 0 },
      { path, instruction_count: 65537 },
      { path, initial_cpu: { e: true, m: false } },
      { path, initial_cpu: { e: true, x: false } },
      { path, initial_cpu: { m: "8" } },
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
    await client.ping();
  },
  120_000,
);
