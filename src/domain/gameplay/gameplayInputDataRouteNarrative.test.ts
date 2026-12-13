import { beforeAll, expect, it, vi } from "vitest";
import * as routesModule from "./gameplayInputDataRoutes.js";
import { gameplayInputDataRouteLines } from "./gameplayInputDataRouteNarrative.js";
import {
  gameplayInputDataRouteFixture,
  gameplayInputDataRouteGame,
} from "./gameplayInputDataRoutes.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayInputDataRoute } from "./gameplayInputDataRoutes.js";

let route: GameplayInputDataRoute;
let sample: Awaited<ReturnType<typeof gameplayInputDataRouteFixture>>;
beforeAll(async () => {
  sample = await gameplayInputDataRouteFixture("fc-direct-copy");
  const id = `ev_${"a".repeat(64)}`,
    plain = projectCartridgeGameplay(sample.source, id),
    game = gameplayInputDataRouteGame(plain, sample.literal),
    write = plain.state_changes.find((item) => item.operation === "store")
      ?.writes[0];
  if (
    write === undefined ||
    write.address === null ||
    (write.space !== "nes-ram" && write.space !== "snes-wram")
  )
    throw new Error("Missing original variable-label target");
  game.variables.push({
    id: "historical-byte",
    space: write.space,
    address: write.address,
    at_point_ids: [write.point_id],
    label: "Caller historical byte",
    description: "Meaning remains unverified",
  });
  const spy = vi.spyOn(routesModule, "projectGameplayInputDataRoutes");
  try {
    projectCartridgeGameplay(sample.source, id, [game]);
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return")
      throw new Error("Missing actual data projection");
    const selected = result.value.find(
      (item) =>
        item.target.kind === "condition" &&
        item.task_links.some(
          (link) => link.task.target.type === "control-meaning",
        ),
    );
    if (selected === undefined)
      throw new Error("Missing real control-to-condition data route");
    route = selected;
  } finally {
    spy.mockRestore();
  }
});

function unchanged() {
  expect(JSON.stringify(sample.raw)).toBe(sample.rawSnapshot);
  expect(JSON.stringify(sample.source)).toBe(sample.sourceSnapshot);
}

it("uses the explicitly selected allocation for text and label formatting without changing original labels", () => {
  const labels = route.context.labels,
    previous = labels.allocation,
    phases: string[] = [],
    wrong = new Error("A superseded label policy was used"),
    superseded = {
      reserve: () => {
        throw wrong;
      },
    };
  labels.allocation = superseded;
  try {
    const lines = gameplayInputDataRouteLines([route], {
      labels,
      allocation: {
        reserve: (_bytes, phase) => {
          phases.push(phase);
        },
      },
    });
    expect(lines[0]).toBe("输入数据关联路线");
    expect(lines.at(-1)).toBe("输入数据关联路线结束。");
    expect(phases).toContain("input-data-route-variable-key");
    expect(lines.some((line) => line.includes("Caller historical byte"))).toBe(
      true,
    );
    expect(labels.allocation).toBe(superseded);
  } finally {
    labels.allocation = previous;
  }
  unchanged();
});

it("admits long write-point lookup keys before formatting the historical cell label", () => {
  const write = route.writes[0]?.output.write,
    failure = new Error("Write key capacity refused"),
    long = "point".repeat(2048);
  if (write === undefined) throw new Error("Missing original historical write");
  const point = write.point_id;
  write.point_id = long;
  let admitted = 0;
  try {
    expect(() =>
      gameplayInputDataRouteLines([route], {
        labels: route.context.labels,
        allocation: {
          reserve: (bytes, phase) => {
            if (phase === "input-data-route-variable-key") {
              admitted = bytes;
              throw failure;
            }
          },
        },
      }),
    ).toThrow(failure);
    expect(admitted).toBeGreaterThanOrEqual(long.length * 4);
  } finally {
    write.point_id = point;
  }
  unchanged();
});
