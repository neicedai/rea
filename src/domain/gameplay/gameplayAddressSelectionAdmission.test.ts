import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import { expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  gameplayAddressSelectionSchema,
  gameplayValueProvenanceSchema,
  type GameplayAddressSelection,
  type GameplayIndexedAddressSelection,
} from "./gameplayValueProvenance.js";
import { admitGameplayValueProvenance } from "./gameplayValueAdmission.js";
import { admitGameplayAddressSelections } from "./gameplayAddressSelectionAdmission.js";
import { gameplayStateChanges } from "./gameplayStateChanges.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { snesGameplayFixtureBytes } from "./snesGameplay.fixture.js";

const program = [
  0xa9, 1, 0x85, 2, 0xa6, 2, 0xe8, 0xbd, 0, 0xc2, 0x85, 3, 0xc9, 2, 0xf0, 1, 2,
  2,
];
let cached: Promise<GameplaySource> | undefined;
function sample() {
  return (cached ??= nesStateChangeFixture(program, "trace").then(
    (v) => v.source,
  ));
}
function admit(
  source: GameplaySource,
  allocation?: { reserve(bytes: number, phase: string): void },
) {
  return admitGameplayValueProvenance(
    source,
    gameplayStateChanges(source),
    allocation,
  );
}
function replace(
  source: GameplaySource,
  selections: unknown[],
): GameplaySource {
  return {
    ...source,
    value_provenance: {
      ...source.value_provenance!,
      address_selections: selections as GameplayAddressSelection[],
    },
  };
}
function direct(
  selection: GameplayAddressSelection,
): GameplayIndexedAddressSelection {
  if (selection.addressing_mode === "indirect")
    throw new Error("Expected original direct indexed fixture");
  return selection;
}

function indices(source: GameplaySource) {
  return {
    points: new Map(source.nodes.map((n) => [n.point.id, n])),
    accesses: new Map(
      source.nodes.flatMap((n) =>
        n.accesses.map((a) => [a.source_ref, a] as const),
      ),
    ),
    nodes: new Map(source.value_provenance!.nodes.map((n) => [n.id, n])),
  };
}

it("retains original selector identities through a qualified native ROM read without making them numeric operands", async () => {
  const source = await sample(),
    before = structuredClone(source),
    value = admit(source)!;
  expect(value.address_selections).toHaveLength(1);
  const selection = direct(value.address_selections![0]!);
  expect(selection).toMatchObject({
    index_width_bits: 8,
    index_register: "x",
    before: [{ value: 2 }],
    model: "nes-2a03",
  });
  expect(selection.sources[0]).not.toBeNull();
  expect(
    value.nodes.some((n) => n.kind === "unary" && n.operator === "INX"),
  ).toBe(true);
  expect(source).toEqual(before);
});

it("validates portable tuple coordinates, null identities and original ROM facts after JSON Schema conversion", async () => {
  const source = await sample(),
    selection = direct(source.value_provenance!.address_selections![0]!),
    validate = new Ajv2020({ strict: false }).compile(
      z.toJSONSchema(gameplayAddressSelectionSchema),
    );
  for (const valid of [
    selection,
    { ...selection, sources: [null] },
    {
      ...selection,
      before: [{ value: null, bits: { known_mask: 1, value: 1 } }],
    },
  ]) {
    expect(gameplayAddressSelectionSchema.safeParse(valid).success).toBe(true);
    expect(validate(valid), JSON.stringify(validate.errors)).toBe(true);
    expect(admit(replace(source, [valid]))).toBeDefined();
  }
  for (const invalid of [
    { ...selection, sources: [] },
    { ...selection, sources: [null, null] },
    { ...selection, before: [] },
    { ...selection, reads: [] },
    {
      ...selection,
      reads: [...selection.reads, ...selection.reads, ...selection.reads],
    },
    {
      ...selection,
      index_width_bits: 16,
      sources: [null, null],
      before: [selection.before[0], selection.before[0]],
    },
    { ...selection, reads: [{ ...selection.reads[0], file_offset: -1 }] },
    {
      ...selection,
      reads: [{ ...selection.reads[0], cpu_address: 0x1000000 }],
    },
  ]) {
    expect(gameplayAddressSelectionSchema.safeParse(invalid).success).toBe(
      false,
    );
    expect(validate(invalid)).toBe(false);
  }
  expect(
    gameplayValueProvenanceSchema.parse(source.value_provenance)
      .address_selections,
  ).toEqual([selection]);
});

