import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const copy = (address, values) =>
  values.flatMap((value, index) => store(address + index, value));
const destroy = [
  0xf4, 0x40, 0, 0x2b, 0xe2, 0x30, 0xa9, 0, 0xeb, 0xa2, 0x55, 0xa0, 0x66, 0xa9,
  0x77, 0x48, 0xab, 0xa9, 0x40,
];
const profiles = [
  {
    name: "same-word-sbc-ram",
    kind: "same-rhs",
    original: true,
    operation: "SBC",
    width: 16,
    carry: true,
    expected_call: false,
  },
  {
    name: "independent-word-sbc-ram-control",
    kind: "same-rhs",
    independent: true,
    original: true,
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "independent-a",
    expected_call: true,
  },
  {
    name: "sbc-byte-self-irq",
    operation: "SBC",
    width: 8,
    carry: true,
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "cmp-word-self-nmi",
    operation: "CMP",
    width: 16,
    carry: false,
    expected_call: false,
  },
  {
    name: "cpx-word-current-x-irq",
    operation: "CPX",
    width: 16,
    carry: false,
    index: "x",
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "cpy-byte-current-y",
    operation: "CPY",
    width: 8,
    carry: false,
    index: "y",
    expected_call: false,
  },
  {
    name: "adc-word-self-unknown-decimal",
    operation: "ADC",
    width: 16,
    carry: true,
    decimal: null,
    query: 0xf0,
    expected_call: false,
  },
  {
    name: "sbc-word-clear-carry-control",
    operation: "SBC",
    width: 16,
    carry: false,
    expected_call: true,
  },
  {
    name: "sbc-word-decimal-clear-control",
    operation: "SBC",
    width: 16,
    carry: false,
    decimal: true,
    interrupt: "irq",
    expected_call: true,
  },
  {
    name: "sbc-word-unknown-carry-decimal-control",
    operation: "SBC",
    width: 16,
    carry: null,
    decimal: null,
    expected_call: true,
  },
  {
    name: "same-mask-overwrite-byte-control",
    operation: "SBC",
    width: 8,
    carry: true,
    variant: "same-mask",
    expected_call: true,
  },
  {
    name: "ram-high-overwrite-word-control",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "ram-high",
    expected_call: true,
  },
  {
    name: "ram-low-overwrite-word-control",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "ram-low",
    expected_call: true,
  },
  {
    name: "cross-swap-word-control",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "swap",
    expected_call: true,
  },
  {
    name: "current-high-replaced-byte",
    operation: "SBC",
    width: 8,
    carry: true,
    variant: "current-high",
    startWord: true,
    expected_call: false,
  },
  {
    name: "current-high-replaced-word-control",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "current-high",
    expected_call: true,
  },
  {
    name: "same-apu-reload-word-control",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "same-apu",
    expected_call: true,
  },
  {
    name: "disjoint-stz-word",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "disjoint",
    expected_call: false,
  },
  {
    name: "wram-port-read-byte",
    operation: "SBC",
    width: 8,
    carry: true,
    variant: "port",
    expected_call: false,
  },
  {
    name: "wram-port-advanced-byte-control",
    operation: "SBC",
    width: 8,
    carry: true,
    variant: "port-advanced",
    expected_call: true,
  },
  {
    name: "unknown-y-overlap-byte-control",
    operation: "SBC",
    width: 8,
    carry: true,
    variant: "overlap",
    expected_call: true,
  },
  {
    name: "sbc-word-owned-php",
    operation: "SBC",
    width: 16,
    carry: true,
    ownedPHP: true,
    expected_call: false,
  },
  {
    name: "sbc-word-decimal-irq",
    operation: "SBC",
    width: 16,
    carry: true,
    decimal: true,
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "ram-only-word-reload",
    operation: "SBC",
    width: 16,
    carry: true,
    variant: "ram-only",
    expected_call: false,
  },
];
function original(p) {
  const base = 0x808000,
    fun = 0x808a80,
    handlerAt = 0x7f0e00,
    body = [],
    handler = [...destroy, 0x40];
  body.push(0xc2, 0x20, 0xaf, 0x40, 0x21, 0);
  const storeAt = fun + body.length;
  body.push(0x8f, 0, 9, 0x7e);
  if (p.independent) body.push(0xaf, 0x46, 0x21, 0);
  body.push(0xa2, 0, 0x38);
  const operationAt = fun + body.length;
  body.push(0xed, 0, 9, 0xe2, 0x20);
  const checkpoint = fun + body.length;
  body.push(0xd0, 1, 0xdb, 0xa2, 0x20, 0xfc, 0, 0x12, 0x6b);
  const setup = [
      ...copy(0x7e1220, [0, 0x0c]),
      ...copy(0x7e0c00, [0x60]),
      ...copy(handlerAt, handler),
    ],
    outerCall = base + setup.length,
    continuation = outerCall + 4;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const root = {
    address: base,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: checkpoint, kind: "nmi" }],
  };
  return {
    bytes,
    root,
    meta: {
      fun,
      storeAt,
      qualifiedAt: null,
      operationAt,
      checkpoint,
      rtiAt: handlerAt + handler.length - 1,
      callee: 0x800c00,
      queryAt: checkpoint,
      outerCall,
      continuation,
    },
    analysis: {
      inputOwner: "a",
      width: 16,
      sourceWidth: 16,
      query: 0xd0,
      sourceOffsets: [0x900, 0x901],
      sourceAddresses: [0x900, 0x901],
      interrupt: "nmi",
      ownedPHP: false,
      initialLoadAt: fun + 2,
      initialStoreAt: storeAt,
      variant: p.independent ? "independent-a" : "self",
    },
  };
}
function program(p) {
  if (p.original) return original(p);
  const base = 0x808000,
    fun = 0x808a80,
    handlerAt = 0x7f0e00,
    body = [],
    word = p.width === 16,
    startWord = word || p.startWord,
    wordIndex =
      word &&
      (p.index === "x" || p.variant === "ram-high" || p.variant === "ram-low"),
    events = {};
  const mark = (name) => (events[name] = fun + body.length);
  if (startWord) body.push(0xc2, wordIndex ? 0x30 : 0x20);
  mark("initialLoadAt");
  body.push(0xaf, 0x40, 0x21, 0);
  if (p.variant === "same-mask") body.push(0x29, 1, 0x09, 0x80);
  const storeAt = mark("initialStoreAt");
  body.push(0x8f, 0, 9, 0x7e);
  let rhsAddress = 0x900,
    longRhs = false;
  if (p.index) {
    mark("transferAt");
    body.push(p.index === "x" ? 0xaa : 0xa8);
    mark("independentAAt");
    body.push(0xaf, 0x46, 0x21, 0);
  } else if (p.variant === "same-mask") {
    mark("transferAt");
    body.push(0xaa);
    mark("replacementAt");
    body.push(0xaf, 0x42, 0x21, 0, 0x29, 1, 0x09, 0x80);
    mark("overwriteAt");
    body.push(0x8f, 0, 9, 0x7e);
    mark("reconnectAt");
    body.push(0x8a);
  } else if (p.variant === "ram-high" || p.variant === "ram-low") {
    mark("transferAt");
    body.push(0xaa, 0xe2, 0x20);
    mark("replacementAt");
    body.push(0xaf, 0x42, 0x21, 0);
    mark("overwriteAt");
    body.push(0x8f, p.variant === "ram-high" ? 1 : 0, 9, 0x7e, 0xc2, 0x20);
    mark("reconnectAt");
    body.push(0x8a);
  } else if (p.variant === "current-high") {
    body.push(0xe2, 0x20, 0xeb);
    mark("replacementAt");
    body.push(0xaf, 0x42, 0x21, 0, 0xeb);
    if (word) body.push(0xc2, 0x20);
  } else if (p.variant === "swap") {
    mark("swapAt");
    body.push(0xeb);
  } else if (p.variant === "same-apu") {
    mark("replacementAt");
    body.push(0xaf, 0x40, 0x21, 0);
  } else if (p.variant === "disjoint") {
    mark("disjointWriteAt");
    body.push(0x9c, 0, 0x0a);
  } else if (p.variant === "port-advanced") {
    mark("priorPortReadAt");
    body.push(0xad, 0x80, 0x21);
  } else if (p.variant === "overlap") {
    mark("transferAt");
    body.push(0xaa, 0xaf, 0x42, 0x21, 0, 0x29, 1, 0xa8);
    mark("replacementAt");
    body.push(0xaf, 0x44, 0x21, 0);
    mark("overlapAt");
    body.push(0x99, 0, 9);
    mark("reconnectAt");
    body.push(0x8a);
  } else if (p.variant === "ram-only") {
    mark("secondStoreAt");
    body.push(0x8f, 2, 9, 0x7e);
    mark("dropCarriersAt");
    body.push(...destroy, 0xc2, 0x20);
    mark("reconnectAt");
    body.push(0xaf, 0, 9, 0x7e);
    rhsAddress = 0x7e0902;
    longRhs = true;
  }
  if (p.variant === "port" || p.variant === "port-advanced")
    rhsAddress = 0x2180;
  mark("independentFlagsAt");
  body.push(p.index === "x" ? 0xa0 : 0xa2, 0, ...(wordIndex ? [0] : []));
  const carryAt = p.carry === null ? null : mark("carryAt");
  if (p.carry !== null) body.push(p.carry ? 0x38 : 0x18);
  const operationAt = mark("operationAt");
  const opcode =
    p.operation === "ADC"
      ? 0x6d
      : p.operation === "CMP"
        ? 0xcd
        : p.operation === "CPX"
          ? 0xec
          : p.operation === "CPY"
            ? 0xcc
            : longRhs
              ? 0xef
              : 0xed;
  body.push(
    opcode,
    rhsAddress & 255,
    (rhsAddress >>> 8) & 255,
    ...(longRhs ? [rhsAddress >>> 16] : []),
  );
  const postWidthAt = mark("postWidthAt");
  body.push(0xe2, 0x30);
  let phpAt = null,
    plpAt = null;
  if (p.ownedPHP) {
    phpAt = mark("phpAt");
    body.push(8, ...destroy);
    plpAt = mark("plpAt");
    body.push(0x28);
  }
  const checkpoint = fun + body.length,
    query = p.query ?? 0xd0;
  body.push(query, 1, 0xdb, 0xa2, 0x20, 0xfc, 0, 0x12, 0x6b);
  const handler = [...destroy, 0x40];
  const portSetup =
    p.variant === "port" || p.variant === "port-advanced"
      ? [...store(0x2181, 0), ...store(0x2182, 9), ...store(0x2183, 0)]
      : [];
  const setup = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e0c00, [0x60]),
    ...(p.variant === "port-advanced" ? copy(0x7e0901, [1]) : []),
    ...copy(handlerAt, handler),
    ...portSetup,
  ];
  const outerCall = base + setup.length,
    continuation = outerCall + 4;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const root = {
    address: base,
    initial_cpu: {
      e: false,
      m: true,
      x: true,
      c: p.carry === null ? null : false,
    },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: p.decimal === undefined ? false : p.decimal,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: p.ownedPHP
      ? []
      : [{ before_address: checkpoint, kind: p.interrupt ?? "nmi" }],
  };
  const sourceOffsets = Array.from({ length: word ? 2 : 1 }, (_, i) =>
    p.variant === "port-advanced"
      ? 0x901
      : p.variant === "port"
        ? 0x900
        : (rhsAddress & 0x1ffff) + i,
  );
  const sourceAddresses = Array.from(
    { length: word ? 2 : 1 },
    (_, i) => rhsAddress + i,
  );
  return {
    bytes,
    root,
    meta: {
      fun,
      storeAt,
      qualifiedAt: null,
      operationAt,
      checkpoint,
      rtiAt: p.ownedPHP ? null : handlerAt + handler.length - 1,
      callee: 0x800c00,
      queryAt: checkpoint,
      outerCall,
      continuation,
      ...events,
      carryAt,
      postWidthAt,
      phpAt,
      plpAt,
      rhsAddress,
      longRhs,
      childCall: checkpoint + 5,
      childReturn: checkpoint + 8,
    },
    analysis: {
      inputOwner: p.index ?? "a",
      width: p.width,
      sourceWidth: startWord ? 16 : 8,
      query,
      sourceOffsets,
      sourceAddresses,
      interrupt: p.ownedPHP ? null : (p.interrupt ?? "nmi"),
      ownedPHP: p.ownedPHP ?? false,
      initialLoadAt: events.initialLoadAt,
      initialStoreAt: storeAt,
      variant: p.variant ?? "self",
    },
  };
}

