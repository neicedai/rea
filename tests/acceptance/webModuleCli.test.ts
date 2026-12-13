import { createApplicationMcpHarness } from "../fixtures/applicationMcpHarness.js";

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "vitest";
import { createWebModuleTraceService } from "../../src/composition/webModules.js";

import { createTestBinarySession } from "../fixtures/binarySession.js";
import { createTestTempDirectory } from "../fixtures/temporaryDirectory.js";
import { webModuleArtifactsFixture } from "../fixtures/webModuleTrace.js";
import { cliTest } from "../support/cli/cliFixture.js";

cliTest(
  "accepts zero-based numeric source indices and returns the same engine-free CLI/MCP trace",
  async ({ cli }) => {
    const root = await createTestTempDirectory("rea-module-cli-");
    const artifacts = webModuleArtifactsFixture("import(name)");
    const manifest = {
      ...artifacts.manifest,
      output_directory: root,
      analysis_input: { input_path: join(root, "files"), format: "directory" },
    };
    await mkdir(join(root, "files", "modules"), { recursive: true });
    await writeFile(
      join(root, "files", "modules", "main.js"),
      artifacts.source,
    );
    const manifestPath = join(root, "manifest.json").replaceAll("\\", "/");
    await writeFile(manifestPath, JSON.stringify(manifest));
    const environment = {
      REA_LOG_LEVEL: "silent",
      REA_BROWSER_EXECUTABLE: "relative-missing-browser",
    };
    const cliResponse = await cli.run({
      arguments: ["trace-web-module-imports", manifestPath, "0", "--json"],
      environment,
      timeoutMs: 15000,
    });
    expect(cliResponse.exitCode).toBe(0);
    expect(cliResponse.json).toMatchObject({
      normalized_result: {
        engine: null,
        source: { script_index: 0 },
        imports: [
          { resolution: { state: "unknown", reason: "computed-specifier" } },
        ],
      },
    });
    const session = createTestBinarySession(() => {
      throw new Error("no binary acquisition");
    });
    const { client } = await createApplicationMcpHarness({
      session,
      identity: { name: "module-cli-parity", version: "1" },
      serverOptions: {
        webModuleTrace: createWebModuleTraceService(environment),
      },
    });

    const response = await client.callTool({
      name: "trace_web_module_imports",
      arguments: { manifest_path: manifestPath, script_index: 0 },
    });
    expect(response.isError).not.toBe(true);
    const expected = cliResponse.json;
    expect(response.structuredContent).toEqual(expected);
  },
);
