import type {
  SnesCpuByte,
  SnesCpuByteReader,
  SnesCpuDecodeContext,
} from "./snesCpu.js";
import { err, ok, type Result } from "./result.js";
import type {
  SnesCallFrame,
  SnesFlowFacts,
  SnesStackByte,
} from "./snesControlFlow.js";
import type {
  SnesDataByte,
  SnesRamInvalidation,
  SnesRamFootprint,
  SnesRamVersion,
  SnesRamWrite,
  SnesWramPortWrite,
} from "./snesRam.js";
import { SnesWramPort, type SnesPortReadEffect } from "./snesWramPort.js";
import { snesWramOffset, snesOtherWriteAdmission } from "./snesMemory.js";
import { savedSnesStackRegisterByte } from "./snesStackRegisterSource.js";
import {
  retainSnesStackPrefix,
  snesRegisterDataBelowClobberedStatus,
  retainSnesStackRegisterData,
  type SnesStackRegisterDataSegment,
  type SnesStackWritePlan,
} from "./snesDiscoveryStack.js";
import {
  snesStackValueBits,
  type SnesSavedStatusSource,
} from "./snesStatus.js";
import {
  snesValueBits,
  snesBitsValue,
  snesByteFacts,
  type SnesBits,
} from "./snesByteBits.js";
import {
  SnesDiscoveryDma,
  type SnesDmaTransaction,
} from "./snesDiscoveryDma.js";
import type { SnesOtherBusWrite } from "./snesDma.js";
import { SnesDiscoveryHdma } from "./snesHdma.js";
import {
  clearSnesRamTree,
  clearSnesRamTreeMask,
  clearSnesRamTreeDomain,
  readSnesRamTree,
  writeSnesRamTree,
  type SnesRamTree,
  SnesRamTreeArena,
} from "./snesRamTree.js";
import type { SnesWramAddressDomain } from "./snesWramAddress.js";
import {
  SnesRamValueAliases,
  type SnesRamValueRead,
  type SnesRamValueIndexes,
} from "./snesRamValueAliases.js";
import { snesRegisterBits } from "./snesRegisterBits.js";
import type { SnesRegisterByte } from "./snesRegisterByte.js";
import { snesRamFootprintContains } from "./snesRamFootprint.js";
import { snesRamFootprint } from "./snesRamFootprint.js";
import { SnesStackView, type SnesStackBusPositions } from "./snesStackView.js";

