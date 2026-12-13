import { snesDraftCoverageFixture } from "./gameplayDraftCoverage.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

export type SnesGameplayInputPairKind =
  | "press"
  | "release"
  | "both"
  | "changed"
  | "complement"
  | "single"
  | "inverted"
  | "same-read"
  | "cancel-earlier"
  | "overwrite-earlier"
  | "overwrite-later"
  | "unknown-earlier"
  | "third-read"
  | "distinct-opaque-registers"
  | "word-xba"
  | "word-xba-high-read"
  | "word-xba-word-test"
  | "port"
  | "port-mismatch"
  | "branch-boundary"
  | "call-boundary"
  | "stack-boundary"
  | "phase-boundary"
  | "root-boundary";

export interface SnesGameplayInputPairProfile {
  kind: SnesGameplayInputPairKind;
  root: number;
  program: readonly number[];
  earlier_input: number;
  earlier_store: number;
  later_input: number;
  later_store: number;
  third_input: number | null;
  overwrite: number | null;
  boundary: number | null;
  formula: number;
  xor: number | null;
  and: number | null;
  swap: number | null;
  result_write: number;
  result_read: number;
  input_mask: number;
  input_branch: number;
  increment: number;
  threshold_read: number;
  threshold_compare: number;
  threshold_branch: number;
  outcome_write: number;
  result_offset: number;
  result_read_offset: number;
  width_bits: 8 | 16;
  test_width_bits: 8 | 16;
  extra_roots: readonly number[];
}

type Emit = (...bytes: number[]) => number;
function emitBoundary(
  emit: Emit,
  kind: SnesGameplayInputPairKind,
  root: number,
) {
  if (kind === "branch-boundary") {
    emit(0xad, 0x19, 0x42);
    const boundary = emit(0xf0, 1);
    emit(0xea);
    return boundary;
  }
  if (kind === "call-boundary")
    return emit(0x20, (root + 0xe0) & 255, ((root + 0xe0) >>> 8) & 255);
  if (kind === "stack-boundary") {
    const boundary = emit(0x48);
    emit(0x68);
    return boundary;
  }
  if (kind === "phase-boundary") {
    emit(0xa9, 1);
    return emit(0x8d, 0x0b, 0x42);
  }
  return null;
}

function emitFormula(emit: Emit, kind: SnesGameplayInputPairKind) {
  const port = kind === "port",
    formula = emit(0xad, 2, 9);
  let xor: number | null = null,
    and: number | null = null;
  if (kind === "single" || kind === "inverted")
    xor = emit(0x49, kind === "inverted" ? 255 : 0);
  else if (kind === "both") and = emit(0x2d, 0, 9);
  else if (kind === "distinct-opaque-registers") {
    xor = emit(0x4d, 8, 9);
    emit(0x4d, 0x0a, 9);
  } else {
    xor = emit(
      0x4d,
      kind === "same-read" ? 2 : port ? 0x80 : 0,
      port ? 0x21 : 9,
    );
    if (kind === "cancel-earlier") emit(0x4d, 0, 9);
    else if (kind === "complement") emit(0x49, 255);
    else if (kind === "third-read") emit(0x4d, 6, 9);
    if (
      !["changed", "complement", "same-read", "cancel-earlier"].includes(kind)
    )
      and = emit(0x2d, kind === "release" ? 0 : 2, 9);
  }
  return { formula, xor, and };
}

function emitOutcomeTail(
  emit: Emit,
  options: {
    word: boolean;
    wideTest: boolean;
    readOffset: number;
    bitTest: boolean;
  },
) {
  const { word, wideTest, readOffset, bitTest } = options;
  if (word && !wideTest) emit(0xe2, 0x20);
  const result_read = emit(0xad, readOffset & 255, 9),
    input_mask = emit(
      bitTest ? 0x89 : 0x29,
      ...(wideTest ? [0, 0x80] : [0x80]),
    ),
    input_branch = emit(0xf0, 3),
    increment = emit(0xee, 0x10, 9),
    threshold_read = emit(0xad, 0x10, 9),
    threshold_compare = emit(0xc9, 1, ...(wideTest ? [0] : [])),
    threshold_branch = emit(0xd0, wideTest ? 6 : 5);
  emit(0xa9, 1, ...(wideTest ? [0] : []));
  const outcome_write = emit(0x8d, 0x11, 9);
  emit(0xdb);
  return {
    result_read,
    input_mask,
    input_branch,
    increment,
    threshold_read,
    threshold_compare,
    threshold_branch,
    outcome_write,
  };
}

