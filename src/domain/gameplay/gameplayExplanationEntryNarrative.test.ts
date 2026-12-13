import { beforeAll, expect, it, vi } from "vitest";
import * as entriesModule from "./gameplayExplanationEntries.js";
import { gameplayExplanationEntryLines } from "./gameplayExplanationEntryNarrative.js";
import {
  gameplayExplanationEntryFixture,
  gameplayExplanationEntryGame,
} from "./gameplayExplanationEntries.fixture.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import type { GameplayExplanationEntry } from "./gameplayExplanationEntries.js";

let sample: Awaited<ReturnType<typeof gameplayExplanationEntryFixture>>;
let entry: GameplayExplanationEntry;
let raw: string;
let source: string;
beforeAll(async () => {
  sample = await gameplayExplanationEntryFixture("fc-direct-copy");
  raw = JSON.stringify(sample.raw);
  source = JSON.stringify(sample.source);
  const id = `ev_${"a".repeat(64)}`,
    plain = projectCartridgeGameplay(sample.source, id),
    game = gameplayExplanationEntryGame(plain, "fc-direct-copy"),
    effect = plain.state_changes.find((item) => item.operation === "store"),
    write = effect?.writes[0];
  if (
    effect === undefined ||
    write === undefined ||
    write.address === null ||
    write.space !== "nes-ram"
  )
    throw new Error("Missing native explanation target");
  game.variables.push({
    id: "historical-target",
    space: write.space,
    address: write.address,
    at_point_ids: [write.point_id],
    label: "Caller explanation target",
    description: "Meaning remains unverified",
  });
  const spy = vi.spyOn(entriesModule, "projectGameplayExplanationEntries");
  try {
    projectCartridgeGameplay(sample.source, id, [game]);
    expect(spy).toHaveBeenCalledTimes(1);
    const result = spy.mock.results[0];
    if (result?.type !== "return") throw new Error("Missing explanation owner");
    const selected = result.value.find(
      (item) => item.event.effect.point.id === effect.point.id,
    );
    if (selected === undefined) throw new Error("Missing original event entry");
    entry = selected;
  } finally {
    spy.mockRestore();
  }
});

function unchanged() {
  expect(JSON.stringify(sample.raw)).toBe(raw);
  expect(JSON.stringify(sample.source)).toBe(source);
}

it("uses the chosen allocation for the original caller-labelled entry and condition operands", () => {
  const labels = entry.context.labels,
    previous = labels.allocation,
    phases: string[] = [],
    superseded = {
      reserve: () => {
        throw new Error("Superseded label policy");
      },
    };
  labels.allocation = superseded;
  try {
    const lines = gameplayExplanationEntryLines([entry], {
      labels,
      allocation: {
        reserve: (_bytes, phase) => {
          phases.push(phase);
        },
      },
    });
    expect(lines[0]).toBe("玩法说明条目");
    expect(lines.at(-1)).toBe("玩法说明条目结束。");
    expect(
      lines.some((line) => line.includes("Caller explanation target")),
    ).toBe(true);
    expect(phases).toContain("explanation-entry-label-key");
    for (const prefix of [
      "关联输入与背景：",
      "本次状态变化：",
      "该值参与的判断：",
      "候选含义与缺口：",
    ])
      expect(lines.filter((line) => line === prefix)).toHaveLength(1);
    expect(labels.allocation).toBe(superseded);
  } finally {
    labels.allocation = previous;
  }
  unchanged();
});

it("admits a long original write-point key before formatting its historical variable label", () => {
  const write = entry.event.writes.find((item) => item.slot === 0)?.write;
  if (write === undefined) throw new Error("Missing original write");
  const previous = write.point_id,
    long = "point".repeat(2048),
    refused = new Error("Explanation label capacity refused");
  let admitted = 0;
  write.point_id = long;
  try {
    expect(() =>
      gameplayExplanationEntryLines([entry], {
        labels: entry.context.labels,
        allocation: {
          reserve: (bytes, phase) => {
            if (phase === "explanation-entry-label-key") {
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
