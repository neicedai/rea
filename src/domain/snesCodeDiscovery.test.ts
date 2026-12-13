import { expect, it } from "vitest";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";
import { ok } from "./result.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";

it("does not fetch admitted pending successors after the examination budget", async () => {
  const reads: number[] = [];
  const graph = await discoverSnesCode(
    (address) => {
      reads.push(address);
      if (address === 0x8000) return ok({ file_offset: 512, value: 0xd0 });
      if (address === 0x8001) return ok({ file_offset: 513, value: 4 });
      throw new Error("Read an unexamined branch successor");
    },
    [
      {
        address: 0x8000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
      },
    ],
    { maxWorkItems: 1 },
  );
  expect(reads).toEqual([0x8000, 0x8001]);
  expect(graph.termination).toBe("work-limit");
  expect(graph.states.slice(1)).toEqual([
    {
      index: 1,
      address: 0x8006,
      context: { e: false, m: true, x: true, c: null },
      status: "pending",
      facts: {
        ...initialSnesFlowFacts(),
        condition_flags: { negative: null, zero: false, overflow: null },
      },
    },
    {
      index: 2,
      address: 0x8002,
      context: { e: false, m: true, x: true, c: null },
      status: "pending",
      facts: {
        ...initialSnesFlowFacts(),
        condition_flags: { negative: null, zero: true, overflow: null },
      },
    },
  ]);
  expect(snesCodeDiscoverySchema.parse(graph)).toEqual(graph);
  const dangling = structuredClone(graph);
  dangling.edges[0]!.to_state = 100;
  expect(snesCodeDiscoverySchema.safeParse(dangling).success).toBe(false);
  const miscounted = structuredClone(graph);
  miscounted.coverage.examined_states = 2;
  expect(snesCodeDiscoverySchema.safeParse(miscounted).success).toBe(false);
  const falselyComplete = structuredClone(graph);
  falselyComplete.termination = "queue-exhausted";
  expect(snesCodeDiscoverySchema.safeParse(falselyComplete).success).toBe(
    false,
  );
});
