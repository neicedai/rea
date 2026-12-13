import { createApplicationMcpHarness } from "../../fixtures/applicationMcpHarness.js";
import { ok as resultOk } from "../../../src/domain/result.js";

import { describe, expect, it } from "vitest";

import { createTestBinarySession } from "../../fixtures/binarySession.js";
import { createEvidenceBundle } from "../../../src/domain/evidenceBundle.js";

import { observed } from "../../fixtures/analysisExecution.js";

describe("reconstruction obligation ledger MCP parity", () => {
  it("returns the complete Evidence-backed ledger inline", async () => {
    const session = createTestBinarySession(() => ({
      execute: () => Promise.resolve(observed(null)),
      close: () => Promise.resolve(resultOk(null)),
    }));
    const { client, close: closeMcp } = await createApplicationMcpHarness({
      session,
      identity: { name: "obligation-ledger-test", version: "1" },
    });

    try {
      const result = await client.callTool({
        name: "build_reconstruction_obligation_ledger",
        arguments: {
          evidence_bundle: createEvidenceBundle([]),
          reviewed_obligations: [],
          manifest: {
            bindings: [],
            contradictions: [],
          },
        },
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        evidence_id: expect.stringMatching(/^ev_[a-f0-9]{64}$/u),
        normalized_result: {
          schema: "ReconstructionObligationLedger",
          status: "unknown",
          summary: { total: 0 },
        },
      });
      expect(result.structuredContent).toHaveProperty(
        "normalized_result.schema",
        "ReconstructionObligationLedger",
      );
    } finally {
      await closeMcp();
    }
  });
});
