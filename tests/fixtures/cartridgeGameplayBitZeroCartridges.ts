import type { z } from "zod";
import type { traceNesCodeInputSchema } from "../../src/domain/nesCodeTrace.js";
import type { CartridgeGameplayReport } from "../../src/domain/gameplay/cartridgeGameplay.js";
import type { GameplayGameInput } from "../../src/domain/gameplay/gameplayExplanation.js";
import { nesGameplayCartridge } from "./nesGameplayCartridge.js";

export type GameplayBitZeroKind = "mask-a" | "mask-operand" | "joint" | "zero";
export function nesGameplayBitZeroCartridge(kind: GameplayBitZeroKind) {
  const fixture = nesGameplayCartridge(),
    root = 0x8000,
    counter = 0x601,
    bytes: number[] = [],
    addresses: Record<string, number> = {};
  const emit = (name: string, ...values: number[]) => {
    const address = root + bytes.length;
    addresses[name] = address;
    bytes.push(...values);
    return address;
  };
  emit("root", 0xd8);
  let guard: number | undefined;
  if (kind === "mask-a") {
    emit("inputA", 0xad, 0x16, 0x40);
    emit("inputMask", 0x29, 1);
    emit("guardStore", 0x8d, 2, 6);
    emit("guardRead", 0xad, 2, 6);
    guard = emit("guard", 0xf0, 0);
  }
  if (kind === "joint" || kind === "zero") {
    emit("inputB", 0xad, 0x17, 0x40);
    emit("operandMask", 0x29, 1);
  } else emit("initial", 0xa9, kind === "mask-a" ? 0 : 1);
  emit("seed", 0x8d, 1, 6);
  if (kind !== "mask-operand") emit("update", 0xee, 1, 6);
  if (kind === "joint" || kind === "mask-operand") {
    emit("inputA", 0xad, 0x16, 0x40);
    emit("inputMask", 0x29, 1);
    emit("aStore", 0x8d, 0, 6);
    emit("aRead", 0xad, 0, 6);
  } else emit("aConstant", 0xa9, kind === "zero" ? 0 : 1);
  emit("bit", 0x2c, 1, 6);
  emit("later", 0x8c, 1, 6);
  emit("threshold", kind === "zero" ? 0xf0 : 0xd0, 1);
  emit("fallthrough", 2);
  emit("result", 0xa9, 1);
  emit("candidate", 0x8d, 4, 6);
  const end = emit("stop", 2);
  if (guard !== undefined) bytes[guard - root + 1] = end - guard - 2;
  fixture.bytes.fill(
    2,
    fixture.fileOffset(root),
    fixture.fileOffset(root + 128),
  );
  fixture.bytes.set(bytes, fixture.fileOffset(root));
  const request = {
    entry: root,
    initial: fixture.initial,
    cpu: { sp: 255, d: false, c: false, y: 0 },
    max_instructions: 96,
    branch_choices:
      kind === "joint" ? [{ address: addresses.threshold!, taken: true }] : [],
    initial_controllers: {
      model: "standard-controllers",
      buttons: [kind === "joint" ? null : 1, null],
      strobe: true,
      ports: [{}, {}],
      dma_reads: "absent",
      oam_dma_pending: { status: "none" },
    },
  } satisfies Omit<z.input<typeof traceNesCodeInputSchema>, "path">;
  return {
    platform: "nes" as const,
    kind,
    root,
    counter,
    addresses,
    request,
    bytes: fixture.bytes,
  };
}
export type GameplayBitZeroCartridge = ReturnType<
  typeof nesGameplayBitZeroCartridge
>;
export function gameplayBitZeroGame(
  report: CartridgeGameplayReport,
  fixture: GameplayBitZeroCartridge,
): GameplayGameInput {
  const point = (name: string) => {
      const point = report.points.find(
        (p) => p.address === fixture.addresses[name],
      );
      if (point === undefined) throw new Error(`Missing BIT Z point ${name}`);
      return point;
    },
    outcome = report.conditional_rules.find(
      (r) =>
        r.branch.id === point("threshold").id && r.admission === "followed",
    );
  if (outcome?.condition.predicate?.kind !== "zero-test")
    throw new Error("Missing BIT zero predicate");
  const controls: GameplayGameInput["controls"] = [];
  for (const [key, label] of [
    ["inputA", "CallerFirst"],
    ["inputB", "CallerSecond"],
  ] as const) {
    if (fixture.addresses[key] === undefined) continue;
    const input = report.input_candidates.find(
      (i) => i.point_id === point(key).id,
    );
    if (input === undefined)
      throw new Error("Missing original input candidate");
    controls.push({
      id: key,
      access_ref: input.access_ref,
      mask: 1,
      button: label,
      description: "Meaning only for this original bit",
    });
    controls.push({
      id: `${key}-whole`,
      access_ref: input.access_ref,
      mask: null,
      button: `Whole${key}`,
      description: "Whole-byte proposal",
    });
  }
  return {
    id: fixture.kind,
    title: "Caller proposed joint state-bit condition",
    entry_point_ids: [point("root").id],
    objective: null,
    controls,
    variables: [
      {
        id: "update",
        space: "nes-ram",
        address: fixture.counter,
        at_point_ids: [
          point(fixture.kind === "mask-operand" ? "seed" : "update").id,
        ],
        label: "CallerUpdate",
        description: "Meaning only at the original write",
      },
      {
        id: "later",
        space: "nes-ram",
        address: fixture.counter,
        at_point_ids: [point("later").id],
        label: "CallerLaterWrite",
        description: "Meaning only at the later same-cell write",
      },
    ],
    outcomes: [
      {
        id: "candidate",
        edge_ref: outcome.edge_ref,
        kind: "win",
        description: "Caller proposed result; unverified meaning",
      },
    ],
  };
}
