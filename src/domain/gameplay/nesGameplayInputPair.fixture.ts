import { createHash } from "node:crypto";
import { nesPpuFixture } from "../nesPpu.fixture.js";
import { deriveNesFixtureTrace } from "../nesSource.fixture.js";
import { nesCodeTraceReportSchema } from "../nesCodeTrace.js";
import { adaptNesTraceGameplaySource } from "./nesTraceGameplaySource.js";

export type NesGameplayInputPairKind =
  | "press"
  | "release"
  | "both"
  | "changed"
  | "complement"
  | "same-read"
  | "overwrite-current"
  | "overwrite-previous"
  | "port-mismatch"
  | "unknown-earlier"
  | "unknown-later"
  | "ram-previous";
export type NesGameplayInputPairValues = {
  earlier: 0 | 1 | null;
  later: 0 | 1 | null;
};
type Formula =
  | "press"
  | "release"
  | "both"
  | "changed"
  | "complement"
  | "same-read";
type Emit = (...bytes: number[]) => number;
export type NesGameplayInputPairProfile = {
  kind: NesGameplayInputPairKind;
  formula_address: number;
  write_address: number;
  result_address: number;
  earlier_input_address: number;
  later_input_address: number;
};

function expression(
  emit: Emit,
  formula: Formula,
  {
    earlier,
    later,
    result,
  }: { earlier: number; later: number; result: number },
) {
  const formula_address = emit(0xa5, later);
  if (formula === "both") emit(0x25, earlier);
  else {
    emit(0x45, formula === "same-read" ? later : earlier);
    if (formula === "press") emit(0x25, later);
    else if (formula === "release") emit(0x25, earlier);
    else if (formula === "complement") emit(0x49, 1);
  }
  return {
    formula_address,
    write_address: emit(0x85, result),
    result_address: result,
  };
}
function formulaKind(kind: NesGameplayInputPairKind): Formula {
  return kind === "release" ||
    kind === "both" ||
    kind === "changed" ||
    kind === "complement" ||
    kind === "same-read"
    ? kind
    : "press";
}
function uncertain(
  kind: NesGameplayInputPairKind,
  values: NesGameplayInputPairValues,
) {
  if (kind === "same-read") return false;
  const earlier =
      kind === "overwrite-previous"
        ? (values.earlier ?? 0)
        : kind === "ram-previous"
          ? null
          : values.earlier,
    later = kind === "overwrite-current" ? (values.later ?? 1) : values.later,
    possibilities = new Set<number>();
  for (const p of earlier === null ? [0, 1] : [earlier])
    for (const c of later === null ? [0, 1] : [later]) {
      const formula = formulaKind(kind);
      possibilities.add(
        formula === "press"
          ? (c ^ p) & c
          : formula === "release"
            ? (c ^ p) & p
            : formula === "both"
              ? c & p
              : formula === "changed"
                ? c ^ p
                : c ^ p ^ 1,
      );
    }
  return possibilities.size > 1;
}

