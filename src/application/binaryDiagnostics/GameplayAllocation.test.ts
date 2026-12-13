import { expect, it } from "vitest";
import { constants } from "node:buffer";

import { AnalysisResourceConstraintError } from "../../domain/analysisErrorCore.js";
import { gameplayReferences } from "../../domain/gameplay/gameplayAllocation.js";
import { createGameplayAllocation } from "./GameplayAllocation.js";
import { reserveGameplayJson } from "./GameplayJsonAllocation.js";
import { jsonValueSchema } from "../../domain/jsonValue.js";

it("rejects a native string representation overflow independently of available heap without allocating that string", () => {
  const allocation = createGameplayAllocation(() => ({
    total_available_size: Number.MAX_SAFE_INTEGER,
    heap_size_limit: Number.MAX_SAFE_INTEGER,
  }));
  expect(() =>
    allocation.checkString?.(constants.MAX_STRING_LENGTH, "complete-draft"),
  ).not.toThrow();
  expect(() =>
    allocation.checkString?.(constants.MAX_STRING_LENGTH + 1, "complete-draft"),
  ).toThrow(AnalysisResourceConstraintError);
  try {
    allocation.checkString?.(constants.MAX_STRING_LENGTH + 1, "complete-draft");
  } catch (cause: unknown) {
    expect(cause).toMatchObject({
      resource: "memory",
      reportedLimits: {
        boundary: "cartridge-gameplay-string",
        phase: "complete-draft",
        string_code_units: constants.MAX_STRING_LENGTH + 1,
        max_string_code_units: constants.MAX_STRING_LENGTH,
      },
    });
  }
});

it("rejects reference-container growth before reading a source when runtime headroom cannot admit it", () => {
  let examined = 0;
  function* references() {
    examined++;
    yield "/original/input";
  }
  const allocation = createGameplayAllocation(() => ({
    total_available_size: 0,
    heap_size_limit: 1024,
  }));
  let failure: unknown;
  try {
    gameplayReferences(allocation, "source-reference-union", references());
  } catch (cause: unknown) {
    failure = cause;
  }
  expect(examined).toBe(0);
  expect(failure).toBeInstanceOf(AnalysisResourceConstraintError);
  expect(failure).toMatchObject({
    _tag: "AnalysisResourceConstraintError",
    operation: "analyze_cartridge_gameplay",
    resource: "memory",
    reportedLimits: {
      boundary: "cartridge-gameplay-allocation",
      phase: "source-reference-union",
      available_heap_bytes: 0,
      heap_size_limit_bytes: 1024,
    },
  });
});

it("samples changing live headroom across growth while allowing a larger complete representation when capacity is available", () => {
  let available = 1024 * 1024,
    samples = 0;
  const allocation = createGameplayAllocation(() => {
    samples++;
    return {
      total_available_size: available,
      heap_size_limit: 16 * 1024 * 1024,
    };
  });
  allocation.reserve(1, "first-reference");
  for (let index = 0; index < 64; index++)
    allocation.reserve(1, "small-reference");
  expect(samples).toBe(1);
  available = 0;
  expect(() => allocation.reserve(64 * 1024, "later-references")).toThrow(
    AnalysisResourceConstraintError,
  );
  expect(samples).toBe(2);
  const larger = createGameplayAllocation(() => ({
    total_available_size: 16 * 1024 * 1024,
    heap_size_limit: 32 * 1024 * 1024,
  }));
  expect(() =>
    larger.reserve(8 * 1024 * 1024, "complete-reference-projection"),
  ).not.toThrow();
});

