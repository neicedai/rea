import { beforeAll, expect, it } from "vitest";
import type { GameplaySource } from "./cartridgeGameplay.js";
import {
  nesStateChangeFixture,
  snesStateChangeFixture,
} from "./gameplayStateChanges.fixture.js";
import { resolveComparisonMemorySource } from "./gameplayComparisonMemorySources.fixture.js";
import { GameplayStoredResultHistory } from "./gameplayStoredResultHistory.js";

async function fixture(platform: "nes" | "snes", reversed = false) {
  const store = platform === "nes" ? [0x85, 0x10] : [0x8d, 0, 9],
    compare = [0xc9, 2],
    program = [
      ...(platform === "snes" ? [0xd8] : []),
      0xa9,
      1,
      0x18,
      0x69,
      1,
      ...(reversed
        ? [...compare, ...store, 0xea]
        : [...store, 0xea, ...compare]),
      0xf0,
      1,
      ...(platform === "nes" ? [2, 2] : [0xdb, 0xdb]),
    ],
    sample =
      platform === "nes"
        ? await nesStateChangeFixture(program, "trace")
        : await snesStateChangeFixture(program);
  return { ...sample, snapshot: JSON.stringify(sample.raw) };
}
type Sample = Awaited<ReturnType<typeof fixture>>;
const point = (source: GameplaySource, mnemonic: string) => {
  const node = source.nodes.find((node) => node.point.mnemonic === mnemonic);
  if (node === undefined) throw new Error(`Missing actual ${mnemonic}`);
  return node.point;
};
let snes: Sample;
beforeAll(async () => {
  snes = await fixture("snes");
});

it.each(["nes", "snes"] as const)(
  "proves the original %s instruction order through all actual sequential edges, independently of source array ordering",
  async (platform) => {
    const sample = platform === "snes" ? snes : await fixture(platform),
      { source } = sample,
      before = JSON.stringify(source),
      from = point(source, "STA"),
      to = point(source, "CMP"),
      middle = point(source, "NOP"),
      history = new GameplayStoredResultHistory(source),
      witness = history.between(from.id, to.id);
    expect(witness?.point_ids).toEqual([from.id, middle.id, to.id]);
    expect(witness?.transfer_refs).toEqual([
      source.transfers.find(
        (edge) => edge.from === from.id && edge.to === middle.id,
      )!.source_ref,
      source.transfers.find(
        (edge) => edge.from === middle.id && edge.to === to.id,
      )!.source_ref,
    ]);
    for (const reference of witness!.source_refs)
      expect(
        resolveComparisonMemorySource(sample.raw, reference),
      ).toBeDefined();
    expect(
      new GameplayStoredResultHistory({
        ...source,
        nodes: [...source.nodes].reverse(),
        transfers: [...source.transfers].reverse(),
      }).between(from.id, to.id),
    ).toEqual(witness);
    expect(history.between(from.id, from.id)).toBeNull();
    expect(history.between(to.id, from.id)).toBeNull();
    expect(history.between("not an original point", to.id)).toBeNull();
    const reversed = await fixture(platform, true);
    expect(
      new GameplayStoredResultHistory(reversed.source).between(
        point(reversed.source, "STA").id,
        point(reversed.source, "CMP").id,
      ),
    ).toBeNull();
    expect(JSON.stringify(source)).toBe(before);
    expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
    expect(JSON.stringify(reversed.raw)).toBe(reversed.snapshot);
  },
);

it("admits actual copied WRAM instructions with null ROM offsets but never crosses their incoming jump", async () => {
  const ram = [0xa9, 2, 0x8d, 0, 9, 0xea, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb],
    bootstrap = ram.flatMap((value, offset) => [
      0xa9,
      value,
      0x8d,
      (0xc00 + offset) & 255,
      (0xc00 + offset) >>> 8,
    ]),
    sample = await snesStateChangeFixture([...bootstrap, 0x5c, 0, 0x0c, 0x7e]),
    snapshot = JSON.stringify(sample.raw),
    from = sample.source.nodes.find((node) => node.point.address === 0x7e0c02)!,
    to = sample.source.nodes.find((node) => node.point.address === 0x7e0c06)!,
    history = new GameplayStoredResultHistory(sample.source);
  expect(from.point.mnemonic).toBe("STA");
  expect(to.point.mnemonic).toBe("CMP");
  expect(from.point.file_offsets).toEqual([null, null, null]);
  expect(to.point.file_offsets).toEqual([null, null]);
  expect(history.between(from.point.id, to.point.id)?.point_ids).toHaveLength(
    3,
  );
  expect(
    history.between(point(sample.source, "STA").id, to.point.id),
  ).toBeNull();
  expect(JSON.stringify(sample.raw)).toBe(snapshot);
});

