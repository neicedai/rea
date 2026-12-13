import type { SnesFlowFacts, SnesStackByte } from "./snesControlFlow.js";
import type { SnesCpuDecodeContext, SnesInstruction } from "./snesCpu.js";
import type { SnesRamFootprint } from "./snesRam.js";
import { snesStackIntactPrefix } from "./snesDiscoveryStack.js";
import { snesWramOffset } from "./snesMemory.js";
import { snesStackBytePositions } from "./snesStackPosition.js";
import {
  snesStackPointerBits,
  snesStackPointerDomain,
} from "./snesStackPointer.js";
import {
  snesStackPointerDomainIntersects,
  snesStackPointerDomainIsPage01,
} from "./snesStackPointerDomain.js";

export interface SnesStackBusPositions {
  readonly cursors: readonly { readonly operation_state: number }[];
  readonly states: readonly {
    readonly facts: SnesFlowFacts;
    readonly facts_after?: SnesFlowFacts;
    readonly context: SnesCpuDecodeContext;
    readonly status?: string;
    readonly instruction?: SnesInstruction;
  }[];
}

/** Current ownership and position are path-local; historical stack bytes keep their original coordinates. */
export class SnesStackView {
  private readonly facts: SnesFlowFacts;
  private readonly context: SnesCpuDecodeContext;
  private readonly ancestry: SnesStackByte[] = [];
  private opaquePositions: {
    addresses: Map<number, { byte: SnesStackByte; depth: number }>;
    offsets: Map<number, { byte: SnesStackByte; depth: number }>;
  } | null = null;
  private indexedDepth = 0;
  private indexedOffset = 0;
  private positions: ReturnType<typeof snesStackBytePositions> | null = null;
  private head: number | null;
  constructor(
    private readonly bytes: readonly SnesStackByte[],
    facts: SnesFlowFacts,
    context: SnesCpuDecodeContext,
    bus?: SnesStackBusPositions,
  ) {
    this.head = facts.stack_index;
    if (facts.stack_bus_cursor === null) {
      this.facts = facts;
      this.context = context;
      return;
    }
    const cursor = bus?.cursors[facts.stack_bus_cursor];
    const start =
      cursor === undefined ? undefined : bus?.states[cursor.operation_state];
    // Pending physical pushes move SP but have not joined the owned segment yet.
    if (
      start !== undefined &&
      start.facts.stack_index === facts.stack_index &&
      start.facts.stack_height >= facts.stack_height
    ) {
      this.facts = { ...start.facts, stack_height: facts.stack_height };
      this.context = start.context;
    } else {
      this.facts = { ...facts, sp_value: null, sp_bits: null, sp_domain: null };
      this.context = { e: null, m: null, x: null, c: null };
    }
  }
  intactPrefix(
    footprint: SnesRamFootprint,
    height: number,
    displacement?: number,
  ): number {
    return snesStackIntactPrefix(
      { ...this.facts, stack_height: height },
      this.context,
      this.bytes,
      [footprint],
      displacement,
    );
  }
  read(address: number, height: number): SnesStackByte | undefined {
    const offset = snesWramOffset(address);
    if (offset === null || offset >= 0x2000 || height === 0) return undefined;
    if (
      this.facts.stack_anchor === null &&
      snesStackPointerBits(this.facts, this.context).known_mask !== 65535
    )
      return undefined;
    const found = this.indexOpaque().addresses.get(offset);
    return found !== undefined && found.depth < height ? found.byte : undefined;
  }
  /** d,S uses word addition even when ordinary emulation pushes wrap within page 01. */
  readRelative(
    displacement: number,
    height: number,
  ): SnesStackByte | undefined {
    if (displacement < 0 || displacement > 256) return undefined;
    if (this.facts.stack_anchor !== null) {
      const sp = snesStackPointerBits(this.facts, this.context);
      if (sp.known_mask === 65535)
        return this.read((sp.value + displacement) & 65535, height);
    }
    if (this.context.e !== false) {
      const domain = snesStackPointerDomain(this.facts, this.context);
      if (
        !snesStackPointerDomainIsPage01(domain) ||
        displacement === 256 ||
        (displacement === 0 && this.context.e === null) ||
        (displacement > 0 &&
          snesStackPointerDomainIntersects(domain, 0x200 - displacement, 0x200))
      )
        return undefined;
    }
    const found = this.indexOpaque(
      displacement || (this.context.e === true ? 256 : 65536),
    ).offsets.get(displacement);
    return found !== undefined && found.depth < height ? found.byte : undefined;
  }
  private indexOpaque(limit?: number) {
    const indexed = (this.opaquePositions ??= {
      addresses: new Map(),
      offsets: new Map(),
    });
    if (limit !== undefined && this.indexedOffset >= limit) return indexed;
    const { addresses, offsets } = indexed;
    const position = (this.positions ??= snesStackBytePositions(
      this.bytes,
      this.facts,
      this.context,
    ));
    for (; this.indexedDepth < this.facts.stack_height;) {
      const depth = this.indexedDepth++;
      const byte = this.opaqueAtDepth(depth, this.facts.stack_height);
      if (byte === undefined) continue;
      const at = position(byte),
        entry = { byte, depth };
      if (at.address !== null && !addresses.has(at.address))
        addresses.set(at.address, entry);
      if (at.offset !== null) {
        const offset = at.offset % (this.context.e === true ? 256 : 65536);
        if (!offsets.has(offset)) offsets.set(offset, entry);
        this.indexedOffset = at.offset;
        if (limit !== undefined && at.offset >= limit) break;
      }
    }
    return indexed;
  }
  private opaqueAtDepth(
    depth: number,
    height: number,
  ): SnesStackByte | undefined {
    if (depth < 0 || depth >= Math.min(height, this.facts.stack_height))
      return undefined;
    while (this.ancestry.length <= depth && this.head !== null) {
      const byte = this.bytes[this.head];
      if (byte === undefined) break;
      this.ancestry.push(byte);
      this.head = byte.parent_index;
    }
    const byte = this.ancestry[depth];
    return byte?.physical_address === null ? byte : undefined;
  }
}
