import { expect, it } from "vitest";
import { SnesDiscoveryRam } from "./snesDiscoveryRam.js";
import { SnesDiscoveryStack } from "./snesDiscoveryStack.js";
import { initialSnesFlowFacts, type SnesFlowFacts } from "./snesControlFlow.js";
import {
  decodeSnesInstruction,
  type SnesCpuByte,
  type SnesCpuDecodeContext,
} from "./snesCpu.js";
import { SnesDiscoveryPrefetch } from "./snesInstructionPrefetch.js";
import { overwriteSnesRegisterAliases } from "./snesRegisterAliases.js";
import { runSnesDmaBusTransfer, snesDmaBusTransfer } from "./snesDma.js";
import { err, ok, type Result } from "./result.js";

const context: SnesCpuDecodeContext = {
  e: false,
  m: true,
  x: true,
  c: false,
};
const required = (result: Result<SnesCpuByte, string>): SnesCpuByte => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const fixture = () => {
  const stack = new SnesDiscoveryStack(),
    ram = new SnesDiscoveryRam(
      (address) =>
        address === 0x2140
          ? ok({ value: 0xdb, file_offset: address })
          : err("Outside authored module bytes"),
      stack,
    ),
    before = initialSnesFlowFacts(0x1ff0),
    memory = ram.begin(1, before, context),
    facts = { ...before };
  memory.write(0x900, null, {
    kind: "register",
    register: "a",
    part: "low",
  });
  memory.write(0x901, null, {
    kind: "register",
    register: "x",
    part: "low",
  });
  memory.bindRegisterStores(facts, ["a_low", "x_low"]);
  return { ram, stack, facts: memory.commit(facts) };
};

it("decodes actual copied opcode and operand values qualified after their unknown writes without changing raw evidence", () => {
  const { ram, stack, facts } = fixture(),
    writes = structuredClone(ram.writes),
    // Incoming branch knowledge refines the same copied classes; it executes no write.
    selected: SnesFlowFacts = { ...facts, a_low: 0xa9, x_value: 0x34 },
    read = ram.begin(2, selected, context),
    raw = read.read(0x900),
    decoded = decodeSnesInstruction(
      ram.reader(selected, context),
      0x7e0900,
      context,
    );
  expect(raw.value).toBeNull();
  expect(read.knownByte(raw)).toMatchObject({ known_mask: 255, value: 0xa9 });
  if (!decoded.ok) throw new Error(decoded.error.message);
  expect(decoded.value.mnemonic).toBe("LDA");
  expect(decoded.value.length).toBe(2);
  expect(decoded.value.source_bytes).toEqual([
    {
      source: "ram",
      cpu_address: 0x7e0900,
      ram_offset: 0x900,
      write_index: 0,
      value: 0xa9,
    },
    {
      source: "ram",
      cpu_address: 0x7e0901,
      ram_offset: 0x901,
      write_index: 1,
      value: 0x34,
    },
  ]);
  expect(raw.value).toBeNull();
  expect(ram.writes).toEqual(writes);
  expect(ram.writes.map((write) => write.value)).toEqual([null, null]);
  expect(stack.bytes).toEqual([]);
  expect(stack.frames).toEqual([]);
  expect(selected.frame_index).toBeNull();
});

