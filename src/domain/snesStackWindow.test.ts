import { expect, it } from "vitest";
import {
  initialSnesFlowFacts,
  snesFlowInstructionSchema,
  type SnesStackByte,
} from "./snesControlFlow.js";
import {
  SnesDiscoveryStack,
  pullSnesStack,
  type SnesStackAccess,
  type SnesStackPushByte,
} from "./snesDiscoveryStack.js";
import { decodeSnesDiscoveryInstruction } from "./snesDiscoveryFetch.js";
import { err, ok } from "./result.js";
import { snesValueBits } from "./snesByteBits.js";
import {
  SnesDiscoveryRam,
  type SnesRamTransaction,
} from "./snesDiscoveryRam.js";

const context = { e: false, m: true, x: true, c: true } as const;

it("bounds partial stack value versions while preserving each push identity and alias retirement", () => {
  const bits = { known_mask: 0x7f, value: 0x6b };
  const value: SnesStackPushByte = {
    value: null,
    byte_facts: { ...bits, origin_state: 0, origin_byte: 0 },
    role: "data",
    frame_index: null,
    status_context: null,
    status_interrupt_disable: null,
    status_decimal_mode: null,
    status_emulation_break: null,
    status_condition_flags: null,
  };
  for (const count of [128, 256, 512]) {
    const stack = new SnesDiscoveryStack();
    const ram = new SnesDiscoveryRam(() => err("No ROM"), stack);
    let facts = initialSnesFlowFacts(0x1ff0),
      version: number | null = null;
    for (let iteration = 0; iteration < count; iteration++) {
      const state = iteration * 3;
      const pushed = stack.push(state, facts, context, [value]);
      expect(pushed.plan.reason).toBeNull();
      const memory = ram.begin(state, facts, context);
      memory.stackPush(
        pushed.indices.map((i) => stack.bytes[i]!),
        pushed.plan,
      );
      facts = memory.commit(pushed.facts);
      if (iteration === 0) version = facts.ram_version;
      expect(facts.ram_version).toBe(version);
      const physical = ram.writes[memory.write_indices[0]!]!;
      expect(physical.source).toEqual({
        kind: "stack",
        stack_index: pushed.indices[0],
      });
      expect(physical.state_index).toBe(state);
      const alias = iteration % 2 === 1;
      if (alias) {
        const overwrite = ram.begin(state + 1, facts, context);
        overwrite.write(
          0x7e1ff0,
          null,
          { kind: "register", register: "a", part: "low" },
          true,
          0,
          bits,
        );
        facts = overwrite.commit(overwrite.stackAfter(facts));
        expect(facts.stack_height).toBe(0);
      }
      const reading = ram.begin(state + 2, facts, context);
      const pulled = pullSnesStack(
        facts,
        context,
        stack.bytes,
        stack.frames,
        reading,
        state + 2,
        1,
      );
      expect(pulled.stack_slots).toEqual(alias ? [null] : pushed.indices);
      expect(pulled.data_reads[0]).toMatchObject({
        value: null,
        write_index: 0,
      });
      expect(reading.knownByte(pulled.data_reads[0]!)).toMatchObject(bits);
      facts = reading.commit(pulled.facts);
      expect(facts.stack_height).toBe(0);
      expect(facts.sp_value).toBe(0x1ff0);
      expect(facts.ram_version).toBe(version);
    }
    expect(ram.versions.length).toBe(1);
    expect(ram.writes.length).toBe(count + count / 2);
    expect(stack.bytes.length).toBe(count);
  }
});