it("requires a unique directed sequential edge with exact original target identity and no condition or unresolved qualification", () => {
  const { source } = snes,
    from = point(source, "STA"),
    to = point(source, "CMP"),
    original = source.transfers.find((edge) => edge.from === from.id)!,
    condition = source.transfers.find(
      (edge) => edge.condition !== null,
    )!.condition;
  const variants = [
    { kind: "jump" as const },
    { kind: "call" as const },
    { admission: "unresolved" as const },
    { admission: "excluded" as const },
    { to: null },
    { indirect: true },
    { unresolved_reason: "Original unresolved edge" },
    { target_address: original.target_address! + 1 },
    { condition },
  ];
  for (const variant of variants) {
    const changed = { ...original, ...variant },
      history = new GameplayStoredResultHistory({
        ...source,
        transfers: source.transfers.map((edge) =>
          edge === original ? changed : edge,
        ),
      });
    expect(history.between(from.id, to.id)).toBeNull();
  }
  expect(
    new GameplayStoredResultHistory(source).between(from.id, to.id),
  ).not.toBeNull();
  expect(JSON.stringify(snes.raw)).toBe(snes.snapshot);
});

it("cuts independent target roots, joins, forks, unsupported incoming edges and unanchored sequential cycles", () => {
  const { source } = snes,
    from = point(source, "STA"),
    to = point(source, "CMP"),
    middle = point(source, "NOP"),
    first = source.transfers.find((edge) => edge.from === from.id)!,
    second = source.transfers.find((edge) => edge.from === middle.id)!;
  const root = {
      ...source,
      entries: [
        ...source.entries,
        { ...source.entries[0]!, address: middle.address, point_id: middle.id },
      ],
    },
    fork = {
      ...source,
      transfers: [
        ...source.transfers,
        { ...first, id: "another original exit" },
      ],
    },
    joined = {
      ...source,
      transfers: [
        ...source.transfers,
        {
          ...first,
          id: "unsupported incoming event",
          from: point(source, "LDA").id,
          kind: "call" as const,
        },
      ],
    },
    cycle = {
      ...source,
      nodes: source.nodes.filter((node) =>
        [from.id, middle.id, to.id].includes(node.point.id),
      ),
      entries: [],
      frontier_refs: [],
      pending_refs: [],
      coverage_ownership: [],
      control_boundary_point_ids: [],
      transfers: [
        first,
        second,
        {
          ...second,
          id: "cycle return event",
          from: to.id,
          to: from.id,
          target_address: from.address,
        },
      ],
    };
  for (const changed of [root, fork, joined, cycle])
    expect(
      new GameplayStoredResultHistory(changed).between(from.id, to.id),
    ).toBeNull();
  const startRoot = {
    ...source,
    entries: [
      ...source.entries,
      { ...source.entries[0]!, address: from.address, point_id: from.id },
    ],
  };
  expect(
    new GameplayStoredResultHistory(startRoot).between(from.id, to.id),
  ).not.toBeNull();
  expect(JSON.stringify(snes.raw)).toBe(snes.snapshot);
});

it("rejects repeated references on the selected witness without banning legitimate repeated references elsewhere", () => {
  const { source } = snes,
    from = point(source, "STA"),
    to = point(source, "CMP"),
    middle = point(source, "NOP"),
    first = source.transfers.find((edge) => edge.from === from.id)!,
    second = source.transfers.find((edge) => edge.from === middle.id)!,
    later = source.transfers.find((edge) => edge.condition !== null)!;
  const repeated = {
    ...source,
    transfers: source.transfers.map((edge) =>
      edge === second ? { ...edge, source_ref: first.source_ref } : edge,
    ),
  };
  expect(
    new GameplayStoredResultHistory(repeated).between(from.id, to.id),
  ).toBeNull();
  const unrelated = {
    ...source,
    transfers: source.transfers.map((edge) =>
      edge === later ? { ...edge, source_ref: first.source_ref } : edge,
    ),
  };
  expect(
    new GameplayStoredResultHistory(unrelated).between(from.id, to.id)
      ?.transfer_refs,
  ).toEqual([first.source_ref, second.source_ref]);
  expect(JSON.stringify(snes.raw)).toBe(snes.snapshot);
});