function literal(
  kind: NesGameplayInputPairKind | "public",
  values: NesGameplayInputPairValues,
  entry: number,
) {
  const program: number[] = [],
    emit: Emit = (...bytes) => {
      const address = entry + program.length;
      program.push(...bytes);
      return address;
    };
  emit(0xa9, 0, 0x85, 0x10);
  const earlier_input = emit(0xad, 0x16, 0x40);
  emit(0x29, 1);
  const earlier_store = emit(0x85, 0x20);
  emit(0xa9, 1, 0x8d, 0x16, 0x40);
  const later_input = emit(0xad, kind === "port-mismatch" ? 0x17 : 0x16, 0x40);
  emit(0x29, 1);
  const later_store = emit(0x85, 0x21);
  let overwrite: number | null = null;
  if (kind === "overwrite-current" || kind === "overwrite-previous") {
    emit(
      0xa9,
      kind === "overwrite-current"
        ? (values.later ?? 1)
        : (values.earlier ?? 0),
    );
    overwrite = emit(0x85, kind === "overwrite-current" ? 0x21 : 0x20);
  } else if (kind === "ram-previous") {
    emit(0xa5, 0x40);
    overwrite = emit(0x85, 0x20);
  }
  const profiles: NesGameplayInputPairProfile[] = [],
    add = (
      selected: NesGameplayInputPairKind,
      result: number,
      laterRam = 0x21,
      laterAddress = later_input,
    ) => {
      const profile = {
        kind: selected,
        ...expression(emit, formulaKind(selected), {
          earlier: 0x20,
          later: laterRam,
          result,
        }),
        earlier_input_address: earlier_input,
        later_input_address: laterAddress,
      };
      profiles.push(profile);
      return profile;
    };
  const main = add(kind === "public" ? "press" : kind, 0x22);
  if (kind === "public") {
    add("release", 0x23);
    add("both", 0x24);
    add("changed", 0x25);
    const port2 = emit(0xad, 0x17, 0x40);
    emit(0x29, 1, 0x85, 0x26);
    add("port-mismatch", 0x27, 0x26, port2);
    emit(0xa9, values.later ?? 1);
    overwrite = emit(0x85, 0x21);
    add("overwrite-current", 0x28);
  }
  const result_read = emit(0xa5, 0x22),
    input_mask = emit(0x29, 1),
    input_branch = emit(0xf0, 2),
    increment = emit(0xe6, 0x10),
    threshold_read = emit(0xa5, 0x10),
    threshold_compare = emit(0xc9, 1),
    threshold_branch = emit(0xd0, 4);
  emit(0xa9, 1);
  const outcome_write = emit(0x85, 0x11);
  emit(0x02);
  return {
    program,
    profiles,
    addresses: {
      entry,
      earlier_input,
      earlier_store,
      later_input,
      later_store,
      overwrite,
      formula: main.formula_address,
      result_write: main.write_address,
      result_read,
      input_mask,
      input_branch,
      increment,
      threshold_read,
      threshold_compare,
      threshold_branch,
      outcome_write,
    },
  };
}

/** Initial frozen report P and live C are separate caller snapshots, not an input-event timeline. */
export function nesGameplayInputPairFixtureBytes(
  kind: NesGameplayInputPairKind | "public" = "press",
  selected: NesGameplayInputPairValues = { earlier: 0, later: 1 },
) {
  const values = {
      earlier: kind === "unknown-earlier" ? null : selected.earlier,
      later: kind === "unknown-later" ? null : selected.later,
    },
    fixture = nesPpuFixture(),
    body = literal(kind, values, fixture.entry);
  fixture.bytes.set(body.program, fixture.programOffset);
  const request = {
    initial: { mapper: 0 as const },
    entry: fixture.entry,
    cpu: { sp: 255 },
    initial_controllers: {
      model: "standard-controllers" as const,
      strobe: false,
      buttons: [values.later, values.later],
      ports: [
        {
          serial_reports: [
            {
              position: 0,
              buttons: values.earlier,
              origin: { kind: "initial-report" as const, port: 1 as const },
            },
          ],
        },
        {},
      ],
      dma_reads: "absent" as const,
      oam_dma_pending: { status: "none" as const },
    },
    branch_choices: uncertain(kind === "public" ? "press" : kind, values)
      ? [{ address: body.addresses.input_branch, taken: false }]
      : [],
    max_instructions: 128,
  };
  return { ...fixture, ...body, kind, values, request };
}

export async function nesGameplayInputPairFixture(
  kind: NesGameplayInputPairKind | "public" = "press",
  values?: NesGameplayInputPairValues,
) {
  const fixture = nesGameplayInputPairFixtureBytes(kind, values),
    path = `/synthetic/input-pair-${kind}.nes`,
    derived = await deriveNesFixtureTrace(
      fixture.bytes,
      fixture.bytes.subarray(fixture.prgOffset, fixture.chrOffset),
      { ...fixture.request, path },
    ),
    raw = nesCodeTraceReportSchema.parse({
      artifact: {
        path,
        bytes: fixture.bytes.length,
        sha256: createHash("sha256").update(fixture.bytes).digest("hex"),
      },
      header: derived.header,
      code_trace: derived.trace,
      limitations: [
        "Caller-seeded frozen and live controller snapshots; no observed button transition or continuous hold.",
      ],
    });
  return { ...fixture, raw, source: adaptNesTraceGameplaySource(raw) };
}
