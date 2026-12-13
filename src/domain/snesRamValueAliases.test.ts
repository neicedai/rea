import { expect, it } from "vitest";
import { SnesDiscoveryRam } from "./snesDiscoveryRam.js";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import {
  copySnesRegisterAliases,
  overwriteSnesRegisterAliases,
} from "./snesRegisterAliases.js";
import { readSnesRamTree, snesRamTreeEntries } from "./snesRamTree.js";
import { ok } from "./result.js";
import { discoverSnesCode } from "./snesCodeDiscoveryDerivation.js";
import { snesCodeDiscoverySchema } from "./snesCodeDiscovery.js";

const context = { e: false, m: false, x: false, c: true };
const owner = () =>
  new SnesDiscoveryRam(() => ok({ value: 0xdb, file_offset: 0 }), {
    bytes: [],
    frames: [],
  });
const put = (
  memory: ReturnType<SnesDiscoveryRam["begin"]>,
  offset: number,
  field: "a_low" | "a_high" | "x_low",
) => {
  const [register, part] = field.split("_") as ["a" | "x", "low" | "high"];
  memory.write(0x7e0000 + offset, null, { kind: "register", register, part });
};
const commit = (
  ram: SnesDiscoveryRam,
  before: SnesFlowFacts,
  run: (
    memory: ReturnType<SnesDiscoveryRam["begin"]>,
    facts: SnesFlowFacts,
  ) => void,
) => {
  const memory = ram.begin(ram.versions.length + 1, before, context),
    facts = { ...before };
  run(memory, facts);
  return memory.commit(facts);
};
const two = (ram: SnesDiscoveryRam) =>
  commit(ram, initialSnesFlowFacts(), (m, f) => {
    put(m, 0x900, "a_low");
    put(m, 0x902, "a_low");
    m.bindRegisterStores(f, ["a_low"]);
  });

