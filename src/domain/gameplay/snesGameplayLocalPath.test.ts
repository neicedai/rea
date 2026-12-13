import { expect, it } from "vitest";
import { SnesGameplayLocalPath } from "./snesGameplayLocalPath.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";

it("isolates an unanchored fallthrough cycle before every query regardless of query order", async () => {
  const { report } = await snesGameplayFixture("flow-button");
  if (report.discovery.status !== "derived")
    throw new Error(report.discovery.reason);
  const graph = report.discovery,
    states = graph.states.filter((state) => state.status === "decoded"),
    first = states[0]!,
    second = states[1]!,
    edge = graph.edges.find(
      (item) => item.kind === "fallthrough" && item.admission === "followed",
    )!;
  const cycle = {
    ...graph,
    roots: [],
    edges: [
      { ...edge, index: 0, from_state: first.index, to_state: second.index },
      { ...edge, index: 1, from_state: second.index, to_state: first.index },
    ],
  };
  const beforeChains = new SnesGameplayLocalPath(cycle),
    afterChains = new SnesGameplayLocalPath(cycle);
  const firstPrevious = beforeChains.previous(first.index);
  const chains = [...afterChains.chains()];
  expect(firstPrevious).toBeUndefined();
  expect(afterChains.previous(first.index)).toBeUndefined();
  expect(beforeChains.previous(second.index)).toBeUndefined();
  expect(afterChains.previous(second.index)).toBeUndefined();
  expect(beforeChains.compare(first.index, second.index)).toBeNull();
  expect(afterChains.compare(first.index, second.index)).toBeNull();
  expect([...beforeChains.chains()]).toEqual(chains);
  for (const index of [first.index, second.index])
    expect(
      chains.find((chain) => chain.some((state) => state.index === index)),
    ).toHaveLength(1);
});