it("preserves ordered unique references without charging repeated identities or consuming later sources after rejection", () => {
  const reservations: number[] = [];
  const unique = gameplayReferences(
    {
      reserve(bytes) {
        reservations.push(bytes);
      },
    },
    "unique-references",
    ["/a", "/b", "/a"],
    ["/b", "/c"],
  );
  expect(unique).toEqual(["/a", "/b", "/c"]);
  const repeated: number[] = [];
  expect(
    gameplayReferences(
      {
        reserve(bytes) {
          repeated.push(bytes);
        },
      },
      "unique-references",
      ["/a", "/b", "/c"],
    ),
  ).toEqual(unique);
  expect(reservations).toEqual(repeated);
  const seen: string[] = [],
    failure = new AnalysisResourceConstraintError(
      "analyze_cartridge_gameplay",
      "memory",
      "The next unique reference does not fit.",
      null,
    );
  function* source() {
    for (const ref of ["/a", "/b", "/c"]) {
      seen.push(ref);
      yield ref;
    }
  }
  let accepted = 0;
  expect(() =>
    gameplayReferences(
      {
        reserve() {
          if (accepted++ === 2) throw failure;
        },
      },
      "limited-union",
      source(),
    ),
  ).toThrow(failure);
  expect(seen).toEqual(["/a", "/b"]);
});

it("leaves pure domain reference collection unchanged and rejects invalid accounting as a programming error", () => {
  expect(
    gameplayReferences(undefined, "pure-domain", ["/a", "/a"], ["/b"]),
  ).toEqual(["/a", "/b"]);
  const allocation = createGameplayAllocation(() => ({
    total_available_size: Number.MAX_SAFE_INTEGER,
    heap_size_limit: Number.MAX_SAFE_INTEGER,
  }));
  for (const bytes of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5])
    expect(() => allocation.reserve(bytes, "invalid-estimate")).toThrow(
      RangeError,
    );
});

it("counts aliased JSON at every serialized occurrence without materializing broad member lists", () => {
  const shared = { refs: ["/retained/source", "/retained/write"] };
  const estimate = (value: unknown, copies = 1) => {
    let bytes = 0;
    reserveGameplayJson(
      value,
      {
        reserve(value) {
          bytes += value;
        },
      },
      "native-json-copy",
      copies,
    );
    return bytes;
  };
  expect(estimate([shared, shared])).toBe(
    estimate([
      { ...shared, refs: [...shared.refs] },
      { ...shared, refs: [...shared.refs] },
    ]),
  );
  expect(estimate([shared, shared])).toBeGreaterThan(estimate([shared]));
  expect(estimate(shared, 2)).toBe(2 * estimate(shared));
  const failed = new AnalysisResourceConstraintError(
    "analyze_cartridge_gameplay",
    "memory",
    "The native copy does not fit.",
    null,
  );
  let read = false;
  const root = {
    get member() {
      read = true;
      return shared;
    },
  };
  expect(() =>
    reserveGameplayJson(
      root,
      {
        reserve() {
          throw failed;
        },
      },
      "native-json-copy",
    ),
  ).toThrow(failed);
  expect(read).toBe(false);
});

it("accounts for canonical string escaping and walks deep input without creating a recursive clone", () => {
  const estimate = (value: unknown) => {
    let bytes = 0;
    reserveGameplayJson(
      value,
      {
        reserve(value) {
          bytes += value;
        },
      },
      "canonical-copy",
    );
    return bytes;
  };
  expect(estimate("\n")).toBeGreaterThan(estimate("a"));
  expect(estimate("\ud800")).toBeGreaterThan(estimate("a"));
  let deep: unknown = null;
  for (let index = 0; index < 2000; index++) deep = [deep];
  expect(() => estimate(deep)).not.toThrow();
});

it("leaves malformed cyclic JSON diagnosis to the existing JSON schema instead of misclassifying it as capacity", () => {
  const cyclic: { member?: unknown } = {};
  cyclic.member = cyclic;
  expect(() =>
    reserveGameplayJson(cyclic, { reserve() {} }, "cyclic-input"),
  ).not.toThrow();
  expect(jsonValueSchema.safeParse(cyclic).success).toBe(false);
});