it("attaches the first unknown direct store without preexisting register aliases and preserves pure copy/overwrite", () => {
  const ram = owner();
  let facts = commit(ram, initialSnesFlowFacts(), (m, f) => {
    put(m, 0x900, "a_low");
    m.bindRegisterStores(f, ["a_low"]);
  });
  expect(facts.register_aliases).toBeUndefined();
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x900 });
  facts = commit(ram, facts, (_m, f) => {
    copySnesRegisterAliases(f, facts, [["a_low", "x_low"]], ["x_low"]);
    overwriteSnesRegisterAliases(f, ["a_low"]);
  });
  expect(facts.register_ram_aliases).toEqual({ x_low: 0x900 });
  expect(facts.register_continuity).toBeUndefined();
});
it("keeps RAM-only classes after all register carriers disappear and reconnects an actual load", () => {
  const ram = owner();
  let facts = two(ram);
  facts = commit(ram, facts, (_m, f) =>
    overwriteSnesRegisterAliases(f, ["a_low"]),
  );
  expect(facts.register_ram_aliases).toBeUndefined();
  facts = commit(ram, facts, (m, f) => {
    const r = m.valueOfRead(m.read(0x7e0902));
    if (r === null) throw Error("missing real read");
    overwriteSnesRegisterAliases(f, ["x_low"]);
    m.bindRegisterReads(f, [["x_low", r]]);
  });
  expect(facts.register_ram_aliases).toEqual({ x_low: 0x900 });
  const m = ram.begin(9, facts, context),
    r = m.valueOfRead(m.read(0x900));
  expect(m.operandPartition("x", true, [r, null])).toEqual([0, 1, 0, 2]);
});
it("retires a same-partial-mask physical overwrite independently of a reusable witness and commits identity-only changes", () => {
  const ram = owner(),
    bits = { known_mask: 0xfe, value: 0x80 };
  let facts = commit(ram, initialSnesFlowFacts(), (m, f) => {
    for (const offset of [0x900, 0x902])
      m.write(
        offset,
        null,
        { kind: "register", register: "a", part: "low" },
        true,
        0,
        bits,
      );
    m.bindRegisterStores(f, ["a_low"]);
  });
  const previous = facts.ram_version!,
    root = ram.roots[previous]!,
    oldWriter = readSnesRamTree(root, 0x900);
  facts = commit(ram, facts, (m, f) => {
    m.write(
      0x900,
      null,
      { kind: "register", register: "x", part: "low" },
      true,
      0,
      bits,
    );
    m.bindRegisterStores(f, ["x_low"]);
  });
  expect(facts.ram_version).not.toBe(previous);
  expect(ram.roots[facts.ram_version!]).toBe(root);
  expect(readSnesRamTree(ram.roots[facts.ram_version!]!, 0x900)).toBe(
    oldWriter,
  );
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x902, x_low: 0x900 });
  expect(ram.valueRoots[facts.ram_version!]).toBeNull();
});
it("merges RAM at an authenticated register join before a later destination overwrite", () => {
  const ram = owner();
  let facts = commit(ram, initialSnesFlowFacts(), (m, f) => {
    put(m, 0x900, "a_low");
    put(m, 0x902, "x_low");
    m.bindRegisterStores(f, ["a_low", "x_low"]);
  });
  facts = commit(ram, facts, (m, f) => {
    m.joinRegisterValues(f, [["a_low", "x_low"]]);
    overwriteSnesRegisterAliases(f, ["x_low"]);
  });
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x900 });
  expect([...snesRamTreeEntries(ram.valueRoots[facts.ram_version!]!)]).toEqual([
    [0x900, 0x902],
    [0x902, 0x900],
  ]);
});
it("keeps one selected read through overwrite of its last source and uses current survivors only", () => {
  for (const keepRegister of [false, true]) {
    const ram = owner();
    let facts = commit(ram, initialSnesFlowFacts(), (m, f) => {
      put(m, 0x900, "a_low");
      m.bindRegisterStores(f, ["a_low"]);
    });
    if (!keepRegister)
      facts = commit(ram, facts, (_m, f) =>
        overwriteSnesRegisterAliases(f, ["a_low"]),
      );
    facts = commit(ram, facts, (m) => {
      const r = m.read(0x900);
      m.write(0x900, null, { kind: "unknown" });
      m.copy(0x902, r, 0);
    });
    expect(facts.register_ram_aliases).toEqual(
      keepRegister ? { a_low: 0x902 } : undefined,
    );
    const m = ram.begin(99, facts, context);
    expect(
      m.operandPartition("a", true, [m.valueOfRead(m.read(0x902)), null]),
    ).toEqual(keepRegister ? [0, 1, 0, 2] : [0, 1, 2, 3]);
  }
});
it("uses the incoming WRAM-port physical selection once and detaches only overlapping members", () => {
  const ram = owner();
  let facts = two(ram);
  facts = {
    ...facts,
    wram_address_low: 0,
    wram_address_mid: 9,
    wram_address_high: 0,
  };
  const m = ram.begin(20, facts, context),
    incoming = m.read(0x2180),
    sibling = m.read(0x2180);
  if (incoming.source !== "wram-port" || sibling.source !== "wram-port")
    throw new Error("Expected two actual port reads");
  expect(incoming.ram_offset).toBe(0x900);
  expect(sibling.ram_offset).toBe(0x901);
  expect(
    m.operandPartition("a", true, [m.valueOfRead(incoming), null]),
  ).toEqual([0, 1, 0, 2]);
  expect(m.operandPartition("a", true, [m.valueOfRead(sibling), null])).toEqual(
    [0, 1, 2, 3],
  );
  m.invalidate(0x900, 0x901, "one possible physical byte");
  facts = m.commit(facts);
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x902 });
});
it("canonicalizes a large touched class and reuses actual copy no-ops", () => {
  const ram = owner();
  let facts = commit(ram, initialSnesFlowFacts(), (m, f) => {
    for (let i = 0; i < 1024; i++) put(m, 0x1000 + i, "a_low");
    m.bindRegisterStores(f, ["a_low"]);
  });
  const root = ram.valueRoots[facts.ram_version!],
    before = ram.writes.length;
  facts = commit(ram, facts, (m, f) => {
    put(m, 0x1100, "a_low");
    m.bindRegisterStores(f, ["a_low"]);
  });
  expect(ram.valueRoots[facts.ram_version!]).toBe(root);
  expect(ram.writes.length).toBe(before + 1);
  facts = commit(ram, facts, (m) => m.invalidate(0x1000, 0x1200, "half"));
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x1200 });
});
it("never reuses an earlier RAM push index when the next native stack byte is ignored ROM", async () => {
  const graph = await discoverSnesCode(
    (address) =>
      ok({ file_offset: address, value: address === 0x8000 ? 0x48 : 0xdb }),
    [{ address: 0x8000, entry_source: "caller", context, stack_pointer: 0 }],
    { maxWorkItems: 32 },
  );
  expect(snesCodeDiscoverySchema.safeParse(graph).success).toBe(true);
  const done = graph.states.find(
    (s) => s.status === "decoded" && s.instruction?.mnemonic === "PHA",
  );
  expect(done).toBeDefined();
  if (done?.status !== "decoded")
    throw new Error("Missing completed native push");
  expect(done.facts_after.register_ram_aliases).toEqual({ a_high: 0 });
  expect(graph.ram_writes.filter((w) => w.ram_offset === 0)).toHaveLength(1);
});

