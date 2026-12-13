import type { z } from "zod";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import type { discoverSnesCodeInputSchema } from "../../src/domain/snesCodeDiscovery.js";
import { snesGameplayFixtureBytes } from "../../src/domain/gameplay/snesGameplay.fixture.js";

export type SnesGameplayKnownReadKind = "zero" | "word-sign" | "transfer";
export function snesGameplayKnownReadCartridge(
  kind: SnesGameplayKnownReadKind,
) {
  const fixture = snesGameplayFixtureBytes("threshold"),
    root = 0x808000,
    counter = kind === "word-sign" ? 0x901 : 0x900,
    addresses: Record<string, number> = {},
    program: number[] = [];
  const emit = (name: string, ...bytes: number[]) => {
    const address = root + program.length;
    addresses[name] = address;
    program.push(...bytes);
    return address;
  };
  emit("root", 0xd8);
  if (kind === "word-sign") {
    emit("lowSeed", 0xa9, 0);
    emit("lowStore", 0x8d, 0, 9);
  }
  emit("initial", 0xa9, kind === "word-sign" ? 0x7f : 1);
  emit("seed", 0x8d, counter & 255, counter >>> 8);
  emit("input", 0xad, 0x18, 0x42);
  emit("mask", 0x29, 0x80);
  emit("inputStore", 0x8d, 2, 9);
  emit("inputRead", 0xad, 2, 9);
  const guard = emit("guard", 0xf0, 0);
  emit(
    "update",
    kind === "word-sign" ? 0xee : 0xce,
    counter & 255,
    counter >>> 8,
  );
  if (kind === "word-sign") emit("wordMode", 0xc2, 0x10);
  emit("read", kind === "word-sign" ? 0xae : 0xad, 0, 9);
  if (kind === "word-sign") emit("narrowMode", 0xe2, 0x10);
  if (kind === "transfer") emit("transfer", 0xaa);
  emit("laterWrite", 0x9c, counter & 255, counter >>> 8);
  emit("threshold", kind === "word-sign" ? 0x30 : 0xf0, 1);
  emit("fallthrough", 0xdb);
  emit("result", 0xa9, 1);
  emit("candidate", 0x8d, 3, 9);
  const stop = emit("stop", 0xdb);
  program[guard - root + 1] = stop - guard - 2;
  fixture.bytes.fill(0xdb, 512, 768);
  fixture.bytes.set(program, 512);
  const request = {
    roots: [
      {
        address: root,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_decimal_mode: false,
        initial_data_bank: 0,
        initial_direct_page: 0,
        initial_stack_pointer: 0x1ff0,
        hdma_events: [],
        interrupt_events: [],
      },
    ],
    max_work_items: 256,
  } satisfies Omit<z.input<typeof discoverSnesCodeInputSchema>, "path">;
  return {
    kind,
    root,
    counter,
    addresses,
    program,
    request,
    bytes: fixture.bytes,
  };
}
export type SnesGameplayKnownReadCartridge = ReturnType<
  typeof snesGameplayKnownReadCartridge
>;

export function snesGameplayKnownReadGame(
  report: CartridgeGameplayReport,
  fixture: SnesGameplayKnownReadCartridge,
): GameplayGameInput {
  const point = (key: string) => {
    const value = report.points.find(
      (point) => point.address === fixture.addresses[key],
    );
    if (value === undefined)
      throw new Error(`Missing original known-read point ${key}`);
    return value;
  };
  const input = report.input_candidates.find(
      (input) => input.point_id === point("input").id,
    ),
    outcome = report.conditional_rules.find(
      (rule) =>
        rule.branch.id === point("threshold").id &&
        rule.admission === "followed" &&
        rule.outcome === "branch-taken",
    );
  if (input === undefined || outcome === undefined)
    throw new Error("Missing literal known-read input or outcome");
  return {
    id: fixture.kind,
    title: `Caller-known-read-${fixture.kind}`,
    entry_point_ids: [point("root").id],
    objective: null,
    controls: [
      {
        id: "exact",
        access_ref: input.access_ref,
        mask: 128,
        button: "CallerAction",
        description: "Caller interpretation for the exact bit",
      },
      {
        id: "whole",
        access_ref: input.access_ref,
        mask: null,
        button: "WholeInput",
        description: "Caller interpretation for a whole byte",
      },
    ],
    variables: [
      {
        id: "update",
        space: "snes-wram",
        address: fixture.counter,
        at_point_ids: [point("update").id],
        label: "CallerUpdate",
        description: "Meaning only at the actual RMW",
      },
      {
        id: "read",
        space: "snes-wram",
        address: fixture.counter,
        at_point_ids: [point("read").id],
        label: "CallerRead",
        description: "Meaning only at the original load",
      },
      {
        id: "later",
        space: "snes-wram",
        address: fixture.counter,
        at_point_ids: [point("laterWrite").id],
        label: "CallerLaterWrite",
        description: "Meaning only for the later write, after the tested load",
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller-proposed result, not verified gameplay",
      },
    ],
  };
}