const setup = (count: number) => {
  const instruction = decodeSnesDiscoveryInstruction(
    (address) => {
      const value = [0x20, 0, 0x81][address - 0x8000];
      return value === undefined
        ? err("Outside literal JSR")
        : ok({ value, file_offset: address });
    },
    0x8000,
    context,
    initialSnesFlowFacts(0x1ff0),
  );
  if (!instruction.ok) throw new Error(instruction.error.reason);
  const flowInstruction = snesFlowInstructionSchema.parse(instruction.value);
  const stack = new SnesDiscoveryStack();
  const called = stack.call(0, flowInstruction, initialSnesFlowFacts(0x1ff0));
  const value: SnesStackPushByte = {
    value: 42,
    byte_facts: null,
    status_context: null,
    status_interrupt_disable: null,
    status_decimal_mode: null,
    status_emulation_break: null,
    status_condition_flags: null,
    frame_index: null,
    role: "data",
  };
  const pushed = stack.push(
    1,
    called.facts,
    context,
    Array.from({ length: count }, () => value),
  );
  const slots = new Map(
    stack.bytes.map((byte) => [byte.physical_address, byte]),
  );
  const memory: SnesStackAccess = {
    read: (address) => {
      const byte = slots.get(address);
      if (byte === undefined) throw new Error("Outside authored stack");
      return {
        source: "ram",
        cpu_address: address,
        ram_offset: address,
        write_index: byte.index,
        value: byte.value,
      };
    },
    matchesStackByte: (byte, retained) =>
      byte.source === "ram" && byte.write_index === retained.index,
    knownByte: (byte) => snesValueBits(byte.value),
    unlocatedRead: () => {
      throw new Error("No unlocated stack reads");
    },
  };
  let reads = 0;
  const pool: SnesStackByte[] = new Proxy(stack.bytes, {
    get: (target, key, receiver) => {
      if (typeof key === "string" && /^\d+$/u.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  return {
    stack,
    instruction: flowInstruction,
    facts: pushed.facts,
    slots,
    memory,
    pool,
    reads: () => reads,
  };
};

it("pops long ordinary data without repeatedly walking an unchanged ancestor frame", () => {
  for (const count of [512, 1024, 2048]) {
    const setupStack = setup(count);
    let facts = setupStack.facts;
    for (let i = 0; i < count; i++) {
      const result = pullSnesStack(
        facts,
        context,
        setupStack.pool,
        setupStack.stack.frames,
        setupStack.memory,
        i + 2,
        1,
      );
      expect(result.bytes.map((byte) => byte.value)).toEqual([42]);
      expect(result.facts.frame_index).toBe(0);
      facts = result.facts;
    }
    expect(facts.stack_height).toBe(2);
    expect(setupStack.reads()).toBeLessThanOrEqual(count * 3);
  }
});

it("returns through repeated callees without rescanning an unchanged deep caller segment", () => {
  const fixture = setup(1024);
  let facts = fixture.facts;
  for (let iteration = 0; iteration < 32; iteration++) {
    const call = fixture.stack.call(iteration + 2, fixture.instruction, facts);
    const frame = fixture.stack.frames[call.frame!]!;
    for (const index of frame.stack_indices) {
      const byte = fixture.stack.bytes[index]!;
      fixture.slots.set(byte.physical_address, byte);
    }
    const result = pullSnesStack(
      call.facts,
      context,
      fixture.pool,
      fixture.stack.frames,
      fixture.memory,
      iteration + 40,
      2,
    );
    expect(result.facts.stack_index).toBe(fixture.facts.stack_index);
    expect(result.facts.stack_height).toBe(1026);
    expect(result.facts.frame_index).toBe(0);
    facts = result.facts;
  }
  expect(fixture.reads()).toBeLessThanOrEqual(32 * 4);
});

it("bounds later RAM alias queries by the surviving segment instead of retired stack history", () => {
  const operations: [string, (memory: SnesRamTransaction) => void][] = [
    ["physical", (memory) => memory.write(0x7e1ff0, 0, { kind: "zero" })],
    [
      "range",
      (memory) => memory.invalidate(0x1fe0, 0x1ff0, "Retired coordinates"),
    ],
    [
      "sparse",
      (memory) =>
        memory.writeUnlocatedBank(
          0x7e,
          { known_mask: 0xffdf, value: 0x1f80 },
          "Retired sparse coordinates",
        ),
    ],
    [
      "port-domain",
      (memory) => {
        memory.port.unlocatedRead(0x2180, "definite");
        memory.write(0x2180, 0, { kind: "zero" });
      },
    ],
  ];
  const measured: {
    count: number;
    retained: number;
    kind: string;
    reads: number;
  }[] = [];
  for (const count of [512, 1024, 2048])
    for (const retained of [0, 64])
      for (const [kind, run] of operations) {
        const fixture = setup(count);
        const before = {
          ...fixture.facts,
          wram_address_low: null,
          wram_address_mid: 0x1f,
          wram_address_high: 0,
        };
        const ram = new SnesDiscoveryRam(() => err("No ROM"), {
          bytes: fixture.pool,
          frames: fixture.stack.frames,
        });
        const transaction = ram.begin(2, before, context);
        const cut = before.sp_value! + 1 + retained;
        transaction.invalidate(
          cut,
          cut + 1,
          "Retire this saved byte and older identities",
        );
        const prior = fixture.reads();
        run(transaction);
        measured.push({
          count,
          retained,
          kind,
          reads: fixture.reads() - prior,
        });
        const after = transaction.stackAfter(before);
        expect(after.stack_height).toBe(retained);
        expect(after.stack_index).toBe(
          retained === 0 ? null : before.stack_index,
        );
        expect(after.frame_index).toBeNull();
        expect(before.stack_height).toBe(count + 2);
        expect(before.frame_index).toBe(0);
      }
  expect(measured.filter((row) => row.reads !== row.retained)).toEqual([]);
});

it("does not traverse retired stack bytes after a full clobber and later fresh writes", () => {
  const measured: { count: number; reads: number }[] = [];
  for (const count of [512, 1024, 2048]) {
    const fixture = setup(count);
    const ram = new SnesDiscoveryRam(() => err("No ROM"), {
      bytes: fixture.pool,
      frames: fixture.stack.frames,
    });
    const transaction = ram.begin(2, fixture.facts, context);
    transaction.unknownWrite("Retire the whole protected segment");
    const prior = fixture.reads();
    transaction.write(0x7e1ff0, 0, { kind: "zero" });
    transaction.write(0x7e1fef, 0, { kind: "zero" });
    measured.push({ count, reads: fixture.reads() - prior });
    expect(transaction.stackAfter(fixture.facts).stack_height).toBe(0);
    expect(ram.read(transaction.root, 0x7e1ff0)).toMatchObject({
      value: 0,
      write_index: transaction.write_indices[0],
    });
    expect(ram.read(transaction.root, 0x7e1fef)).toMatchObject({
      value: 0,
      write_index: transaction.write_indices[1],
    });
  }
  expect(measured.filter((row) => row.reads !== 0)).toEqual([]);
});
