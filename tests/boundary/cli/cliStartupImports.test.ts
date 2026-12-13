import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { snesCartridgeFixture } from "../../../scripts/verify-package-snes-fixture.mjs";
import { buildManagedPeFixture } from "../../../src/dotnet/ManagedPe.fixture.js";
import { itWithCaptureCapability as captureTest } from "../process/processCaptureCapability.js";

const execute = promisify(execFile);
const MARKER = "REA_TEST_RESOLVED ";
// Dependencies and composition modules used by one command family; startup
// must not resolve them just to register the complete command catalog.
const DEFERRED_IMPORTS = [
  {
    name: "process-cli",
    path: "/dist/application/process/ProcessCli.js",
  },
  {
    name: "terminal-renderer",
    path: "/dist/process/capture/TerminalRenderer.js",
  },
  {
    name: "adb-service",
    path: "/dist/application/adb/AdbDeviceAnalysisService.js",
  },
  {
    name: "adb-provider",
    path: "/dist/adb/AdbProvider.js",
  },
  {
    name: "managed-comparison",
    path: "/dist/application/managed/ManagedMemberComparisonService.js",
  },
  {
    name: "managed-reconstruction",
    path: "/dist/application/managed/ManagedReconstructionService.js",
  },
  {
    name: "managed-verification",
    path: "/dist/application/managed/ManagedNativeVerificationService.js",
  },
  {
    name: "managed-graph",
    path: "/dist/application/managed/ManagedApplicationGraphService.js",
  },
  {
    name: "native-tool-contracts",
    path: "/dist/contracts/native/nativeToolContracts.js",
  },
  {
    name: "output-schema-groups",
    path: "/dist/contracts/toolOutputSchemaGroups.js",
  },
  {
    name: "snes-cartridge",
    path: "/dist/application/binaryDiagnostics/SnesCartridgeService.js",
  },
  {
    name: "snes-disassembly",
    path: "/dist/application/binaryDiagnostics/SnesCodeService.js",
  },
  {
    name: "snes-discovery",
    path: "/dist/application/binaryDiagnostics/SnesCodeDiscoveryService.js",
  },
  {
    name: "nes-cartridge",
    path: "/dist/application/binaryDiagnostics/NesCartridgeService.js",
  },
  {
    name: "nes-mapper",
    path: "/dist/application/binaryDiagnostics/NesMapperTraceService.js",
  },
  {
    name: "nes-trace",
    path: "/dist/application/binaryDiagnostics/NesCodeTraceService.js",
  },
  {
    name: "nes-discovery",
    path: "/dist/application/binaryDiagnostics/NesCodeDiscoveryService.js",
  },
  {
    name: "pe-resources",
    path: "/dist/application/binaryDiagnostics/PeResourcesService.js",
  },
  {
    name: "binary-layout",
    path: "/dist/application/binaryDiagnostics/BinaryLayoutService.js",
  },
  {
    name: "recorded-crash",
    path: "/dist/application/binaryDiagnostics/RecordedCrashService.js",
  },
  {
    name: "direct-analysis",
    path: "/dist/application/DirectAnalysis.js",
  },
  {
    name: "direct-analysis-status",
    path: "/dist/application/DirectAnalysisStatus.js",
  },
  {
    name: "doctor",
    path: "/dist/application/Doctor.js",
  },
  {
    name: "doctor-runtime",
    path: "/dist/doctorRuntime.js",
  },
  {
    name: "setup",
    path: "/dist/application/Setup.js",
  },
  {
    name: "setup-host",
    path: "/dist/application/SetupHost.js",
  },
  {
    name: "uninstall",
    path: "/dist/application/Uninstall.js",
  },
  {
    name: "update",
    path: "/dist/application/Update.js",
  },
  {
    name: "update-runtime",
    path: "/dist/application/UpdateRuntime.js",
  },
  {
    name: "catalog-identity",
    path: "/dist/catalogIdentity.js",
  },
  {
    name: "server-identity",
    path: "/dist/serverIdentity.js",
  },
  {
    name: "tool-contracts",
    path: "/dist/contracts/toolContracts.js",
  },
  {
    name: "playwright-core",
    path: "/node_modules/playwright-core/",
  },
  {
    name: "isomorphic-git",
    path: "/node_modules/isomorphic-git/",
  },
  {
    name: "binary-composition",
    path: "/dist/composition/binary.js",
  },
  {
    name: "javascript-application",
    path: "/dist/application/javascript/JavaScriptApplicationService.js",
  },
  {
    name: "javascript-workflows",
    path: "/dist/application/javascript/JavaScriptApplicationWorkflowService.js",
  },
  {
    name: "javascript-semantic-trace",
    path: "/dist/application/javascript/JavaScriptSemanticTraceService.js",
  },
  {
    name: "electron-observation",
    path: "/dist/application/javascript/ElectronObservationService.js",
  },
  {
    name: "electron-active-observation",
    path: "/dist/application/javascript/ElectronActiveObservationService.js",
  },
  {
    name: "javascript-runtime-reconciliation",
    path: "/dist/application/javascript/JavaScriptRuntimeReconciliationService.js",
  },
  {
    name: "android-application",
    path: "/dist/application/android/AndroidApplicationService.js",
  },
  {
    name: "apple-application",
    path: "/dist/application/apple/AppleApplicationService.js",
  },
  {
    name: "reconstruction-coverage",
    path: "/dist/application/ReconstructionCoverageService.js",
  },
  {
    name: "reconstruction-obligation-ledger",
    path: "/dist/application/ReconstructionObligationLedgerService.js",
  },
] as const;
// Report each resolved deferred package on stderr without changing resolution.
const RESOLUTION_HOOK = `data:text/javascript,${encodeURIComponent(`
import { registerHooks } from "node:module";
const imports = ${JSON.stringify(DEFERRED_IMPORTS)};
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    const name = imports.find((item) =>
      resolved.url.includes(item.path),
    );
    if (name !== undefined)
      process.stderr.write(${JSON.stringify(MARKER)} + name.name + "\\n");
    return resolved;
  },
});
`)}`;

