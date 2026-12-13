import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { snesCartridgeSchema } from "../../../src/domain/snesCartridge.js";
import { verifyPackageSnesCartridge } from "../../../scripts/verify-package-snes-cartridge.mjs";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { parseMcpToolError } from "../../fixtures/mcpToolError.js";
import { cliTest } from "../../support/cli/cliFixture.js";
import {
  createToolDelivery,
  connectTestMcp,
} from "../../support/cliMcpDelivery.js";

cliTest(
  "inspects literal SFC cartridge headers and address sources through actual CLI/default SDK",
  async ({ cli }) => {
    const workspace = await createTestTempDirectory("rea-snes-cartridge-");
    const client = await connectTestMcp("snes-cartridge-literal-oracle");
    const delivery = await createToolDelivery(client, cli);
    const { definition, input, output } = delivery.contract(
      "inspect_snes_cartridge",
    );
    expect(definition.annotations).toMatchObject({
      readOnlyHint: false,
      openWorldHint: false,
    });
    const session = await client.callTool({
      name: "binary_session",
      arguments: {},
    });
    expect(JSON.stringify(session.structuredContent)).toContain(
      definition.name,
    );
    let checkedMalformedOutput = false;
    const verified = await verifyPackageSnesCartridge(
      async (command, arguments_) => {
        expect(command).toBe("inspect-snes-cartridge");
        const evidence = await delivery.invoke(command, arguments_);
        if (!checkedMalformedOutput) {
          const malformed = snesCartridgeSchema.parse(
            evidence.normalized_result,
          );
          malformed.header.headerCandidates[0]!.bytes[0] = 256;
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
      workflows: 22,
      original_unchanged: true,
    });
    expect(checkedMalformedOutput).toBe(true);
    const unknown = join(workspace, "unknown.sfc");
    const short = join(workspace, "short.smc");
    await writeFile(unknown, Buffer.alloc(32768));
    await writeFile(short, Buffer.alloc(1024));
    for (const [arguments_, code] of [
      [{ path: unknown }, "invalid_request"],
      [{ path: short }, "invalid_request"],
      [
        { path: join(workspace, "literal-lorom.sfc"), max_file_bytes: 32768 },
        "resource_constraint",
      ],
    ] as const) {
      const compiled = await cli.run({
        arguments: [
          "inspect-snes-cartridge",
          JSON.stringify(arguments_),
          "--json",
        ],
      });
      expect(compiled.exitCode).toBe(1);
      expect(compiled.json).toMatchObject({
        code,
        details: { operation: "inspect_snes_cartridge" },
      });
      const response = await client.callTool({
        name: definition.name,
        arguments: arguments_,
      });
      expect(response.isError).toBe(true);
      expect(parseMcpToolError(response)).toEqual({ error: compiled.json });
    }
    expect(await readFile(unknown)).toEqual(Buffer.alloc(32768));
    expect(await readFile(short)).toEqual(Buffer.alloc(1024));
    for (const arguments_ of [
      { path: unknown, cpu_address: -1 },
      { path: unknown, cpu_address: 0x1000000 },
      { path: unknown, file_offset: 0.5 },
      { path: unknown, extra: true },
    ]) {
      expect(input(arguments_)).toBe(false);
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
  120_000,
);
