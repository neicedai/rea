import { expect, it } from "vitest";
import { AnalysisResourceConstraintError } from "../analysisErrorCore.js";
import {
  gameplayReferences,
  type GameplayAllocation,
} from "./gameplayAllocation.js";
import {
  nesBitProof,
  nesBitReferences,
  nesBitReferenceValues,
  type NesGameplayBitProof,
} from "./nesTraceGameplayBitValue.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";
import { nesGameplaySerialInputFixture } from "./nesGameplaySerialInput.fixture.js";
import { nesGameplayInputPairFixture } from "./nesGameplayInputPair.fixture.js";
import { snesGameplayFixture } from "./snesGameplay.fixture.js";
import { snesGameplayRegisterInputFixture } from "./snesGameplayRegisterInput.fixture.js";
import { snesGameplayInputPairFixture } from "./snesGameplayInputPair.fixture.js";
import {
  snesGameplayInputReferenceValues,
  type SnesGameplayInputProof,
} from "./snesGameplayInputValue.js";

function resourceError() {
  return new AnalysisResourceConstraintError(
    "project_cartridge_gameplay",
    "memory",
    "Synthetic allocation admission rejected before source proof growth.",
    null,
  );
}
function recording() {
  const calls: { bytes: number; phase: string }[] = [];
  const allocation: GameplayAllocation = {
    reserve(bytes, phase) {
      if (!Number.isSafeInteger(bytes) || bytes < 0)
        throw new Error(`Invalid allocation estimate: ${bytes}/${phase}`);
      calls.push({ bytes, phase });
    },
  };
  return { calls, allocation };
}
function rejectAt(
  phase: string,
  run: (allocation: GameplayAllocation) => unknown,
) {
  const error = resourceError();
  let matched = false;
  expect(() =>
    run({
      reserve(_bytes, current) {
        if (current === phase) {
          matched = true;
          throw error;
        }
      },
    }),
  ).toThrow(error);
  expect(matched, phase).toBe(true);
}

it("admits reference containers before consuming iterables and each unique reference before retaining it", () => {
  let consumed = 0;
  function* source() {
    consumed++;
    yield "alpha";
    consumed++;
    yield "alpha";
    consumed++;
    yield "beta";
  }
  const error = resourceError();
  expect(() =>
    gameplayReferences(
      {
        reserve: () => {
          throw error;
        },
      },
      "refs",
      source(),
    ),
  ).toThrow(error);
  expect(consumed).toBe(0);
  const { calls, allocation } = recording();
  expect(
    gameplayReferences(allocation, "refs", source(), ["beta", "gamma"]),
  ).toEqual(["alpha", "beta", "gamma"]);
  expect(consumed).toBe(3);
  expect(calls).toEqual([
    { bytes: 256, phase: "refs" },
    { bytes: 128 + 2 * 5, phase: "refs" },
    { bytes: 128 + 2 * 4, phase: "refs" },
    { bytes: 128 + 2 * 5, phase: "refs" },
  ]);
});

it("keeps the original proof DAG traversal and guards pending/visited growth before reading that proof", () => {
  const shared = nesBitProof(["shared", "duplicate"]),
    left = nesBitProof(["left", "duplicate"], shared),
    right = nesBitProof(["right"], shared),
    top = nesBitProof(["top"], left, right),
    tail = nesBitProof(["tail"], shared);
  const expected = ["tail", "shared", "duplicate", "top", "right", "left"];
  expect(nesBitReferences(undefined, undefined, top, tail)).toEqual(expected);
  const { calls, allocation } = recording();
  expect(nesBitReferences(allocation, undefined, top, tail)).toEqual(expected);
  expect(
    calls.filter((call) => call.phase === "nes-proof-visited"),
  ).toHaveLength(5);
  let touched = 0;
  const guarded: NesGameplayBitProof = {
    parents: [],
    get refs() {
      touched++;
      return ["never visited"];
    },
  };
  for (const phase of [
    "nes-proof-worklist",
    "nes-proof-pending",
    "nes-proof-visited",
  ])
    rejectAt(phase, (guard) => [...nesBitReferenceValues(guard, guarded)]);
  expect(touched).toBe(0);
});

