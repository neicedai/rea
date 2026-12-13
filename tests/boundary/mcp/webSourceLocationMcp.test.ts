import { createApplicationMcpHarness } from "../../fixtures/applicationMcpHarness.js";
import { traceSourceMap } from "../../../src/javascript/sourceMaps/TraceSourceMap.js";
import { webSourceLocationArgs as args } from "../../fixtures/webSourceLocation.js";

import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { WebSourceLocationService } from "../../../src/application/WebSourceLocationService.js";
import { toolContract } from "../../../src/contracts/toolContracts.js";
import { parseEvidence } from "../../../src/domain/evidence.js";
import { ok } from "../../../src/domain/result.js";

import { createTestBinarySession } from "../../fixtures/binarySession.js";
import { webSourceLocationFixture } from "../../fixtures/webSourceLocation.js";

it("publishes valid SDK schemas and records the named module trace without a binary target", async () => {
  const service = new WebSourceLocationService(
    {
      load: () => Promise.resolve(ok(webSourceLocationFixture())),
    },
    {
      trace: (input) =>
        Promise.resolve(
          ok(traceSourceMap(input.text, input.url, input.position)),
        ),
    },
  );
  const session = createTestBinarySession(() => {
    throw new Error("binary provider must not start");
  });
  const { client } = await createApplicationMcpHarness({
    session,
    identity: { name: "module-contract", version: "1" },
    serverOptions: { webSourceLocation: service },
  });

  const advertised = (await client.listTools()).tools.find(
    (tool) => tool.name === "trace_web_source_location",
  );
  if (advertised?.outputSchema === undefined)
    throw new Error("module trace must advertise both schemas");
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  const inputSchema: Record<string, unknown> = advertised.inputSchema;
  const outputSchema: Record<string, unknown> = advertised.outputSchema;
  expect(ajv.validate(inputSchema, args)).toBe(true);
  const response = await client.callTool({
    name: "trace_web_source_location",
    arguments: args,
  });
  expect(response.isError).not.toBe(true);
  expect(
    ajv.validate(outputSchema, response.structuredContent),
    JSON.stringify(ajv.errors),
  ).toBe(true);
  const parsed = toolContract("trace_web_source_location").outputSchema.parse(
    response.structuredContent,
  );
  const evidence = parseEvidence(parsed);
  const data = webSourceLocationFixture();
  expect(evidence).toMatchObject({
    normalized_result: {
      source: { sha256: data.sourceFile.sha256 },
      source_map: {
        association: "caller-selected",
        sha256: data.sourceMap.file.sha256,
      },
      matches: [{ state: "mapped", content: { text: "original" } }],
      execution: "unknown",
      source_authenticity: "unknown",
    },
    raw_result: { source_map_text: data.sourceMap.text },
  });
  expect(session.evidenceById(evidence.evidence_id)).toEqual(evidence);
  const invalid = await client.callTool({
    name: "trace_web_source_location",
    arguments: { ...args, manifest_path: "relative.json" },
  });
  expect(invalid.isError).toBe(true);
});