it("preserves unlocated coverage as unknown and cuts only the owned point when a gap is located", async () => {
  const sample = await fixture("nes"),
    { source } = sample,
    from = point(source, "STA"),
    to = point(source, "CMP"),
    middle = point(source, "NOP"),
    original = source.coverage_ownership!;
  expect(source.frontier_refs.length).toBeGreaterThan(0);
  for (const coverage_ownership of [
    [],
    original.map((owner) => ({ ...owner, point_ids: [] })),
  ])
    expect(
      new GameplayStoredResultHistory({
        ...source,
        coverage_ownership,
      }).between(from.id, to.id),
    ).toBeNull();
  const located = original.map((owner, index) =>
    index === 0 ? { ...owner, point_ids: [middle.id] } : owner,
  );
  expect(
    new GameplayStoredResultHistory({
      ...source,
      coverage_ownership: located,
    }).between(from.id, to.id),
  ).toBeNull();
  expect(
    new GameplayStoredResultHistory(source).between(from.id, to.id),
  ).not.toBeNull();
  for (const coverage_ownership of [
    [...original, original[0]!],
    [{ ...original[0]!, point_ids: ["unexamined source point"] }],
    [{ ...original[0]!, source_ref: from.analysis_ref }],
  ])
    expect(
      () => new GameplayStoredResultHistory({ ...source, coverage_ownership }),
    ).toThrow("Inconsistent original stored-history coverage owner");
  expect(JSON.stringify(sample.raw)).toBe(sample.snapshot);
});

it("cuts actual stack traffic even when its access inventory is empty, plus explicit execution/device boundaries", async () => {
  const sample = await snesStateChangeFixture([
      0xa9, 2, 0x8d, 0, 9, 0x48, 0x68, 0xc9, 2, 0xf0, 1, 0xdb, 0xdb,
    ]),
    snapshot = JSON.stringify(sample.raw),
    start = point(sample.source, "STA"),
    end = point(sample.source, "CMP"),
    stackNodes = sample.source.nodes.filter((node) =>
      ["PHA", "PLA"].includes(node.point.mnemonic ?? ""),
    );
  expect(
    stackNodes.some((node) =>
      node.accesses.some((access) => access.purpose === "stack"),
    ),
  ).toBe(true);
  for (const nodes of [
    sample.source.nodes,
    sample.source.nodes.map((node) =>
      stackNodes.includes(node) ? { ...node, accesses: [] } : node,
    ),
  ])
    expect(
      new GameplayStoredResultHistory({ ...sample.source, nodes }).between(
        start.id,
        end.id,
      ),
    ).toBeNull();
  const { source } = snes,
    from = point(source, "STA"),
    to = point(source, "CMP"),
    middle = point(source, "NOP");
  for (const kind of ["transfer", "boundary"] as const) {
    const nodes = source.nodes.map((node) =>
      node.point.id === middle.id
        ? { ...node, point: { ...node.point, kind } }
        : node,
    );
    expect(
      new GameplayStoredResultHistory({ ...source, nodes }).between(
        from.id,
        to.id,
      ),
    ).toBeNull();
  }
  expect(
    new GameplayStoredResultHistory({
      ...source,
      control_boundary_point_ids: [
        ...(source.control_boundary_point_ids ?? []),
        middle.id,
      ],
    }).between(from.id, to.id),
  ).toBeNull();
  expect(JSON.stringify(sample.raw)).toBe(snapshot);
  expect(JSON.stringify(snes.raw)).toBe(snes.snapshot);
});

it("requires the actual qualified source operation rather than granting history to NES discovery or unavailable evidence", async () => {
  const discovery = await nesStateChangeFixture(
      [0xa9, 2, 0x85, 0x10, 0xea, 0xc9, 2, 0xf0, 1, 2, 2],
      "discovery",
    ),
    from = point(discovery.source, "STA"),
    to = point(discovery.source, "CMP");
  expect(
    new GameplayStoredResultHistory(discovery.source).between(from.id, to.id),
  ).toBeNull();
  expect(
    new GameplayStoredResultHistory({
      ...snes.source,
      status: "unavailable",
    }).between(point(snes.source, "STA").id, point(snes.source, "CMP").id),
  ).toBeNull();
});

it("admits index and witness growth before allocation and propagates quota/cancellation errors without mutating evidence", () => {
  const { source } = snes,
    snapshot = JSON.stringify(source),
    from = point(source, "STA"),
    to = point(source, "CMP");
  for (const phase of [
    "gameplay-stored-history-indices",
    "gameplay-stored-history-witness",
    "gameplay-stored-history-proof",
  ]) {
    const stopped = Object.assign(new Error("history growth refused"), {
        name:
          phase === "gameplay-stored-history-witness" ? "AbortError" : "Error",
      }),
      refused: string[] = [];
    expect(() =>
      new GameplayStoredResultHistory(source, {
        reserve(_bytes, current) {
          if (current !== phase) return;
          refused.push(current);
          throw stopped;
        },
      }).between(from.id, to.id),
    ).toThrow(stopped);
    expect(refused).toHaveLength(1);
  }
  expect(JSON.stringify(source)).toBe(snapshot);
  expect(JSON.stringify(snes.raw)).toBe(snes.snapshot);
});