/** RAM proofs retain byte writes and version deltas; private persistent roots isolate sibling paths. */
export class SnesDiscoveryRam {
  readonly dma = new SnesDiscoveryDma();
  readonly hdma = new SnesDiscoveryHdma();
  readonly writes: SnesRamWrite[] = [];
  readonly versions: SnesRamVersion[] = [];
  readonly roots: SnesRamTree[] = [];
  readonly valueRoots: SnesRamTree[] = [];
  readonly valueIndexes: SnesRamValueIndexes[] = [];
  readonly valueArena = new SnesRamTreeArena();
  /** Immutable numeric observations of actual reads. A private cursor may retain
   * its original byte object; address/writer/structural equality never installs one. */
  readonly readBounds = new WeakMap<SnesDataByte, SnesBits>();
  private readonly stackWrites = new Map<number, number>();
  private readonly unownedStackWrites = new Map<string, number>();
  constructor(
    readonly rom: SnesCpuByteReader,
    readonly stack: {
      readonly bytes: readonly SnesStackByte[];
      readonly frames: readonly SnesCallFrame[];
    },
    readonly stackBus?: SnesStackBusPositions,
  ) {}
  otherWriteAdmission(address: number) {
    return snesOtherWriteAdmission(address, this.rom(address).ok);
  }
  append(write: Omit<SnesRamWrite, "index">): number {
    const index = this.writes.length;
    this.writes.push({ ...write, index });
    if (write.source.kind === "stack")
      this.stackWrites.set(write.source.stack_index, index);
    else if (write.source.kind === "unowned-stack")
      this.unownedStackWrites.set(
        `${write.state_index}:${write.cpu_address}`,
        index,
      );
    return index;
  }
  stackWrite(byte: number): SnesRamWrite | undefined {
    const saved = this.stack.bytes[byte];
    const index =
      this.stackWrites.get(byte) ??
      (saved === undefined
        ? undefined
        : this.unownedStackWrites.get(
            `${saved.origin_state}:${saved.physical_address}`,
          ));
    return index === undefined ? undefined : this.writes[index];
  }
  begin(
    state: number,
    facts: SnesFlowFacts,
    context: SnesCpuDecodeContext,
  ): SnesRamTransaction {
    return new SnesRamTransaction(this, state, facts, context);
  }
  root(version: number | null): SnesRamTree {
    return version === null ? null : this.roots[version]!;
  }
  valueAliases(facts: SnesFlowFacts, context: SnesCpuDecodeContext) {
    return new SnesRamValueAliases(
      facts.ram_version === null ? null : this.valueRoots[facts.ram_version]!,
      this.valueArena,
      facts,
      facts.ram_version === null
        ? undefined
        : this.valueIndexes[facts.ram_version],
      (field) => snesRegisterBits(facts, field, context),
    );
  }
  witnessBits(byte: SnesDataByte): SnesBits {
    if (byte.value !== null) return snesValueBits(byte.value);
    if (byte.source === "stack" || byte.source === "stack-relative")
      return snesStackValueBits(this.stack.bytes[byte.stack_index]);
    const write =
      (byte.source === "ram" || byte.source === "wram-port") &&
      byte.write_index !== null
        ? this.writes[byte.write_index]
        : undefined;
    return write?.byte_facts ?? snesValueBits(null);
  }
  knownByte(byte: SnesDataByte): SnesBits {
    return this.readBounds.get(byte) ?? this.witnessBits(byte);
  }
  /** Knowledge belongs to this actual read, not its historical writer. */
  captureRead(values: SnesRamValueAliases, byte: SnesDataByte): SnesDataByte {
    const witness = this.witnessBits(byte),
      captured = values.capture(
        byte,
        byte.source === "ram" ||
          byte.source === "wram-port" ||
          (byte.source === "stack" && byte.access === "ram")
          ? byte.ram_offset
          : null,
        witness,
      );
    this.readBounds.set(byte, captured.ok ? captured.value : witness);
    return byte;
  }
  stackView(
    facts: SnesFlowFacts,
    context: SnesCpuDecodeContext,
  ): SnesStackView {
    return new SnesStackView(this.stack.bytes, facts, context, this.stackBus);
  }
  reader(
    facts: SnesFlowFacts,
    context: SnesCpuDecodeContext,
  ): SnesCpuByteReader<SnesCpuByte> {
    const view = this.stackView(facts, context);
    const root = this.root(facts.ram_version);
    const values = this.valueAliases(facts, context);
    return (address) =>
      this.fetch(
        root,
        view,
        address,
        facts.stack_height,
        facts.ram_version,
        values,
      );
  }
  fetch(
    root: SnesRamTree,
    view: SnesStackView,
    address: number,
    height: number,
    version: number | null,
    values: SnesRamValueAliases,
  ): Result<SnesCpuByte, string> {
    if (snesWramOffset(address) === null) return this.rom(address);
    const byte = this.captureRead(
        values,
        this.read(root, address, view, height),
      ),
      value = snesBitsValue(this.knownByte(byte));
    if (byte.source === "stack")
      return value === null
        ? err(
            `Owned stack byte ${byte.stack_index} at WRAM offset ${byte.ram_offset} has no known instruction value.`,
          )
        : ok({
            source: "stack",
            access: "ram",
            ram_offset: byte.ram_offset,
            stack_index: byte.stack_index,
            value,
          });
    if (byte.source !== "ram")
      throw new Error("WRAM fetch lost its physical identity");
    if (value === null || byte.write_index === null)
      return err(
        `WRAM offset ${byte.ram_offset} has no known instruction value in RAM version ${version ?? "initial"}${byte.write_index === null ? "" : ` after write ${byte.write_index}`}.`,
      );
    return ok({
      source: "ram",
      ram_offset: byte.ram_offset,
      value,
      write_index: byte.write_index,
    });
  }
  read(
    root: SnesRamTree,
    address: number,
    view?: SnesStackView,
    height = 0,
  ): SnesDataByte {
    const offset = snesWramOffset(address);
    if (offset !== null) {
      const write = readSnesRamTree(root, offset);
      const retained = write === null ? view?.read(address, height) : undefined;
      if (retained !== undefined)
        return {
          source: "stack",
          access: "ram",
          cpu_address: address,
          ram_offset: offset,
          stack_index: retained.index,
          value: snesBitsValue(snesStackValueBits(retained)),
        };
      return {
        source: "ram",
        cpu_address: address,
        ram_offset: offset,
        write_index: write,
        value: write === null ? null : this.writes[write]!.value,
      };
    }
    const byte = this.rom(address);
    return byte.ok
      ? { source: "rom", cpu_address: address, ...byte.value }
      : {
          source: "unavailable",
          cpu_address: address,
          value: null,
          reason: byte.error,
        };
  }
}

