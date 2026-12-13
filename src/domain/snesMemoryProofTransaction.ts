import { isDeepStrictEqual } from "node:util";
import type {
  SnesCodeDiscovery,
  SnesExaminedState,
} from "./snesCodeDiscovery.js";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesDataByte } from "./snesRam.js";
import type { SnesFlowInstruction } from "./snesControlFlow.js";
import {
  SnesDiscoveryRam,
  type SnesRamTransaction,
} from "./snesDiscoveryRam.js";
import { err, ok } from "./result.js";
import { SnesDiscoveryPrefetch } from "./snesInstructionPrefetch.js";

type Issue = (path: (string | number)[], message: string) => void;

/** Replay ordered bus accesses against private path roots; retained ROM bytes are the external input. */
export class SnesMemoryProof {
  readonly memory: SnesDiscoveryRam;
  readonly prefetch = new SnesDiscoveryPrefetch();
  private current: SnesMemoryProofTransaction | null = null;
  constructor(
    readonly graph: SnesCodeDiscovery,
    readonly issue: Issue,
  ) {
    this.memory = new SnesDiscoveryRam(
      (address) => {
        const current = this.current;
        const byte = current?.reading;
        if (byte != null) {
          return byte.source === "rom" && byte.cpu_address === address
            ? ok({ file_offset: byte.file_offset, value: byte.value })
            : err(
                byte.source === "unavailable"
                  ? byte.reason
                  : "Missing retained ROM source",
              );
        }
        const write = current?.state.other_writes[current.otherPosition++];
        if (write === undefined || write.cpu_address !== address)
          issue(
            ["states", current?.state.index ?? 0, "other_writes"],
            "Every other bus write must retain its original address and mapping admission.",
          );
        return write?.admission === "rom-ignored"
          ? ok({ file_offset: 0, value: 0 })
          : err("Unmodeled bus destination");
      },
      { bytes: graph.stack_bytes, frames: graph.call_frames },
      { states: graph.states, cursors: graph.stack_bus_cursors },
    );
    for (const schedule of graph.hdma_schedules)
      this.memory.hdma.schedule(schedule.root_input_index, schedule.events);
  }
  begin(state: SnesExaminedState): SnesMemoryProofTransaction {
    let facts = state.facts;
    for (const [field, roots] of [
      ["ram_version", this.memory.roots],
      ["dma_version", this.memory.dma.roots],
    ] as const) {
      const version = facts[field];
      if (version !== null && roots[version] === undefined) {
        this.issue(
          ["states", state.index, "facts", field],
          "Memory facts must identify an earlier committed path version.",
        );
        facts = { ...facts, [field]: null };
      }
    }
    const current = new SnesMemoryProofTransaction(
      this,
      state,
      this.memory.begin(state.index, facts, state.context),
    );
    this.current = current;
    return current;
  }
  finish(): void {
    for (const [field, expected] of [
      ["ram_writes", this.memory.writes],
      ["ram_versions", this.memory.versions],
      ["dma_register_writes", this.memory.dma.writes],
      ["dma_versions", this.memory.dma.versions],
      ["dma_triggers", this.memory.dma.triggers],
      ["dma_cursors", this.memory.dma.cursors],
      ["prefetches", this.prefetch.records],
      ["hdma_schedules", this.memory.hdma.schedules],
      ["hdma_versions", this.memory.hdma.versions],
      ["hdma_cursors", this.memory.hdma.cursors],
    ] as const)
      if (!isDeepStrictEqual(this.graph[field], expected))
        this.issue(
          [field],
          "Every memory delta, trigger and cursor must have its exact examined producer and path-local byte witnesses.",
        );
  }
}

