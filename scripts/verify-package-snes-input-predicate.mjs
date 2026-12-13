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
const baseProfiles = [
  {
    name: "masked-bit-adc10",
    original: true,
    operation: "ADC",
    constant: 0x10,
    expected_call: false,
  },
  {
    name: "masked-bit-adc01-control",
    original: true,
    operation: "ADC",
    constant: 1,
    expected_call: true,
  },
  {
    name: "word-adc0010-irq",
    width: 16,
    operation: "ADC",
    constant: 0x10,
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "sbc10-irq",
    operation: "SBC",
    constant: 0x10,
    carry: true,
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "cmp10-native-nmi",
    operation: "CMP",
    constant: 0x10,
    expected_call: false,
  },
  {
    name: "cpx10-current-x-irq",
    operation: "CPX",
    constant: 0x10,
    index: "x",
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "acc-dec-input-mask0e",
    operation: "DEC",
    mask: 0x0e,
    expected_call: false,
  },
  {
    name: "dey-input-mask0e-irq",
    operation: "DEY",
    mask: 0x0e,
    index: "y",
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "adc10-owned-php",
    operation: "ADC",
    constant: 0x10,
    ownedPHP: true,
    expected_call: false,
  },
  {
    name: "adc10-unknown-carry-control",
    operation: "ADC",
    constant: 0x10,
    carry: null,
    expected_call: true,
  },
  {
    name: "adc10-decimal-irq-control",
    operation: "ADC",
    constant: 0x10,
    decimal: true,
    interrupt: "irq",
    expected_call: true,
  },
  {
    name: "adc10-unknown-decimal-control",
    operation: "ADC",
    constant: 0x10,
    decimal: null,
    expected_call: true,
  },
  {
    name: "adc10-current-a-replaced-control",
    operation: "ADC",
    constant: 0x10,
    replacedA: true,
    expected_call: true,
  },
  {
    name: "word-adc-lost-high-control",
    width: 16,
    mask: 0x0f0f,
    operation: "ADC",
    constant: 0xff10,
    lostHigh: true,
    expected_call: true,
  },
  {
    name: "adc10-hidden-high-control",
    operation: "ADC",
    constant: 0x10,
    hiddenHigh: true,
    expected_call: true,
  },
  {
    name: "adc10-optional-bit-operand-control",
    operation: "ADC",
    constant: 0x10,
    bitMemory: "partial",
    expected_call: true,
  },
  {
    name: "adc00-independent-bit-n-control",
    operation: "ADC",
    constant: 0,
    bitMemory: "literal",
    query: 0x30,
    expected_call: true,
  },
  {
    name: "adc10-overwritten-z-control",
    operation: "ADC",
    constant: 0x10,
    overwriteZ: true,
    expected_call: true,
  },
  {
    name: "memory-dec-independent-a-control",
    operation: "DEC-memory",
    mask: 0x0e,
    expected_call: true,
  },
  {
    name: "cmp01-legal-zero-control",
    operation: "CMP",
    constant: 1,
    interrupt: "irq",
    expected_call: true,
  },
  {
    name: "sbc10-decimal-irq",
    operation: "SBC",
    constant: 0x10,
    carry: true,
    decimal: true,
    interrupt: "irq",
    expected_call: false,
  },
  {
    name: "sbc10-unknown-decimal",
    operation: "SBC",
    constant: 0x10,
    carry: true,
    decimal: null,
    expected_call: false,
  },
  {
    name: "acc-inc-preserves-cv-control",
    operation: "INC",
    carry: true,
    overflow: true,
    expected_call: true,
  },
];

function original(p) {
  const base = 0x808000,
    fun = 0x808a80,
    handlerAt = 0x7f0e00,
    body = [];
  const handler = [...destroy, 0x40];
  body.push(0xaf, 0x40, 0x21, 0, 0x89, 0x0f);
  const qualifiedAt = fun + body.length;
  body.push(0xd0, 1, 0xdb, 0x18);
  const operationAt = fun + body.length;
  body.push(0x69, p.constant);
  const checkpoint = fun + body.length;
  body.push(0xf0, 1, 0xdb, 0xa2, 0x20, 0xfc, 0, 0x12, 0x6b);
  const setup = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(handlerAt, handler),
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
      storeAt: null,
      qualifiedAt,
      operationAt,
      checkpoint,
      rtiAt: handlerAt + handler.length - 1,
      callee: 0x800c00,
      queryAt: checkpoint,
      outerCall,
      continuation,
    },
    analysis: {
      testAt: fun + 4,
      inputOwner: "a",
      testWidth: 8,
      operationWidth: 8,
      query: 0xf0,
      ownedPHP: false,
      interrupt: "nmi",
      preOperationPlps: [],
    },
  };
}