const resolvedMarkers = (stderr: string): ReadonlySet<string> =>
  new Set(
    stderr
      .split("\n")
      .filter((line) => line.startsWith(MARKER))
      .map((line) => line.slice(MARKER.length)),
  );

const resolvedPackages = async (
  arguments_: readonly string[],
): Promise<ReadonlySet<string>> => {
  const { stderr } = await execute(
    process.execPath,
    [`--import=${RESOLUTION_HOOK}`, ...arguments_],
    { cwd: process.cwd(), maxBuffer: 16 * 1_024 * 1_024 },
  );
  return resolvedMarkers(stderr);
};

const evaluate = (source: string): readonly string[] => [
  "--input-type=module",
  "--eval",
  source,
];

describe("CLI startup imports", () => {
  it("detects each deferred package when its command code loads", async () => {
    const missingBrowser = join(
      await createTestTempDirectory("rea-startup-browser-"),
      "missing-browser",
    );
    const scenario = {
      browser: { mode: "launch", executable_path: missingBrowser },
      environment: { viewport: { width: 1, height: 1 } },
    };
    await expect(
      resolvedPackages(
        evaluate(
          `const { openPlaywrightScenarioBrowser } = await import("./dist/browser/PlaywrightScenarioBrowser.js"); await openPlaywrightScenarioBrowser(${JSON.stringify(scenario)}, {}).catch(() => undefined);`,
        ),
      ),
    ).resolves.toContain("playwright-core");
    const source = await createTestTempDirectory("rea-startup-imports-");
    await mkdir(join(source, ".git"));
    await expect(
      resolvedPackages(
        evaluate(
          `const { readReferenceSourceVcs } = await import("./dist/application/ReferenceSourceVcsAdapter.js"); const { ArtifactResourceScope } = await import("./dist/artifacts/ArtifactResourceScope.js"); const resources = new ArtifactResourceScope(); try { await readReferenceSourceVcs(${JSON.stringify(source)}, resources); } finally { await resources.close(); }`,
        ),
      ),
    ).resolves.toContain("isomorphic-git");
  });

  it("does not load command-specific code to register the command catalog", async () => {
    await expect(
      resolvedPackages(["scripts/rea.mjs", "--help"]),
    ).resolves.toEqual(new Set());
  });

  it.each([
    ["inspect-snes-cartridge", "snes-cartridge"],
    ["disassemble-snes-code", "snes-disassembly"],
    ["discover-snes-code", "snes-discovery"],
  ])(
    "loads only the selected SFC pipeline for %s",
    async (command, service) => {
      const workspace = await createTestTempDirectory("rea-startup-snes-");
      const path = join(workspace, "source.smc");
      await writeFile(path, snesCartridgeFixture("code-headered"));
      await expect(
        resolvedPackages([
          "scripts/rea.mjs",
          command,
          JSON.stringify({ path }),
          "--json",
        ]),
      ).resolves.toEqual(
        new Set(
          // Disassembly and discovery share cartridge source admission.
          service === "snes-cartridge"
            ? [service]
            : ["snes-cartridge", service],
        ),
      );
    },
  );

  captureTest(
    "loads process execution only for the selected process command",
    async () => {
      const workspace = await createTestTempDirectory("rea-startup-process-");
      const path = join(workspace, "scenario.json");
      await writeFile(
        path,
        JSON.stringify({
          executable: process.execPath,
          arguments: ["-e", "process.stdout.write('startup-capture')"],
        }),
      );
      await expect(
        resolvedPackages([
          "scripts/rea.mjs",
          "capture-process",
          path,
          "--json",
        ]),
      ).resolves.toEqual(new Set(["process-cli", "terminal-renderer"]));
    },
  );

  it("loads only managed comparison for the selected managed command", async () => {
    const workspace = await createTestTempDirectory("rea-startup-managed-");
    const path = join(workspace, "fixture.dll");
    await writeFile(path, buildManagedPeFixture());
    await expect(
      resolvedPackages([
        "scripts/rea.mjs",
        "compare-managed-members",
        path,
        path,
        "--json",
      ]),
    ).resolves.toEqual(new Set(["managed-comparison"]));
  });

  it("does not load native provider composition for JavaScript application analysis", async () => {
    const source = await createTestTempDirectory("rea-cli-js-startup-");
    await mkdir(join(source, "src"));
    await writeFile(
      join(source, "package.json"),
      JSON.stringify({
        name: "startup-fixture",
        version: "1.0.0",
        main: "src/index.js",
      }),
    );
    await writeFile(
      join(source, "src/index.js"),
      "export const answer = 42;\n",
    );

    await expect(
      resolvedPackages([
        "scripts/rea.mjs",
        "analyze-javascript-application",
        source,
        "--json",
      ]),
    ).resolves.toEqual(new Set(["javascript-application"]));
  });

  it("loads native provider composition when a provider operation is called", async () => {
    const resolved = await resolvedPackages(
      evaluate(
        'const { createDirectAnalysis } = await import("./dist/composition/directAnalysis.js"); await createDirectAnalysis({}).runSessionStatus();',
      ),
    );
    expect(resolved).toContain("binary-composition");
    expect(resolved).not.toContain("direct-analysis");
    expect(resolved).toContain("direct-analysis-status");
    expect(resolved).toContain("server-identity");
    expect(resolved).toContain("catalog-identity");
    expect(resolved).toContain("tool-contracts");
  });
});

describe("MCP startup imports", () => {
  it("does not load command-specific dependencies to initialize and list tools", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [`--import=${RESOLUTION_HOOK}`, "scripts/rea.mjs", "mcp"],
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? "" },
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const client = new Client({ name: "rea-startup-imports", version: "1" });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain(
        "capture_browser_scenario",
      );
    } finally {
      await client.close();
    }
    const resolved = resolvedMarkers(stderr);
    expect(resolved).not.toContain("playwright-core");
    expect(resolved).not.toContain("isomorphic-git");
  });
});