export class SnesMemoryProofTransaction {
  reading: SnesDataByte | null = null;
  otherPosition = 0;
  readPosition = 0;
  pointerPosition = 0;
  constructor(
    readonly owner: SnesMemoryProof,
    readonly state: SnesExaminedState,
    readonly memory: SnesRamTransaction,
  ) {}
  retainedRead(address: number, byte: SnesDataByte | undefined): SnesDataByte {
    if (byte === undefined || byte.cpu_address !== address)
      this.owner.issue(
        ["states", this.state.index],
        "Each bus read must retain its byte in hardware address order.",
      );
    this.reading = byte ?? {
      source: "unavailable",
      cpu_address: address,
      value: null,
      reason: "Missing retained source",
    };
    const expected = this.memory.read(address);
    this.reading = null;
    if (!isDeepStrictEqual(expected, byte))
      this.owner.issue(
        ["states", this.state.index],
        "Bus reads must retain the current path's RAM, port or DMA-register witness and exact access effect.",
      );
    return expected;
  }
  read(address: number): SnesDataByte {
    return this.retainedRead(
      address,
      this.state.data_reads[this.readPosition++],
    );
  }
  readPointer(address: number): SnesDataByte {
    return this.retainedRead(
      address,
      this.state.data_pointer?.source_bytes[this.pointerPosition++],
    );
  }
  private retainedRelative(
    displacement: number,
    pointer: boolean,
  ): SnesDataByte | null {
    const expected = this.memory.readStackRelative(displacement);
    if (expected === null) return null;
    const byte = pointer
      ? this.state.data_pointer?.source_bytes[this.pointerPosition++]
      : this.state.data_reads[this.readPosition++];
    if (!isDeepStrictEqual(expected, byte))
      this.owner.issue(
        ["states", this.state.index],
        "A stack-relative read must retain its exact current owned byte and word displacement without inventing a physical address.",
      );
    return expected;
  }
  readStackRelative(displacement: number): SnesDataByte | null {
    return this.retainedRelative(displacement, false);
  }
  readPointerRelative(displacement: number): SnesDataByte | null {
    return this.retainedRelative(displacement, true);
  }
  fetch(
    address: number,
    byte: SnesFlowInstruction["source_bytes"][number] | undefined,
    unavailable: string,
  ) {
    this.reading =
      byte === undefined
        ? {
            source: "unavailable",
            cpu_address: address,
            value: null,
            reason: unavailable,
          }
        : "source" in byte
          ? byte
          : { ...byte, source: "rom" };
    const expected = this.memory.fetch(address);
    this.reading = null;
    if (
      expected.ok
        ? !isDeepStrictEqual({ cpu_address: address, ...expected.value }, byte)
        : byte !== undefined
    )
      this.owner.issue(
        ["states", this.state.index, "source_bytes"],
        "A stack phase fetch must retain its exact current-path byte or actual unavailable boundary.",
      );
    return expected;
  }
  matchesStackByte: SnesRamTransaction["matchesStackByte"] = (...args) =>
    this.memory.matchesStackByte(...args);
  knownByte: SnesRamTransaction["knownByte"] = (byte) =>
    this.memory.knownByte(byte);
  stackProducer: SnesRamTransaction["stackProducer"] = (state) =>
    this.memory.stackProducer(state);
  statusSource: SnesRamTransaction["statusSource"] = (state) =>
    this.memory.statusSource(state);
  write: SnesRamTransaction["write"] = (...args) => this.memory.write(...args);
  copy: SnesRamTransaction["copy"] = (...args) => this.memory.copy(...args);
  unknownWrite: SnesRamTransaction["unknownWrite"] = (...args) =>
    this.memory.unknownWrite(...args);
  writeUnlocatedBank: SnesRamTransaction["writeUnlocatedBank"] = (...args) =>
    this.memory.writeUnlocatedBank(...args);
  invalidate: SnesRamTransaction["invalidate"] = (...args) =>
    this.memory.invalidate(...args);
  invalidateStackRelative: SnesRamTransaction["invalidateStackRelative"] = (
    ...args
  ) => this.memory.invalidateStackRelative(...args);
  unlocatedRead: SnesRamTransaction["unlocatedRead"] = (...args) =>
    this.memory.unlocatedRead(...args);
  valueOfRead: SnesRamTransaction["valueOfRead"] = (...args) =>
    this.memory.valueOfRead(...args);
  operandPartition: SnesRamTransaction["operandPartition"] = (...args) =>
    this.memory.operandPartition(...args);
  bindRegisterReads: SnesRamTransaction["bindRegisterReads"] = (...args) =>
    this.memory.bindRegisterReads(...args);
  bindRegisterStores: SnesRamTransaction["bindRegisterStores"] = (...args) =>
    this.memory.bindRegisterStores(...args);
  joinRegisterValues: SnesRamTransaction["joinRegisterValues"] = (...args) =>
    this.memory.joinRegisterValues(...args);
  finish(facts: SnesFlowFacts): SnesFlowFacts {
    const after = this.memory.commit(facts);
    for (const field of ["register_aliases", "register_ram_aliases"] as const)
      if (!isDeepStrictEqual(this.state.facts_after[field], after[field]))
        this.owner.issue(
          ["states", this.state.index, "facts_after", field],
          "Current byte equalities must follow actual register assignments and ordered physical RAM reads, writes, copies and invalidations; saved status and value witnesses grant no equality.",
        );
    if (
      !isDeepStrictEqual(
        this.state.facts_after.wram_address_domain,
        after.wram_address_domain,
      )
    )
      this.owner.issue(
        ["states", this.state.index, "facts_after", "wram_address_domain"],
        "WRAM cursor domains must follow the ordered definite and possible bus accesses.",
      );
    for (const field of [
      "ram_version",
      "dma_version",
      "hdma_enable",
      "wram_address_low",
      "wram_address_mid",
      "wram_address_high",
    ] as const)
      if (this.state.facts_after[field] !== after[field])
        this.owner.issue(
          ["states", this.state.index, "facts_after", field],
          "Memory facts must follow the ordered bus accesses and retain their committed path identity.",
        );
    for (const [field, expected] of [
      ["ram_writes", this.memory.write_indices],
      ["io_writes", this.memory.io_writes],
      ["other_writes", this.memory.other_writes],
      ["ram_invalidations", this.memory.invalidations],
      ["dma_register_writes", this.memory.dma.write_indices],
      ["dma_invalidation", this.memory.dma.invalidation],
      ["dma_triggers", this.memory.dma.trigger_indices],
      ["hdma_writes", this.memory.dma.hdma_writes],
    ] as const)
      if (!isDeepStrictEqual(this.state[field], expected))
        this.owner.issue(
          ["states", this.state.index, field],
          "Retained bus effects must preserve their exact order, source, uncertainty and producer identity.",
        );
    if (this.otherPosition !== this.state.other_writes.length)
      this.owner.issue(
        ["states", this.state.index, "other_writes"],
        "Other bus writes must belong to an examined access.",
      );
    return after;
  }
}
