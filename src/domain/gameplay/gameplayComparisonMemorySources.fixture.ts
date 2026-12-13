import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import type { CartridgeGameplayReport } from "./cartridgeGameplay.js";

/** Literal native source programs; no mocked CPU, mapper or memory-flow provider. */
export async function gameplayComparisonMemoryFixture(
  program: readonly number[],
  options: {
    platform?: "nes" | "snes";
    word?: boolean;
    bytes?: Uint8Array;
  } = {},
) {
  const sample =
      options.platform === "nes"
        ? await nesStateChangeFixture(program, "trace")
        : await snesStateChangeFixture(program, {
            m: !options.word,
            ...(options.bytes === undefined ? {} : { bytes: options.bytes }),
          }),
    rawSnapshot = JSON.stringify(sample.raw),
    report = projectCartridgeGameplay(sample.source, `ev_${"a".repeat(64)}`);
  return { ...sample, rawSnapshot, report };
}

export function gameplayComparisonMemoryPoint(
  report: CartridgeGameplayReport,
  mnemonic: string,
  occurrence = 0,
) {
  const point = report.points.filter((point) => point.mnemonic === mnemonic)[
    occurrence
  ];
  if (point === undefined) throw new Error(`Missing native ${mnemonic} point`);
  return point;
}

export function resolveComparisonMemorySource(raw: unknown, ref: string) {
  let value = raw;
  for (const token of ref.slice(1).split("/")) {
    const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
    if (
      value === null ||
      typeof value !== "object" ||
      !Object.hasOwn(value, key)
    )
      throw new Error(`Missing original comparison source ${ref}`);
    value = Reflect.get(value, key);
  }
  return value;
}
