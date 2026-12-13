import { beforeAll, expect, it, vi } from "vitest";
import * as behaviorsModule from "./gameplayStateBehaviors.js";
import { gameplayStateBehaviorsFixture } from "./gameplayStateBehaviors.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import { gameplayStateUpdateRelationLines } from "./gameplayStateUpdateRelationNarrative.js";
import type { GameplayStateUpdateRelation } from "./gameplayStateUpdateRelations.js";
import type { Labels } from "./gameplayDraftLabels.js";
import type { GameplayGameInput } from "./gameplayExplanation.js";

let sample: Awaited<ReturnType<typeof gameplayStateBehaviorsFixture>>;
let relation: GameplayStateUpdateRelation;
let labels: Labels;
let raw: string;
let source: string;
beforeAll(async () => {
  sample = await gameplayStateBehaviorsFixture("nes-unknown-adc");
  raw = JSON.stringify(sample.raw);
  source = JSON.stringify(sample.source);
  const id = `ev_${"a".repeat(64)}`,
    plain = projectCartridgeGameplay(sample.source, id),
    effect = plain.state_changes.find(
      (item) => item.point.address === sample.addresses.store,
    ),
    write = effect?.writes[0];
  if (
    write === undefined ||
    write.address === null ||
    write.space !== "nes-ram"
  )
    throw new Error("Missing native target write");
  const game: GameplayGameInput = {
    id: "state-update-label",
    title: "Caller update hypothesis",
    objective: null,
    entry_point_ids: plain.entry_points.flatMap((entry) =>
      entry.point_id === null ? [] : [entry.point_id],
    ),
    controls: [],
    variables: [
      {
        id: "target",
        space: write.space,
        address: write.address,
        at_point_ids: [write.point_id],
        label: "Caller target value",
        description: "Meaning remains unverified",
      },
    ],
    outcomes: [],
  };
  const spy = vi.spyOn(behaviorsModule, "projectGameplayStateBehaviors");
  try {
    projectCartridgeGameplay(sample.source, id, [game]);
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return") throw new Error("Missing actual behaviors");
    const event = result.value.events.find(
      (item) => item.effect.point.address === sample.addresses.store,
    );
    const selected = event?.relations.find((item) => item.width_bits === 8);
    if (selected === undefined)
      throw new Error("Missing native update relation");
    relation = selected;
    labels = result.value.context.labels;
  } finally {
    spy.mockRestore();
  }
});

function unchanged() {
  expect(JSON.stringify(sample.raw)).toBe(raw);
  expect(JSON.stringify(sample.source)).toBe(source);
}

it("uses the selected allocation for a real caller-labelled historical update", () => {
  const previous = labels.allocation,
    phases: string[] = [],
    superseded = {
      reserve: () => {
        throw new Error("Superseded allocation");
      },
    };
  labels.allocation = superseded;
  try {
    const lines = gameplayStateUpdateRelationLines([relation], {
      labels,
      allocation: {
        reserve: (_bytes, phase) => {
          phases.push(phase);
        },
      },
    });
    expect(lines[0]).toBe("本次目标前值更新关系");
    expect(lines.at(-1)).toBe("本次目标前值更新关系结束。");
    expect(lines.some((line) => line.includes("Caller target value"))).toBe(
      true,
    );
    expect(phases).toContain("state-update-relation-label-key");
    expect(labels.allocation).toBe(superseded);
  } finally {
    labels.allocation = previous;
  }
  unchanged();
});

it("admits the original write-point label key before formatting", () => {
  const write = relation.outputs[0]?.write;
  if (write === undefined) throw new Error("Missing original write");
  const previous = write.point_id,
    long = "point".repeat(2048),
    refused = new Error("Update label capacity refused");
  write.point_id = long;
  let admitted = 0;
  try {
    expect(() =>
      gameplayStateUpdateRelationLines([relation], {
        labels,
        allocation: {
          reserve: (bytes, phase) => {
            if (phase === "state-update-relation-label-key") {
              admitted = bytes;
              throw refused;
            }
          },
        },
      }),
    ).toThrow(refused);
    expect(admitted).toBeGreaterThanOrEqual(long.length * 4);
  } finally {
    write.point_id = previous;
  }
  unchanged();
});