function baseProgram(p) {
  if (p.original) return original(p);
  const base = 0x808000,
    fun = 0x808a80,
    handlerAt = 0x7f0e00,
    body = [],
    preOperationPlps = [];
  const word = p.width === 16,
    fullInput = word || p.hiddenHigh;
  const operationWidth = word ? 16 : 8,
    testWidth = word ? 16 : 8,
    mask = p.mask ?? 0x0f;
  if (fullInput) body.push(0xc2, 0x20);
  if (p.bitMemory === "partial")
    body.push(0xaf, 0x42, 0x21, 0, 0x29, 0xf0, 0x09, 1, 0x8f, 0, 9, 0x7e);
  const loadAt = fun + body.length;
  body.push(0xaf, 0x40, 0x21, 0);
  if (p.hiddenHigh) body.push(0xe2, 0x20);
  const testAt = fun + body.length;
  if (p.bitMemory) body.push(0x2c, 0, 9);
  else body.push(0x89, mask & 255, ...(word ? [mask >>> 8] : []));
  const overwriteAt = p.overwriteZ ? fun + body.length : null;
  if (p.overwriteZ) body.push(0xc2, 2);
  const qualifiedAt = fun + body.length;
  body.push(0xd0, 1, 0xdb);
  let savedInputAt = null,
    replaceAt = null;
  if (p.index || p.replacedA) {
    savedInputAt = fun + body.length;
    body.push(0x08, p.index === "y" ? 0xa8 : 0xaa);
    replaceAt = fun + body.length;
    if (p.replacedA) body.push(0xa9, 0xf0);
    else body.push(0xaf, 0x42, 0x21, 0);
    preOperationPlps.push(fun + body.length);
    body.push(0x28);
  } else if (p.lostHigh) {
    savedInputAt = fun + body.length;
    body.push(0x08, 0xe2, 0x20, 0xeb);
    replaceAt = fun + body.length;
    body.push(0xa9, 0, 0xeb);
    preOperationPlps.push(fun + body.length);
    body.push(0x28);
  } else if (p.hiddenHigh) {
    savedInputAt = fun + body.length;
    body.push(0x08, 0xeb);
    preOperationPlps.push(fun + body.length);
    body.push(0x28);
  }
  const carry = p.carry === undefined ? false : p.carry;
  const carryAt = carry === null ? null : fun + body.length;
  if (carry !== null) body.push(carry ? 0x38 : 0x18);
  const operationAt = fun + body.length;
  const opcodes = { ADC: 0x69, SBC: 0xe9, CMP: 0xc9, CPX: 0xe0 };
  if (p.operation in opcodes)
    body.push(
      opcodes[p.operation],
      p.constant & 255,
      ...(word ? [p.constant >>> 8] : []),
    );
  else
    body.push(
      ...{ DEC: [0x3a], DEY: [0x88], INC: [0x1a], "DEC-memory": [0xce, 0, 9] }[
        p.operation
      ],
    );
  let savedResultAt = null,
    plpAt = null;
  if (p.ownedPHP) {
    savedResultAt = fun + body.length;
    body.push(0x08, ...destroy);
    plpAt = fun + body.length;
    body.push(0x28);
  }
  const checkpoint = fun + body.length,
    query = p.query ?? 0xf0;
  const childCall = checkpoint + 5,
    childReturn = checkpoint + 8;
  body.push(query, 1, 0xdb, 0xa2, 0x20, 0xfc, 0, 0x12, 0x6b);
  const ramSetup =
    p.bitMemory === "literal"
      ? copy(0x7e0900, [0x0f])
      : p.operation === "DEC-memory"
        ? copy(0x7e0900, [1])
        : [];
  const handler = [...destroy, 0x40];
  const setup = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e0c00, [0x60]),
    ...ramSetup,
    ...copy(handlerAt, handler),
  ];
  const outerCall = base + setup.length,
    continuation = outerCall + 4;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const interrupt = p.interrupt ?? "nmi";
  const root = {
    address: base,
    initial_cpu: { e: false, m: true, x: true, c: carry },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: p.decimal === undefined ? false : p.decimal,
    initial_condition_flags: {
      negative: false,
      zero: false,
      overflow: p.overflow ?? false,
    },
    hdma_events: [],
    interrupt_events: p.ownedPHP
      ? []
      : [{ before_address: checkpoint, kind: interrupt }],
  };
  return {
    bytes,
    root,
    meta: {
      fun,
      storeAt: null,
      qualifiedAt,
      operationAt,
      checkpoint,
      rtiAt: p.ownedPHP ? null : handlerAt + handler.length - 1,
      callee: 0x800c00,
      queryAt: checkpoint,
      outerCall,
      continuation,
      loadAt,
      testAt,
      overwriteAt,
      savedInputAt,
      replaceAt,
      carryAt,
      savedResultAt,
      plpAt,
      childCall,
      childReturn,
    },
    analysis: {
      testAt,
      inputOwner: p.operation === "DEC-memory" ? null : (p.index ?? "a"),
      testWidth,
      operationWidth,
      query,
      ownedPHP: p.ownedPHP ?? false,
      interrupt: p.ownedPHP ? null : interrupt,
      preOperationPlps,
      mask,
      bitMemory: p.bitMemory ?? null,
    },
  };
}

