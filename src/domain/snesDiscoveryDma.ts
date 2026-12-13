import type { SnesFlowFacts } from "./snesControlFlow.js";
import type { SnesDataByte } from "./snesRam.js";
import {
  snesCpuIoAddress,
  snesDmaRegisterOffset,
  snesDmaChannel,
  snesDmaMutableParts,
  type SnesCpuBusWrite,
  type SnesDmaRegisterWrite,
  type SnesDmaVersion,
  type SnesDmaTrigger,
  type SnesDmaCursor,
} from "./snesDma.js";

/** Private fixed-size register snapshots; public versions retain producer deltas and byte witnesses. */
export class SnesDiscoveryDma {
  readonly writes: SnesDmaRegisterWrite[] = [];
  readonly versions: SnesDmaVersion[] = [];
  readonly triggers: SnesDmaTrigger[] = [];
  readonly cursors: SnesDmaCursor[] = [];
  readonly roots: (readonly (number | null)[])[] = [];
  readonly empty: readonly (number | null)[] = Array<number | null>(128).fill(
    null,
  );
  root(version: number | null): readonly (number | null)[] {
    return version === null ? this.empty : this.roots[version]!;
  }
  value(root: readonly (number | null)[], offset: number): number | null {
    const index = root[offset];
    return index == null ? null : this.writes[index]!.value;
  }
  begin(state: number, facts: SnesFlowFacts): SnesDmaTransaction {
    return new SnesDmaTransaction(this, state, facts);
  }
  cursor(
    state: number,
    trigger: number,
    parent: number | null,
    mask: number | null,
    phase = 0,
  ): number {
    const index = this.cursors.length;
    this.cursors.push({
      index,
      origin_state: state,
      trigger_index: trigger,
      parent_index: parent,
      mask,
      channel: snesDmaChannel(mask),
      phase,
    });
    return index;
  }
  advance(
    state: number,
    cursor: SnesDmaCursor,
    countAfter: number,
  ): number | null {
    const mask =
      countAfter === 0 ? cursor.mask! & ~(1 << cursor.channel!) : cursor.mask!;
    if (mask === 0) return null;
    return this.cursor(
      state,
      cursor.trigger_index,
      cursor.index,
      mask,
      snesDmaChannel(mask) === cursor.channel ? (cursor.phase + 1) & 3 : 0,
    );
  }
}

export class SnesDmaTransaction {
  readonly write_indices: number[] = [];
  readonly trigger_indices: number[] = [];
  readonly hdma_writes: SnesCpuBusWrite[] = [];
  hdma_enable: number | null;
  readonly initial: readonly (number | null)[];
  root: readonly (number | null)[];
  invalidation: string | null = null;
  private committed: number | null = null;
  constructor(
    readonly owner: SnesDiscoveryDma,
    readonly state: number,
    readonly before: SnesFlowFacts,
  ) {
    this.root = this.initial = owner.root(before.dma_version);
    this.hdma_enable = before.hdma_enable;
  }
  value(offset: number): number | null {
    return this.owner.value(this.root, offset);
  }
  read(address: number): SnesDataByte | null {
    const io = snesCpuIoAddress(address);
    if (io === null || io < 0x4300 || io > 0x437f) return null;
    const offset = snesDmaRegisterOffset(address);
    if (offset === null)
      return {
        source: "unavailable",
        cpu_address: address,
        value: null,
        reason: "This DMA register slot is undefined/open bus.",
      };
    return {
      source: "dma-register",
      cpu_address: address,
      register_offset: offset,
      write_index: this.root[offset] ?? null,
      value: this.value(offset),
    };
  }
  record(
    offset: number,
    value: number | null,
    source: SnesDmaRegisterWrite["source"],
  ): void {
    const index = this.owner.writes.length;
    this.owner.writes.push({
      index,
      state_index: this.state,
      register_offset: offset,
      value,
      source,
      definite:
        source.kind === "cpu"
          ? source.write.definite
          : source.kind !== "unresolved",
    });
    this.write_indices.push(index);
    const prior = this.root[offset];
    if (
      prior == null ||
      value === null ||
      this.owner.writes[prior]!.value !== value
    ) {
      const next = [...this.root];
      next[offset] = index;
      this.root = next;
    }
  }
  write(event: SnesCpuBusWrite): boolean {
    const io = snesCpuIoAddress(event.cpu_address);
    if (io === null || io < 0x4300 || io > 0x437f) return false;
    const offset = snesDmaRegisterOffset(event.cpu_address);
    if (offset !== null)
      this.record(offset, event.definite ? event.value : null, {
        kind: "cpu",
        write: event,
      });
    return true;
  }
  intercept(event: SnesCpuBusWrite): {
    handled: boolean;
    invalidate_wram: string | null;
  } {
    const active = this.trigger_indices
      .map((index) => this.owner.triggers[index]!)
      .find((trigger) => trigger.write.value !== 0);
    if (active !== undefined) {
      // A scalar store/RMW has at most two CPU writes; stack phases use separate transactions.
      // The second write consumes the pending step and still reaches its actual bus owner.
      active.grace_write = event;
    }
    const address = snesCpuIoAddress(event.cpu_address);
    if (address === 0x420b) {
      const index = this.owner.triggers.length;
      this.owner.triggers.push({
        index,
        state_index: this.state,
        write: event,
        grace_write: null,
      });
      this.trigger_indices.push(index);
      return { handled: true, invalidate_wram: null };
    }
    if (address === 0x420c) {
      this.hdma_writes.push(event);
      this.hdma_enable =
        event.definite || event.value === this.hdma_enable ? event.value : null;
      if (this.hdma_enable !== 0 && this.before.hdma_schedule === null) {
        const reason =
          "Enabled or unknown HDMA can change WRAM and DMA progress asynchronously.";
        this.invalidate(reason);
        return { handled: true, invalidate_wram: reason };
      }
      return { handled: true, invalidate_wram: null };
    }
    return { handled: this.write(event), invalidate_wram: null };
  }
  invalidate(reason: string): void {
    this.invalidation ??= reason;
    this.root = this.owner.empty;
  }
  invalidateAll(reason: string): void {
    this.invalidate(reason);
    this.hdma_enable = null;
  }
  unresolved(cursor: SnesDmaCursor): void {
    if (this.hdma_enable !== 0)
      this.invalidate(
        "Unqualified HDMA scheduling may change channel register progress.",
      );
    for (let channel = 0; channel < 8; channel++) {
      if (cursor.mask !== null && (cursor.mask & (1 << channel)) === 0)
        continue;
      for (const [part, offset] of snesDmaMutableParts)
        this.record(channel * 16 + offset, null, { kind: "unresolved", part });
    }
  }
  commit(facts: SnesFlowFacts): SnesFlowFacts {
    facts = { ...facts, hdma_enable: this.hdma_enable };
    if (this.root === this.initial)
      return { ...facts, dma_version: this.before.dma_version };
    if (this.committed === null) {
      this.committed = this.owner.versions.length;
      this.owner.versions.push({
        index: this.committed,
        parent_index: this.before.dma_version,
        origin_state: this.state,
      });
      this.owner.roots.push(this.root);
    } else if (this.owner.roots[this.committed] !== this.root)
      throw new Error(
        "One work item must own one committed DMA configuration delta",
      );
    return { ...facts, dma_version: this.committed };
  }
}
