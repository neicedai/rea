import { beforeAll, expect, it } from "vitest";
import { gameplayEffectControlConsumerFixture } from "./gameplayEffectControlConsumers.fixture.js";
import { gameplayDraftEffectControls } from "./gameplayDraftEffectControls.js";
import { indexGameplayPlayGuideFacts } from "./gameplayPlayGuideFacts.js";
import { gameplayPlayGuideInputs } from "./gameplayPlayGuideInputs.js";
import { labelIndex } from "./gameplayDraftLabels.js";
import {
  indexGameplayStoredGateOwners,
  type GameplayStoredGateView,
} from "./gameplayStoredGateOwners.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";

let views: GameplayStoredGateView[];
beforeAll(async () => {
  const sample = await gameplayEffectControlConsumerFixture(),
    scope = new Set(sample.source.nodes.map((node) => node.point.id)),
    labels = labelIndex(undefined, new Map()),
    base = {
      clues: sample.clues,
      scope,
      labels,
      game: undefined,
      statements: [],
      owners: [],
    },
    index = indexGameplayPlayGuideFacts(base),
    original = gameplayDraftEffectControls({
      clues: sample.clues,
      summaries: [],
      scope,
      labels,
      game: undefined,
      accesses: index.accesses,
      outcome_supports: new Map(),
    });
  views = original.summaries.map((owner, position) => {
    const query = {
      owner,
      scope,
      labels,
      index,
      control_target_frontiers: sample.clues.control_target_frontiers,
    };
    return {
      query,
      position,
      controls: gameplayPlayGuideInputs(query).scoped_controls,
    };
  });
});

it("retains independently certified plain gate views without promoting them to physical effect members", () => {
  expect(views.length).toBeGreaterThan(0);
  const index = indexGameplayStoredGateOwners(views);
  expect(index.size).toBeGreaterThan(0);
  for (const view of views) expect(view.query.owner.state_changes).toEqual([]);
  for (const [effect, gates] of index)
    for (const gate of gates) {
      expect(gate.control.effect).toBe(effect);
      for (const source of gate.views) {
        expect(views[source.position]!.query.owner).toBe(source.owner);
        expect(source.owner.effect_controls).toContain(gate.control.packet);
        expect(source.owner.state_changes).toEqual([]);
      }
      expect(Object.keys(gate).sort()).toEqual(["control", "views"]);
    }
});

it("groups only the original packet identity while preserving distinct original owner positions", () => {
  const original = views.find((view) => view.controls.length > 0)!,
    control = original.controls[0]!,
    first = { ...original, position: 3, controls: [control] },
    duplicate = { ...first, position: 7 },
    anotherOwner = {
      ...first,
      position: 9,
      query: { ...first.query, owner: { ...first.query.owner } },
    },
    clonedPacket = { ...control.packet },
    independent = {
      ...first,
      position: 11,
      query: {
        ...first.query,
        owner: { ...first.query.owner, effect_controls: [clonedPacket] },
      },
      controls: [{ ...control, packet: clonedPacket }],
    },
    index = indexGameplayStoredGateOwners([
      first,
      first,
      duplicate,
      anotherOwner,
      independent,
    ]),
    gates = index.get(control.effect)!;
  expect(gates).toHaveLength(2);
  expect(gates[0]!.control.packet).toBe(control.packet);
  expect(gates[0]!.views.map((view) => view.position)).toEqual([3, 7, 9]);
  expect(gates[1]!.control.packet).toBe(clonedPacket);
  expect(gates[1]!.views.map((view) => view.position)).toEqual([11]);
});

it("refuses same-looking effect clones, unowned packets, foreign guards and invalid navigation positions", () => {
  const original = views.find((view) => view.controls.length > 0)!,
    control = original.controls[0]!;
  const cases: GameplayStoredGateView[] = [
    { ...original, controls: [{ ...control, effect: { ...control.effect } }] },
    { ...original, controls: [{ ...control, packet: { ...control.packet } }] },
    {
      ...original,
      controls: [
        {
          ...control,
          guard: { ...control.guard, branch: { ...control.guard.branch } },
        },
      ],
    },
    { ...original, position: -1 },
    { ...original, position: 0.5 },
  ];
  for (const view of cases)
    expect(indexGameplayStoredGateOwners([view]).size).toBe(0);
  for (const point of [control.effect.point.id, control.guard.branch.id]) {
    const scope = new Set(original.query.scope);
    scope.delete(point);
    expect(
      indexGameplayStoredGateOwners([
        {
          ...original,
          controls: [control],
          query: { ...original.query, scope },
        },
      ]).size,
    ).toBe(0);
  }
});

it("charges event, packet, membership and owner-position growth with explicit or labels-only policy", () => {
  const original = views.find((view) => view.controls.length > 0)!,
    refused = new Error("gate index allocation refused"),
    before = structuredClone(original.query.owner);
  for (const phase of [
    "draft-stored-gate-index",
    "draft-stored-gate-membership",
    "draft-stored-gate-certificate",
    "draft-stored-gate-owner-positions",
    "draft-stored-gate-view",
    "draft-stored-gate-certificates",
  ]) {
    const allocation: GameplayAllocation = {
      reserve(_bytes, current) {
        if (current === phase) throw refused;
      },
    };
    expect(() => indexGameplayStoredGateOwners([original], allocation)).toThrow(
      refused,
    );
    expect(() =>
      indexGameplayStoredGateOwners([
        {
          ...original,
          query: {
            ...original.query,
            allocation: undefined,
            labels: { ...original.query.labels, allocation },
          },
        },
      ]),
    ).toThrow(refused);
  }
  expect(original.query.owner).toEqual(before);
});