function emitInitialState(
  emit: Emit,
  kind: SnesGameplayInputPairKind,
  word: boolean,
) {
  emit(0x9c, 0x10, 9);
  if (kind === "distinct-opaque-registers")
    emit(0x8d, 8, 9, 0x8a, 0x8d, 0x0a, 9);
  if (word) emit(0xc2, 0x20);
}

function profile(
  kind: SnesGameplayInputPairKind,
  root: number,
): SnesGameplayInputPairProfile {
  const program: number[] = [],
    emit: Emit = (...bytes) => {
      const address = root + program.length;
      program.push(...bytes);
      return address;
    },
    word = kind.startsWith("word-xba"),
    wideTest = kind === "word-xba-word-test",
    port = kind === "port";
  if (kind === "phase-boundary")
    for (const [address, value] of [
      [0x420c, 0],
      [0x2181, 0x40],
      [0x2182, 9],
      [0x2183, 0],
      [0x4300, 0],
      [0x4301, 0x80],
      [0x4302, 0],
      [0x4303, 0x92],
      [0x4304, 0x80],
      [0x4305, 1],
      [0x4306, 0],
    ] as const)
      emit(0xa9, value, 0x8d, address & 255, address >>> 8);
  emitInitialState(emit, kind, word);
  const earlier_input = emit(0xad, 0x18, 0x42),
    earlier_store = emit(0x8d, 0, 9),
    boundary = emitBoundary(emit, kind, root),
    later_input = emit(0xad, kind === "port-mismatch" ? 0x1a : 0x18, 0x42),
    later_store = emit(0x8d, 2, 9);
  let third_input: number | null = null,
    overwrite: number | null = null;
  if (kind === "third-read") {
    third_input = emit(0xad, 0x18, 0x42);
    emit(0x8d, 6, 9);
  }
  if (kind === "overwrite-earlier" || kind === "overwrite-later") {
    emit(0xa9, 0);
    overwrite = emit(0x8d, kind === "overwrite-earlier" ? 0 : 2, 9);
  } else if (kind === "unknown-earlier") {
    emit(0xad, 0x40, 9);
    overwrite = emit(0x8d, 0, 9);
  }
  if (port)
    for (const [address, value] of [
      [0x2181, 0],
      [0x2182, 9],
      [0x2183, 0],
    ] as const)
      emit(0xa9, value, 0x8d, address & 255, address >>> 8);
  const { formula, xor, and } = emitFormula(emit, kind),
    swap = word ? emit(0xeb) : null,
    result_offset = port ? 0x901 : 0x904,
    result_read_offset = kind === "word-xba-high-read" ? 0x905 : result_offset,
    result_write = emit(0x8d, port ? 0x80 : 4, port ? 0x21 : 9),
    tail = emitOutcomeTail(emit, {
      word,
      wideTest,
      readOffset: result_read_offset,
      bitTest: wideTest || kind === "word-xba-high-read",
    });
  return {
    kind,
    root,
    program,
    earlier_input,
    earlier_store,
    later_input,
    later_store,
    third_input,
    overwrite,
    boundary,
    formula,
    xor,
    and,
    swap,
    result_write,
    ...tail,
    result_offset,
    result_read_offset,
    width_bits: word ? 16 : 8,
    test_width_bits: wideTest ? 16 : 8,
    extra_roots: kind === "root-boundary" ? [formula] : [],
  };
}

/** Literal unknown IO reads are distinct reads, never observed controller samples. */
export function snesGameplayInputPairFixtureBytes(
  kind: SnesGameplayInputPairKind | "public" = "press",
) {
  const { bytes } = snesGameplayFixtureBytes("flow-button"),
    profiles =
      kind === "public"
        ? [
            profile("press", 0x808000),
            profile("word-xba", 0x808100),
            profile("port", 0x808200),
          ]
        : [profile(kind, 0x808000)];
  for (const entry of profiles) {
    bytes.set(entry.program, 512 + entry.root - 0x808000);
    if (entry.kind === "call-boundary")
      bytes[512 + entry.root - 0x808000 + 0xe0] = 0x60;
    if (entry.kind === "phase-boundary") bytes[512 + 0x1200] = 7;
  }
  return {
    ...profiles[0]!,
    fixture_kind: kind,
    bytes,
    profiles,
    extra_roots: [
      ...profiles.slice(1).map((entry) => entry.root),
      ...profiles.flatMap((entry) => entry.extra_roots),
    ],
  };
}

export async function snesGameplayInputPairFixture(
  kind: SnesGameplayInputPairKind | "public" = "press",
) {
  const fixture = snesGameplayInputPairFixtureBytes(kind),
    derived = await snesDraftCoverageFixture(fixture.bytes, [
      fixture.root,
      ...fixture.extra_roots,
    ]);
  return { ...fixture, ...derived };
}