const checkRamPartition = (
  ram: SnesDiscoveryRam,
  facts: SnesFlowFacts,
  expected: ReadonlyMap<number, number>,
) => {
  const version = facts.ram_version;
  const root = version === null ? null : ram.valueRoots[version]!;
  const indexes =
    version === null
      ? { members: null, groups: null }
      : ram.valueIndexes[version]!;
  const groups = new Map<number, number[]>();
  for (const [offset, id] of expected) {
    const members = groups.get(id) ?? [];
    members.push(offset);
    groups.set(id, members);
  }
  const cycles: [number, number][] = [];
  for (const members of groups.values()) {
    members.sort((a, b) => a - b);
    if (members.length > 1)
      for (const [i, offset] of members.entries())
        cycles.push([offset, members[(i + 1) % members.length]!]);
  }
  cycles.sort((a, b) => a[0] - b[0]);
  expect([...snesRamTreeEntries(root)]).toEqual(cycles);
  const handles = new Set<number>();
  for (const [offset, next] of cycles) {
    const handle = readSnesRamTree(indexes.members, offset);
    expect(handle).not.toBeNull();
    expect(readSnesRamTree(indexes.members, next)).toBe(handle);
    handles.add(handle!);
    const reference = readSnesRamTree(indexes.groups, handle!);
    expect(reference).not.toBeNull();
    const members = ram.valueArena.resolve(reference!);
    expect(readSnesRamTree(members, offset)).toBe(0);
    const id = expected.get(offset)!;
    expect([...snesRamTreeEntries(members)].map(([at]) => at)).toEqual(
      [...expected]
        .filter(([, value]) => value === id)
        .map(([at]) => at)
        .sort((a, b) => a - b),
    );
  }
  expect(ram.valueArena.size(indexes.members)).toBe(cycles.length);
  expect(
    [...snesRamTreeEntries(indexes.groups)]
      .map(([handle]) => handle)
      .sort((a, b) => a - b),
  ).toEqual([...handles].sort((a, b) => a - b));
};
it("keeps private class indexes congruent with an independent finite partition across mixed actual copies and invalidations", () => {
  const ram = owner();
  let facts = initialSnesFlowFacts(),
    seed = 0x657e,
    fresh = 64;
  const model = new Map(Array.from({ length: 64 }, (_, i) => [i, i]));
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  };
  for (let step = 0; step < 256; step++) {
    const destination = random(64),
      source = random(64),
      kind = random(4);
    facts = commit(ram, facts, (memory) => {
      if (kind === 0) {
        memory.write(destination, null, { kind: "unknown" });
        model.set(destination, fresh++);
      } else if (kind === 1) {
        const read = memory.read(source);
        memory.copy(destination, read, 0);
        model.set(destination, model.get(source)!);
      } else if (kind === 2) {
        const read = memory.read(source),
          value = model.get(source)!;
        memory.write(source, null, { kind: "unknown" });
        model.set(source, fresh++);
        memory.copy(destination, read, 0);
        model.set(destination, value);
      } else {
        memory.invalidate(
          destination,
          Math.min(64, destination + 3),
          "bounded physical invalidation",
        );
        for (let at = destination; at < Math.min(64, destination + 3); at++)
          model.set(at, fresh++);
      }
    });
    checkRamPartition(ram, facts, model);
  }
});
it("recycles a private handle without reusing a latched read and handles size2 to singleton to size2", () => {
  const ram = owner();
  let facts = two(ram);
  const oldHandle = readSnesRamTree(
    ram.valueIndexes[facts.ram_version!]!.members,
    0x900,
  );
  facts = commit(ram, facts, (memory) => {
    const saved = memory.read(0x900);
    memory.write(0x900, null, { kind: "unknown" });
    memory.write(0x902, null, { kind: "unknown" });
    const independent = memory.read(0x904);
    memory.copy(0x906, independent, 1);
    memory.copy(0x908, saved, 0);
  });
  const indexes = ram.valueIndexes[facts.ram_version!]!;
  expect(readSnesRamTree(indexes.members, 0x904)).toBe(oldHandle);
  expect(readSnesRamTree(indexes.members, 0x908)).toBeNull();
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x908 });
  facts = commit(ram, facts, (memory) => {
    const read = memory.read(0x904);
    memory.write(0x904, null, { kind: "unknown" });
    memory.copy(0x90a, read, 0);
  });
  checkRamPartition(
    ram,
    facts,
    new Map([
      [0x900, 0],
      [0x902, 1],
      [0x904, 2],
      [0x906, 3],
      [0x908, 4],
      [0x90a, 3],
    ]),
  );
});
it("keeps an earlier read in a class merged by real register equality before the other register is replaced", () => {
  const ram = owner();
  let facts = commit(ram, initialSnesFlowFacts(), (memory, f) => {
    put(memory, 0x900, "a_low");
    put(memory, 0x902, "x_low");
    memory.bindRegisterStores(f, ["a_low", "x_low"]);
  });
  facts = commit(ram, facts, (memory, f) => {
    const saved = memory.read(0x902);
    memory.joinRegisterValues(f, [["a_low", "x_low"]]);
    overwriteSnesRegisterAliases(f, ["x_low"]);
    memory.copy(0x904, saved, 0);
  });
  checkRamPartition(
    ram,
    facts,
    new Map([
      [0x900, 0],
      [0x902, 0],
      [0x904, 0],
    ]),
  );
  expect(facts.register_ram_aliases).toEqual({ a_low: 0x900 });
});