it("rejects mismatched source qualifications, access ownership, snapshots and missing selector bytes", async () => {
  const source = await sample(),
    selection = direct(source.value_provenance!.address_selections![0]!),
    read = selection.reads[0]!;
  for (const invalid of [
    { ...selection, model: "snes-65c816" },
    { ...selection, qualification: "local-discovery-rom-indexed-read" },
    { ...selection, addressing_mode: "long-indexed" },
    { ...selection, index_register: "y" },
    { ...selection, point_id: source.nodes[0]!.point.id },
    { ...selection, reads: [{ ...read, cpu_address: read.cpu_address + 1 }] },
    {
      ...selection,
      reads: [{ ...read, read_ref: read.read_ref.replace("/0", "/1") }],
    },
    {
      ...selection,
      source_refs: selection.source_refs.filter((r) => r !== read.read_ref),
    },
    {
      ...selection,
      source_refs: selection.source_refs.filter(
        (r) => !r.endsWith("/cpu_after/x"),
      ),
    },
    {
      ...selection,
      sources: [{ node_id: "missing-selector", byte_position: 0 }],
    },
    { ...selection, sources: [{ ...selection.sources[0], byte_position: 1 }] },
  ])
    expect(() => admit(replace(source, [invalid]))).toThrow(TypeError);
  for (const selections of [
    [selection, selection],
    [selection, { ...selection, id: "second" }],
  ])
    expect(() => admit(replace(source, selections))).toThrow(
      /address selection/u,
    );
  const wrongNamespace = { ...source, operation: "discover_nes_code" as const };
  expect(() =>
    admitGameplayAddressSelections(
      wrongNamespace,
      source.value_provenance!,
      indices(source),
    ),
  ).toThrow(/address selection/u);
  const changed = structuredClone(source);
  const access = changed.nodes
    .flatMap((n) => n.accesses)
    .find((a) => a.source_ref === read.read_ref)!;
  access.space = "io";
  expect(() => admit(changed)).toThrow(/indexed read/u);
});

it("rejects both direct and transitive cycles through address selections without changing ordinary value inputs", async () => {
  const source = await sample(),
    selection = direct(source.value_provenance!.address_selections![0]!),
    read = source.value_provenance!.nodes.find(
      (n) => n.kind === "read" && n.read_ref === selection.reads[0]!.read_ref,
    )!;
  expect(() =>
    admit(
      replace(source, [
        { ...selection, sources: [{ node_id: read.id, byte_position: 0 }] },
      ]),
    ),
  ).toThrow(/Cyclic original value provenance/u);
  const second = (
      await nesStateChangeFixture(
        [
          0xa2, 1, 0xbd, 0, 0xc2, 0xaa, 0xbd, 0, 0xc2, 0x85, 3, 0xc9, 2, 0xf0,
          1, 2, 2,
        ],
        "trace",
      )
    ).source,
    selections = second.value_provenance!.address_selections!.map(direct);
  expect(selections).toHaveLength(2);
  expect(admit(second)).toBeDefined();
  const first = selections.find((s) => s.before[0].value === 1)!,
    last = selections.find((s) => s.before[0].value === 2)!,
    lastRead = second.value_provenance!.nodes.find(
      (n) => n.kind === "read" && n.read_ref === last.reads[0]!.read_ref,
    )!;
  expect(() =>
    admit(
      replace(
        second,
        selections.map((s) =>
          s.id === first.id
            ? { ...s, sources: [{ node_id: lastRead.id, byte_position: 0 }] }
            : s,
        ),
      ),
    ),
  ).toThrow(/Cyclic original value provenance/u);
});

it("admits a whole SFC word read under a byte index as one distinct address selection", async () => {
  const bytes = snesGameplayFixtureBytes("threshold").bytes;
  bytes.set([0, 0x34, 0x12], 512 + 0x100);
  const source = (
      await snesStateChangeFixture(
        [
          0xa2, 1, 0xbd, 0, 0x81, 0x8d, 2, 9, 0xc9, 0x34, 0x12, 0xf0, 1, 0xdb,
          0xdb,
        ],
        { bytes, m: false },
      )
    ).source,
    selection = direct(source.value_provenance!.address_selections![0]!);
  expect(selection.index_width_bits).toBe(8);
  expect(selection.reads).toHaveLength(2);
  expect(admit(source)).toBeDefined();
  expect(() =>
    admit(
      replace(source, [
        { ...selection, reads: [selection.reads[0], selection.reads[0]] },
      ]),
    ),
  ).toThrow(/indexed read/u);
  expect(() =>
    admit(
      replace(source, [
        { ...selection, reads: [selection.reads[1], selection.reads[0]] },
      ]),
    ),
  ).toThrow(/indexed read/u);
  expect(() =>
    admit(replace(source, [{ ...selection, reads: [selection.reads[0]] }])),
  ).toThrow(/indexed reads/u);
});

it("admits selection representation and dependency work before growing projection and leaves original evidence intact", async () => {
  const source = await sample(),
    before = structuredClone(source);
  for (const phase of [
    "gameplay-address-selection-source",
    "gameplay-address-selection-index",
    "gameplay-value-component-work",
  ]) {
    expect(() =>
      admit(source, {
        reserve(_bytes, current) {
          if (current === phase) throw new Error(`trip:${phase}`);
        },
      }),
    ).toThrow(`trip:${phase}`);
    expect(source).toEqual(before);
  }
});