// Observation only: no REA imports, current producer projectors, or arithmetic helpers.
function effectiveSupport(facts, context) {
  const flags = facts.condition_flags,
    allowed = facts.condition_support?.allowed_mask ?? 65535;
  let mask = 0;
  for (let row = 0; row < 16; row++) {
    if ((allowed & (1 << row)) === 0) continue;
    if (
      context.c !== null &&
      context.c !== undefined &&
      Boolean(row & 1) !== context.c
    )
      continue;
    if (flags.zero !== null && Boolean(row & 2) !== flags.zero) continue;
    if (flags.negative !== null && Boolean(row & 4) !== flags.negative)
      continue;
    if (flags.overflow !== null && Boolean(row & 8) !== flags.overflow)
      continue;
    mask |= 1 << row;
  }
  return mask;
}
function observeRamOperandGraph(g, profile, meta, analysis) {
  const decodedAt = (address) =>
    g.states.filter((s) => s.status === "decoded" && s.address === address);
  const operations = decodedAt(meta.operationAt),
    restores = decodedAt(meta.rtiAt ?? meta.plpAt),
    calls = decodedAt(meta.callee),
    outers = decodedAt(meta.continuation);
  const pick = (s) => ({
    index: s.index,
    address: s.address,
    mnemonic: s.instruction.mnemonic,
    context: s.context,
    context_after: s.instruction.context_after,
    input_value: s.facts.condition_value,
    input_compare: s.facts.condition_compare,
    input_support: s.facts.condition_support ?? null,
    input_flags: s.facts.condition_flags,
    input_registers: {
      a_low: s.facts.a_low,
      a_high: s.facts.a_high,
      x: s.facts.x_value,
      y: s.facts.y_value,
      d: s.facts.d_value,
      dbr: s.facts.dbr_value,
    },
    input_aliases: s.facts.register_aliases ?? null,
    input_byte_facts: s.facts.register_byte_facts ?? null,
    result_support: s.facts_after.condition_support ?? null,
    effective_input_support: effectiveSupport(s.facts, s.context),
    effective_support: effectiveSupport(
      s.facts_after,
      s.instruction.context_after,
    ),
    result_flags: s.facts_after.condition_flags,
    result_value: s.facts_after.condition_value,
    result_compare: s.facts_after.condition_compare,
    result_registers: {
      a_low: s.facts_after.a_low,
      a_high: s.facts_after.a_high,
      x: s.facts_after.x_value,
      y: s.facts_after.y_value,
      d: s.facts_after.d_value,
      dbr: s.facts_after.dbr_value,
    },
    result_aliases: s.facts_after.register_aliases ?? null,
    result_byte_facts: s.facts_after.register_byte_facts ?? null,
    data_reads: s.data_reads,
    ram_writes: s.ram_writes,
    status_stack_byte:
      s.instruction.mnemonic === "RTI" || s.instruction.mnemonic === "PLP"
        ? (g.stack_bytes[s.facts.stack_index] ?? null)
        : null,
    physical_read_writes: s.data_reads.map((read) =>
      (read.source === "ram" || read.source === "wram-port") &&
      read.write_index !== null
        ? (g.ram_writes[read.write_index] ?? null)
        : null,
    ),
  });
  const returns = g.edges
    .filter((e) => e.kind === "return" && e.admission === "followed")
    .map((e) => ({
      state: e.from_state,
      opcode: g.states[e.from_state].instruction?.mnemonic,
      target: e.target_address,
      frame_index: e.frame_index,
      frame: e.frame_index === null ? null : g.call_frames[e.frame_index],
      stack_reads: e.stack_reads,
    }));
  const edgesAt = (address) =>
    decodedAt(address).flatMap((s) =>
      g.edges
        .filter((e) => e.from_state === s.index)
        .map((edge) => ({
          state: s.index,
          input_support: effectiveSupport(s.facts, s.context),
          ...edge,
        })),
    );
  const selected = operations.flatMap((s) =>
    s.data_reads.map((read, index) => ({
      state: s.index,
      index,
      read,
      retained_knowledge_writer:
        (read.source === "ram" || read.source === "wram-port") &&
        read.write_index !== null
          ? (g.ram_writes[read.write_index] ?? null)
          : null,
      physical_candidate_writes:
        read.source === "ram" || read.source === "wram-port"
          ? g.ram_writes.filter(
              (w) =>
                w.ram_offset === read.ram_offset && w.state_index < s.index,
            )
          : [],
    })),
  );
  return {
    selected_operand_reads: selected,
    termination: g.termination,
    coverage: { ...g.coverage },
    examined: g.coverage.examined_states,
    pending: g.states
      .filter((s) => s.status === "pending")
      .map((s) => ({ index: s.index, status: s.status, address: s.address })),
    nondecoded_states: g.states
      .filter((s) => s.status !== "decoded")
      .map((s) => ({ index: s.index, status: s.status, address: s.address })),
    decoded_operation_states: operations.length,
    decoded_restore_states: restores.length,
    decoded_ram_states: calls.length,
    decoded_outer_states: outers.length,
    ram_call: calls.length > 0,
    outer: outers.length > 0,
    operations: operations.map(pick),
    restores: restores.map(pick),
    returns,
    call_frames: g.call_frames,
    query_states: decodedAt(meta.queryAt).map(pick),
    qualified_branch_edges: edgesAt(meta.qualifiedAt),
    query_branch_edges: edgesAt(meta.queryAt),
    pointers: g.indirect_pointers,
    source_observer: {
      read_time_note:
        "Retained knowledge writer is not current byte identity; physical events are recorded separately without asserting tree witness freshness.",
      production_imports: false,
      current_projectors: false,
      support_method:
        "16 literal flag rows intersect allowed_mask and actual scalar C/N/Z/V",
      input_owner: analysis.inputOwner,
      profile: profile.name,
    },
  };
}