it("declines independent equal values, replaced classes, lost carriers and incomplete incoming byte bounds", () => {
  const { ram, facts } = fixture(),
    independent: SnesFlowFacts = { ...facts, x_value: 0xea };
  expect(ram.reader(independent, context)(0x900).ok).toBe(false);
  expect(required(ram.reader(independent, context)(0x901)).value).toBe(0xea);

  const known: SnesFlowFacts = { ...facts, a_low: 0xa9 },
    overwritten = ram.begin(2, known, context);
  overwritten.write(0x900, null, { kind: "unknown" }, true, 0, {
    known_mask: 0xfe,
    value: 0xa8,
  });
  expect(overwritten.fetch(0x900).ok).toBe(false);
  expect(overwritten.knownByte(overwritten.read(0x900))).toMatchObject({
    known_mask: 0xfe,
    value: 0xa8,
  });

  const lost = { ...known };
  overwriteSnesRegisterAliases(lost, ["a_low"]);
  expect(ram.reader(lost, context)(0x900).ok).toBe(false);

  const partial: SnesFlowFacts = {
      ...facts,
      condition_compare: {
        register: "a",
        width: true,
        origin_state: 2,
        operand: { known_mask: 255, value: 128 },
        active_flags: { carry: true, zero: false, negative: false },
      },
    },
    partlyKnown = ram.begin(3, partial, context);
  expect(partlyKnown.knownByte(partlyKnown.read(0x900))).toMatchObject({
    known_mask: 128,
    value: 0,
  });
  expect(partlyKnown.fetch(0x900).ok).toBe(false);
});

it("fetches the actual new writer and class inside a transaction while freezing earlier returned instruction bytes", () => {
  const { ram, facts } = fixture(),
    selected: SnesFlowFacts = { ...facts, a_low: 0xea, x_value: 0xdb },
    memory = ram.begin(2, selected, context),
    earlier = required(memory.fetch(0x900)),
    snapshot = structuredClone(earlier);
  expect(earlier).toEqual({
    source: "ram",
    ram_offset: 0x900,
    write_index: 0,
    value: 0xea,
  });
  memory.write(0x900, null, {
    kind: "register",
    register: "x",
    part: "low",
  });
  expect(required(memory.fetch(0x900))).toEqual({
    source: "ram",
    ram_offset: 0x900,
    write_index: 2,
    value: 0xdb,
  });
  expect(ram.writes[2]?.value).toBeNull();
  expect(earlier).toEqual(snapshot);
});

it("freezes qualified prefetch knowledge before a DMA byte write and never borrows later facts for an unknown capture", () => {
  const { ram, facts } = fixture(),
    selected: SnesFlowFacts = { ...facts, a_low: 0xea },
    memory = ram.begin(2, selected, context),
    raw = memory.read(0x900),
    prefetch = new SnesDiscoveryPrefetch(),
    captured = prefetch.capture(2, raw, memory.knownByte(raw));
  expect(raw.value).toBeNull();
  expect(required(prefetch.opcode(captured, 0x900)).value).toBe(0xea);
  runSnesDmaBusTransfer(snesDmaBusTransfer(0x80, 0x40, 0x900, 0), {
    read: (address) => memory.read(address),
    copy: (address, byte, readIndex) => memory.copy(address, byte, readIndex),
  });
  const lost: SnesFlowFacts = { ...selected, a_low: null };
  overwriteSnesRegisterAliases(lost, ["a_low"]);
  const after = memory.commit(lost);
  expect(required(ram.reader(after, context)(0x900)).value).toBe(0xdb);
  expect(required(prefetch.opcode(captured, 0x900))).toEqual({
    source: "ram",
    ram_offset: 0x900,
    write_index: 0,
    value: 0xea,
  });
  expect(prefetch.records[captured]?.byte).toBe(raw);
  expect(prefetch.records[captured]?.byte.value).toBeNull();
  expect(ram.writes[0]?.value).toBeNull();

  const other = fixture(),
    unknown = other.ram.begin(2, other.facts, context),
    unknownRaw = unknown.read(0x900),
    originalUnknown = prefetch.capture(
      2,
      unknownRaw,
      unknown.knownByte(unknownRaw),
    ),
    later: SnesFlowFacts = { ...other.facts, a_low: 0xea };
  expect(required(other.ram.reader(later, context)(0x900)).value).toBe(0xea);
  expect(prefetch.opcode(originalUnknown, 0x900).ok).toBe(false);
  expect(prefetch.records[originalUnknown]?.byte.value).toBeNull();
});
