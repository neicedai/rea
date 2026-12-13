import { expect } from "vitest";
import { connectTestMcp } from "../support/cliMcpDelivery.js";
import {
  assertValidAdvertisedSchema,
  compileAdvertisedSchema,
} from "../support/advertisedSchemas.js";

/** Start the built production server without configuring deep binary providers. */
export async function connectLocalToolsMcp() {
  const client = await connectTestMcp("local-tools-e2e", {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOPPER_LAUNCHER_PATH: "/rea-unconfigured-deep-provider/hopper",
  });
  const tools = (await client.listTools()).tools;
  for (const tool of tools)
    for (const [kind, schema] of [
      ["inputSchema", tool.inputSchema],
      ["outputSchema", tool.outputSchema],
    ] as const) {
      if (schema === undefined) continue;
      assertValidAdvertisedSchema(schema, `${tool.name}.${kind}`);
    }
  const definitions = new Map(tools.map((tool) => [tool.name, tool]));
  const call = async (name: string, arguments_: Record<string, unknown>) => {
    const definition = definitions.get(name);
    // Malformed requests reach the server; compilation still checks their advertised input schema.
    if (definition !== undefined)
      compileAdvertisedSchema(definition.inputSchema, `${name}.input`);
    const response = await client.callTool({ name, arguments: arguments_ });
    if (
      response.structuredContent !== undefined &&
      definition?.outputSchema !== undefined
    ) {
      const validate = compileAdvertisedSchema(
        definition.outputSchema,
        `${name}.output`,
      );
      expect(
        validate(response.structuredContent),
        JSON.stringify(validate.errors),
      ).toBe(true);
    }
    return response;
  };
  return { client, call };
}