const snapshotProfile = {
  name: "word-snapshot-high-zero-adc",
  width: 16,
  operation: "ADC",
  constant: 0xbff0,
  mask: 0x0f0f,
  snapshotHighKnownZero: true,
  expected_call: false,
};
const profiles = [...baseProfiles, snapshotProfile];
function program(p) {
  if (!p.snapshotHighKnownZero) return baseProgram(p);
  const previous = baseProgram({ ...p, lostHigh: true }),
    fun = previous.meta.fun,
    body = [];
  body.push(0xc2, 0x20);
  const loadAt = fun + body.length;
  body.push(0xaf, 0x40, 0x21, 0);
  const inputAndAt = fun + body.length;
  body.push(0x29, 0xff, 0);
  const testAt = fun + body.length;
  body.push(0x89, 0x0f, 0x0f);
  const qualifiedAt = fun + body.length;
  body.push(0xd0, 1, 0xdb);
  const savedInputAt = fun + body.length;
  body.push(0x08, 0xe2, 0x20, 0xeb);
  const replaceAt = fun + body.length;
  body.push(0xa9, 0x40, 0xeb);
  const plp = fun + body.length;
  body.push(0x28);
  const carryAt = fun + body.length;
  body.push(0x18);
  const operationAt = fun + body.length;
  body.push(0x69, 0xf0, 0xbf);
  const checkpoint = fun + body.length;
  body.push(0xf0, 1, 0xdb, 0xa2, 0x20, 0xfc, 0, 0x12, 0x6b);
  previous.bytes.set(body, 512 + (fun & 0x7fff));
  const root = {
    ...previous.root,
    interrupt_events: [{ before_address: checkpoint, kind: "nmi" }],
  };
  const meta = {
    ...previous.meta,
    qualifiedAt,
    operationAt,
    checkpoint,
    queryAt: checkpoint,
    loadAt,
    testAt,
    overwriteAt: null,
    savedInputAt,
    replaceAt,
    carryAt,
    savedResultAt: null,
    plpAt: null,
    childCall: checkpoint + 5,
    childReturn: checkpoint + 8,
    inputAndAt,
  };
  const analysis = {
    testAt,
    inputOwner: "a",
    testWidth: 16,
    operationWidth: 16,
    query: 0xf0,
    ownedPHP: false,
    interrupt: "nmi",
    preOperationPlps: [plp],
    mask: 0x0f0f,
    bitMemory: null,
    snapshotHighKnownZero: true,
    original_high: 0,
    current_high: 0x40,
    inputMask: 0x00ff,
  };
  return { bytes: previous.bytes, root, meta, analysis };
}

