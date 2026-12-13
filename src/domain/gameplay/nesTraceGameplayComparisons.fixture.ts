import { createHash } from "node:crypto";
import { expect } from "vitest";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";
import {
  gameplayValueNodeInputs,
  gameplayValueProvenanceSchema,
  type GameplayValueByte,
} from "./gameplayValueProvenance.js";

export async function scenario(
  program: readonly number[],
  extra: Record<string, unknown> = {},
) {
  const rom = nesPpuFixture([...program, 2]),
    path = "/synthetic/nes-comparison-value.nes";
  const derived = await deriveNesFixtureTrace(
    rom.bytes,
    rom.bytes.subarray(rom.prgOffset, rom.chrOffset),
    {
      path,
      initial: { mapper: 0 },
      cpu: { sp: 255, c: false, d: false },
      max_instructions: 128,
      initial_ram: [
        { address: 0, value: 2 },
        { address: 1, value: 4 },
      ],
      ...extra,
    },
  );
  const raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: rom.bytes.length,
        sha256: createHash("sha256").update(rom.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Authored native CPU source; no gameplay observation or verified meaning.",
      ],
    }),
    snapshot = JSON.stringify(raw),
    source = adaptNesTraceGameplaySource(raw);
  const values =
    source.value_provenance === undefined
      ? undefined
      : gameplayValueProvenanceSchema.parse(source.value_provenance);
  expect(JSON.stringify(raw)).toBe(snapshot);
  for (const comparison of values?.comparisons ?? []) {
    for (const ref of comparison.source_refs) resolve(raw, ref);
    for (const fact of Object.values(comparison.flags_after))
      expect(resolve(raw, fact.source_ref)).toBe(fact.value);
    for (const operand of [...comparison.left, ...comparison.right])
      expect(values!.nodes.some((node) => node.id === operand.node_id)).toBe(
        true,
      );
  }
  for (const root of values?.conditions ?? [])
    for (const ref of root.source_refs) resolve(raw, ref);
  return { raw, source, values, ...derived, entry: rom.entry };
}
type Sample = Awaited<ReturnType<typeof scenario>>;
function resolve(raw: unknown, ref: string): unknown {
  let value = raw;
  for (const token of ref.slice(1).split("/")) {
    if (value === null || typeof value !== "object")
      throw new Error(`Missing original comparison proof ${ref}`);
    value = Reflect.get(
      value,
      token.replaceAll("~1", "/").replaceAll("~0", "~"),
    );
  }
  expect(value, ref).not.toBeUndefined();
  return value;
}
export function comparison(sample: Sample) {
  expect(sample.values?.comparisons).toHaveLength(1);
  return sample.values!.comparisons![0]!;
}
export function branch(sample: Sample, mnemonic?: string) {
  const transfer = sample.source.transfers.find(
    (item) =>
      item.condition !== null &&
      (mnemonic === undefined ||
        sample.source.nodes.find((node) => node.point.id === item.from)?.point
          .mnemonic === mnemonic),
  );
  if (transfer?.condition == null)
    throw new Error("Missing original conditional transfer");
  return transfer;
}
export function ancestry(sample: Sample, source: GameplayValueByte) {
  const pending = [source],
    seen = new Set<string>(),
    nodes = [];
  while (pending.length > 0) {
    const next = pending.pop()!,
      node = sample.values!.nodes.find((node) => node.id === next.node_id)!;
    expect(node).toBeDefined();
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    nodes.push(node);
    for (const input of gameplayValueNodeInputs(node)) pending.push(input);
  }
  return nodes;
}
