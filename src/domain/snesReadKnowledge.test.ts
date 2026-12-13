import { expect, it } from "vitest";
import { SnesDiscoveryRam } from "./snesDiscoveryRam.js";
import {
  SnesDiscoveryStack,
  planSnesStackWrite,
} from "./snesDiscoveryStack.js";
import { initialSnesFlowFacts } from "./snesControlFlow.js";
import {
  snesInstructionPush,
  snesInstructionPull,
} from "./snesStackInstruction.js";
import { snesDataAccess } from "./snesDataAddress.js";
import { decodeSnesInstruction } from "./snesCpu.js";
import { readSnesRamTree } from "./snesRamTree.js";
import { overwriteSnesRegisterAliases } from "./snesRegisterAliases.js";
import { ok, err } from "./result.js";

const wide = { e: false, m: false, x: false, c: false };
const narrow = { ...wide, m: true, x: true };
const setup = () => {
  const stack = new SnesDiscoveryStack();
  const ram = new SnesDiscoveryRam(
    () => ok({ value: 0xdb, file_offset: 0 }),
    stack,
  );
  return { ram, stack };
};
const store = (ram: SnesDiscoveryRam, width: boolean = false) => {
  const facts = initialSnesFlowFacts(0x1ff0),
    memory = ram.begin(1, facts, wide),
    after = { ...facts };
  memory.write(0x900, null, { kind: "register", register: "a", part: "low" });
  if (!width)
    memory.write(0x901, null, {
      kind: "register",
      register: "a",
      part: "high",
    });
  memory.bindRegisterStores(after, width ? ["a_low"] : ["a_low", "a_high"]);
  return memory.commit(after);
};
const instruction = (code: readonly number[], context = wide) => {
  const decoded = decodeSnesInstruction(
    (address) =>
      code[address - 0x8000] === undefined
        ? err("missing")
        : ok({ value: code[address - 0x8000]!, file_offset: address }),
    0x8000,
    context,
  );
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value;
};
it("captures current incoming class bounds without changing old read/writer evidence, and freezes only actual read objects", () => {
  const { ram } = setup();
  let facts = store(ram, true);
  const oldVersion = facts.ram_version!,
    oldWriter = readSnesRamTree(ram.roots[oldVersion]!, 0x900);
  facts = { ...facts, a_low: 0xea };
  const memory = ram.begin(2, facts, narrow),
    read = memory.read(0x900);
  expect(read.value).toBeNull();
  expect(memory.knownByte(read)).toMatchObject({
    known_mask: 255,
    value: 0xea,
  });
  expect(ram.writes[oldWriter!]).toMatchObject({
    value: null,
    byte_facts: null,
  });
  memory.write(0x900, null, { kind: "unknown" });
  const replaced = memory.read(0x900);
  expect(memory.knownByte(replaced)).toMatchObject({ known_mask: 0, value: 0 });
  expect(memory.knownByte(read)).toMatchObject({
    known_mask: 255,
    value: 0xea,
  });
  const after = memory.commit({ ...facts }),
    next = ram.begin(3, after, narrow);
  expect(next.valueOfRead(read)).toBeNull();
  expect(next.knownByte(read)).toMatchObject({ known_mask: 255, value: 0xea });
  expect(next.knownByte(structuredClone(read))).toMatchObject({
    known_mask: 0,
    value: 0,
  });
});
it("qualifies incoming carry and preserves complementary partial bits, while conflicting bounds decline augmentation", () => {
  const { ram } = setup();
  let facts = store(ram, true);
  facts = {
    ...facts,
    condition_compare: {
      register: "a",
      width: true,
      origin_state: 1,
      operand: { known_mask: 255, value: 128 },
      active_flags: { negative: false, zero: false, carry: true },
    },
  };
  const low = ram.begin(2, facts, { ...narrow, c: false }),
    byte = low.read(0x900);
  expect(low.knownByte(byte)).toMatchObject({ known_mask: 128, value: 0 });
  const high = ram.begin(3, facts, { ...narrow, c: true });
  expect(high.knownByte(high.read(0x900))).toMatchObject({
    known_mask: 128,
    value: 128,
  });
  const first = ram.begin(4, initialSnesFlowFacts(), narrow),
    f = initialSnesFlowFacts();
  first.write(
    0x902,
    null,
    { kind: "register", register: "a", part: "low" },
    true,
    0,
    { known_mask: 0xf0, value: 0xa0 },
  );
  first.bindRegisterStores(f, ["a_low"]);
  const partial = first.commit(f);
  partial.register_byte_facts = {
    a_low: { known_mask: 15, value: 5, origin_state: 2, origin_byte: 0 },
    a_high: null,
    x_low: null,
    x_high: null,
    y_low: null,
    y_high: null,
    d_low: null,
    d_high: null,
    dbr: null,
  };
  const meet = ram.begin(5, partial, narrow);
  expect(meet.knownByte(meet.read(0x902))).toMatchObject({
    known_mask: 255,
    value: 0xa5,
  });
  const conflict = ram.begin(
      6,
      { ...partial, a_low: 0, register_byte_facts: null },
      narrow,
    ),
    raw = conflict.read(0x902);
  expect(
    conflict.values.capture(raw, 0x902, { known_mask: 0xf0, value: 0xa0 }),
  ).toEqual({ ok: false, error: { kind: "conflicting-read-bounds" } });
  expect(() => conflict.knownByte(raw)).not.toThrow();
  expect(conflict.knownByte(raw)).toMatchObject({
    known_mask: 0xf0,
    value: 0xa0,
  });
});
it("does not turn a prior read snapshot into persistent RAM-only knowledge or accept a non-RAM source", () => {
  const { ram } = setup();
  let facts = store(ram, true);
  facts = { ...facts, a_low: 0xea };
  const first = ram.begin(2, facts, narrow),
    saved = first.read(0x900);
  expect(first.knownByte(saved).value).toBe(0xea);
  const after = { ...facts, a_low: null };
  overwriteSnesRegisterAliases(after, ["a_low"]);
  facts = first.commit(after);
  const next = ram.begin(3, facts, narrow);
  expect(next.knownByte(next.read(0x900))).toMatchObject({
    known_mask: 0,
    value: 0,
  });
  expect(next.knownByte(saved).value).toBe(0xea);
  expect(next.valueOfRead(next.read(0x2140))).toBeNull();
});
it("keeps physical stack matching on historical witnesses even when the actual read value becomes known", () => {
  const { ram, stack } = setup(),
    facts = initialSnesFlowFacts(0x1ff0),
    memory = ram.begin(1, facts, narrow);
  const push = snesInstructionPush(
    instruction([0x48], narrow),
    facts,
    null,
    memory,
    1,
  )!;
  const pushed = stack.push(1, facts, narrow, push.bytes, push.native);
  memory.stackPush(
    pushed.indices.map((i) => stack.bytes[i]!),
    pushed.plan,
    pushed.facts,
    push.value_reads,
  );
  const after = memory.commit(pushed.facts),
    retained = stack.bytes[pushed.indices[0]!]!,
    qualified = ram.begin(2, { ...after, a_low: 0xea }, narrow),
    read = qualified.read(retained.physical_address!);
  expect(qualified.knownByte(read)).toMatchObject({
    known_mask: 255,
    value: 0xea,
  });
  expect(read.value).toBeNull();
  expect(qualified.matchesStackByte(read, retained)).toBe(true);
  expect(qualified.matchesStackByte(read, { ...retained, value: 0xea })).toBe(
    false,
  );
});
it("copies PEI selected high/low values outside the persistent pool, including overlap and native SP zero", () => {
  for (const sp of [0x1ff0, 0x900, 0]) {
    const { ram, stack } = setup();
    let facts = store(ram);
    facts = { ...facts, d_value: 0x900, sp_value: sp };
    const memory = ram.begin(2, facts, wide),
      ins = instruction([0xd4, 0]);
    const access = snesDataAccess(
      ins,
      facts,
      (address) => memory.read(address),
      (byte) => memory.knownByte(byte),
    );
    const push = snesInstructionPush(ins, facts, access.pointer, memory, 2)!;
    expect(push.value_reads).toHaveLength(2);
    expect(push.value_reads?.every((value) => value !== null)).toBe(true);
    const pushed = stack.push(2, facts, wide, push.bytes, push.native);
    memory.stackPush(
      pushed.indices.map((i) => stack.bytes[i]!),
      pushed.plan,
      pushed.facts,
      push.value_reads,
    );
    const after = memory.commit(pushed.facts);
    expect(JSON.stringify(stack.bytes)).not.toContain('"transaction"');
    const check = ram.begin(3, after, wide),
      read = check.read(sp === 0 ? 0 : sp);
    expect(
      check.operandPartition("a", false, [null, check.valueOfRead(read)])[3],
    ).toBe(1);
    if (sp !== 0) {
      const low = check.read((sp - 1) & 65535);
      expect(
        check.operandPartition("a", false, [check.valueOfRead(low), null])[2],
      ).toBe(0);
    }
  }
});
it("retains staged PEI numeric snapshots after DMA overwrites while granting no cross-transaction value refs or RAM destinations", () => {
  for (const sp of [0x420b, 0x420c]) {
    const { ram } = setup();
    let facts = store(ram);
    facts = { ...facts, d_value: 0x900, sp_value: sp, a_low: 0xea, a_high: 1 };
    const pointerRead = ram.begin(2, facts, wide),
      ins = instruction([0xd4, 0]);
    const access = snesDataAccess(
      ins,
      facts,
      (address) => pointerRead.read(address),
      (byte) => pointerRead.knownByte(byte),
    );
    const pointer = access.pointer!;
    facts = pointerRead.commit({ ...facts });
    const dma = ram.begin(3, facts, wide);
    dma.write(0x900, null, { kind: "unknown" });
    dma.write(0x901, null, { kind: "unknown" });
    facts = dma.commit({ ...facts });
    const pushMemory = ram.begin(4, facts, wide),
      push = snesInstructionPush(ins, facts, pointer, pushMemory, 4)!;
    expect(push.value_reads).toEqual([null, null]);
    expect(push.bytes.map((byte) => byte.value)).toEqual([1, 0xea]);
    const plan = planSnesStackWrite(facts, wide, push.bytes, push.native);
    expect(plan.addresses).toEqual([sp, sp - 1]);
    expect(
      plan.addresses.every(
        (address) => address !== null && address >= 0x420a && address <= 0x420c,
      ),
    ).toBe(true);
    expect(pushMemory.write_indices).toHaveLength(0);
    expect(
      pushMemory.commit({ ...facts }).register_ram_aliases,
    ).toBeUndefined();
  }
});
it("materializes partial derived stack-read knowledge at the real pull output", () => {
  const { ram, stack } = setup();
  let facts = store(ram, true);
  facts = {
    ...facts,
    sp_value: 0x8ff,
    register_byte_facts: {
      a_low: { known_mask: 128, value: 128, origin_state: 2, origin_byte: 0 },
      a_high: null,
      x_low: null,
      x_high: null,
      y_low: null,
      y_high: null,
      d_low: null,
      d_high: null,
      dbr: null,
    },
  };
  const memory = ram.begin(3, facts, narrow),
    pulled = snesInstructionPull(
      instruction([0x68], narrow),
      facts,
      stack.bytes,
      stack.frames,
      memory,
      3,
    )!;
  expect(pulled.facts.a_low).toBeNull();
  expect(pulled.facts.register_byte_facts?.a_low).toMatchObject({
    known_mask: 128,
    value: 128,
    origin_state: 3,
    origin_byte: 0,
  });
});