const expectedByProfile = {
  "masked-bit-adc10": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4115,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "masked-bit-adc01-control": {
    support: 4121,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4121,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "word-adc0010-irq": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4115,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "sbc10-irq": {
    support: 562,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 562,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "cmp10-native-nmi": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 50,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "cpx10-current-x-irq": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 50,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "acc-dec-input-mask0e": {
    support: 17,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 17,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "dey-input-mask0e-irq": {
    support: 17,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 17,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "adc10-owned-php": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4115,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "adc10-unknown-carry-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4115,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
      {
        carry: true,
        decimal: false,
        support: 4123,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "adc10-decimal-irq-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: true,
        support: 4123,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "adc10-unknown-decimal-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4115,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
      {
        carry: false,
        decimal: true,
        support: 4123,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "adc10-current-a-replaced-control": {
    support: 8,
    result_bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 8,
        result_known_mask: 255,
        result_value: 0,
        call_count: 240,
      },
    ],
  },
  "word-adc-lost-high-control": {
    support: 26,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 26,
        result_known_mask: 0,
        result_value: 0,
        call_count: 240,
      },
    ],
  },
  "adc10-hidden-high-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4123,
        result_known_mask: 0,
        result_value: 0,
        call_count: 240,
      },
    ],
  },
  "adc10-optional-bit-operand-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4123,
        result_known_mask: 0,
        result_value: 0,
        call_count: 15,
      },
    ],
  },
  "adc00-independent-bit-n-control": {
    support: 17,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 17,
        result_known_mask: 0,
        result_value: 0,
        call_count: 120,
      },
    ],
  },
  "adc10-overwritten-z-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4123,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "memory-dec-independent-a-control": {
    support: 4,
    result_bits: {
      known_mask: 255,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 4,
        result_known_mask: 255,
        result_value: 0,
        call_count: 224,
      },
    ],
  },
  "cmp01-legal-zero-control": {
    support: 42,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 42,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "sbc10-decimal-irq": {
    support: 562,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: true,
        support: 562,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "sbc10-unknown-decimal": {
    support: 562,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 562,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
      {
        carry: true,
        decimal: true,
        support: 562,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
  "acc-inc-preserves-cv-control": {
    support: 10752,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: true,
        decimal: false,
        support: 10752,
        result_known_mask: 0,
        result_value: 0,
        call_count: 1,
      },
    ],
  },
  "word-snapshot-high-zero-adc": {
    support: 18,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    contexts: [
      {
        carry: false,
        decimal: false,
        support: 18,
        result_known_mask: 0,
        result_value: 0,
        call_count: 0,
      },
    ],
  },
};
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const proved = (g) =>
  g.edges.filter(
    (e) =>
      e.kind === "return" &&
      e.admission === "followed" &&
      e.frame_index !== null,
  );
const flagBits = [
  ["carry", 1],
  ["zero", 2],
  ["negative", 4],
  ["overflow", 8],
];
function effective(facts, context) {
  let mask = facts.condition_support?.allowed_mask ?? 65535;
  for (let row = 0; row < 16; row++)
    if (
      flagBits.some(([name, bit]) => {
        const value =
          name === "carry" ? context.c : facts.condition_flags[name];
        return value !== null && value !== ((row & bit) !== 0);
      })
    )
      mask &= ~(1 << row);
  return mask;
}
function scalars(mask) {
  return Object.fromEntries(
    flagBits.map(([name, bit]) => {
      let values = 0;
      for (let row = 0; row < 16; row++)
        if (mask & (1 << row)) values |= 1 << Number((row & bit) !== 0);
      return [name, values === 1 ? false : values === 2 ? true : null];
    }),
  );
}
function product(flags) {
  let mask = 0;
  for (let row = 0; row < 16; row++)
    if (
      flagBits.every(
        ([name, bit]) =>
          flags[name] === null || flags[name] === ((row & bit) !== 0),
      )
    )
      mask |= 1 << row;
  return mask;
}
function checkSupport(facts, context, mask, origin, label) {
  const flags = scalars(mask),
    { carry, ...conditions } = flags;
  assert.equal(effective(facts, context), mask, label + " actual support");
  assert.equal(context.c, carry, label + " actual C");
  assert.deepEqual(facts.condition_flags, conditions, label + " actual N/Z/V");
  assert.deepEqual(
    facts.condition_support,
    mask === product(flags)
      ? undefined
      : { origin_state: origin, allowed_mask: mask },
    label + " canonical producer",
  );
}
function expectedContext(p, state) {
  const matches = expectedByProfile[p.name].contexts.filter(
    (c) =>
      (state.context.c === null || c.carry === state.context.c) &&
      (state.facts.decimal_mode === null ||
        c.decimal === state.facts.decimal_mode),
  );
  assert.ok(matches.length, p.name + " actual input context");
  return matches;
}
function registerBits(facts, register, narrow) {
  let known_mask = 0,
    value = 0;
  for (const [position, part] of ["low", "high"].entries()) {
    if (position === 1 && narrow) continue;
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
// Compare each original bit-pair term under immutable input bounds. Guard flags
// select actual memory BIT N/V bits; current replacement bytes never enter here.
function assertMaskedZero(zero, operand, snapshot, width, memoryFlags = false) {
  assert.ok(zero);
  const cell = (table, pair) => (table >>> (2 * pair)) & 3;
  for (let n = 0; n < 2; n++)
    for (let v = 0; v < 2; v++) {
      const flagMask = memoryFlags ? (width ? 0xc0 : 0xc000) : 0,
        flagValue = memoryFlags
          ? (n << (width ? 7 : 15)) | (v << (width ? 6 : 14))
          : 0;
      if (((operand.value ^ flagValue) & operand.known_mask & flagMask) !== 0)
        continue;
      for (let bit = 0; bit < 8; bit++)
        for (let pair = 0; pair < 4; pair++) {
          const mask = (1 << bit) | (width ? 0 : 1 << (bit + 8)),
            a = ((pair & 1) << bit) | (width ? 0 : (pair >>> 1) << (bit + 8));
          if (((a ^ snapshot.value) & snapshot.known_mask & mask) !== 0)
            continue;
          let expected = 0;
          for (let b = 0; b < (width ? 2 : 4); b++) {
            const value =
              ((b & 1) << bit) | (width ? 0 : (b >>> 1) << (bit + 8));
            if (
              ((value ^ operand.value) & operand.known_mask & mask) !== 0 ||
              ((value ^ flagValue) & flagMask & mask) !== 0
            )
              continue;
            expected |= (a & value) === 0 ? 1 : 2;
          }
          let actual;
          if ("kind" in zero && zero.kind === "bit-joint") {
            const entry = zero.tables[bit];
            actual = cell(
              typeof entry === "number" ? entry : entry[bit === 6 ? v : n],
              pair,
            );
          } else {
            const definite = "kind" in zero ? zero.value : 65535,
              possible = "kind" in zero ? zero.value | ~zero.known_mask : 65535;
            actual =
              (a & definite & mask) !== 0
                ? 2
                : (a & possible & mask) !== 0
                  ? 3
                  : 1;
          }
          assert.equal(
            actual,
            expected,
            "Original masked zero term " +
              bit +
              "/" +
              pair +
              "/N" +
              n +
              "/V" +
              v,
          );
        }
    }
}

function verifyActualInput(g, p, c) {
  const m = c.meta,
    a = c.analysis,
    load = at(g, m.loadAt ?? m.fun)[0],
    test = at(g, a.testAt)[0];
  assert.ok(load, p.name + " original unknown input");
  assert.ok(test, p.name + " actual BIT");
  assert.deepEqual(
    load.data_reads.map((r) => r.cpu_address),
    p.width === 16 || p.hiddenHigh ? [0x2140, 0x2141] : [0x2140],
    p.name,
  );
  assert.ok(
    load.data_reads.every((r) => r.value === null),
    p.name + " original reads remain unknown",
  );
  assert.equal(test.instruction.mnemonic, "BIT", p.name);
  const zero = test.facts_after.condition_value.zero;
  assertMaskedZero(
    zero,
    {
      known_mask: p.bitMemory === "partial" ? 15 : p.width === 16 ? 65535 : 255,
      value: p.snapshotHighKnownZero
        ? 15
        : p.bitMemory === "partial"
          ? 1
          : (p.mask ?? 15),
    },
    registerBits(test.facts, "a", p.width !== 16),
    p.width !== 16,
    !!p.bitMemory,
  );
  if (p.bitMemory) {
    const read = test.data_reads[0];
    assert.equal(read.source, "ram");
    assert.equal(read.cpu_address, 0x900);
    const write = g.ram_writes[read.write_index];
    assert.equal(read.value, p.bitMemory === "partial" ? null : 15);
    if (p.bitMemory === "partial") {
      assert.equal(write.byte_facts.known_mask, 15);
      assert.equal(write.byte_facts.value, 1);
      assert.equal(write.byte_facts.origin_byte, 0);
      const origin = g.states[write.byte_facts.origin_state];
      assert.equal(origin.instruction.mnemonic, "ORA");
      assert.equal(origin.facts_after.a_low, null);
      assert.deepEqual(
        origin.facts_after.register_byte_facts.a_low,
        write.byte_facts,
      );
    } else assert.equal(write.byte_facts, null);
    assert.equal(write.cpu_address, 0x7e0900);
  }
  for (const op of at(g, m.operationAt)) verifyCarrier(g, p, c, op);
}
function verifyCarrier(g, p, c, op) {
  const value = op.facts.condition_value,
    a = c.analysis;
  assert.equal(
    op.instruction.mnemonic,
    p.operation === "DEC-memory" ? "DEC" : p.operation,
    p.name,
  );
  assert.equal(
    ["CPX", "DEY"].includes(p.operation) ? op.context.x : op.context.m,
    a.operationWidth === 8,
    p.name + " actual width",
  );
  assert.equal(
    op.context.c,
    p.carry === null ? op.context.c : (p.carry ?? false),
    p.name + " input C independent of internal arithmetic",
  );
  if (p.overwriteZ) assert.equal(value.zero, null, p.name + " retired old Z");
  else {
    assert.ok(value?.zero, p.name + " retained old masked Z");
    const original = at(g, c.analysis.testAt)[0];
    assertMaskedZero(
      value.zero,
      {
        known_mask:
          p.bitMemory === "partial" ? 15 : p.width === 16 ? 65535 : 255,
        value: p.snapshotHighKnownZero
          ? 15
          : p.bitMemory === "partial"
            ? 1
            : (p.mask ?? 15),
      },
      registerBits(original.facts, "a", p.width !== 16),
      p.width !== 16,
      !!p.bitMemory,
    );
  }
  if (p.index) {
    assert.equal(value.register, p.index);
    assert.equal(op.facts.a_low, null);
    assert.equal(op.facts.register_aliases, undefined);
    const replacement = at(g, c.meta.replaceAt)[0];
    assert.equal(replacement.data_reads[0].cpu_address, 0x2142);
    assert.equal(replacement.data_reads[0].value, null);
  } else if (p.replacedA) {
    assert.equal(value.register, "x");
    assert.equal(op.facts.a_low, 0xf0);
  } else if (p.hiddenHigh) assert.equal(value.byte_swap, true);
  else if (p.lostHigh || p.snapshotHighKnownZero) {
    assert.equal(value.register, null);
    assert.deepEqual(value.byte_sources, { low: "a_low", high: null });
    assert.equal(op.facts.a_high, p.snapshotHighKnownZero ? 0x40 : 0);
    assert.deepEqual(
      value.value_snapshot,
      p.snapshotHighKnownZero ? { known_mask: 0xff00, value: 0 } : undefined,
    );
  } else assert.equal(value.register, "a");
  if (p.bitMemory === "literal") {
    assert.equal(op.facts.condition_flags.negative, false);
    assert.equal(op.facts.a_low, null);
  }
  if (p.operation === "DEC-memory") {
    assert.equal(op.data_reads[0].cpu_address, 0x900);
    assert.equal(op.data_reads[0].value, 1);
    assert.equal(op.facts.a_low, null);
    assert.equal(op.facts_after.a_low, null);
    const writes = op.ram_writes.map((index) => g.ram_writes[index]);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].value, 0);
    assert.equal(writes[0].cpu_address, 0x900);
    assert.equal(writes[0].source.kind, "read-modify-write");
    assert.deepEqual(writes[0].source.read_indices, [0]);
  }
}
function verifyProducer(g, p, c) {
  const operations = at(g, c.meta.operationAt),
    expected = expectedByProfile[p.name];
  assert.ok(operations.length, p.name + " arithmetic producer");
  let union = 0;
  for (const op of operations) {
    const matches = expectedContext(p, op),
      mask = matches.reduce((m, x) => m | x.support, 0);
    checkSupport(
      op.facts_after,
      op.instruction.context_after,
      mask,
      op.index,
      p.name + " producer",
    );
    union |= mask;
    if (p.operation === "CMP" || p.operation === "CPX") {
      assert.equal(
        op.facts_after.condition_compare.register,
        p.operation === "CPX" ? "x" : "a",
      );
      assert.deepEqual(op.facts_after.condition_compare.operand, {
        known_mask: c.analysis.operationWidth === 8 ? 255 : 65535,
        value: p.constant,
      });
    } else if (p.operation !== "DEC-memory") {
      const first = matches[0],
        bits = {
          known_mask: first.result_known_mask,
          value: first.result_value,
        };
      for (const other of matches.slice(1)) {
        bits.known_mask &=
          other.result_known_mask & ~(bits.value ^ other.result_value);
        bits.value &= bits.known_mask;
      }
      assert.deepEqual(
        registerBits(
          op.facts_after,
          p.index ?? "a",
          c.analysis.operationWidth === 8,
        ),
        bits,
        p.name + " result common bits",
      );
    }
  }
  assert.equal(union, expected.support, p.name + " all C/D context support");
}
function statusSource(g, p, restore) {
  const edge = p.ownedPHP
    ? undefined
    : g.edges.find(
        (e) => e.kind === "return" && e.from_state === restore.index,
      );
  assert.ok(p.ownedPHP || edge, p.name + " RTI edge");
  const status =
    g.stack_bytes[p.ownedPHP ? restore.facts.stack_index : edge.stack_reads[0]];
  assert.equal(status.role, p.ownedPHP ? "status" : "interrupt-status");
  assert.equal(status.physical_address, p.ownedPHP ? 0x1fed : 0x1fea);
  const read = restore.data_reads[0];
  assert.equal(read.source, "ram");
  assert.equal(read.cpu_address, status.physical_address);
  assert.equal(g.ram_writes[read.write_index].source.stack_index, status.index);
  return { status, edge };
}
function verifyRestoration(g, p, c) {
  const m = c.meta,
    operations = at(g, m.operationAt),
    restores = at(g, m.rtiAt ?? m.plpAt);
  const outer = g.call_frames.find(
    (f) => g.states[f.call_state].address === m.outerCall,
  );
  assert.ok(restores.length, p.name + " owned restore");
  let union = 0;
  for (const restore of restores) {
    const mask = effective(
        restore.facts_after,
        restore.instruction.context_after,
      ),
      origin = restore.facts_after.condition_support?.origin_state;
    const source =
      origin === undefined
        ? operations.find(
            (s) =>
              effective(s.facts_after, s.instruction.context_after) === mask &&
              s.facts.decimal_mode === restore.facts_after.decimal_mode,
          )
        : operations.find((s) => s.index === origin);
    assert.ok(source, p.name + " actual saved producer");
    checkSupport(
      restore.facts_after,
      restore.instruction.context_after,
      mask,
      source.index,
      p.name + " restored",
    );
    assert.equal(
      mask,
      effective(source.facts_after, source.instruction.context_after),
    );
    union |= mask;
    assert.equal(restore.facts_after.decimal_mode, source.facts.decimal_mode);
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
      p.name + " destroyed original carriers",
    );
    assert.equal(
      restore.instruction.context_after.m,
      c.analysis.operationWidth === 8,
    );
    assert.equal(restore.instruction.context_after.x, true);
    const { status, edge } = statusSource(g, p, restore);
    assert.deepEqual(
      status.status_condition_flags,
      source.facts_after.condition_flags,
    );
    assert.deepEqual(
      g.states[status.origin_state].facts.condition_support,
      source.facts_after.condition_support,
    );
    assert.equal(status.status_decimal_mode, source.facts.decimal_mode);
    assert.equal(status.status_context.c, source.instruction.context_after.c);
    assert.equal(status.status_context.m, source.instruction.context_after.m);
    assert.equal(status.status_interrupt_disable, false);
    assert.equal(restore.facts_after.interrupt_disable, false);
    if (p.ownedPHP)
      assert.equal(g.states[status.origin_state].address, m.savedResultAt);
    else {
      assert.equal(g.states[status.origin_state].status, "interrupt-entry");
      assert.equal(edge.admission, "followed");
      assert.equal(edge.target_address, m.queryAt);
      assert.notEqual(edge.frame_index, null);
      const frame = g.call_frames[edge.frame_index];
      assert.equal(frame.kind, "rti");
      assert.equal(frame.parent_frame, outer.index);
      assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
    }
  }
  assert.equal(
    union,
    expectedByProfile[p.name].support,
    p.name + " restored full support",
  );
}
function verifyCalls(g, p, c) {
  const m = c.meta,
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.return_address, m.continuation);
  assert.equal(outer.parent_frame, null);
  const query = at(g, m.queryAt);
  assert.ok(query.length, p.name + " restored branch");
  for (const state of query) {
    const mask = effective(state.facts, state.context),
      bit = c.analysis.query === 0x30 ? 4 : 2;
    const possible = Array.from({ length: 16 }, (_, row) => row).some(
      (row) => (mask & (1 << row)) !== 0 && (row & bit) !== 0,
    );
    const edge = g.edges.find(
      (e) => e.from_state === state.index && e.kind === "branch-taken",
    );
    assert.ok(edge);
    assert.equal(edge.admission, possible ? "followed" : "excluded");
    if (!possible) assert.equal(edge.to_state, null);
  }
  assert.equal(
    at(g, m.callee).length > 0,
    p.expected_call,
    p.name + " RAM callee",
  );
  assert.equal(
    at(g, m.continuation).length > 0,
    p.expected_call,
    p.name + " physical outer",
  );
  assert.equal(
    proved(g).some((e) => e.frame_index === outer.index),
    p.expected_call,
    p.name + " original outer credit",
  );
  if (!p.expected_call) {
    assert.equal(g.indirect_pointers.length, 0);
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
      proved(g).some(
        (e) =>
          e.frame_index === frame.index &&
          e.target_address === frame.return_address,
      ),
    );
  }
  for (const state of at(g, m.callee)) {
    assert.equal(state.instruction.mnemonic, "RTS");
    const byte = state.instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
  assert.ok(g.indirect_pointers.length);
  for (const pointer of g.indirect_pointers) {
    assert.equal(pointer.target_address, m.callee);
    assert.equal(pointer.x_value, 32);
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.cpu_address),
      [0x801220, 0x801221],
    );
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.value),
      [0, 12],
    );
    for (const [position, byte] of pointer.source_bytes.entries()) {
      assert.equal(byte.source, "ram");
      assert.equal(
        g.ram_writes[byte.write_index].cpu_address,
        0x7e1220 + position,
      );
    }
  }
}
function cutPoints(p, c, g) {
  const key = {
    "masked-bit-adc10": "operationAt",
    "word-adc0010-irq": "rtiAt",
    "dey-input-mask0e-irq": "operationAt",
    "adc10-owned-php": "plpAt",
    "word-snapshot-high-zero-adc": "operationAt",
  }[p.name];
  if (key === undefined) return [];
  const state = at(g, c.meta[key])[0];
  assert.ok(state);
  return [state];
}
/** Qualified masked-value arithmetic and actual status/frame provenance through the public adapters. */
export async function verifyPackageSnesInputPredicate(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 256, suffix = "") => {
    const path = join(
      workspace,
      `literal-input-predicate-${p.name}${suffix}.smc`,
    );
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
    verifyActualInput(g, p, c);
    verifyProducer(g, p, c);
    verifyRestoration(g, p, c);
    verifyCalls(g, p, c);
    for (const state of cutPoints(p, c, g)) cuts.push({ p, c, state });
  }
  for (const { p, c, state } of cuts)
    for (const after of [false, true]) {
      const budget = state.index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      const matches = (s) =>
        s.address === state.address &&
        s.context.e === state.context.e &&
        s.context.m === state.context.m &&
        s.context.x === state.context.x &&
        s.context.c === state.context.c &&
        s.facts.decimal_mode === state.facts.decimal_mode &&
        s.facts.stack_index === state.facts.stack_index &&
        s.facts.frame_index === state.facts.frame_index;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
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
        proved(g).some((e) => e.frame_index === outer.index),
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
