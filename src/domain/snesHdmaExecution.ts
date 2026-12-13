import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesRamTransaction } from "./snesDiscoveryRam.js";
import {
  runSnesDmaBusTransfer,
  snesDmaAValid,
  snesDmaBusTransfer,
  type SnesDmaRegisterWrite,
} from "./snesDma.js";
import type { SnesDataByte } from "./snesRam.js";
import type {
  SnesHdmaCursor,
  SnesHdmaEvent,
  SnesHdmaFlags,
  SnesHdmaStep,
} from "./snesHdma.js";

const lengths = [1, 2, 2, 4, 4, 4, 2, 4] as const;
type Next = Pick<SnesHdmaCursor, "stage" | "channel" | "byte_index">;

/** One bounded HDMA control operation or one bus byte; CPU instructions never run inside an event. */
class SnesHdmaWork {
  readonly owner;
  readonly dma;
  readonly step: SnesHdmaStep;
  readonly reads: SnesDataByte[] = [];
  flags: SnesHdmaFlags | null;
  next: Next | null = null;
  reason: string | null = null;
  missing: number[] = [];
  constructor(
    readonly state: number,
    readonly facts: SnesFlowFacts,
    readonly event: SnesHdmaEvent,
    readonly memory: SnesRamTransaction,
    readonly read: (address: number) => SnesDataByte,
  ) {
    this.owner = memory.owner.hdma;
    this.dma = memory.dma;
    this.flags = this.owner.flags(facts.hdma_version);
    this.step = {
      cursor_index: facts.hdma_cursor,
      event_index: facts.hdma_event_index,
      kind: "event-start",
      channel: null,
      table_address: null,
      transfer: null,
    };
  }
  get mask(): number {
    return this.facts.hdma_enable!;
  }
  get channel(): number {
    return this.step.channel!;
  }
  value(offset: number): number | null {
    return this.dma.value(this.channel * 16 + offset);
  }
  require(...offsets: number[]): boolean {
    this.missing = offsets
      .filter((offset) => this.value(offset) === null)
      .map((offset) => this.channel * 16 + offset);
    if (this.missing.length === 0) return true;
    this.reason =
      "HDMA requires current-path channel register witnesses for this operation.";
    return false;
  }
  word(offset: number): number {
    return this.value(offset)! | (this.value(offset + 1)! << 8);
  }
  record(
    offset: number,
    value: number | null,
    part: Extract<SnesDmaRegisterWrite["source"], { kind: "hdma" }>["part"],
    read_index: number | null = null,
  ): void {
    this.dma.record(this.channel * 16 + offset, value, {
      kind: "hdma",
      part,
      read_index,
    });
  }
  table(word: number): void {
    this.record(8, word & 255, "table-low");
    this.record(9, word >>> 8, "table-high");
  }
  active(channel: number): boolean {
    return (
      (this.mask & (1 << channel)) !== 0 &&
      (this.flags!.completed_mask & (1 << channel)) === 0
    );
  }
  select(stage: "setup" | "transfer" | "advance", first: number): void {
    for (let channel = first; channel < 8; channel++) {
      const bit = 1 << channel;
      if (
        (this.mask & bit) === 0 ||
        (stage !== "setup" && !this.active(channel))
      )
        continue;
      if (
        stage === "transfer" &&
        (this.flags!.initialized_mask & bit) !== 0 &&
        (this.flags!.transfer_mask & bit) === 0
      )
        continue;
      this.next = { stage, channel, byte_index: 0 };
      return;
    }
    if (stage === "transfer") this.select("advance", 0);
    else this.next = null;
  }
  postReload(): void {
    this.select(
      this.event.kind === "frame-start" ? "setup" : "advance",
      this.channel + 1,
    );
  }
  readTable(): SnesDataByte {
    const address = (this.value(4)! << 16) | this.word(8);
    this.step.table_address = address;
    const byte: SnesDataByte = snesDmaAValid(address)
      ? this.read(address)
      : {
          source: "dma-blocked",
          cpu_address: address,
          value: 0,
          reason: "a-bus-register",
        };
    this.reads.push(byte);
    return byte;
  }
  start(): void {
    if (this.facts.hdma_enable === null) {
      this.reason =
        "The HDMA enable mask is unknown at the caller-qualified event.";
      return;
    }
    if (this.event.kind === "frame-start") {
      this.flags = {
        initialized_mask: this.mask,
        completed_mask: 0,
        transfer_mask: this.mask,
      };
      this.select("setup", 0);
    } else if (this.mask === 0) this.next = null;
    else if (this.flags === null)
      this.reason =
        "A scanline requires an established HDMA frame and channel progress; initial internal flags are unknown.";
    else this.select("transfer", 0);
  }
  setup(): void {
    if (!this.require(2, 3)) return;
    this.table(this.word(2));
    this.record(10, 0, "line-counter");
    this.next = { stage: "descriptor", channel: this.channel, byte_index: 0 };
  }
  reload(descriptor: boolean): void {
    if (!this.require(...(descriptor ? [0, 4, 8, 9] : [4, 8, 9, 10]))) return;
    descriptor ||= (this.value(10)! & 127) === 0;
    if (descriptor && !this.require(0, 4, 8, 9)) return;
    this.step.kind = descriptor ? "descriptor" : "dummy";
    const byte = this.readTable();
    if (!descriptor) {
      this.postReload();
      return;
    }
    this.record(10, byte.value, "line-counter", 0);
    this.table((this.word(8) + 1) & 65535);
    if (byte.value === null) {
      this.reason =
        "The examined HDMA line descriptor is unknown; termination, repeat and remaining transfers cannot be selected.";
      return;
    }
    const bit = 1 << this.channel;
    this.flags!.completed_mask =
      byte.value === 0
        ? this.flags!.completed_mask | bit
        : this.flags!.completed_mask & ~bit;
    this.flags!.transfer_mask =
      byte.value === 0
        ? this.flags!.transfer_mask & ~bit
        : this.flags!.transfer_mask | bit;
    if ((this.value(0)! & 64) !== 0)
      this.next = {
        stage: "indirect-low",
        channel: this.channel,
        byte_index: 0,
      };
    else this.postReload();
  }
  indirectLow(): void {
    if (!this.require(4, 8, 9)) return;
    const byte = this.readTable();
    // The partially latched low byte is not hardware-qualified (ares also flags this latch as uncertain).
    // Only the second pointer read establishes the full little-endian address.
    this.record(5, null, "indirect-low");
    this.record(6, byte.value, "indirect-high", 0);
    this.table((this.word(8) + 1) & 65535);
    const completed = (this.flags!.completed_mask & (1 << this.channel)) !== 0;
    const later =
      this.mask & ~this.flags!.completed_mask & (255 << (this.channel + 1));
    if (completed && later === 0) this.postReload();
    else
      this.next = {
        stage: "indirect-high",
        channel: this.channel,
        byte_index: 0,
      };
  }
  indirectHigh(): void {
    if (!this.require(4, 8, 9)) return;
    const byte = this.readTable(),
      low = this.value(6);
    this.record(5, low, "indirect-low");
    this.record(6, byte.value, "indirect-high", 0);
    this.table((this.word(8) + 1) & 65535);
    this.postReload();
  }
  transfer(phase: number): void {
    if (!this.require(0)) return;
    const indirect = (this.value(0)! & 64) !== 0;
    if (!this.require(0, 1, ...(indirect ? [5, 6, 7] : [4, 8, 9]))) return;
    const offset = indirect ? 5 : 8;
    const transfer = snesDmaBusTransfer(
      this.value(0)!,
      this.value(1)!,
      (this.value(indirect ? 7 : 4)! << 16) | this.word(offset),
      phase,
    );
    this.step.transfer = transfer;
    this.reads.push(
      ...runSnesDmaBusTransfer(transfer, {
        read: this.read,
        copy: (address, byte, read_index) =>
          this.memory.copy(address, byte, read_index),
      }),
    );
    const next = (this.word(offset) + 1) & 65535;
    if (indirect) {
      this.record(5, next & 255, "indirect-low");
      this.record(6, next >>> 8, "indirect-high");
    } else this.table(next);
    if (phase + 1 < lengths[transfer.mode]!)
      this.next = {
        stage: "transfer",
        channel: this.channel,
        byte_index: phase + 1,
      };
    else this.select("transfer", this.channel + 1);
  }
  advance(): void {
    if (!this.require(10)) return;
    const counter = (this.value(10)! - 1) & 255,
      bit = 1 << this.channel;
    this.record(10, counter, "line-counter");
    this.flags!.transfer_mask =
      (counter & 128) !== 0
        ? this.flags!.transfer_mask | bit
        : this.flags!.transfer_mask & ~bit;
    this.next = { stage: "reload", channel: this.channel, byte_index: 0 };
  }
  run() {
    const cursor =
      this.facts.hdma_cursor === null
        ? undefined
        : this.owner.cursors[this.facts.hdma_cursor];
    if (this.facts.hdma_cursor !== null && cursor === undefined)
      this.reason = "HDMA work requires an earlier admitted cursor.";
    else if (cursor === undefined) this.start();
    else {
      this.step.channel = cursor.channel;
      this.step.kind = cursor.stage === "reload" ? "context" : cursor.stage;
      if (
        this.facts.hdma_enable === null ||
        this.flags === null ||
        (this.flags.initialized_mask & (1 << cursor.channel)) === 0
      )
        this.reason =
          "This HDMA channel has no established frame progress; enabling an uninitialized channel mid-frame cannot supply transfer facts.";
      else
        switch (cursor.stage) {
          case "setup":
            this.setup();
            break;
          case "descriptor":
            this.reload(true);
            break;
          case "indirect-low":
            this.indirectLow();
            break;
          case "indirect-high":
            this.indirectHigh();
            break;
          case "transfer":
            this.transfer(cursor.byte_index);
            break;
          case "advance":
            this.advance();
            break;
          case "reload":
            this.reload(false);
            break;
        }
    }
    if (this.reason !== null) {
      this.flags = null;
      this.next = null;
      this.dma.invalidate(this.reason);
      this.memory.unknownWrite(this.reason, { dmaConfiguration: "preserved" });
    }
    const continuing = this.next !== null;
    const facts = this.memory.stackAfter(this.facts);
    facts.hdma_version = this.owner.commit(
      this.state,
      this.facts.hdma_version,
      this.flags,
    );
    facts.hdma_cursor =
      this.next === null
        ? null
        : this.owner.cursor(
            this.state,
            this.facts.hdma_cursor,
            this.facts.hdma_event_index,
            this.next.stage,
            this.next.channel,
            this.next.byte_index,
          );
    facts.hdma_event_index += continuing ? 0 : 1;
    return {
      step: this.step,
      reads: this.reads,
      facts,
      outcome:
        this.reason !== null
          ? ("unresolved" as const)
          : continuing
            ? ("continue" as const)
            : ("complete" as const),
      message: this.reason,
      missing_registers: this.missing,
      effects:
        this.reason !== null
          ? [this.reason]
          : this.memory.clobbersStack
            ? ["HDMA writes may overwrite protected stack bytes."]
            : [],
    };
  }
}

export const runSnesHdmaStep = (
  state: number,
  facts: SnesFlowFacts,
  event: SnesHdmaEvent,
  memory: SnesRamTransaction,
  read = (address: number) => memory.read(address),
) => new SnesHdmaWork(state, facts, event, memory, read).run();