it("preserves the complete serial and Boolean trace source while rejecting expanded proofs through one allocation owner", async () => {
  const fixtures = [
    await nesGameplaySerialInputFixture("packed"),
    await nesGameplayInputPairFixture("press", { earlier: 0, later: 1 }),
  ];
  const phases = new Set<string>();
  for (const fixture of fixtures) {
    const before = JSON.stringify(fixture.raw),
      { calls, allocation } = recording(),
      actual = adaptNesTraceGameplaySource(fixture.raw, allocation);
    expect(actual).toEqual(fixture.source);
    for (const call of calls) phases.add(call.phase);
    for (const phase of [
      "nes-source-graph",
      "nes-proof-references",
      "nes-subject-references",
    ])
      rejectAt(phase, (guard) =>
        adaptNesTraceGameplaySource(fixture.raw, guard),
      );
    expect(JSON.stringify(fixture.raw)).toBe(before);
  }
  for (const phase of [
    "nes-branch-proof",
    "nes-input-bit-proof",
    "nes-input-pair-proof",
    "nes-input-copy-link",
  ])
    expect(phases.has(phase), phase).toBe(true);
  rejectAt("nes-branch-proof", (guard) =>
    adaptNesTraceGameplaySource(fixtures[0]!.raw, guard),
  );
  rejectAt("nes-input-pair-proof", (guard) =>
    adaptNesTraceGameplaySource(fixtures[1]!.raw, guard),
  );
});

it("keeps physical SFC copy/read/register proofs and their full reference order under allocation admission", async () => {
  const flowFixture = await snesGameplayFixture("flow-button"),
    flow = {
      raw: flowFixture.report,
      source: adaptSnesGameplaySource(flowFixture.report),
    },
    word = await snesGameplayRegisterInputFixture("tsb-word-xba"),
    pair = await snesGameplayInputPairFixture(),
    phases = new Set<string>();
  for (const fixture of [flow, word, pair]) {
    const before = JSON.stringify(fixture.raw),
      { calls, allocation } = recording(),
      actual = adaptSnesGameplaySource(fixture.raw, allocation);
    expect(actual).toEqual(fixture.source);
    for (const call of calls) phases.add(call.phase);
    expect(JSON.stringify(fixture.raw)).toBe(before);
  }
  for (const phase of [
    "snes-input-proof-node",
    "snes-input-resolver-frame",
    "snes-local-memory-read",
    "snes-input-pair-proof",
    "snes-input-store-proof",
    "snes-state-change-proof",
    "snes-unique-subject-entry",
  ])
    expect(phases.has(phase), phase).toBe(true);
  for (const phase of [
    "snes-input-proof-node",
    "snes-input-resolver-frame",
    "snes-local-memory-read",
    "snes-input-store-proof",
    "snes-state-change-proof",
  ])
    rejectAt(phase, (guard) => adaptSnesGameplaySource(flow.raw, guard));
  rejectAt("snes-input-read-proof", (guard) =>
    adaptSnesGameplaySource(word.raw, guard),
  );
  rejectAt("snes-input-pair-proof", (guard) =>
    adaptSnesGameplaySource(pair.raw, guard),
  );
});

it("admits SFC proof traversal before visiting or scheduling retained proof nodes", () => {
  let touched = 0;
  const guarded: SnesGameplayInputProof = {
    parents: [],
    get refs() {
      touched++;
      return ["retained-proof"];
    },
  };
  for (const phase of ["snes-input-proof-worklist", "snes-input-proof-visited"])
    rejectAt(phase, (guard) => [
      ...snesGameplayInputReferenceValues(guard, guarded),
    ]);
  const parent = { refs: ["root"], parents: [guarded] };
  rejectAt("snes-input-proof-pending", (guard) => [
    ...snesGameplayInputReferenceValues(guard, parent),
  ]);
  expect(touched).toBe(0);
});