export class SnesRamTransaction {
  readonly write_indices: number[] = [];
  readonly io_writes: SnesWramPortWrite[] = [];
  readonly other_writes: SnesOtherBusWrite[] = [];
  readonly port: SnesWramPort;
  readonly dma: SnesDmaTransaction;
  readonly invalidations: SnesRamInvalidation[] = [];
  readonly initial: SnesRamTree;
  root: SnesRamTree;
  clobbersStack = false;
  readonly values: SnesRamValueAliases;
  private stackPrefix: number;
  private retainedRegisterData: SnesStackRegisterDataSegment | null = null;
  private readonly stackView: SnesStackView;
  private committed: {
    root: SnesRamTree;
    values: SnesRamTree;
    version: number;
  } | null = null;
  constructor(
    readonly owner: SnesDiscoveryRam,
    readonly state: number,
    readonly before: SnesFlowFacts,
    readonly context: SnesCpuDecodeContext,
  ) {
    this.root = this.initial = owner.root(before.ram_version);
    this.values = owner.valueAliases(before, context);
    this.port = new SnesWramPort(before);
    this.dma = owner.dma.begin(state, before);
    this.stackPrefix = before.stack_height;
    this.stackView = owner.stackView(before, context);
  }
  read(address: number): SnesDataByte {
    const byte =
      this.port.read(address, (physical) =>
        this.owner.read(this.root, physical, this.stackView, this.stackPrefix),
      ) ??
      this.dma.read(address) ??
      this.owner.read(this.root, address, this.stackView, this.stackPrefix);
    return this.owner.captureRead(this.values, byte);
  }
  valueOfRead(byte: SnesDataByte): SnesRamValueRead | null {
    return this.values.valueOfRead(byte);
  }
  operandPartition: SnesRamValueAliases["operandPartition"] = (...args) =>
    this.values.operandPartition(...args);
  bindRegisterReads: SnesRamValueAliases["bindRegisterReads"] = (...args) =>
    this.values.bindRegisterReads(...args);
  bindRegisterStores: SnesRamValueAliases["bindRegisterStores"] = (...args) =>
    this.values.bindRegisterStores(...args);
  joinRegisterValues: SnesRamValueAliases["joinRegisterValues"] = (...args) =>
    this.values.joinRegisterValues(...args);
  bindStackRegisterPush(
    facts: SnesFlowFacts,
    field: SnesRegisterByte,
    actualWrite: number | null,
  ): void {
    if (actualWrite === null) return;
    const write = this.owner.writes[actualWrite];
    if (
      write === undefined ||
      write.state_index !== this.state ||
      !write.definite ||
      !this.write_indices.includes(actualWrite)
    )
      return;
    this.values.write(write.ram_offset, field);
    this.values.bindRegisterStores(facts, [field]);
  }
  readStackRelative(displacement: number): SnesDataByte | null {
    if (this.before.stack_bus_cursor !== null || this.before.sp_value !== null)
      return null;
    const byte = this.stackView.readRelative(displacement, this.stackPrefix);
    return byte === undefined
      ? null
      : {
          source: "stack-relative",
          cpu_address: null,
          ram_offset: null,
          displacement,
          stack_index: byte.index,
          value: snesBitsValue(snesStackValueBits(byte)),
        };
  }
  fetch(address: number): Result<SnesCpuByte, string> {
    return this.owner.fetch(
      this.root,
      this.stackView,
      address,
      this.stackPrefix,
      this.before.ram_version,
      this.values,
    );
  }
  stackProducer(state: number) {
    const producer = this.owner.stackBus?.states[state];
    return producer?.status === "decoded" && producer.instruction !== undefined
      ? {
          index: state,
          instruction: producer.instruction,
          facts: producer.facts,
        }
      : undefined;
  }
  statusSource(state: number): SnesSavedStatusSource | undefined {
    const source = this.owner.stackBus?.states[state];
    if (source === undefined) return undefined;
    const continuity = source.facts_after?.register_continuity;
    return {
      condition_value: source.facts.condition_value,
      condition_compare: source.facts.condition_compare,
      ...(source.facts.condition_support === undefined
        ? {}
        : { condition_support: source.facts.condition_support }),
      ...(source.facts.register_aliases === undefined
        ? {}
        : { register_aliases: source.facts.register_aliases }),
      ...(continuity === undefined ? {} : { register_continuity: continuity }),
    };
  }
  /** The caller selects an owned byte; its physical push is separate from the reusable RAM value witness. */
  matchesStackByte(byte: SnesDataByte, retained: SnesStackByte): boolean {
    if (byte.source === "stack")
      return byte.access === "ram" && byte.stack_index === retained.index;
    if (
      (byte.source !== "ram" && byte.source !== "wram-port") ||
      byte.write_index === null
    )
      return false;
    const write = this.owner.stackWrite(retained.index);
    if (
      write === undefined ||
      write.state_index !== retained.origin_state ||
      write.cpu_address !== retained.physical_address ||
      write.ram_offset !== byte.ram_offset ||
      byte.cpu_address !== retained.physical_address
    )
      return false;
    const current = this.owner.witnessBits(byte),
      expected = snesStackValueBits(retained);
    return (
      current.known_mask === expected.known_mask &&
      current.value === expected.value
    );
  }
  knownByte(byte: SnesDataByte): SnesBits {
    return this.owner.knownByte(byte);
  }
  /** A direct transfer retains value provenance, never a new protected stack/frame identity. */
  copy(address: number, byte: SnesDataByte, read_index: number): void {
    this.write(
      address,
      byte.value,
      { kind: "data", read_index },
      true,
      0,
      this.knownByte(byte),
      this.valueOfRead(byte),
    );
  }
  unlocatedRead(address: number | null, effect: SnesPortReadEffect): void {
    this.port.unlocatedRead(address, effect);
  }
  stackAfter(facts: SnesFlowFacts): SnesFlowFacts {
    return this.clobbersStack
      ? this.retainedRegisterData !== null
        ? retainSnesStackRegisterData(facts, this.retainedRegisterData)
        : retainSnesStackPrefix(
            facts,
            this.stackPrefix,
            this.owner.stack.bytes,
            this.owner.stack.frames,
          )
      : { ...facts };
  }
  private stackAlias(footprint: SnesRamFootprint, displacement?: number): void {
    if (
      this.retainedRegisterData?.addresses.some((address) =>
        snesRamFootprintContains(footprint, address),
      )
    )
      this.retainedRegisterData = null;
    if (this.stackPrefix === 0) return;
    const prefix = this.stackView.intactPrefix(
      footprint,
      this.stackPrefix,
      displacement,
    );
    if (prefix < this.stackPrefix) {
      this.clobbersStack = true;
      if (prefix === 0 && displacement === undefined)
        this.retainedRegisterData = snesRegisterDataBelowClobberedStatus(
          this.before,
          this.context,
          this.owner.stack.bytes,
          footprint,
        );
      this.stackPrefix = prefix;
    }
  }
  /** A known bank and partial Y can prove a WRAM-only write without selecting a byte. */
  writeUnlocatedBank(bank: number, bits: SnesBits, reason: string): void {
    if (
      bank !== 0x7e &&
      bank !== 0x7f &&
      !(
        (bank & 0x7f) < 0x40 &&
        (bits.value | (~bits.known_mask & 65535)) < 0x2000
      )
    ) {
      this.unknownWrite(reason);
      return;
    }
    this.invalidateFootprint(
      snesRamFootprint({
        known_mask: 0x10000 | bits.known_mask,
        offset: (bank === 0x7f ? 0x10000 : 0) | bits.value,
        span: 0,
      }),
      reason,
    );
  }
  /** Each invalidation acts at its bus position; it cannot erase a later definite write. */
  private invalidateFootprint(
    footprint: SnesRamFootprint,
    reason: string,
    stackWrite = false,
    displacement?: number,
  ): void {
    this.invalidations.push({
      ...footprint,
      reason,
      write_position: this.write_indices.length,
      ...(displacement === undefined
        ? {}
        : { stack_relative_displacement: displacement }),
    });
    this.values.invalidate((offset) =>
      snesRamFootprintContains(footprint, offset),
    );
    this.root =
      "start" in footprint
        ? clearSnesRamTree(this.root, footprint.start, footprint.end)
        : "domain" in footprint
          ? clearSnesRamTreeDomain(this.root, footprint.domain)
          : "page_01_domain" in footprint
            ? clearSnesRamTreeDomain(
                this.root,
                footprint.page_01_domain,
                0x100,
                0x200,
              )
            : clearSnesRamTreeMask(
                this.root,
                footprint.known_mask,
                footprint.value,
              );
    if (!stackWrite) this.stackAlias(footprint, displacement);
  }
  invalidate(
    start: number,
    end: number,
    reason: string,
    stackWrite = false,
  ): void {
    this.invalidateFootprint({ start, end }, reason, stackWrite);
  }
  invalidateStackRelative(
    footprint: SnesRamFootprint,
    reason: string,
    displacement: number,
  ): void {
    this.invalidateFootprint(footprint, reason, false, displacement);
  }
  private invalidatePort(domain: SnesWramAddressDomain): void {
    this.invalidateFootprint(
      snesRamFootprint(domain),
      "An unlocated WMDATA write may overwrite the selected WRAM cursor domain.",
    );
  }
  unlocatedStackWrite(
    footprints: readonly SnesRamFootprint[] | null,
    reason: string,
    qualified = true,
  ): void {
    if (footprints === null)
      this.unknownWrite(reason, { stackWrite: qualified });
    else
      for (const footprint of footprints)
        this.invalidateFootprint(footprint, reason, qualified);
  }
  unknownWrite(
    reason: string,
    options: { stackWrite?: boolean; dmaConfiguration?: "preserved" } = {},
  ): void {
    this.port.invalidate();
    if (options.dmaConfiguration !== "preserved")
      this.dma.invalidateAll(reason);
    this.invalidate(0, 0x20000, reason, options.stackWrite ?? false);
  }
  write(
    address: number,
    value: number | null,
    source: SnesRamWrite["source"],
    definite = true,
    byte_index = 0,
    bits: SnesBits | null = null,
    identity: SnesRamValueRead | null = null,
  ): void {
    if (source.kind === "stack")
      bits = snesStackValueBits(this.owner.stack.bytes[source.stack_index]);
    if (bits !== null && value === null) value = snesBitsValue(bits);
    const byte_facts =
      value === null && bits !== null
        ? snesByteFacts(bits, this.state, byte_index)
        : null;
    const dma = this.dma.intercept({
      cpu_address: address,
      value,
      source,
      definite,
      byte_index,
    });
    if (dma.handled) {
      if (dma.invalidate_wram !== null)
        this.unknownWrite(dma.invalidate_wram, {
          dmaConfiguration: "preserved",
        });
      return;
    }
    const event = this.port.write(
      { cpu_address: address, value, source, definite, byte_index },
      (physical, byte, source, definite, byteIndex) => {
        this.write(physical, byte, source, definite, byteIndex, bits, identity);
        return this.write_indices.at(-1)!;
      },
      (domain) => this.invalidatePort(domain),
      bits,
    );
    if (event !== null) {
      this.io_writes.push(event);
      return;
    }
    const offset = snesWramOffset(address);
    if (offset === null) {
      const admission = this.owner.otherWriteAdmission(address);
      this.other_writes.push({
        cpu_address: address,
        value,
        source,
        definite,
        byte_index,
        admission,
      });
      if (admission === "unmodeled")
        this.unknownWrite(
          "An unmodeled device/save-memory write may change WRAM, including DMA.",
          { dmaConfiguration: "preserved" },
        );
      return;
    }
    const index = this.owner.append({
      state_index: this.state,
      cpu_address: address,
      ram_offset: offset,
      value,
      byte_facts,
      source,
      definite,
      byte_index,
    });
    this.write_indices.push(index);
    const valueSource = definite
      ? source.kind === "register"
        ? (`${source.register}_${source.part}` as SnesRegisterByte)
        : identity
      : null;
    this.values.write(offset, valueSource);
    const prior = readSnesRamTree(this.root, offset),
      previous = prior === null ? undefined : this.owner.writes[prior];
    // Every physical event remains above. Identical saved-register sources can
    // reaffirm a fully unknown value without borrowing a protected byte identity.
    let sameUnknownRegister = false;
    if (
      value === null &&
      byte_facts === null &&
      previous?.value === null &&
      previous.byte_facts === null &&
      source.kind === "stack" &&
      previous.source.kind === "stack"
    ) {
      const current = this.owner.stack.bytes[source.stack_index];
      const prior = savedSnesStackRegisterByte(
        this.owner.stack.bytes[previous.source.stack_index],
        this,
        this.state,
      );
      const identity = current?.register_identity;
      sameUnknownRegister =
        identity !== undefined &&
        prior !== null &&
        identity.save_index === prior.identity.save_index &&
        identity.register_byte === prior.identity.register_byte;
    }
    const same =
      previous !== undefined &&
      (value !== null
        ? previous.value === value
        : sameUnknownRegister ||
          (byte_facts !== null &&
            previous.byte_facts !== null &&
            byte_facts.known_mask === previous.byte_facts.known_mask &&
            byte_facts.value === previous.byte_facts.value));
    if (!same) this.root = writeSnesRamTree(this.root, offset, index);
    if (source.kind !== "stack")
      this.stackAlias({ value: offset, known_mask: 0x1ffff });
  }
  stackPush(
    bytes: readonly SnesStackByte[],
    plan: SnesStackWritePlan,
    facts?: SnesFlowFacts,
    value_reads?: readonly (SnesRamValueRead | null)[],
  ): void {
    if (plan.reason !== null) {
      for (const [position, address] of plan.addresses.entries()) {
        if (address === null) break;
        const byte = plan.bytes[position]!,
          writePosition = this.write_indices.length;
        this.write(
          address,
          byte.value,
          { kind: "unowned-stack" },
          true,
          position,
          snesStackValueBits(byte),
          value_reads?.[position] ?? null,
        );
        if (facts !== undefined && byte.register_source !== undefined)
          this.bindStackRegisterPush(
            facts,
            byte.register_source,
            this.write_indices[writePosition] ?? null,
          );
      }
      this.unlocatedStackWrite(
        plan.unlocated_footprints,
        `Unqualified stack write: ${plan.reason}`,
        false,
      );
      return;
    }
    if (bytes.some((byte) => byte.physical_address === null)) {
      this.unlocatedStackWrite(
        plan.unlocated_footprints,
        "An opaque stack push may overwrite its possible bank-zero RAM positions.",
      );
      return;
    }
    for (const [position, byte] of bytes.entries()) {
      const writePosition = this.write_indices.length;
      this.write(
        byte.physical_address!,
        byte.value,
        {
          kind: "stack",
          stack_index: byte.index,
        },
        true,
        position,
        null,
        value_reads?.[position] ?? null,
      );
      const source = plan.bytes[position]?.register_source;
      if (facts !== undefined && source !== undefined)
        this.bindStackRegisterPush(
          facts,
          source,
          this.write_indices[writePosition] ?? null,
        );
    }
  }
  commit(facts: SnesFlowFacts): SnesFlowFacts {
    facts = this.dma.commit({ ...facts, ...this.port.facts });
    const values = this.values.commit(facts),
      initialValues =
        this.before.ram_version === null
          ? null
          : this.owner.valueRoots[this.before.ram_version]!;
    if (this.root === this.initial && values === initialValues)
      return { ...facts, ram_version: this.before.ram_version };
    if (this.committed !== null) {
      if (this.committed.root !== this.root || this.committed.values !== values)
        throw new Error("One instruction must own one committed RAM delta");
      return { ...facts, ram_version: this.committed.version };
    }
    const index = this.owner.versions.length;
    this.owner.versions.push({
      index,
      parent_index: this.before.ram_version,
      origin_state: this.state,
    });
    this.owner.roots.push(this.root);
    this.owner.valueRoots.push(values);
    this.owner.valueIndexes.push(this.values.indexes);
    this.committed = { root: this.root, values, version: index };
    return { ...facts, ram_version: index };
  }
}