const integerGoldens = [
  {
    name: "same-word-sbc-ram",
    operation: "SBC",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "independent-word-sbc-ram-control",
    operation: "SBC",
    width: 16,
    support: 4667,
    support_hex: "123b",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4667,
        support_hex: "123b",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method:
          "exact binary flag threshold intervals per every A, plus full result sweep",
        represented_tuples: 4294967296,
        witnesses: {
          0: {
            a: 0,
            b: 65534,
            carry: true,
            decimal: false,
            result: 2,
            row: 0,
          },
          1: {
            a: 1,
            b: 0,
            carry: true,
            decimal: false,
            result: 1,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 1,
            carry: true,
            decimal: false,
            result: 65535,
            row: 4,
          },
          5: {
            a: 32768,
            b: 0,
            carry: true,
            decimal: false,
            result: 32768,
            row: 5,
          },
          9: {
            a: 32768,
            b: 1,
            carry: true,
            decimal: false,
            result: 32767,
            row: 9,
          },
          12: {
            a: 0,
            b: 32768,
            carry: true,
            decimal: false,
            result: 32768,
            row: 12,
          },
        },
      },
    ],
    scalar_evaluations: 917462,
    query: "BNE",
    expected_call: true,
    legal_rows: [0, 1, 4, 5, 9, 12],
    legal_witness: {
      a: 0,
      b: 65534,
      carry: true,
      decimal: false,
      result: 2,
      row: 0,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "sbc-byte-self-irq",
    operation: "SBC",
    width: 8,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 255,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 256,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 256,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "cmp-word-self-nmi",
    operation: "CMP",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "cpx-word-current-x-irq",
    operation: "CPX",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "cpy-byte-current-y",
    operation: "CPY",
    width: 8,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 255,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 256,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 256,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "adc-word-self-unknown-decimal",
    operation: "ADC",
    width: 16,
    support: 12835,
    support_hex: "3223",
    bits: {
      known_mask: 1,
      value: 1,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4641,
        support_hex: "1221",
        bits: {
          known_mask: 1,
          value: 1,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          0: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 1,
            row: 0,
          },
          5: {
            a: 49152,
            b: 49152,
            carry: true,
            decimal: false,
            result: 32769,
            row: 5,
          },
          9: {
            a: 32768,
            b: 32768,
            carry: true,
            decimal: false,
            result: 1,
            row: 9,
          },
          12: {
            a: 16384,
            b: 16384,
            carry: true,
            decimal: false,
            result: 32769,
            row: 12,
          },
        },
      },
      {
        carry: true,
        decimal: true,
        support: 12835,
        support_hex: "3223",
        bits: {
          known_mask: 1,
          value: 1,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          0: {
            a: 0,
            b: 0,
            carry: true,
            decimal: true,
            result: 1,
            row: 0,
          },
          1: {
            a: 53248,
            b: 53248,
            carry: true,
            decimal: true,
            result: 1,
            row: 1,
          },
          5: {
            a: 49152,
            b: 49152,
            carry: true,
            decimal: true,
            result: 57345,
            row: 5,
          },
          9: {
            a: 20480,
            b: 20480,
            carry: true,
            decimal: true,
            result: 1,
            row: 9,
          },
          12: {
            a: 16384,
            b: 16384,
            carry: true,
            decimal: true,
            result: 32769,
            row: 12,
          },
          13: {
            a: 36864,
            b: 36864,
            carry: true,
            decimal: true,
            result: 32769,
            row: 13,
          },
        },
      },
    ],
    scalar_evaluations: 131072,
    query: "BEQ",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "sbc-word-clear-carry-control",
    operation: "SBC",
    width: 16,
    support: 16,
    support_hex: "0010",
    bits: {
      known_mask: 65535,
      value: 65535,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 16,
        support_hex: "0010",
        bits: {
          known_mask: 65535,
          value: 65535,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          4: {
            a: 0,
            b: 0,
            carry: false,
            decimal: false,
            result: 65535,
            row: 4,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: true,
    legal_rows: [4],
    legal_witness: {
      a: 0,
      b: 0,
      carry: false,
      decimal: false,
      result: 65535,
      row: 4,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "sbc-word-decimal-clear-control",
    operation: "SBC",
    width: 16,
    support: 16,
    support_hex: "0010",
    bits: {
      known_mask: 65535,
      value: 39321,
    },
    contexts: [
      {
        carry: false,
        decimal: true,
        support: 16,
        support_hex: "0010",
        bits: {
          known_mask: 65535,
          value: 39321,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          4: {
            a: 0,
            b: 0,
            carry: false,
            decimal: true,
            result: 39321,
            row: 4,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: true,
    legal_rows: [4],
    legal_witness: {
      a: 0,
      b: 0,
      carry: false,
      decimal: true,
      result: 39321,
      row: 4,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "sbc-word-unknown-carry-decimal-control",
    operation: "SBC",
    width: 16,
    support: 24,
    support_hex: "0018",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 16,
        support_hex: "0010",
        bits: {
          known_mask: 65535,
          value: 65535,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          4: {
            a: 0,
            b: 0,
            carry: false,
            decimal: false,
            result: 65535,
            row: 4,
          },
        },
      },
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
      {
        carry: false,
        decimal: true,
        support: 16,
        support_hex: "0010",
        bits: {
          known_mask: 65535,
          value: 39321,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          4: {
            a: 0,
            b: 0,
            carry: false,
            decimal: true,
            result: 39321,
            row: 4,
          },
        },
      },
      {
        carry: true,
        decimal: true,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: true,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 262144,
    query: "BNE",
    expected_call: true,
    legal_rows: [4],
    legal_witness: {
      a: 0,
      b: 0,
      carry: false,
      decimal: true,
      result: 39321,
      row: 4,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "same-mask-overwrite-byte-control",
    operation: "SBC",
    width: 8,
    support: 26,
    support_hex: "001a",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 26,
        support_hex: "001a",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 4,
        witnesses: {
          1: {
            a: 129,
            b: 128,
            carry: true,
            decimal: false,
            result: 1,
            row: 1,
          },
          3: {
            a: 128,
            b: 128,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
          4: {
            a: 128,
            b: 129,
            carry: true,
            decimal: false,
            result: 255,
            row: 4,
          },
        },
      },
    ],
    scalar_evaluations: 4,
    query: "BNE",
    expected_call: true,
    legal_rows: [1, 4],
    legal_witness: {
      a: 129,
      b: 128,
      carry: true,
      decimal: false,
      result: 1,
      row: 1,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "ram-high-overwrite-word-control",
    operation: "SBC",
    width: 16,
    support: 4667,
    support_hex: "123b",
    bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4667,
        support_hex: "123b",
        bits: {
          known_mask: 255,
          value: 0,
        },
        method:
          "shared low cancels with Cin1; exhaustive independent high bytes and arbitrary common low",
        represented_tuples: 16777216,
        witnesses: {
          0: {
            a: 0,
            b: 33024,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32512,
            row: 0,
          },
          1: {
            a: 256,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 256,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 256,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 65280,
            row: 4,
          },
          5: {
            a: 32768,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32768,
            row: 5,
          },
          9: {
            a: 32768,
            b: 256,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32512,
            row: 9,
          },
          12: {
            a: 0,
            b: 32768,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32768,
            row: 12,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: true,
    legal_rows: [0, 1, 4, 5, 9, 12],
    legal_witness: {
      a: 0,
      b: 33024,
      carry: true,
      decimal: false,
      arbitrary_shared_low: true,
      result: 32512,
      row: 0,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "ram-low-overwrite-word-control",
    operation: "SBC",
    width: 16,
    support: 26,
    support_hex: "001a",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 26,
        support_hex: "001a",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method:
          "shared high cancels with Cin1; exhaustive independent low bytes and arbitrary common high",
        represented_tuples: 16777216,
        witnesses: {
          1: {
            a: 1,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_high: true,
            result: 1,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_high: true,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 1,
            carry: true,
            decimal: false,
            arbitrary_shared_high: true,
            result: 65535,
            row: 4,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: true,
    legal_rows: [1, 4],
    legal_witness: {
      a: 1,
      b: 0,
      carry: true,
      decimal: false,
      arbitrary_shared_high: true,
      result: 1,
      row: 1,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "cross-swap-word-control",
    operation: "SBC",
    width: 16,
    support: 4667,
    support_hex: "123b",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4667,
        support_hex: "123b",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          0: {
            a: 129,
            b: 33024,
            carry: true,
            decimal: false,
            result: 32641,
            row: 0,
          },
          1: {
            a: 256,
            b: 1,
            carry: true,
            decimal: false,
            result: 255,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
          4: {
            a: 1,
            b: 256,
            carry: true,
            decimal: false,
            result: 65281,
            row: 4,
          },
          5: {
            a: 33024,
            b: 129,
            carry: true,
            decimal: false,
            result: 32895,
            row: 5,
          },
          9: {
            a: 32768,
            b: 128,
            carry: true,
            decimal: false,
            result: 32640,
            row: 9,
          },
          12: {
            a: 128,
            b: 32768,
            carry: true,
            decimal: false,
            result: 32896,
            row: 12,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: true,
    legal_rows: [0, 1, 4, 5, 9, 12],
    legal_witness: {
      a: 129,
      b: 33024,
      carry: true,
      decimal: false,
      result: 32641,
      row: 0,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "current-high-replaced-byte",
    operation: "SBC",
    width: 8,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 255,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 256,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 256,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "current-high-replaced-word-control",
    operation: "SBC",
    width: 16,
    support: 4667,
    support_hex: "123b",
    bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4667,
        support_hex: "123b",
        bits: {
          known_mask: 255,
          value: 0,
        },
        method:
          "shared low cancels with Cin1; exhaustive independent high bytes and arbitrary common low",
        represented_tuples: 16777216,
        witnesses: {
          0: {
            a: 0,
            b: 33024,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32512,
            row: 0,
          },
          1: {
            a: 256,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 256,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 256,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 65280,
            row: 4,
          },
          5: {
            a: 32768,
            b: 0,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32768,
            row: 5,
          },
          9: {
            a: 32768,
            b: 256,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32512,
            row: 9,
          },
          12: {
            a: 0,
            b: 32768,
            carry: true,
            decimal: false,
            arbitrary_shared_low: true,
            result: 32768,
            row: 12,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: true,
    legal_rows: [0, 1, 4, 5, 9, 12],
    legal_witness: {
      a: 0,
      b: 33024,
      carry: true,
      decimal: false,
      arbitrary_shared_low: true,
      result: 32512,
      row: 0,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "same-apu-reload-word-control",
    operation: "SBC",
    width: 16,
    support: 4667,
    support_hex: "123b",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4667,
        support_hex: "123b",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method:
          "exact binary flag threshold intervals per every A, plus full result sweep",
        represented_tuples: 4294967296,
        witnesses: {
          0: {
            a: 0,
            b: 65534,
            carry: true,
            decimal: false,
            result: 2,
            row: 0,
          },
          1: {
            a: 1,
            b: 0,
            carry: true,
            decimal: false,
            result: 1,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 1,
            carry: true,
            decimal: false,
            result: 65535,
            row: 4,
          },
          5: {
            a: 32768,
            b: 0,
            carry: true,
            decimal: false,
            result: 32768,
            row: 5,
          },
          9: {
            a: 32768,
            b: 1,
            carry: true,
            decimal: false,
            result: 32767,
            row: 9,
          },
          12: {
            a: 0,
            b: 32768,
            carry: true,
            decimal: false,
            result: 32768,
            row: 12,
          },
        },
      },
    ],
    scalar_evaluations: 917462,
    query: "BNE",
    expected_call: true,
    legal_rows: [0, 1, 4, 5, 9, 12],
    legal_witness: {
      a: 0,
      b: 65534,
      carry: true,
      decimal: false,
      result: 2,
      row: 0,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "disjoint-stz-word",
    operation: "SBC",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "wram-port-read-byte",
    operation: "SBC",
    width: 8,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 255,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 256,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 256,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "wram-port-advanced-byte-control",
    operation: "SBC",
    width: 8,
    support: 570,
    support_hex: "023a",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 570,
        support_hex: "023a",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 256,
        witnesses: {
          1: {
            a: 2,
            b: 1,
            carry: true,
            decimal: false,
            prior_port_ram_offset: 2304,
            operand_port_ram_offset: 2305,
            result: 1,
            row: 1,
          },
          3: {
            a: 1,
            b: 1,
            carry: true,
            decimal: false,
            prior_port_ram_offset: 2304,
            operand_port_ram_offset: 2305,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 1,
            carry: true,
            decimal: false,
            prior_port_ram_offset: 2304,
            operand_port_ram_offset: 2305,
            result: 255,
            row: 4,
          },
          5: {
            a: 129,
            b: 1,
            carry: true,
            decimal: false,
            prior_port_ram_offset: 2304,
            operand_port_ram_offset: 2305,
            result: 128,
            row: 5,
          },
          9: {
            a: 128,
            b: 1,
            carry: true,
            decimal: false,
            prior_port_ram_offset: 2304,
            operand_port_ram_offset: 2305,
            result: 127,
            row: 9,
          },
        },
      },
    ],
    scalar_evaluations: 256,
    query: "BNE",
    expected_call: true,
    legal_rows: [1, 4, 5, 9],
    legal_witness: {
      a: 2,
      b: 1,
      carry: true,
      decimal: false,
      prior_port_ram_offset: 2304,
      operand_port_ram_offset: 2305,
      result: 1,
      row: 1,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "unknown-y-overlap-byte-control",
    operation: "SBC",
    width: 8,
    support: 4667,
    support_hex: "123b",
    bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 4667,
        support_hex: "123b",
        bits: {
          known_mask: 0,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65792,
        witnesses: {
          0: {
            a: 0,
            b: 129,
            carry: true,
            decimal: false,
            y: 0,
            result: 127,
            row: 0,
          },
          1: {
            a: 1,
            b: 0,
            carry: true,
            decimal: false,
            y: 0,
            result: 1,
            row: 1,
          },
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            y: 0,
            result: 0,
            row: 3,
          },
          4: {
            a: 0,
            b: 1,
            carry: true,
            decimal: false,
            y: 0,
            result: 255,
            row: 4,
          },
          5: {
            a: 128,
            b: 0,
            carry: true,
            decimal: false,
            y: 0,
            result: 128,
            row: 5,
          },
          9: {
            a: 128,
            b: 1,
            carry: true,
            decimal: false,
            y: 0,
            result: 127,
            row: 9,
          },
          12: {
            a: 0,
            b: 128,
            carry: true,
            decimal: false,
            y: 0,
            result: 128,
            row: 12,
          },
        },
      },
    ],
    scalar_evaluations: 65792,
    query: "BNE",
    expected_call: true,
    legal_rows: [0, 1, 4, 5, 9, 12],
    legal_witness: {
      a: 0,
      b: 129,
      carry: true,
      decimal: false,
      y: 0,
      result: 127,
      row: 0,
    },
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "sbc-word-owned-php",
    operation: "SBC",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "sbc-word-decimal-irq",
    operation: "SBC",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: true,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: true,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
  {
    name: "ram-only-word-reload",
    operation: "SBC",
    width: 16,
    support: 8,
    support_hex: "0008",
    bits: {
      known_mask: 65535,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 8,
        support_hex: "0008",
        bits: {
          known_mask: 65535,
          value: 0,
        },
        method: "all actual shared inputs",
        represented_tuples: 65536,
        witnesses: {
          3: {
            a: 0,
            b: 0,
            carry: true,
            decimal: false,
            result: 0,
            row: 3,
          },
        },
      },
    ],
    scalar_evaluations: 65536,
    query: "BNE",
    expected_call: false,
    legal_rows: [],
    legal_witness: null,
    note: "Independent concrete integer semantics; full word Cartesian spaces use stated cancellation/threshold proof, not an exhaustive-pair claim.",
  },
];
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const golden = (p) => integerGoldens.find((x) => x.name === p.name);
const comparisons = new Set(["CMP", "CPX", "CPY"]);
const flagBits = [
  ["carry", 1],
  ["zero", 2],
  ["negative", 4],
  ["overflow", 8],
];
function scalarFlags(mask) {
  return Object.fromEntries(
    flagBits.map(([name, bit]) => {
      let values = 0;
      for (let row = 0; row < 16; row++)
        if (mask & (1 << row)) values |= 1 << Number(Boolean(row & bit));
      return [name, values === 1 ? false : values === 2 ? true : null];
    }),
  );
}
function scalarProduct(flags) {
  let mask = 0;
  for (let row = 0; row < 16; row++)
    if (
      flagBits.every(
        ([name, bit]) =>
          flags[name] === null || flags[name] === Boolean(row & bit),
      )
    )
      mask |= 1 << row;
  return mask;
}
function checkSupport(facts, context, mask, origin, label) {
  const flags = scalarFlags(mask),
    { carry, ...conditions } = flags;
  assert.equal(
    effectiveSupport(facts, context),
    mask,
    label + " effective flags",
  );
  assert.equal(context.c, carry, label + " scalar C");
  assert.deepEqual(facts.condition_flags, conditions, label + " scalar N/Z/V");
  assert.deepEqual(
    facts.condition_support,
    mask === scalarProduct(flags)
      ? undefined
      : { origin_state: origin, allowed_mask: mask },
    label + " canonical joint source",
  );
}
function registerBits(facts, register, width) {
  let known_mask = 0,
    value = 0;
  for (const [position, part] of ["low", "high"].entries()) {
    if (position === 1 && width === 8) continue;
    const scalar =
      register === "a" ? facts["a_" + part] : facts[register + "_value"];
    const bits =
      scalar === null
        ? (facts.register_byte_facts?.[register + "_" + part] ?? {
            known_mask: 0,
            value: 0,
          })
        : {
            known_mask: 255,
            value:
              register === "a" ? scalar : (scalar >>> (8 * position)) & 255,
          };
    known_mask |= bits.known_mask << (8 * position);
    value |= bits.value << (8 * position);
  }
  return { known_mask, value };
}
function joinBits(rows) {
  let bits = { ...rows[0].bits };
  for (const row of rows.slice(1)) {
    bits.known_mask &= row.bits.known_mask & ~(bits.value ^ row.bits.value);
    bits.value &= bits.known_mask;
  }
  return bits;
}
function contexts(p, op) {
  const rows = golden(p).contexts.filter(
    (c) =>
      (comparisons.has(p.operation) ||
        op.context.c === null ||
        c.carry === op.context.c) &&
      (op.facts.decimal_mode === null || c.decimal === op.facts.decimal_mode),
  );
  assert.ok(rows.length, p.name + " actual C/D arithmetic domain");
  return rows;
}
function selectedWrite(g, read) {
  assert.ok(read.source === "ram" || read.source === "wram-port");
  assert.notEqual(read.write_index, null);
  return g.ram_writes[read.write_index];
}
function verifyCurrentOperandBridges(op, p, c) {
  const variant = c.analysis.variant;
  let low = 0x900;
  let high = c.analysis.sourceWidth === 16 ? 0x901 : undefined;
  if (["independent-a", "same-apu", "same-mask", "overlap"].includes(variant))
    low = high = undefined;
  else if (variant === "ram-high" || variant === "current-high")
    high = undefined;
  else if (variant === "ram-low") low = undefined;
  else if (variant === "swap") [low, high] = [0x901, 0x900];
  for (const [part, expected] of [
    ["low", low],
    ["high", high],
  ]) {
    const field = c.analysis.inputOwner + "_" + part;
    const representative = op.facts.register_aliases?.[field] ?? field;
    assert.equal(
      op.facts.register_ram_aliases?.[representative],
      expected,
      p.name + " current " + field + " RAM class",
    );
  }
  if (p.index) {
    assert.equal(
      op.facts.register_ram_aliases?.a_low,
      undefined,
      p.name + " independent current A is not actual index lhs",
    );
    assert.equal(op.facts.register_ram_aliases?.a_high, undefined);
  }
}
function verifyInput(g, p, c) {
  const load = at(g, c.analysis.initialLoadAt)[0],
    store = at(g, c.analysis.initialStoreAt)[0];
  assert.ok(load, p.name + " actual source load");
  assert.ok(store, p.name + " actual original store");
  assert.deepEqual(
    load.data_reads.map((r) => r.cpu_address),
    c.analysis.sourceWidth === 16 ? [0x2140, 0x2141] : [0x2140],
  );
  assert.ok(
    load.data_reads.every(
      (r) => r.source === "unavailable" && r.value === null,
    ),
  );
  assert.equal(store.instruction.mnemonic, "STA");
  assert.equal(store.ram_writes.length, c.analysis.sourceWidth / 8);
  for (const [position, index] of store.ram_writes.entries()) {
    const w = g.ram_writes[index];
    assert.equal(w.cpu_address, 0x7e0900 + position);
    assert.equal(w.ram_offset, 0x900 + position);
    assert.equal(w.value, null);
    assert.equal(w.source.kind, "register");
    assert.equal(w.source.register, "a");
    assert.equal(w.source.part, position === 0 ? "low" : "high");
  }
  for (const op of at(g, c.meta.operationAt)) {
    assert.equal(op.instruction.mnemonic, p.operation);
    verifyCurrentOperandBridges(op, p, c);
    assert.equal(
      comparisons.has(p.operation) && p.index ? op.context.x : op.context.m,
      p.width === 8,
    );
    if (p.carry !== null) assert.equal(op.context.c, p.carry);
    assert.deepEqual(
      op.data_reads.map((r) => r.cpu_address),
      c.analysis.sourceAddresses,
    );
    assert.deepEqual(
      op.data_reads.map((r) => r.ram_offset),
      c.analysis.sourceOffsets,
    );
    if (p.variant !== "port-advanced")
      assert.ok(
        op.data_reads.every((r) => r.value === null),
        p.name + " original unknown values never rewritten",
      );
    if (p.variant === "overlap") {
      const invalidation = at(g, c.meta.overlapAt)[0].ram_invalidations;
      assert.deepEqual(
        invalidation.map(({ start, end }) => ({ start, end })),
        [{ start: 0x900, end: 0x902 }],
      );
      assert.equal(op.data_reads[0].write_index, null);
    } else if (p.variant === "same-mask") {
      const overwrite = at(g, c.meta.overwriteAt)[0],
        first = g.ram_writes[store.ram_writes[0]],
        latest = g.ram_writes[overwrite.ram_writes[0]];
      assert.notEqual(first.index, latest.index);
      assert.equal(first.byte_facts.known_mask, 254);
      assert.equal(first.byte_facts.value, 128);
      assert.equal(latest.byte_facts.known_mask, 254);
      assert.equal(latest.byte_facts.value, 128);
      assert.notEqual(
        first.byte_facts.origin_state,
        latest.byte_facts.origin_state,
      );
      assert.equal(
        op.data_reads[0].write_index,
        first.index,
        p.name + " retained known-bit witness is not current identity",
      );
    } else if (p.variant === "port" || p.variant === "port-advanced") {
      const r = op.data_reads[0];
      assert.equal(r.source, "wram-port");
      assert.equal(r.cpu_address, 0x2180);
      assert.equal(r.ram_offset, p.variant === "port" ? 0x900 : 0x901);
      if (p.variant === "port-advanced") {
        const prior = at(g, c.meta.priorPortReadAt)[0];
        assert.equal(prior.data_reads[0].source, "wram-port");
        assert.equal(prior.data_reads[0].ram_offset, 0x900);
        assert.equal(r.value, 1);
        assert.equal(selectedWrite(g, r).cpu_address, 0x7e0901);
      } else assert.equal(selectedWrite(g, r).index, store.ram_writes[0]);
    } else if (p.variant === "ram-only") {
      const reload = at(g, c.meta.reconnectAt)[0],
        second = at(g, c.meta.secondStoreAt)[0];
      assert.deepEqual(
        [
          reload.facts.a_low,
          reload.facts.a_high,
          reload.facts.x_value,
          reload.facts.y_value,
          reload.facts.d_value,
          reload.facts.dbr_value,
        ],
        [64, 0, 85, 102, 64, 119],
      );
      assert.equal(reload.facts.register_aliases, undefined);
      assert.deepEqual(
        reload.data_reads.map((r) => r.cpu_address),
        [0x7e0900, 0x7e0901],
      );
      assert.deepEqual(
        op.data_reads.map((r) => r.write_index),
        second.ram_writes,
      );
      assert.equal(op.facts.dbr_value, 119);
    } else if (p.variant === "ram-high" || p.variant === "ram-low") {
      const changed = p.variant === "ram-high" ? 1 : 0,
        overwrite = at(g, c.meta.overwriteAt)[0];
      for (let i = 0; i < 2; i++)
        assert.equal(
          op.data_reads[i].write_index,
          i === changed ? overwrite.ram_writes[0] : store.ram_writes[i],
        );
    } else
      assert.deepEqual(
        op.data_reads.map((r) => r.write_index),
        store.ram_writes.slice(0, p.width / 8),
      );
    if (p.index) {
      const replacement = at(g, c.meta.independentAAt)[0];
      assert.equal(replacement.data_reads[0].cpu_address, 0x2146);
      assert.equal(replacement.data_reads[0].value, null);
      assert.equal(op.facts.a_low, null);
      assert.equal(op.facts.register_aliases, undefined);
    }
    if (p.variant === "same-apu") {
      const reload = at(g, c.meta.replacementAt)[0];
      assert.equal(
        reload.data_reads[0].cpu_address,
        load.data_reads[0].cpu_address,
      );
      assert.notEqual(reload.index, load.index);
      assert.equal(reload.data_reads[0].value, null);
    }
    if (p.variant === "disjoint") {
      const writes = at(g, c.meta.disjointWriteAt)[0].ram_writes.map(
        (i) => g.ram_writes[i],
      );
      assert.deepEqual(
        writes.map((w) => w.ram_offset),
        [0xa00, 0xa01],
      );
      assert.ok(writes.every((w) => w.value === 0));
    }
  }
}
function verifyProducer(g, p, c) {
  let union = 0;
  for (const op of at(g, c.meta.operationAt)) {
    const rows = contexts(p, op),
      mask = rows.reduce((m, x) => m | x.support, 0);
    union |= mask;
    checkSupport(
      op.facts_after,
      op.instruction.context_after,
      mask,
      op.index,
      p.name + " actual producer",
    );
    if (!comparisons.has(p.operation))
      assert.deepEqual(
        registerBits(op.facts_after, "a", p.width),
        joinBits(rows),
        p.name + " result common bits",
      );
    else {
      assert.equal(mask, 0x0008, p.name + " self comparison singleton");
      assert.equal(
        op.facts_after.condition_compare,
        null,
        p.name + " scalar self comparison retires the relation",
      );
      assert.deepEqual(
        registerBits(op.facts_after, c.analysis.inputOwner, p.width),
        registerBits(op.facts, c.analysis.inputOwner, p.width),
        p.name + " comparison preserves actual lhs",
      );
    }
  }
  assert.equal(union, golden(p).support, p.name + " complete input contexts");
}
function verifyRestore(g, p, c) {
  const operations = at(g, c.meta.operationAt),
    restores = at(g, c.meta.rtiAt ?? c.meta.plpAt),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === c.meta.outerCall,
    );
  let union = 0;
  assert.ok(restores.length, p.name + " actual original status restore");
  for (const restore of restores) {
    const mask = effectiveSupport(
        restore.facts_after,
        restore.instruction.context_after,
      ),
      origin = restore.facts_after.condition_support?.origin_state,
      source =
        origin === undefined
          ? operations.find(
              (s) =>
                effectiveSupport(s.facts_after, s.instruction.context_after) ===
                  mask &&
                s.facts.decimal_mode === restore.facts_after.decimal_mode,
            )
          : operations.find((s) => s.index === origin);
    assert.ok(source, p.name + " restored source");
    checkSupport(
      restore.facts_after,
      restore.instruction.context_after,
      mask,
      source.index,
      p.name + " restored P",
    );
    assert.equal(
      mask,
      effectiveSupport(source.facts_after, source.instruction.context_after),
    );
    union |= mask;
    assert.equal(restore.facts_after.condition_value, null);
    assert.equal(restore.facts_after.condition_compare, null);
    assert.deepEqual(
      [
        restore.facts_after.a_low,
        restore.facts_after.a_high,
        restore.facts_after.x_value,
        restore.facts_after.y_value,
        restore.facts_after.d_value,
        restore.facts_after.dbr_value,
      ],
      [64, 0, 85, 102, 64, 119],
    );
    assert.equal(restore.instruction.context_after.m, true);
    assert.equal(restore.instruction.context_after.x, true);
    const edge = g.edges.find(
        (e) => e.from_state === restore.index && e.kind === "return",
      ),
      status =
        g.stack_bytes[
          p.ownedPHP ? restore.facts.stack_index : edge.stack_reads[0]
        ],
      read = restore.data_reads[0];
    assert.equal(status.role, p.ownedPHP ? "status" : "interrupt-status");
    assert.equal(status.physical_address, p.ownedPHP ? 0x1fed : 0x1fea);
    assert.equal(read.source, "ram");
    assert.equal(read.cpu_address, status.physical_address);
    assert.equal(selectedWrite(g, read).source.stack_index, status.index);
    assert.deepEqual(
      status.status_condition_flags,
      source.facts_after.condition_flags,
    );
    assert.equal(status.status_context.c, source.instruction.context_after.c);
    assert.equal(status.status_decimal_mode, source.facts.decimal_mode);
    assert.equal(status.status_interrupt_disable, false);
    assert.equal(restore.facts_after.interrupt_disable, false);
    const owner = g.states[status.origin_state];
    assert.deepEqual(
      owner.facts.condition_support,
      source.facts_after.condition_support,
    );
    if (p.ownedPHP) assert.equal(owner.address, c.meta.phpAt);
    else {
      assert.equal(owner.status, "interrupt-entry");
      assert.equal(edge.admission, "followed");
      assert.equal(edge.target_address, c.meta.queryAt);
      const frame = g.call_frames[edge.frame_index];
      assert.equal(frame.kind, "rti");
      assert.equal(frame.parent_frame, outer.index);
      assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
    }
  }
  assert.equal(union, golden(p).support, p.name + " saved support union");
}
function verifyCalls(g, p, c) {
  const m = c.meta,
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    ),
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    );
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.return_address, m.continuation);
  assert.equal(outer.parent_frame, null);
  for (const query of at(g, m.queryAt)) {
    const mask = effectiveSupport(query.facts, query.context),
      possible = Array.from({ length: 16 }, (_, i) => i).some(
        (row) =>
          mask & (1 << row) &&
          (c.analysis.query === 0xf0 ? Boolean(row & 2) : !Boolean(row & 2)),
      ),
      edge = g.edges.find(
        (e) => e.from_state === query.index && e.kind === "branch-taken",
      );
    assert.ok(edge);
    assert.equal(edge.admission, possible ? "followed" : "excluded");
    if (!possible) assert.equal(edge.to_state, null);
  }
  assert.equal(
    at(g, m.callee).length > 0,
    p.expected_call,
    p.name + " RAM target",
  );
  assert.equal(
    at(g, m.continuation).length > 0,
    p.expected_call,
    p.name + " physical outer",
  );
  assert.equal(
    returns.some((e) => e.frame_index === outer.index),
    p.expected_call,
    p.name + " original outer ownership",
  );
  if (!p.expected_call) {
    assert.equal(g.indirect_pointers.length, 0);
    assert.equal(
      returns.filter(
        (e) => g.states[e.from_state].instruction?.mnemonic !== "RTI",
      ).length,
      0,
    );
    return;
  }
  for (const call of at(g, m.queryAt + 5)) {
    assert.equal(call.instruction.mnemonic, "JSR");
    assert.equal(call.facts.x_value, 32);
    const frame = g.call_frames.find((f) => f.call_state === call.index);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.parent_frame, outer.index);
    assert.equal(frame.return_address, m.queryAt + 8);
    assert.ok(
      returns.some(
        (e) =>
          e.frame_index === frame.index && e.target_address === m.queryAt + 8,
      ),
    );
  }
  for (const ram of at(g, m.callee)) {
    assert.equal(ram.instruction.mnemonic, "RTS");
    const byte = ram.instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
  assert.ok(g.indirect_pointers.length);
  for (const ptr of g.indirect_pointers) {
    assert.equal(ptr.target_address, m.callee);
    assert.equal(ptr.x_value, 32);
    assert.deepEqual(
      ptr.source_bytes.map((b) => b.cpu_address),
      [0x801220, 0x801221],
    );
    assert.deepEqual(
      ptr.source_bytes.map((b) => b.value),
      [0, 12],
    );
    for (const [position, byte] of ptr.source_bytes.entries()) {
      assert.equal(byte.source, "ram");
      assert.equal(
        g.ram_writes[byte.write_index].cpu_address,
        0x7e1220 + position,
      );
    }
  }
}
function cutoff(p, c, g) {
  const key = {
    "same-word-sbc-ram": "operationAt",
    "cpx-word-current-x-irq": "rtiAt",
    "wram-port-read-byte": "operationAt",
    "sbc-word-owned-php": "plpAt",
    "ram-only-word-reload": "reconnectAt",
  }[p.name];
  return key === undefined ? [] : [at(g, c.meta[key])[0]];
}
/** Current register/RAM equality, selected operand reads, and independent status/frame ownership. */
export async function verifyPackageSnesRamOperands(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 256, suffix = "") => {
    const path = join(workspace, `literal-ram-operands-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const sha = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, sha);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const state of g.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...("data_reads" in state ? state.data_reads : []),
      ])
        if (byte.file_offset !== undefined)
          assert.equal(c.bytes[byte.file_offset], byte.value);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyInput(g, p, c);
    verifyProducer(g, p, c);
    verifyRestore(g, p, c);
    verifyCalls(g, p, c);
    const observation = observeRamOperandGraph(g, p, c.meta, c.analysis);
    assert.equal(observation.ram_call, p.expected_call);
    for (const state of cutoff(p, c, g)) {
      assert.ok(state);
      cuts.push({ p, c, state });
    }
  }
  for (const { p, c, state } of cuts)
    for (const after of [false, true]) {
      const budget = state.index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      const matches = (s) =>
        s.address === state.address &&
        s.context.e === state.context.e &&
        s.context.m === state.context.m &&
        s.context.x === state.context.x &&
        s.context.c === state.context.c &&
        s.facts.decimal_mode === state.facts.decimal_mode &&
        s.facts.frame_index === state.facts.frame_index &&
        s.facts.stack_index === state.facts.stack_index;
      assert.equal(
        g.states.some((s) => s.status === "decoded" && matches(s)),
        after,
      );
      if (!after)
        assert.ok(g.states.some((s) => s.status === "pending" && matches(s)));
      assert.equal(at(g, c.meta.callee).length, 0);
      assert.equal(at(g, c.meta.continuation).length, 0);
      const outer = g.call_frames.find(
        (f) => g.states[f.call_state].address === c.meta.outerCall,
      );
      assert.equal(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === outer.index,
        ),
        false,
      );
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
