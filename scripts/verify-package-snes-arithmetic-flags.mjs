import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16];
const copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
const profiles = [
  { name: "cmp-nmi-carry-negative", operation: "cmp", branches: [0xb0, 0x30] },
  {
    name: "cmp-irq-borrow-positive",
    operation: "cmp",
    branches: [0x90, 0x10],
    kind: "irq",
  },
  {
    name: "cmp-php-zero-borrow",
    operation: "cmp",
    branches: [0xf0, 0x90],
    php: true,
  },
  {
    name: "cmp-emulation-negative-carry",
    operation: "cmp",
    branches: [0x30, 0xb0],
    emu: true,
  },
  {
    name: "cmp-nested-positive-borrow",
    operation: "cmp",
    branches: [0x10, 0x90],
    php: true,
    nested: true,
  },
  {
    name: "adc-nmi-carry-no-overflow",
    operation: "adc",
    branches: [0xb0, 0x50],
  },
  {
    name: "adc-irq-borrow-overflow",
    operation: "adc",
    branches: [0x90, 0x70],
    kind: "irq",
  },
  {
    name: "adc-php-overflow-negative",
    operation: "adc",
    branches: [0x70, 0x30],
    php: true,
  },
  {
    name: "adc-emulation-no-overflow-positive",
    operation: "adc",
    branches: [0x50, 0x10],
    emu: true,
  },
  {
    name: "adc-resaved-zero-no-overflow",
    operation: "adc",
    branches: [0xf0, 0x50],
    php: true,
    resave: true,
  },
  {
    name: "cmp-word-carry-negative",
    operation: "cmp",
    branches: [0xb0, 0x30],
    word: true,
  },
  {
    name: "adc-word-overflow-negative",
    operation: "adc",
    branches: [0x70, 0x30],
    word: true,
    php: true,
  },
  {
    name: "cmp-compatible-carry-positive",
    operation: "cmp",
    branches: [0xb0, 0x10],
    control: true,
  },
  {
    name: "adc-compatible-carry-overflow",
    operation: "adc",
    branches: [0xb0, 0x70],
    control: true,
  },
  {
    name: "cmp-overwritten-carry",
    operation: "cmp",
    branches: [0x30, 0xb0],
    between: [0x38],
    control: true,
  },
  {
    name: "cmp-overwritten-negative",
    operation: "cmp",
    branches: [0xb0, 0x30],
    between: [0xe2, 0x80],
    control: true,
  },
  {
    name: "adc-overwritten-overflow",
    operation: "adc",
    branches: [0xb0, 0x50],
    between: [0xb8],
    control: true,
  },
  {
    name: "cmp-independent-index-flags",
    operation: "cmp",
    branches: [0xb0, 0x30],
    independentNz: true,
    control: true,
  },
  {
    name: "adc-overwritten-status",
    operation: "adc",
    branches: [0xb0, 0x50],
    overwrite: true,
    control: true,
  },
  {
    name: "adc-plain-status",
    operation: "adc",
    branches: [0xb0, 0x50],
    rawKnown: true,
    live: true,
    control: true,
  },
  {
    name: "adc-unknown-input-carry",
    operation: "adc",
    branches: [0xb0, 0x30],
    carry: null,
    control: true,
  },
  {
    name: "adc-unknown-operand",
    operation: "adc",
    branches: [0xb0, 0x30],
    unknownOperand: true,
    control: true,
  },
  {
    name: "adc-decimal-carry-no-overflow",
    operation: "adc",
    branches: [0xb0, 0x50],
    decimal: true,
    control: true,
  },
  {
    name: "sbc-irq-borrow-no-overflow",
    operation: "sbc",
    branches: [0x90, 0x50],
    carry: true,
    kind: "irq",
  },
  {
    name: "sbc-word-carry-overflow",
    operation: "sbc",
    branches: [0xb0, 0x70],
    carry: true,
    word: true,
    php: true,
  },
  {
    name: "sbc-compatible-borrow-overflow",
    operation: "sbc",
    branches: [0x90, 0x70],
    carry: true,
    control: true,
  },
  {
    name: "adc-overflow-cleared-carry-negative",
    operation: "adc",
    branches: [0xb0, 0x30],
    afterClv: true,
  },
  {
    name: "adc-memory-result-carry-no-overflow",
    operation: "adc",
    branches: [0xb0, 0x50],
    afterMemoryInc: true,
  },
];
const copyProfiles = [
  {
    name: "tax-byte-nmi",
    operation: "adc",
    retest: [0xaa],
    branches: [0xb0, 0x30],
  },
  {
    name: "tay-byte-irq",
    operation: "adc",
    retest: [0xa8],
    branches: [0xb0, 0x30],
    kind: "irq",
  },
  {
    name: "tax-txa-byte-nmi",
    operation: "adc",
    retest: [0xaa, 0x8a],
    branches: [0xb0, 0x30],
  },
  {
    name: "tay-tya-byte-php",
    operation: "adc",
    retest: [0xa8, 0x98],
    branches: [0xb0, 0x30],
    php: true,
  },
  {
    name: "tcd-word-nmi",
    operation: "adc",
    retest: [0x5b],
    branches: [0xb0, 0x30],
    word: true,
  },
  {
    name: "tcd-tdc-word-irq",
    operation: "adc",
    retest: [0x5b, 0x7b],
    branches: [0xb0, 0x30],
    word: true,
    kind: "irq",
  },
  {
    name: "xba-word-sign-php",
    operation: "adc",
    retest: [0xeb],
    branches: [0xb0, 0x30],
    word: true,
    php: true,
  },
  {
    name: "bit-byte-zero-nmi",
    operation: "adc",
    retest: [0x89, 0xff],
    branches: [0xf0, 0x90],
  },
  {
    name: "bit-word-zero-irq",
    operation: "adc",
    retest: [0x89, 0xff, 0xff],
    branches: [0xf0, 0x90],
    word: true,
    kind: "irq",
  },
  {
    name: "tsb-byte-zero-php",
    operation: "adc",
    retest: [0x0c, 0, 9],
    preload: [0xff],
    branches: [0xf0, 0x90],
    php: true,
  },
  {
    name: "trb-word-zero-nmi",
    operation: "adc",
    retest: [0x1c, 0, 9],
    preload: [0xff, 0xff],
    branches: [0xf0, 0x90],
    word: true,
  },
  {
    name: "pha-pla-byte-nmi",
    operation: "adc",
    retest: [0x48, 0x68],
    branches: [0xb0, 0x30],
  },
  {
    name: "pha-plx-byte-irq",
    operation: "adc",
    retest: [0x48, 0xfa],
    branches: [0xb0, 0x30],
    kind: "irq",
  },
  {
    name: "pha-plb-byte-php",
    operation: "adc",
    retest: [0x48, 0xab],
    branches: [0xb0, 0x30],
    php: true,
  },
  {
    name: "and-byte-identity-nmi",
    operation: "adc",
    retest: [0x29, 0xff],
    branches: [0xb0, 0x30],
  },
  {
    name: "ora-word-identity-php",
    operation: "adc",
    retest: [0x09, 0, 0],
    branches: [0xb0, 0x30],
    word: true,
    php: true,
  },
  {
    name: "tax-word-to-byte-control",
    operation: "adc",
    retest: [0xaa],
    branches: [0xb0, 0x30],
    word: true,
    control: true,
  },
  {
    name: "tcd-byte-to-word-control",
    operation: "adc",
    retest: [0x5b],
    branches: [0xb0, 0x30],
    control: true,
  },
  {
    name: "bit-byte-different-mask-control",
    operation: "adc",
    retest: [0x89, 0x7f],
    branches: [0xf0, 0x90],
    control: true,
  },
  {
    name: "independent-index-control",
    operation: "adc",
    retest: [0xae, 0x42, 0x21],
    branches: [0xb0, 0x30],
    control: true,
  },
  {
    name: "overwritten-p-control",
    operation: "adc",
    retest: [0xaa],
    branches: [0xb0, 0x30],
    overwrite: true,
    control: true,
  },
  {
    name: "tax-byte-emulation-nmi",
    operation: "adc",
    retest: [0xaa],
    branches: [0xb0, 0x30],
    emu: true,
  },
  {
    name: "xba-changed-zero-control",
    operation: "adc",
    retest: [0xeb],
    inputOr: [1, 0],
    branches: [0xf0, 0xb0],
    word: true,
    php: true,
    control: true,
  },
];

function program(p) {
  if (p.regression) return regressionProgram(p);
  const bank = p.emu ? 0 : 0x80,
    hbank = p.emu ? 0 : 0x7f,
    fun = (bank << 16) | 0x8a80,
    handlerAt = (hbank << 16) | 0xe00;
  const body = [...(p.word ? [0xc2, 0x20] : []), 0xaf, 0x40, 0x21, 0];
  if (p.inputOr) body.push(0x09, ...p.inputOr);
  const inputProducer = fun + body.length;
  body.push(0x5b); // TCD precedes the CMP/ADC whose flags are under test.
  const producer = fun + body.length;
  if (p.unknownOperand) body.push(0x6d, 0x42, 0x21);
  else
    body.push(
      p.operation === "cmp" ? 0xc9 : p.operation === "sbc" ? 0xe9 : 0x69,
      ...(p.word ? [0, 0x80] : [0x80]),
    );
  const retestStart = fun + body.length;
  if (p.retest) body.push(...p.retest);
  const retestEnd = fun + body.length;
  let independentProducer = null,
    postFlagInstruction = null,
    memoryResultStore = null,
    memoryResultProducer = null;
  if (p.afterClv) {
    postFlagInstruction = fun + body.length;
    body.push(0xb8);
  }
  if (p.afterMemoryInc) {
    memoryResultStore = fun + body.length;
    body.push(0x8f, 0, 9, 0x7e);
    memoryResultProducer = fun + body.length;
    body.push(0xee, 0, 9);
  }
  if (p.independentNz) {
    independentProducer = fun + body.length;
    body.push(0xae, 0x42, 0x21);
  }
  if (p.word) body.push(0xe2, 0x20);
  const handler = [
    0xf4, 0x40, 0, 0x2b, 0xaa, 0xeb, 0x48, 0xab, 0xa9, 0, 0xeb, 0xa9, 0x40,
    0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xaa, 0xaf, 0x41, 0x21, 0, 0x29,
    0x80, 0x48, 0xab,
  ];
  if (p.retest) handler.push(0xa0, 0x55);
  if (p.overwrite) handler.push(...store(0x1fea, 0xb1));
  const phps = [],
    plps = [];
  let rtiAt = null;
  if (p.live) body.push(...handler);
  else if (p.php) {
    phps.push(fun + body.length);
    body.push(8);
    if (p.nested) {
      phps.push(fun + body.length);
      body.push(8);
    }
    body.push(...handler);
    plps.push(fun + body.length);
    body.push(0x28);
    if (p.nested) {
      plps.push(fun + body.length);
      body.push(0x28);
    }
  } else {
    handler.push(0x40);
    rtiAt = handlerAt + handler.length - 1;
  }
  const checkpoint = fun + body.length;
  let resavePhp = null,
    resavePlp = null,
    rawPush = null,
    rawPull = null;
  if (p.resave) {
    resavePhp = fun + body.length;
    phps.push(resavePhp);
    body.push(8, 0xc2, 0xc3);
    resavePlp = fun + body.length;
    plps.push(resavePlp);
    body.push(0x28);
  }
  if (p.rawKnown) {
    body.push(0xa9, 0xb1);
    rawPush = fun + body.length;
    body.push(0x48);
    rawPull = fun + body.length;
    body.push(0x28);
  }
  const firstBranch = fun + body.length;
  body.push(p.branches[0], 1, 0xdb);
  let between = null;
  if (p.between?.length) {
    between = fun + body.length;
    body.push(...p.between);
  }
  const secondBranch = fun + body.length;
  body.push(p.branches[1], 1, 0xdb);
  const query = fun + body.length;
  body.push(0xa2, 0x20);
  const indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, 0x6b);
  const prefix = [
    ...copy(0x7e0900, p.preload ?? []),
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e12a0, [0, 0x0d]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...(!p.live && !p.php
      ? copy(((hbank || 0x7e) << 16) | 0xe00, handler)
      : []),
  ];
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, hbank], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const hasInterrupt = !p.live && !p.php,
    beforeFrames = hasInterrupt ? (p.overwrite ? [2] : [1, 2, 0]) : [1, 0];
  return {
    bytes,
    producer,
    inputProducer,
    ...(p.retest ? { retestStart, retestEnd } : {}),
    independentProducer,
    ...(p.afterClv ? { postFlagInstruction } : {}),
    ...(p.afterMemoryInc ? { memoryResultStore, memoryResultProducer } : {}),
    producerKind: p.operation,
    width: p.word ? 16 : 8,
    fun,
    checkpoint,
    firstBranch,
    secondBranch,
    between,
    query,
    indirect,
    handlerAt,
    rtiAt,
    phps,
    plps,
    resavePhp,
    resavePlp,
    rawPush,
    rawPull,
    code: (bank << 16) | 0xc00,
    alternate: (bank << 16) | 0xd00,
    continuation: (bank << 16) + 0x8000 + prefix.length + 4,
    expected: {
      baseline_ram_call: true,
      final_ram_call: !!p.control,
      before_proved_frames: beforeFrames,
      after_proved_frames: p.control ? beforeFrames : hasInterrupt ? [1] : [],
      original_interrupt_credit: hasInterrupt && !p.overwrite,
    },
    root: {
      address: (bank << 16) | 0x8000,
      initial_cpu: {
        e: !!p.emu,
        m: true,
        x: true,
        c: p.carry === undefined ? false : p.carry,
      },
      initial_stack_pointer: p.emu ? 0x1f0 : 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: !!p.decimal,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: hasInterrupt
        ? [{ before_address: checkpoint, kind: p.kind ?? "nmi" }]
        : [],
    },
  };
}
const regressionProfiles = [
  {
    name: "index-byte-inx-nmi-zero-support",
    regression: "index",
    operation: "inx",
    branches: [0x10, 0xd0],
  },
  {
    name: "index-word-dey-irq-zero-support",
    regression: "index",
    operation: "dey",
    word: true,
    kind: "irq",
    branches: [0x10, 0xd0],
  },
  {
    name: "rti-nmi-qualified-compare-carry",
    regression: "rti-context",
    operation: "cmp",
    branches: [0x90, 0x10],
  },
  {
    name: "rti-irq-qualified-compare-unknown-overflow",
    regression: "rti-context",
    operation: "cmp",
    kind: "irq",
    overflow: null,
    branches: [0x90, 0x10],
  },
];
function regressionProgram(p) {
  const bank = 0x80,
    fun = 0x808a80,
    handlerAt = 0x7f0e00;
  const body = [...(p.word ? [0xc2, 0x30] : [])];
  const inputProducer = fun + body.length;
  body.push(0xaf, 0x40, 0x21, 0);
  let boundsProducer = null,
    indexTransfer = null;
  if (p.regression === "index") {
    if (p.word) {
      boundsProducer = fun + body.length;
      body.push(0x29, 1, 0);
    } else {
      boundsProducer = fun + body.length;
      body.push(0x09, 0x80);
    }
    indexTransfer = fun + body.length;
    body.push(p.operation === "dey" ? 0xa8 : 0xaa);
  } else body.push(0x5b);
  const producer = fun + body.length;
  body.push(
    p.operation === "inx" ? 0xe8 : p.operation === "dey" ? 0x88 : 0xc9,
    ...(p.operation === "cmp" ? [0x80] : []),
  );
  if (p.regression === "index") body.push(0xe2, 0x30);
  const checkpoint = fun + body.length,
    firstBranch = checkpoint;
  body.push(p.branches[0], 1, 0xdb);
  const secondBranch = fun + body.length;
  body.push(p.branches[1], 1, 0xdb);
  const query = fun + body.length;
  body.push(0xa2, 0x20);
  const indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, 0x6b);
  const handler =
    p.regression === "index"
      ? [
          0xf4, 0x40, 0, 0x2b, 0xaa, 0xeb, 0x48, 0xab, 0xa9, 0, 0xeb, 0xa9,
          0x40, 0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0x09, 1, 0xaa, 0xa8, 0xaf,
          0x41, 0x21, 0, 0x29, 0x80, 0x48, 0xab, 0x40,
        ]
      : [0x10, 1, 0xdb, 0x40];
  const handlerBranch = p.regression === "rti-context" ? handlerAt : null,
    rtiAt = handlerAt + handler.length - 1;
  const prefix = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e12a0, [0, 0x0d]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...copy(handlerAt, handler),
  ];
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  return {
    bytes,
    producer,
    inputProducer,
    boundsProducer,
    indexTransfer,
    independentProducer: null,
    producerKind: p.operation,
    width: p.word ? 16 : 8,
    fun,
    checkpoint,
    firstBranch,
    secondBranch,
    between: null,
    query,
    indirect,
    handlerAt,
    handlerBranch,
    rtiAt,
    phps: [],
    plps: [],
    resavePhp: null,
    resavePlp: null,
    rawPush: null,
    rawPull: null,
    code: 0x800c00,
    alternate: 0x800d00,
    continuation: 0x808000 + prefix.length + 4,
    expected: {
      baseline_ram_call: true,
      final_ram_call: false,
      before_proved_frames: [1, 2, 0],
      after_proved_frames: [1],
      original_interrupt_credit: true,
      all_original_carriers_lost: p.regression === "index",
      support_after_restore: p.regression === "index" ? 0x2800 : null,
      carry_after_restore: true,
      excluded_branch: p.regression === "rti-context" ? "first" : "second",
    },
    root: {
      address: 0x808000,
      initial_cpu: { e: false, m: true, x: true, c: p.regression === "index" },
      initial_stack_pointer: 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow:
          p.overflow === undefined ? p.regression === "index" : p.overflow,
      },
      hdma_events: [],
      interrupt_events: [{ before_address: checkpoint, kind: p.kind ?? "nmi" }],
    },
  };
}

const ownerProfiles = [];
for (const operation of ["cmp", "adc"])
  for (const word of [false, true])
    for (const kind of ["nmi", "irq"])
      ownerProfiles.push({
        name: `${operation}-${word ? "word" : "byte"}-native-${kind}-pc`,
        operation,
        word,
        kind,
        redirect: true,
        preserveX: operation === "cmp" && !word && kind === "irq",
      });
ownerProfiles.push(
  {
    name: "adc-byte-native-nmi-pbr",
    operation: "adc",
    kind: "nmi",
    redirect: true,
    pbr: true,
  },
  {
    name: "cmp-word-native-irq-pbr",
    operation: "cmp",
    word: true,
    kind: "irq",
    redirect: true,
    pbr: true,
  },
  {
    name: "cmp-byte-emulation-nmi-pc",
    operation: "cmp",
    emu: true,
    kind: "nmi",
    redirect: true,
  },
  {
    name: "adc-byte-emulation-irq-pc",
    operation: "adc",
    emu: true,
    kind: "irq",
    redirect: true,
  },
  {
    name: "adc-byte-native-nmi-owned-php",
    operation: "adc",
    kind: "nmi",
    redirect: true,
    resave: true,
  },
  {
    name: "adc-byte-native-nmi-original-frame",
    operation: "adc",
    kind: "nmi",
    redirect: false,
  },
  {
    name: "adc-byte-native-nmi-changed-p-control",
    operation: "adc",
    kind: "nmi",
    redirect: true,
    changedP: true,
    legal: true,
  },
  {
    name: "cmp-word-native-irq-changed-p-control",
    operation: "cmp",
    word: true,
    kind: "irq",
    redirect: true,
    changedP: true,
    legal: true,
  },
  {
    name: "adc-byte-emulation-irq-changed-p-control",
    operation: "adc",
    emu: true,
    kind: "irq",
    redirect: true,
    changedP: true,
    legal: true,
  },
  {
    name: "cmp-byte-native-nmi-forged-data-p-control",
    operation: "cmp",
    kind: "nmi",
    redirect: true,
    forgedP: true,
    legal: true,
  },
  {
    name: "adc-byte-native-nmi-independent-php-control",
    operation: "adc",
    kind: "nmi",
    redirect: true,
    resave: true,
    independentP: true,
    legal: true,
  },
  {
    name: "adc-word-native-irq-to-emulation-pc",
    operation: "adc",
    word: true,
    kind: "irq",
    redirect: true,
    toEmu: true,
  },
  {
    name: "cmp-byte-emulation-nmi-to-native-pc",
    operation: "cmp",
    emu: true,
    kind: "nmi",
    redirect: true,
    toNative: true,
  },
  {
    name: "adc-byte-owned-php-unknown-pc",
    operation: "adc",
    kind: "nmi",
    opaque: true,
    redirect: false,
  },
);
function ownerProgram(p) {
  if (p.opaque) {
    const bytes = snesCartridgeFixture("headered"),
      body = [0xaf, 0x40, 0x21, 0, 0x69, 0x80, 0x08, 0xa9, 0x40, 0x40];
    bytes.set(body, 512);
    return {
      bytes,
      root: {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        initial_condition_flags: {
          negative: false,
          zero: false,
          overflow: false,
        },
        hdma_events: [],
        interrupt_events: [],
      },
      meta: {
        profile: p,
        rootAddress: 0x808000,
        fun: 0x808000,
        outerCall: null,
        continuation: null,
        inputProducer: 0x808000,
        producer: 0x808004,
        checkpoint: null,
        handlerAddress: null,
        rtiAt: 0x808009,
        statusAt: 0x1ff0,
        pcLowAt: 0x1ff1,
        pcHighAt: 0x1ff2,
        pbrAt: 0x1ff3,
        redirect: null,
        callee: 0x800c00,
        queryAddress: null,
        firstBranch: null,
        secondBranch: null,
        indirectCall: null,
        resavePull: null,
        resavePush: 0x808006,
        forgedPull: null,
        forgedPush: null,
        before_ram_call: false,
        after_ram_call: false,
        expected_complete_frame: false,
        expected_status_source: "php",
        expected_return_unknown: true,
        beforeInterruptSP: null,
        width: 8,
        opcode: 0x69,
        handler_bytes: [],
        body_bytes: body,
        prefix_bytes: [],
        budget: 256,
      },
    };
  }
  const bank = p.emu ? 0 : 0x80,
    targetBank = p.pbr ? 0x7f : p.toEmu ? 0 : bank,
    ramBank = p.pbr ? 0x7f : 0x7e,
    rootAddress = (bank << 16) | 0x8000,
    fun = (bank << 16) | 0x8a80,
    handlerAddress = 0xb000,
    stackPointer = p.emu || p.toEmu ? 0x1f0 : 0x1ff0,
    callee = (targetBank << 16) | 0xc00,
    redirect = (targetBank << 16) | 0x900,
    query = [0xb0, 1, 0xdb, 0x30, 1, 0xdb, 0x20, 0, 0x0c, 0x6b],
    prefix = [
      ...copy((ramBank << 16) | 0x900, query),
      ...store((ramBank << 16) | 0xc00, 0x60),
    ],
    outerCall = rootAddress + prefix.length,
    continuation = outerCall + 4,
    beforeInterruptSP = stackPointer - 3,
    statusAt = beforeInterruptSP - (p.emu ? 2 : 3),
    pcLowAt = statusAt + 1,
    pcHighAt = statusAt + 2,
    pbrAt = p.emu ? null : statusAt + 3;
  const body = [
      ...(p.word ? [0xc2, 0x20] : []),
      0xaf,
      0x40,
      0x21,
      0,
      ...(p.preserveX ? [0xaa] : []),
    ],
    inputProducer = fun + (p.word ? 2 : 0),
    producer = fun + body.length;
  body.push(
    p.operation === "cmp" ? 0xc9 : 0x69,
    ...(p.word ? [0, 0x80] : [0x80]),
  );
  const checkpoint = fun + body.length;
  body.push(...query);
  const handler = [...(p.word ? [0xe2, 0x20] : [])];
  if (p.toEmu) handler.push(0x38, 0xfb);
  if (p.toNative) handler.push(0x18, 0xfb);
  if (p.redirect) handler.push(...store(pcLowAt, 0), ...store(pcHighAt, 9));
  if (p.pbr) handler.push(...store(pbrAt, 0x7f));
  if (p.toNative) handler.push(...store(statusAt + 3, 0));
  if (p.changedP) handler.push(...store(statusAt, 0xb1));
  let resavePull = null,
    resavePush = null,
    forgedPull = null,
    forgedPush = null;
  if (p.resave) {
    resavePull = handlerAddress + handler.length;
    handler.push(0x28);
    if (p.independentP) handler.push(0xe2, 0x81);
    resavePush = handlerAddress + handler.length;
    handler.push(0x08);
    if (p.word) handler.push(0xe2, 0x20);
  }
  if (p.forgedP) {
    forgedPull = handlerAddress + handler.length;
    handler.push(0x68, 0xa9, 0xb1);
    forgedPush = handlerAddress + handler.length;
    handler.push(0x48);
  }
  handler.push(0xa9, 0x40);
  const rtiAt = handlerAddress + handler.length;
  handler.push(0x40);
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set(handler, 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  return {
    bytes,
    root: {
      address: rootAddress,
      initial_cpu: { e: !!p.emu, m: true, x: true, c: false },
      initial_stack_pointer: stackPointer,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: [{ before_address: checkpoint, kind: p.kind }],
    },
    meta: {
      profile: p,
      rootAddress,
      fun,
      outerCall,
      continuation,
      inputProducer,
      producer,
      checkpoint,
      handlerAddress,
      rtiAt,
      statusAt,
      pcLowAt,
      pcHighAt,
      pbrAt,
      redirect,
      callee,
      queryAddress: p.redirect ? redirect : checkpoint,
      firstBranch: p.redirect ? redirect : checkpoint,
      secondBranch: (p.redirect ? redirect : checkpoint) + 3,
      indirectCall: (p.redirect ? redirect : checkpoint) + 6,
      resavePull,
      resavePush,
      forgedPull,
      forgedPush,
      before_ram_call: p.redirect,
      after_ram_call: !!p.legal,
      expected_complete_frame: !p.redirect,
      expected_status_source:
        p.changedP || p.forgedP ? "raw" : p.resave ? "php" : "interrupt",
      beforeInterruptSP,
      width: p.word ? 16 : 8,
      opcode: p.operation === "cmp" ? 0xc9 : 0x69,
      handler_bytes: handler,
      body_bytes: body,
      prefix_bytes: prefix,
      budget: 256,
    },
  };
}

const transitionProfiles = [];
for (const word of [false, true])
  for (const kind of ["nmi", "irq"])
    for (const polarity of [true, false])
      transitionProfiles.push({
        name: `eor-${word ? "word" : "byte"}-${kind}-${polarity ? "carry-positive" : "borrow-negative"}`,
        transition: "eor",
        word,
        kind,
        branches: polarity ? [0xb0, 0x10] : [0x90, 0x30],
        control: false,
      });
for (const word of [false, true])
  for (const kind of ["nmi", "irq"])
    for (const polarity of [true, false])
      transitionProfiles.push({
        name: `asl-${word ? "word" : "byte"}-${kind}-${polarity ? "carry-overflow" : "borrow-no-overflow"}`,
        transition: "asl",
        word,
        kind,
        branches: polarity ? [0xb0, 0x70] : [0x90, 0x50],
        control: false,
      });
for (const word of [false, true])
  for (const kind of ["nmi", "irq"])
    transitionProfiles.push({
      name: `asl-compound-${word ? "word" : "byte"}-${kind}-zero-overflow`,
      transition: "asl",
      word,
      kind,
      fullAddend: true,
      branches: [0xf0, 0x70],
      control: false,
    });
transitionProfiles.push(
  {
    name: "eor-byte-owned-php-positive",
    transition: "eor",
    php: true,
    branches: [0xb0, 0x10],
    control: false,
  },
  {
    name: "asl-compound-word-owned-php",
    transition: "asl",
    word: true,
    php: true,
    fullAddend: true,
    branches: [0xf0, 0x70],
    control: false,
  },
  {
    name: "eor-byte-raw-rti-positive",
    transition: "eor",
    rawReturn: true,
    branches: [0xb0, 0x10],
    control: false,
  },
  {
    name: "asl-compound-word-raw-rti",
    transition: "asl",
    word: true,
    rawReturn: true,
    fullAddend: true,
    branches: [0xf0, 0x70],
    control: false,
  },
  {
    name: "eor-byte-partial-operand-sign-zero",
    transition: "eor",
    partialOperandSign: 0,
    branches: [0xb0, 0x30],
    control: false,
  },
  {
    name: "eor-byte-partial-operand-sign-one",
    transition: "eor",
    partialOperandSign: 1,
    branches: [0xb0, 0x10],
    control: false,
  },
  {
    name: "eor-word-to-byte-control",
    transition: "eor",
    word: true,
    widthChanged: true,
    branches: [0xb0, 0x30],
    control: true,
  },
  {
    name: "eor-byte-unknown-operand-control",
    transition: "eor",
    unknownOperand: true,
    branches: [0xb0, 0x10],
    control: true,
  },
  {
    name: "eor-byte-independent-owner-control",
    transition: "eor",
    independentOwner: true,
    branches: [0xb0, 0x10],
    control: true,
  },
  {
    name: "asl-bit-extra-mask-control",
    transition: "asl",
    fullAddend: true,
    bitMask: 0x81,
    branches: [0x90, 0x70],
    control: true,
  },
  {
    name: "eor-extra-zero-mask-control",
    transition: "eor",
    fullAddend: true,
    eorMask: 3,
    branches: [0xd0, 0x70],
    control: true,
  },
  {
    name: "asl-byte-carry-no-overflow-control",
    transition: "asl",
    branches: [0xb0, 0x50],
    control: true,
  },
  {
    name: "asl-word-borrow-overflow-control",
    transition: "asl",
    word: true,
    kind: "irq",
    branches: [0x90, 0x70],
    control: true,
  },
  {
    name: "eor-byte-emulation-compatible-control",
    transition: "eor",
    emu: true,
    branches: [0xb0, 0x30],
    control: true,
  },
  {
    name: "eor-one-sign-preserving-control",
    transition: "eor",
    eorMask: 1,
    php: true,
    branches: [0xb0, 0x10],
    control: true,
  },
  {
    name: "asl-compound-compatible-control",
    transition: "asl",
    fullAddend: true,
    branches: [0xf0, 0x50],
    control: true,
  },
);
function transitionProgram(p) {
  const bank = p.emu ? 0 : 0x80,
    hbank = p.emu ? 0 : 0x7f,
    rootAddress = (bank << 16) | 0x8000,
    fun = (bank << 16) | 0x8a80,
    handlerAddress = (hbank << 16) | 0xe00,
    stackPointer = p.emu ? 0x1f0 : 0x1ff0,
    beforeInterruptSP = stackPointer - 3,
    statusAt = p.php ? beforeInterruptSP : beforeInterruptSP - (p.emu ? 2 : 3),
    query = [
      p.branches[0],
      1,
      0xdb,
      p.branches[1],
      1,
      0xdb,
      0xa2,
      0x20,
      0xfc,
      0,
      0x12,
      0x6b,
    ],
    redirect = (bank << 16) | 0x900;
  const handler = [
    ...(p.rawReturn
      ? [...store(statusAt + 1, 0), ...store(statusAt + 2, 9)]
      : []),
    0xf4,
    0x40,
    0,
    0x2b,
    0xe2,
    0x20,
    0xa9,
    0,
    0xeb,
    0xa2,
    0x55,
    0xa0,
    0x66,
    0xa9,
    0x77,
    0x48,
    0xab,
    0xa9,
    0x40,
  ];
  const body = [...(p.word ? [0xc2, 0x20] : []), 0xaf, 0x40, 0x21, 0],
    inputProducer = fun + (p.word ? 2 : 0);
  body.push(0x5b);
  const producer = fun + body.length,
    mask = p.word ? 0xffff : 0xff,
    sign = p.word ? 0x8000 : 0x80;
  body.push(
    0x69,
    ...(p.word
      ? [p.fullAddend ? 255 : 0, 0x80 | (p.fullAddend ? 0x7f : 0)]
      : [p.fullAddend ? 0xff : 0x80]),
  );
  let widthChangeAt = null,
    independentProducer = null,
    bitProducer = null;
  if (p.widthChanged) {
    widthChangeAt = fun + body.length;
    body.push(0xe2, 0x20);
  }
  if (p.independentOwner) {
    independentProducer = fun + body.length;
    body.push(0xae, 0x42, 0x21, 0x8a);
  }
  if (p.bitMask !== undefined) {
    bitProducer = fun + body.length;
    body.push(0x89, p.bitMask);
  }
  const transitionAt = fun + body.length,
    transitionWidth = p.widthChanged ? 8 : p.word ? 16 : 8;
  if (p.transition === "asl") body.push(0x0a);
  else if (p.unknownOperand || p.partialOperandSign !== undefined)
    body.push(0x4d, p.unknownOperand ? 0x42 : 0, p.unknownOperand ? 0x21 : 9);
  else
    body.push(
      0x49,
      ...(transitionWidth === 16
        ? [p.eorMask ?? 0, p.eorMask === undefined ? 0x80 : 0]
        : [p.eorMask ?? 0x80]),
    );
  if (p.word && !p.widthChanged) body.push(0xe2, 0x20);
  let phpAt = null,
    plpAt = null,
    checkpoint = null,
    rtiAt = null;
  if (p.php) {
    phpAt = fun + body.length;
    body.push(8, ...handler);
    plpAt = fun + body.length;
    body.push(0x28);
  } else {
    checkpoint = fun + body.length;
    rtiAt = handlerAddress + handler.length;
    handler.push(0x40);
  }
  const originalQuery = fun + body.length,
    queryAddress = p.rawReturn ? redirect : originalQuery;
  body.push(...query);
  const prefix = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e12a0, [0, 0x0d]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...(p.rawReturn ? copy(0x7e0900, query) : []),
    ...(!p.php ? copy(((hbank || 0x7e) << 16) | 0xe00, handler) : []),
  ];
  if (p.partialOperandSign !== undefined)
    prefix.push(
      0xaf,
      0x42,
      0x21,
      0,
      0x29,
      0x7f,
      ...(p.partialOperandSign ? [0x09, 0x80] : []),
      0x8d,
      0,
      9,
    );
  const outerCall = rootAddress + prefix.length,
    continuation = outerCall + 4;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, hbank], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const root = {
    address: rootAddress,
    initial_cpu: { e: !!p.emu, m: true, x: true, c: false },
    initial_stack_pointer: stackPointer,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: p.php
      ? []
      : [{ before_address: checkpoint, kind: p.kind ?? "nmi" }],
  };
  return {
    bytes,
    root,
    meta: {
      profile: p,
      rootAddress,
      fun,
      outerCall,
      continuation,
      inputProducer,
      producer,
      transitionAt,
      transitionWidth,
      widthChangeAt,
      independentProducer,
      bitProducer,
      originalQuery,
      queryAddress,
      firstBranch: queryAddress,
      secondBranch: queryAddress + 3,
      indirectCall: queryAddress + 8,
      query: queryAddress + 6,
      callee: (bank << 16) | 0xc00,
      alternate: (bank << 16) | 0xd00,
      handlerAddress: p.php ? phpAt + 1 : handlerAddress,
      checkpoint,
      rtiAt,
      phpAt,
      plpAt,
      statusAt,
      pcLowAt: statusAt + 1,
      pcHighAt: statusAt + 2,
      pbrAt: p.emu ? null : statusAt + 3,
      beforeInterruptSP,
      producerWidth: p.word ? 16 : 8,
      addend: p.fullAddend ? mask : sign,
      mask,
      sign,
      handler_bytes: handler,
      body_bytes: body,
      prefix_bytes: prefix,
      budget: 256,
      before_ram_call: true,
      after_ram_call: !!p.control,
      expected_complete_frame: !p.php && !p.rawReturn,
      expected_status_source: p.php ? "php" : "interrupt",
      expected_original_outer_credit: !p.rawReturn && !!p.control,
    },
  };
}

const wordAliasProfiles = [];
for (const operation of ["ASL", "LSR", "ROL", "ROR"])
  for (const kind of ["nmi", "irq"])
    wordAliasProfiles.push({
      name: `${operation.toLowerCase()}-word-${kind}-carry-zero`,
      operation,
      kind,
      branches: [0xb0, 0xf0],
      control: false,
    });
wordAliasProfiles.push(
  {
    name: "asl-word-owned-php-carry-zero",
    operation: "ASL",
    php: true,
    branches: [0xb0, 0xf0],
    control: false,
  },
  {
    name: "lsr-word-owned-php-carry-zero",
    operation: "LSR",
    php: true,
    branches: [0xb0, 0xf0],
    control: false,
  },
  {
    name: "rol-word-raw-rti-carry-zero",
    operation: "ROL",
    rawReturn: true,
    branches: [0xb0, 0xf0],
    control: false,
  },
  {
    name: "ror-word-raw-rti-carry-zero",
    operation: "ROR",
    rawReturn: true,
    kind: "irq",
    branches: [0xb0, 0xf0],
    control: false,
  },
);
for (const operation of ["ASL", "LSR", "ROL", "ROR"])
  wordAliasProfiles.push({
    name: `${operation.toLowerCase()}-independent-word-control`,
    operation,
    independentWord: true,
    branches: [0xb0, 0xf0],
    control: true,
  });
wordAliasProfiles.push(
  {
    name: "asl-replaced-low-control",
    operation: "ASL",
    replaceLow: true,
    branches: [0xb0, 0xf0],
    control: true,
  },
  {
    name: "ror-replaced-low-control",
    operation: "ROR",
    replaceLow: true,
    kind: "irq",
    branches: [0xb0, 0xf0],
    control: true,
  },
  {
    name: "asl-repeated-compatible-control",
    operation: "ASL",
    branches: [0xb0, 0xd0],
    control: true,
  },
  {
    name: "lsr-repeated-compatible-control",
    operation: "LSR",
    kind: "irq",
    branches: [0xb0, 0xd0],
    control: true,
  },
  {
    name: "rol-input-carry-control",
    operation: "ROL",
    carry: true,
    branches: [0xb0, 0xd0],
    control: true,
  },
  {
    name: "ror-input-carry-control",
    operation: "ROR",
    carry: true,
    kind: "irq",
    branches: [0xb0, 0xd0],
    control: true,
  },
);
wordAliasProfiles.push(
  {
    name: "eor-unequal-byte-mask-zero",
    operation: "EOR",
    operand: 0x0080,
    branches: [0x10, 0xf0],
    control: false,
  },
  {
    name: "and-sign-byte-mask-positive-nonzero",
    operation: "AND",
    operand: 0x8080,
    kind: "irq",
    branches: [0x10, 0xd0],
    control: false,
  },
  {
    name: "eor-equal-byte-mask-owned-php-control",
    operation: "EOR",
    operand: 0x8080,
    php: true,
    branches: [0x10, 0xf0],
    control: true,
  },
);
function wordAliasProgram(p) {
  const rootAddress = 0x808000,
    fun = 0x808a80,
    handlerAddress = 0x7f0e00,
    stackPointer = 0x1ff0,
    beforeInterruptSP = stackPointer - 3,
    statusAt = p.php ? beforeInterruptSP : beforeInterruptSP - 3,
    redirect = 0x800900,
    query = [
      p.branches[0],
      1,
      0xdb,
      p.branches[1],
      1,
      0xdb,
      0xa2,
      0x20,
      0xfc,
      0,
      0x12,
      0x6b,
    ],
    handler = [
      ...(p.rawReturn
        ? [...store(statusAt + 1, 0), ...store(statusAt + 2, 9)]
        : []),
      0xf4,
      0x40,
      0,
      0x2b,
      0xe2,
      0x20,
      0xa9,
      0,
      0xeb,
      0xa2,
      0x55,
      0xa0,
      0x66,
      0xa9,
      0x77,
      0x48,
      0xab,
      0xa9,
      0x40,
    ];
  const body = [],
    inputAt = fun + (p.independentWord ? 2 : 0);
  let pushAt = null,
    swapAt = null,
    pullAt = null,
    replacementAt = null;
  if (p.independentWord) body.push(0xc2, 0x20, 0xaf, 0x40, 0x21, 0);
  else {
    body.push(0xaf, 0x40, 0x21, 0);
    pushAt = fun + body.length;
    body.push(0x48);
    swapAt = fun + body.length;
    body.push(0xeb);
    pullAt = fun + body.length;
    body.push(0x68);
    if (p.replaceLow) {
      replacementAt = fun + body.length;
      body.push(0xaf, 0x41, 0x21, 0);
    }
    body.push(0xc2, 0x20);
  }
  const independentFlagsAt = fun + body.length;
  body.push(0xae, 0x42, 0x21);
  const operationAt = fun + body.length;
  const opcodes = { ASL: 0x0a, LSR: 0x4a, ROL: 0x2a, ROR: 0x6a };
  if (p.operation === "EOR") body.push(0x49, p.operand & 255, p.operand >>> 8);
  else if (p.operation === "AND")
    body.push(0x29, p.operand & 255, p.operand >>> 8);
  else body.push(opcodes[p.operation]);
  body.push(0xe2, 0x20);
  let phpAt = null,
    plpAt = null,
    rtiAt = null,
    checkpoint = null;
  if (p.php) {
    phpAt = fun + body.length;
    body.push(8, ...handler);
    plpAt = fun + body.length;
    body.push(0x28);
  } else {
    checkpoint = fun + body.length;
    rtiAt = handlerAddress + handler.length;
    handler.push(0x40);
  }
  const originalQuery = fun + body.length,
    queryAddress = p.rawReturn ? redirect : originalQuery;
  body.push(...query);
  const prefix = [
      ...copy(0x7e1220, [0, 0x0c]),
      ...copy(0x7e12a0, [0, 0x0d]),
      ...copy(0x7e0c00, [0x60]),
      ...copy(0x7e0d00, [0x60]),
      ...(p.rawReturn ? copy(0x7e0900, query) : []),
      ...(!p.php ? copy(handlerAddress, handler) : []),
    ],
    outerCall = rootAddress + prefix.length,
    continuation = outerCall + 4;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const root = {
    address: rootAddress,
    initial_cpu: { e: false, m: true, x: true, c: !!p.carry },
    initial_stack_pointer: stackPointer,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: p.php
      ? []
      : [{ before_address: checkpoint, kind: p.kind ?? "nmi" }],
  };
  return {
    bytes,
    root,
    meta: {
      profile: p,
      rootAddress,
      fun,
      outerCall,
      continuation,
      inputAt,
      pushAt,
      swapAt,
      pullAt,
      replacementAt,
      independentFlagsAt,
      operationAt,
      operation: p.operation,
      operand: p.operand ?? null,
      operationWidth: 16,
      inputCarry: !!p.carry,
      expected_input_alias: !p.independentWord && !p.replaceLow,
      originalQuery,
      queryAddress,
      firstBranch: queryAddress,
      secondBranch: queryAddress + 3,
      indirectCall: queryAddress + 8,
      query: queryAddress + 6,
      callee: 0x800c00,
      alternate: 0x800d00,
      handlerAddress: p.php ? phpAt + 1 : handlerAddress,
      checkpoint,
      rtiAt,
      phpAt,
      plpAt,
      statusAt,
      pcLowAt: statusAt + 1,
      pcHighAt: statusAt + 2,
      pbrAt: statusAt + 3,
      beforeInterruptSP,
      handler_bytes: handler,
      body_bytes: body,
      prefix_bytes: prefix,
      budget: 256,
      before_ram_call: true,
      after_ram_call: !!p.control,
      expected_complete_frame: !p.php && !p.rawReturn,
      expected_status_source: p.php ? "php" : "interrupt",
      expected_original_outer_credit: !p.rawReturn && !!p.control,
    },
  };
}

const wordAliasNames = new Set(wordAliasProfiles.map((p) => p.name));
const transitionNames = new Set(transitionProfiles.map((p) => p.name));
const ownerNames = new Set(ownerProfiles.map((p) => p.name));
profiles.push(
  ...regressionProfiles,
  ...copyProfiles,
  ...ownerProfiles,
  ...transitionProfiles,
  ...wordAliasProfiles,
);
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const proved = (g) =>
  g.edges.filter((edge) => edge.kind === "return" && edge.frame_index !== null);
const noValue = (facts, name) => {
  assert.equal(facts.condition_value, null, name);
  assert.equal(facts.condition_compare, null, name);
};
function support(p, c, g) {
  if (p.retest) return copySupport(p, c, g);
  if (p.overwrite || p.rawKnown) return undefined;
  const origin =
    c.memoryResultProducer ??
    c.postFlagInstruction ??
    c.independentProducer ??
    c.producer;
  const allowed_mask = p.afterMemoryInc
    ? 0x2a15
    : p.afterClv
      ? 0x1a
      : p.independentNz
        ? 0x3f
        : p.operation === "cmp"
          ? 0x1a
          : p.operation === "sbc"
            ? 0x100a
            : p.unknownOperand
              ? 0x1a3f
              : p.carry === null
                ? null
                : p.decimal
                  ? 0x223a
                  : 0xa10;
  const actual = at(g, c.firstBranch).facts.condition_support;
  if (allowed_mask === null) {
    // Unknown input C may retain separate concrete-C contexts; their union is fixed.
    const masks = g.states
      .filter(
        (state) =>
          state.status === "decoded" && state.address === c.firstBranch,
      )
      .map((state) => state.facts.condition_support?.allowed_mask ?? 0);
    assert.equal(
      masks.reduce((a, b) => a | b, 0),
      0xa38,
      p.name,
    );
    assert.ok(actual);
    return {
      origin_state: at(g, origin).index,
      allowed_mask: actual.allowed_mask,
    };
  }
  return { origin_state: at(g, origin).index, allowed_mask };
}
function verify(g, p, c) {
  if (p.regression) return verifyRegression(g, p, c);
  assert.equal(g.termination, "queue-exhausted", p.name);
  assert.equal(at(g, c.code) !== undefined, !!p.control, p.name);
  assert.equal(at(g, c.alternate), undefined, p.name);
  assert.equal(at(g, c.continuation) !== undefined, !!p.control, p.name);
  const first = at(g, c.firstBranch),
    second = at(g, c.secondBranch);
  assert.ok(first, p.name);
  assert.ok(second, p.name);
  noValue(first.facts, p.name);
  const expected = support(p, c, g);
  assert.deepEqual(first.facts.condition_support, expected, p.name);
  // The handler's A/D/X/DBR replacements remain unrelated to the saved result.
  assert.equal(first.facts.d_value, 0x40, p.name);
  assert.equal(first.facts.a_high, 0, p.name);
  assert.equal(
    first.facts.a_low,
    p.overwrite || p.rawKnown ? 0xb1 : null,
    p.name,
  );
  assert.equal(first.facts.x_value, null, p.name);
  assert.equal(first.facts.dbr_value, null, p.name);
  if (p.retest) verifyCopyRetest(g, p, c, expected);
  if (!p.control) {
    const edge = g.edges.find(
      (edge) =>
        edge.from_state === second.index && edge.kind === "branch-taken",
    );
    assert.ok(edge, p.name);
    assert.equal(edge.admission, "excluded", p.name);
    assert.equal(edge.to_state, null, p.name);
    assert.equal(edge.target_address, c.query, p.name);
    assert.equal(at(g, c.query), undefined, p.name);
    assert.equal(at(g, c.indirect), undefined, p.name);
    assert.equal(g.indirect_pointers.length, 0, p.name);
  } else {
    const secondIndices = new Set(
      g.states
        .filter(
          (state) =>
            state.status === "decoded" && state.address === c.secondBranch,
        )
        .map((state) => state.index),
    );
    const edges = g.edges.filter(
      (edge) =>
        secondIndices.has(edge.from_state) && edge.kind === "branch-taken",
    );
    assert.ok(
      edges.some((edge) => edge.admission === "followed"),
      p.name,
    );
    if (p.carry === null)
      assert.ok(
        edges.some((edge) => edge.admission === "excluded"),
        p.name,
      );
    assert.equal(at(g, c.query).instruction.mnemonic, "LDX", p.name);
    assert.equal(at(g, c.indirect).facts.x_value, 0x20, p.name);
    assert.ok(g.indirect_pointers.length >= 1, p.name);
    assert.ok(
      g.indirect_pointers.every((pointer) => pointer.target_address === c.code),
      p.name,
    );
    const pointer = g.indirect_pointers[0];
    assert.equal(pointer.target_address, c.code, p.name);
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.value),
      [0, 0x0c],
      p.name,
    );
    for (const byte of pointer.source_bytes) {
      assert.equal(byte.source, "ram");
      assert.equal(g.ram_writes[byte.write_index].value, byte.value);
    }
    const byte = at(g, c.code).instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
  // Frame indices are graph-local; unknown input C can preserve two saved-P contexts.
  if (p.carry !== null)
    assert.deepEqual(
      proved(g).map((edge) => edge.frame_index),
      c.expected.after_proved_frames,
      p.name,
    );
  assert.equal(
    proved(g).some(
      (edge) =>
        g.call_frames[edge.frame_index].return_address === c.continuation,
    ),
    !!p.control && !p.overwrite,
    p.name,
  );
  for (const edge of proved(g)) {
    const frame = g.call_frames[edge.frame_index],
      caller = g.states[frame.call_state];
    assert.ok(caller);
    if (frame.kind === "rti") {
      assert.equal(frame.return_address, c.checkpoint);
      assert.ok(c.expected.original_interrupt_credit);
    } else if (frame.kind === "rts") {
      assert.equal(caller.address, c.indirect);
      assert.equal(frame.return_address, c.indirect + 3);
      if (p.overwrite) assert.equal(frame.parent_frame, null, p.name);
      else {
        assert.notEqual(frame.parent_frame, null, p.name);
        assert.equal(
          g.call_frames[frame.parent_frame].return_address,
          c.continuation,
          p.name,
        );
      }
    } else {
      assert.equal(frame.kind, "rtl");
      assert.equal(frame.return_address, c.continuation);
      assert.equal(frame.parent_frame, null);
    }
  }
  for (const edge of proved(g)) {
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  }
  for (const address of [...c.plps, ...(c.rtiAt === null ? [] : [c.rtiAt])]) {
    const restore = at(g, address);
    assert.ok(restore, p.name);
    noValue(restore.facts_after, p.name);
    if (p.carry !== null)
      assert.deepEqual(restore.facts_after.condition_support, expected, p.name);
    else assert.ok(restore.facts_after.condition_support);
    if (!p.overwrite) {
      const read = restore.data_reads[0],
        saved = g.ram_writes[read.write_index];
      assert.equal(read.value, null, p.name);
      assert.equal(saved.value, null, p.name);
      assert.equal(
        saved.byte_facts.known_mask &
          (p.operation === "cmp" || p.afterClv ? 0x83 : 0xc3),
        0,
        p.name,
      );
    }
  }
  if (p.resave) {
    const saved = at(g, c.resavePhp),
      changed = at(g, c.resavePhp + 1),
      restored = at(g, c.resavePlp);
    assert.deepEqual(saved.facts.condition_support, expected, p.name);
    assert.equal(changed.instruction.mnemonic, "REP");
    assert.equal(changed.facts_after.condition_support, undefined, p.name);
    assert.deepEqual(restored.facts_after.condition_support, expected, p.name);
    const statuses = g.stack_bytes.filter((byte) => byte.role === "status");
    assert.equal(statuses.length, 2, p.name);
    assert.notEqual(statuses[0].index, statuses[1].index);
  }
  if (p.overwrite) {
    for (const target of [c.checkpoint, c.continuation])
      assert.equal(
        g.edges.some(
          (edge) =>
            edge.kind === "return" &&
            edge.frame_index === null &&
            edge.target_address === target,
        ),
        true,
        p.name,
      );
    assert.equal(
      g.edges.find(
        (edge) => edge.kind === "call-continuation" && edge.frame_index === 0,
      ).admission,
      "unresolved",
      p.name,
    );
  }
  if (p.rawKnown) {
    const pull = at(g, c.rawPull);
    noValue(pull.facts_after, p.name);
    assert.equal(pull.facts_after.condition_support, undefined, p.name);
    assert.equal(pull.data_reads[0].value, 0xb1, p.name);
    const bytes = g.stack_bytes.filter(
      (byte) => byte.origin_state === at(g, c.rawPush).index,
    );
    assert.equal(bytes.length, 1);
    assert.equal(bytes[0].role, "data");
  }
  if (p.between) {
    const modified = at(g, c.between);
    assert.equal(
      modified.instruction.mnemonic,
      p.between[0] === 0x38 ? "SEC" : p.between[0] === 0xb8 ? "CLV" : "SEP",
    );
    if (p.between[0] === 0x38) assert.equal(second.context.c, true);
    if (p.between[0] === 0xb8)
      assert.equal(second.facts.condition_flags.overflow, false);
    if (p.between[0] === 0xe2)
      assert.equal(second.facts.condition_flags.negative, true);
  }
  const producer = at(g, c.producer);
  assert.equal(producer.instruction.mnemonic.toLowerCase(), p.operation);
  const inputs = g.states
    .flatMap((state) =>
      state.status === "decoded" &&
      state.address >= c.fun &&
      state.address <= c.producer
        ? state.data_reads
        : [],
    )
    .filter(
      (read) => read.cpu_address === 0x2140 || read.cpu_address === 0x2141,
    );
  assert.equal(inputs.length, p.word ? 2 : 1, p.name);
  for (const read of inputs) {
    assert.equal(read.source, "unavailable");
    assert.equal(read.value, null);
  }
  if (p.unknownOperand) {
    assert.equal(producer.data_reads[0].cpu_address, 0x2142);
    assert.equal(producer.data_reads[0].value, null);
  }
  if (p.afterMemoryInc) {
    const memory = at(g, c.memoryResultProducer);
    assert.equal(memory.instruction.mnemonic, "INC");
    assert.equal(memory.data_reads[0].value, null);
    for (const write of g.ram_writes.filter(
      (write) => write.ram_offset === 0x900,
    )) {
      assert.equal(write.value, null);
      assert.equal(write.byte_facts, null);
    }
    // C and V remain correlated across a separately produced memory N/Z result.
    for (let row = 0; row < 16; row++)
      if ((expected.allowed_mask & (1 << row)) !== 0)
        assert.equal((row & 1) !== 0, (row & 8) !== 0);
  }
}
/** Fixed arithmetic and saved-P programs preserve flag support without value or frame identity. */
export async function verifyPackageSnesArithmeticFlags(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(
      workspace,
      `literal-arithmetic-flags-${p.name}${suffix}.smc`,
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
    const owner = ownerNames.has(p.name),
      transition = transitionNames.has(p.name),
      wordAlias = wordAliasNames.has(p.name),
      c = wordAlias
        ? wordAliasProgram(p)
        : transition
          ? transitionProgram(p)
          : owner
            ? ownerProgram(p)
            : program(p),
      g = await run(
        p,
        c,
        owner || transition || wordAlias ? c.meta.budget : 512,
      );
    if (wordAlias) verifyWordAlias(g, p, c);
    else if (transition) verifyTransition(g, p, c);
    else if (owner) verifyOwner(g, p, c);
    else verify(g, p, c);
    if (wordAlias)
      for (const address of wordAliasCutAddresses(p, c))
        cuts.push({ p, c, address, index: at(g, address).index });
    if (transitionCutNames.has(p.name))
      for (const address of [c.meta.transitionAt, c.meta.rtiAt ?? c.meta.plpAt])
        cuts.push({ p, c, address, index: at(g, address).index });
    if (ownerCutNames.has(p.name)) {
      cuts.push({
        p,
        c,
        address: c.meta.rtiAt,
        index: at(g, c.meta.rtiAt).index,
      });
    }
    if (
      [
        "cmp-nmi-carry-negative",
        "adc-php-overflow-negative",
        "adc-resaved-zero-no-overflow",
        "cmp-emulation-negative-carry",
        "adc-memory-result-carry-no-overflow",
        "index-byte-inx-nmi-zero-support",
        "rti-irq-qualified-compare-unknown-overflow",
      ].includes(p.name)
    ) {
      const address =
        p.regression === "index"
          ? c.producer
          : p.afterMemoryInc
            ? c.memoryResultProducer
            : (c.plps.at(-1) ?? c.rtiAt);
      cuts.push({ p, c, address, index: at(g, address).index });
    }
  }
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(
        g.termination,
        ownerNames.has(p.name) && p.opaque && after
          ? "queue-exhausted"
          : "work-limit",
      );
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      if (!after)
        assert.ok(
          g.states.some(
            (state) => state.status === "pending" && state.address === address,
          ),
        );
      assert.equal(
        at(
          g,
          ownerNames.has(p.name) ||
            transitionNames.has(p.name) ||
            wordAliasNames.has(p.name)
            ? c.meta.callee
            : c.code,
        ),
        undefined,
      );
      assert.equal(
        proved(g).some((edge) => edge.frame_index === 0),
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
function verifyRegression(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  for (const address of [
    c.code,
    c.alternate,
    c.continuation,
    c.query,
    c.indirect,
  ])
    assert.equal(at(g, address), undefined, p.name);
  assert.equal(g.indirect_pointers.length, 0, p.name);
  const producer = at(g, c.producer),
    restore = at(g, c.rtiAt),
    first = at(g, c.firstBranch);
  assert.ok(producer, p.name);
  assert.ok(restore, p.name);
  assert.ok(first, p.name);
  assert.equal(
    producer.instruction.mnemonic.toLowerCase(),
    p.operation,
    p.name,
  );
  assert.equal(restore.instruction.context_after.c, true, p.name);
  assert.equal(first.context.c, true, p.name);
  const reads = at(g, c.inputProducer).data_reads;
  assert.equal(reads.length, p.word ? 2 : 1, p.name);
  for (const [i, read] of reads.entries()) {
    assert.equal(read.cpu_address, 0x2140 + i);
    assert.equal(read.source, "unavailable");
    assert.equal(read.value, null);
  }
  const savedRead = restore.data_reads[0];
  assert.equal(savedRead.source, "ram");
  assert.equal(savedRead.value, null);
  const saved = g.ram_writes[savedRead.write_index];
  assert.equal(saved.value, null);
  assert.equal(saved.byte_facts.known_mask & 0x82, 0);
  const returns = proved(g);
  assert.equal(returns.length, 1, p.name);
  const edge = returns[0],
    frame = g.call_frames[edge.frame_index];
  assert.equal(frame.kind, "rti");
  assert.equal(frame.return_address, c.checkpoint);
  assert.equal(edge.target_address, c.checkpoint);
  assert.equal(edge.from_state, restore.index);
  assert.equal(edge.admission, "followed");
  assert.equal(
    g.call_frames[frame.parent_frame].return_address,
    c.continuation,
  );
  assert.equal(g.states[edge.to_state].context.c, true, p.name);
  let excluded;
  if (p.regression === "index") {
    const pair = { origin_state: producer.index, allowed_mask: 0x2800 };
    assert.equal(producer.instruction.context_before.x, !p.word);
    assert.deepEqual(producer.facts_after.condition_support, pair, p.name);
    assert.deepEqual(restore.facts_after.condition_support, pair, p.name);
    assert.deepEqual(first.facts.condition_support, pair, p.name);
    noValue(restore.facts_after, p.name);
    noValue(first.facts, p.name);
    assert.equal(restore.facts_after.condition_flags.overflow, true, p.name);
    assert.equal(first.facts.d_value, 0x40);
    assert.equal(first.facts.a_high, 0);
    assert.equal(first.facts.a_low, null);
    assert.equal(first.facts.x_value, null);
    assert.equal(first.facts.y_value, null);
    assert.equal(first.facts.dbr_value, null);
    assert.equal(first.facts.register_byte_facts.y_low.known_mask, 0x7f);
    assert.equal(first.facts.register_byte_facts.y_low.value, 1);
    const second = at(g, c.secondBranch);
    assert.ok(second, p.name);
    assert.equal(second.facts.condition_flags.negative, false);
    assert.equal(second.facts.condition_flags.zero, true);
    excluded = second;
  } else {
    assert.equal(p.regression, "rti-context");
    const handler = at(g, c.handlerBranch);
    assert.ok(handler, p.name);
    assert.equal(handler.instruction.mnemonic, "BPL");
    assert.equal(restore.facts_after.condition_flags.negative, false);
    assert.equal(
      restore.facts_after.condition_flags.overflow,
      p.overflow === undefined ? false : p.overflow,
    );
    assert.equal(restore.facts_after.condition_support, undefined);
    const compare = restore.facts_after.condition_compare;
    assert.ok(compare, p.name);
    assert.equal(compare.origin_state, producer.index);
    assert.equal(compare.width, true);
    assert.equal(compare.register, "a");
    assert.deepEqual(compare.operand, { known_mask: 255, value: 0x80 });
    assert.deepEqual(compare.active_flags, {
      negative: false,
      zero: true,
      carry: false,
    });
    const bits = restore.facts_after.register_byte_facts.a_low;
    assert.equal(restore.facts_after.a_low, null);
    assert.equal(bits.known_mask, 0x80);
    assert.equal(bits.value, 0x80);
    assert.equal(saved.byte_facts.known_mask & 1, 0);
    assert.equal(at(g, c.secondBranch), undefined, p.name);
    excluded = first;
  }
  const branch = g.edges.find(
    (edge) =>
      edge.from_state === excluded.index && edge.kind === "branch-taken",
  );
  assert.ok(branch, p.name);
  assert.equal(branch.admission, "excluded");
  assert.equal(branch.to_state, null);
  assert.equal(
    branch.target_address,
    p.regression === "index" ? c.query : c.secondBranch,
  );
}

function copySupport(p, c, g) {
  if (p.overwrite) return undefined;
  const last = g.states.find(
    (state) =>
      state.status === "decoded" &&
      state.address >= c.retestStart &&
      state.instruction.next_address === c.retestEnd,
  );
  assert.ok(last, p.name);
  const allowed_mask = [
    "tax-word-to-byte-control",
    "tcd-byte-to-word-control",
    "independent-index-control",
  ].includes(p.name)
    ? 0x2a15
    : p.name === "bit-byte-different-mask-control"
      ? 0xa50
      : 0xa10;
  return { origin_state: last.index, allowed_mask };
}
function verifyCopyRetest(g, p, c, expected) {
  const first = at(g, c.firstBranch),
    producer = at(g, c.producer);
  assert.equal(first.facts.y_value, 0x55, p.name);
  const retests = g.states.filter(
    (state) =>
      state.status === "decoded" &&
      state.address >= c.retestStart &&
      state.address < c.retestEnd,
  );
  assert.ok(retests.length > 0, p.name);
  const last = retests.at(-1);
  if (!p.overwrite)
    assert.deepEqual(last.facts_after.condition_support, expected, p.name);
  else
    assert.deepEqual(
      last.facts_after.condition_support,
      { origin_state: last.index, allowed_mask: 0xa10 },
      p.name,
    );
  assert.deepEqual(
    producer.facts_after.condition_support,
    { origin_state: producer.index, allowed_mask: p.inputOr ? 0x210 : 0xa10 },
    p.name,
  );
  if (p.inputOr) {
    assert.equal(producer.facts_after.condition_flags.zero, false, p.name);
    assert.equal(last.instruction.mnemonic, "XBA");
    assert.equal(last.facts_after.condition_flags.zero, null, p.name);
    assert.equal(first.facts.condition_flags.zero, null, p.name);
    assert.equal(at(g, c.secondBranch).context.c, true, p.name);
  }
  if (p.preload) {
    const test = retests.find((state) =>
      ["TSB", "TRB"].includes(state.instruction.mnemonic),
    );
    assert.ok(test, p.name);
    assert.deepEqual(
      test.data_reads.map((read) => read.value),
      p.preload,
      p.name,
    );
    for (const read of test.data_reads) {
      assert.equal(read.source, "ram");
      assert.equal(g.ram_writes[read.write_index].value, 0xff);
    }
    for (const write of g.ram_writes.filter(
      (write) => write.state_index === test.index,
    ))
      if (test.instruction.mnemonic === "TSB") assert.equal(write.value, 0xff);
      else assert.equal(write.value, null);
  }
}

const ownerCutNames = new Set([
  "cmp-byte-native-nmi-pc",
  "adc-byte-native-nmi-pbr",
  "adc-byte-native-nmi-owned-php",
  "adc-word-native-irq-to-emulation-pc",
  "adc-byte-owned-php-unknown-pc",
]);
function ownerStatus(g, p, c) {
  const m = c.meta,
    restore = at(g, m.rtiAt),
    edge = g.edges.find(
      (e) => e.from_state === restore.index && e.kind === "return",
    ),
    read = restore.data_reads[0];
  assert.ok(edge, p.name);
  assert.ok(read && read.source === "ram" && read.write_index !== null, p.name);
  assert.equal(read.cpu_address, m.statusAt, p.name);
  assert.equal(read.ram_offset, m.statusAt, p.name);
  const write = g.ram_writes[read.write_index];
  assert.equal(write.ram_offset, m.statusAt, p.name);
  if (p.changedP) {
    assert.equal(write.source.kind, "register", p.name);
    assert.equal(write.value, 0xb1, p.name);
    assert.deepEqual(edge.stack_reads, [], p.name);
    return { restore, edge, read, write, saved: null };
  }
  assert.equal(write.source.kind, "stack", p.name);
  const saved = g.stack_bytes[edge.stack_reads[0]],
    physical = g.ram_writes.find(
      (w) => w.source.kind === "stack" && w.source.stack_index === saved.index,
    );
  assert.ok(physical, p.name);
  assert.equal(saved.physical_address, m.statusAt, p.name);
  assert.equal(physical.cpu_address, m.statusAt, p.name);
  assert.equal(physical.state_index, saved.origin_state, p.name);
  assert.equal(physical.value, write.value, p.name);
  assert.equal(
    physical.byte_facts?.known_mask,
    write.byte_facts?.known_mask,
    p.name,
  );
  assert.equal(physical.byte_facts?.value, write.byte_facts?.value, p.name);
  assert.equal(
    saved.role,
    p.forgedP ? "data" : p.resave || p.opaque ? "status" : "interrupt-status",
    p.name,
  );
  assert.equal(
    g.states[saved.origin_state].address,
    p.forgedP
      ? m.forgedPush
      : p.resave || p.opaque
        ? m.resavePush
        : m.checkpoint,
    p.name,
  );
  assert.equal(edge.stack_reads[0], saved.index, p.name);
  return { restore, edge, read, write, saved };
}
function verifyOwner(g, p, c) {
  const m = c.meta,
    producer = at(g, m.producer),
    { restore, edge, read, write, saved } = ownerStatus(g, p, c);
  assert.equal(g.termination, "queue-exhausted", p.name);
  assert.equal(producer.instruction.opcode, m.opcode, p.name);
  assert.equal(
    producer.instruction.source_bytes
      .slice(1)
      .reduce((n, b, i) => n + (b.value << (i * 8)), 0),
    p.word ? 0x8000 : 0x80,
    p.name,
  );
  const pair = {
    origin_state: producer.index,
    allowed_mask: p.operation === "cmp" ? 0x1a : 0xa10,
  };
  assert.deepEqual(producer.facts_after.condition_support, pair, p.name);
  assert.equal(
    at(g, m.inputProducer).data_reads[0].cpu_address,
    0x2140,
    p.name,
  );
  assert.equal(at(g, m.inputProducer).data_reads[0].value, null, p.name);
  assert.equal(restore.facts_after.a_low, 0x40, p.name);
  assert.equal(restore.facts_after.a_high, null, p.name);
  assert.equal(restore.facts_after.d_value, 0, p.name);
  assert.equal(restore.facts_after.y_value, null, p.name);
  assert.equal(restore.facts_after.interrupt_disable, false, p.name);
  assert.equal(restore.facts_after.decimal_mode, false, p.name);
  ownerCarrier(g, p, c, restore);
  if (p.changedP || p.forgedP) {
    assert.equal(restore.facts_after.condition_support, undefined, p.name);
    assert.equal(read.value, 0xb1, p.name);
    assert.deepEqual(
      restore.facts_after.condition_flags,
      { negative: true, zero: false, overflow: false },
      p.name,
    );
    assert.equal(restore.instruction.context_after.c, true, p.name);
  } else if (p.independentP) {
    const sep = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === "SEP" &&
        s.instruction.source_bytes[1]?.value === 0x81,
    );
    assert.ok(sep, p.name);
    assert.deepEqual(
      restore.facts_after.condition_support,
      { origin_state: sep.index, allowed_mask: 0xa020 },
      p.name,
    );
    assert.deepEqual(
      sep.facts_after.condition_support,
      restore.facts_after.condition_support,
      p.name,
    );
    assert.notDeepEqual(restore.facts_after.condition_support, pair, p.name);
    assert.equal(restore.instruction.context_after.c, true, p.name);
    assert.equal(restore.facts_after.condition_flags.negative, true, p.name);
  } else {
    assert.deepEqual(restore.facts_after.condition_support, pair, p.name);
    assert.deepEqual(
      restore.facts_after.condition_flags,
      {
        negative: null,
        zero: null,
        overflow: p.operation === "cmp" ? false : null,
      },
      p.name,
    );
    assert.equal(restore.instruction.context_after.c, null, p.name);
    assert.equal(write.value, null, p.name);
  }
  assert.equal(
    restore.instruction.context_after.e,
    p.toEmu ? true : p.toNative ? false : !!p.emu,
    p.name,
  );
  assert.equal(
    restore.instruction.context_after.m,
    p.toEmu || p.changedP || p.forgedP ? true : !p.word,
    p.name,
  );
  assert.equal(restore.instruction.context_after.x, !p.toNative, p.name);
  const count = restore.instruction.context_before.e ? 3 : 4;
  assert.deepEqual(
    restore.data_reads.map((b) => b.cpu_address),
    Array.from({ length: count }, (_, i) => m.statusAt + i),
    p.name,
  );
  if (!p.opaque) {
    assert.deepEqual(
      restore.data_reads.slice(1).map((b) => b.value),
      [
        m.queryAddress & 255,
        (m.queryAddress >>> 8) & 255,
        ...(count === 4 ? [m.queryAddress >>> 16] : []),
      ],
      p.name,
    );
  }
  assert.equal(edge.frame_index !== null, m.expected_complete_frame, p.name);
  if (p.opaque) {
    assert.equal(edge.target_address, null, p.name);
    assert.equal(edge.admission, "unresolved", p.name);
    assert.equal(edge.to_state, null, p.name);
    assert.deepEqual(edge.stack_reads, [saved.index], p.name);
    assert.equal(g.call_frames.length, 0, p.name);
    return;
  }
  assert.equal(edge.target_address, m.queryAddress, p.name);
  assert.equal(edge.admission, "followed", p.name);
  assert.equal(g.states[edge.to_state].address, m.queryAddress, p.name);
  if (m.expected_complete_frame) {
    const frame = g.call_frames[edge.frame_index];
    assert.equal(frame.kind, "rti", p.name);
    assert.equal(frame.return_address, m.checkpoint, p.name);
    assert.deepEqual(
      edge.stack_reads,
      [...frame.stack_indices].reverse(),
      p.name,
    );
  } else if (!p.changedP)
    assert.deepEqual(edge.stack_reads, [saved.index], p.name);
  assert.equal(at(g, m.callee) !== undefined, m.after_ram_call, p.name);
  const first = at(g, m.firstBranch),
    second = at(g, m.secondBranch);
  assert.ok(first && second, p.name);
  if (!p.legal) {
    const taken = g.edges.find(
      (e) => e.from_state === second.index && e.kind === "branch-taken",
    );
    assert.equal(taken.admission, "excluded", p.name);
    assert.equal(taken.to_state, null, p.name);
    assert.equal(at(g, m.indirectCall), undefined, p.name);
    assert.equal(
      g.edges.some((e) => e.kind === "call" && e.target_address === m.callee),
      false,
      p.name,
    );
  } else {
    const callee = at(g, m.callee),
      call = at(g, m.indirectCall);
    assert.equal(callee.instruction.mnemonic, "RTS", p.name);
    assert.equal(callee.instruction.source_bytes[0].source, "ram", p.name);
    const child = g.call_frames.find(
      (frame) => frame.call_state === call.index,
    );
    assert.ok(child, p.name);
    assert.equal(child.kind, "rts", p.name);
    assert.equal(child.parent_frame, null, p.name);
    assert.equal(child.return_address, m.indirectCall + 3, p.name);
    const ret = g.edges.find(
      (e) => e.kind === "return" && e.frame_index === child.index,
    );
    assert.equal(ret.target_address, child.return_address, p.name);
  }
  assert.equal(at(g, m.continuation) !== undefined, !!p.legal, p.name);
  if (p.legal) {
    const outer = g.edges.find(
      (e) => e.kind === "return" && e.target_address === m.continuation,
    );
    assert.ok(outer, p.name);
    assert.equal(outer.admission, "followed", p.name);
    assert.equal(outer.frame_index, null, p.name);
  }
  assert.equal(
    proved(g).some(
      (e) => g.call_frames[e.frame_index].return_address === m.continuation,
    ),
    false,
    p.name,
  );
  const nominal = g.frontiers.find(
    (f) => f.reason === "call-return-context" && f.address === m.continuation,
  );
  assert.ok(nominal, p.name);
}

function ownerCarrier(g, p, c, restore) {
  const origin_state = at(g, c.meta.producer).index;
  if (p.word && !p.changedP) {
    const base = {
      origin_state,
      width: false,
      register: null,
      byte_sources: { low: null, high: "a_high" },
    };
    assert.deepEqual(
      restore.facts_after.condition_compare,
      p.operation === "cmp"
        ? {
            ...base,
            operand: { known_mask: 65535, value: 0x8000 },
            active_flags: { negative: true, zero: true, carry: true },
          }
        : null,
      p.name,
    );
    assert.deepEqual(
      restore.facts_after.condition_value,
      p.operation === "adc"
        ? { ...base, negative: true, zero: { known_mask: 65535, value: 0 } }
        : null,
      p.name,
    );
  } else if (p.preserveX) {
    assert.equal(restore.facts_after.condition_value, null, p.name);
    assert.deepEqual(
      restore.facts_after.condition_compare,
      {
        origin_state,
        width: true,
        register: "x",
        operand: { known_mask: 255, value: 0x80 },
        active_flags: { negative: true, zero: true, carry: true },
      },
      p.name,
    );
    assert.equal(restore.facts_after.x_value, null, p.name);
  } else noValue(restore.facts_after, p.name);
}

const transitionCutNames = new Set([
  "eor-byte-nmi-carry-positive",
  "asl-word-irq-carry-overflow",
  "asl-compound-byte-irq-zero-overflow",
  "asl-compound-word-raw-rti",
  "asl-compound-word-owned-php",
]);
function transitionMask(p) {
  if (p.partialOperandSign !== undefined)
    return p.partialOperandSign ? 0x2005 : 0xa10;
  if (p.control) return undefined;
  return p.transition === "eor" ? 0x2005 : p.fullAddend ? 0x113f : 0x152a;
}
function transitionWitness(p) {
  const name = p.name;
  if (name === "eor-word-to-byte-control") return 13;
  if (
    name === "eor-byte-unknown-operand-control" ||
    name === "eor-byte-independent-owner-control"
  )
    return 11;
  if (name === "asl-bit-extra-mask-control") return 12;
  if (name === "eor-extra-zero-mask-control") return 9;
  if (name === "asl-byte-carry-no-overflow-control") return 3;
  if (name === "asl-word-borrow-overflow-control") return 10;
  if (name === "eor-byte-emulation-compatible-control") return 13;
  if (name === "eor-one-sign-preserving-control") return 9;
  if (name === "asl-compound-compatible-control") return 2;
  throw new Error("Missing concrete transition witness: " + name);
}
function verifyTransitionInput(g, p, c) {
  const m = c.meta,
    producer = at(g, m.producer),
    transform = at(g, m.transitionAt);
  assert.equal(
    at(g, m.inputProducer).data_reads[0].cpu_address,
    0x2140,
    p.name,
  );
  assert.equal(at(g, m.inputProducer).data_reads[0].value, null, p.name);
  assert.equal(producer.instruction.mnemonic, "ADC", p.name);
  assert.deepEqual(
    producer.instruction.source_bytes.slice(1).map((b) => b.value),
    p.word
      ? [p.fullAddend ? 255 : 0, p.fullAddend ? 255 : 128]
      : [p.fullAddend ? 255 : 128],
    p.name,
  );
  assert.deepEqual(
    producer.facts_after.condition_support,
    {
      origin_state: producer.index,
      allowed_mask: p.fullAddend ? 0x23a : 0xa10,
    },
    p.name,
  );
  assert.equal(
    transform.instruction.mnemonic,
    p.transition === "eor" ? "EOR" : "ASL",
    p.name,
  );
  assert.equal(
    transform.instruction.context_before.m,
    m.transitionWidth === 8,
    p.name,
  );
  if (p.unknownOperand || p.partialOperandSign !== undefined) {
    const read = transform.data_reads[0];
    assert.equal(read.cpu_address, p.unknownOperand ? 0x2142 : 0x900, p.name);
    assert.equal(read.value, null, p.name);
    if (p.partialOperandSign !== undefined) {
      assert.equal(read.source, "ram", p.name);
      const write = g.ram_writes[read.write_index];
      assert.equal(write.byte_facts.known_mask, 0x80, p.name);
      assert.equal(write.byte_facts.value, p.partialOperandSign << 7, p.name);
    }
  }
  if (p.independentOwner) {
    const input = at(g, m.independentProducer);
    assert.equal(input.instruction.mnemonic, "LDX", p.name);
    assert.equal(input.data_reads[0].cpu_address, 0x2142, p.name);
    assert.equal(input.data_reads[0].value, null, p.name);
  }
  if (p.bitMask !== undefined) {
    const bit = at(g, m.bitProducer);
    assert.equal(bit.instruction.mnemonic, "BIT", p.name);
    assert.equal(bit.instruction.source_bytes[1].value, p.bitMask, p.name);
  }
}
function verifyTransitionRestore(g, p, c) {
  const m = c.meta,
    transform = at(g, m.transitionAt),
    restore = at(g, m.rtiAt ?? m.plpAt),
    pair = transform.facts_after.condition_support;
  assert.ok(pair, p.name);
  assert.equal(pair.origin_state, transform.index, p.name);
  const expected = transitionMask(p);
  if (expected !== undefined) assert.equal(pair.allowed_mask, expected, p.name);
  else
    assert.ok((pair.allowed_mask & (1 << transitionWitness(p))) !== 0, p.name);
  if (p.widthChanged || p.unknownOperand || p.independentOwner)
    for (let row = 0; row < 16; row++)
      if ((pair.allowed_mask & (1 << row)) !== 0)
        assert.equal((row & 1) !== 0, (row & 8) !== 0, p.name);
  assert.deepEqual(restore.facts_after.condition_support, pair, p.name);
  noValue(restore.facts_after, p.name);
  assert.deepEqual(
    [
      restore.facts_after.a_low,
      restore.facts_after.a_high,
      restore.facts_after.x_value,
      restore.facts_after.y_value,
      restore.facts_after.d_value,
      restore.facts_after.dbr_value,
    ],
    [0x40, 0, 0x55, 0x66, 0x40, 0x77],
    p.name,
  );
  assert.equal(restore.facts_after.interrupt_disable, false, p.name);
  assert.equal(restore.facts_after.decimal_mode, false, p.name);
  assert.deepEqual(
    restore.instruction.context_after,
    { e: !!p.emu, m: true, x: true, c: null },
    p.name,
  );
  if (p.php) {
    const saved = g.stack_bytes.find(
      (b) => b.origin_state === at(g, m.phpAt).index,
    );
    assert.equal(saved.role, "status", p.name);
    assert.equal(saved.physical_address, m.statusAt, p.name);
  } else {
    const edge = g.edges.find(
      (e) => e.kind === "return" && e.from_state === restore.index,
    );
    assert.equal(edge.target_address, m.queryAddress, p.name);
    assert.equal(edge.admission, "followed", p.name);
    assert.equal(edge.frame_index !== null, m.expected_complete_frame, p.name);
    const slot = g.stack_bytes[edge.stack_reads[0]];
    assert.equal(slot.role, "interrupt-status", p.name);
    assert.equal(slot.physical_address, m.statusAt, p.name);
    if (p.rawReturn) assert.deepEqual(edge.stack_reads, [slot.index], p.name);
    else {
      const frame = g.call_frames[edge.frame_index];
      assert.equal(frame.kind, "rti", p.name);
      assert.equal(frame.return_address, m.checkpoint, p.name);
      assert.deepEqual(
        edge.stack_reads,
        [...frame.stack_indices].reverse(),
        p.name,
      );
    }
  }
}
function verifyTransition(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  verifyTransitionInput(g, p, c);
  verifyTransitionRestore(g, p, c);
  const m = c.meta,
    second = at(g, m.secondBranch),
    taken = g.edges.find(
      (e) => e.from_state === second.index && e.kind === "branch-taken",
    );
  assert.ok(at(g, m.firstBranch) && second, p.name);
  assert.equal(at(g, m.callee) !== undefined, !!p.control, p.name);
  assert.equal(at(g, m.alternate), undefined, p.name);
  assert.equal(at(g, m.continuation) !== undefined, !!p.control, p.name);
  if (!p.control) {
    assert.equal(taken.admission, "excluded", p.name);
    assert.equal(taken.to_state, null, p.name);
    assert.equal(at(g, m.query), undefined, p.name);
    assert.equal(at(g, m.indirectCall), undefined, p.name);
  } else {
    assert.equal(taken.admission, "followed", p.name);
    const call = at(g, m.indirectCall),
      callee = at(g, m.callee),
      child = g.call_frames.find((f) => f.call_state === call.index);
    assert.equal(callee.instruction.mnemonic, "RTS", p.name);
    assert.equal(callee.instruction.source_bytes[0].source, "ram", p.name);
    assert.equal(child.kind, "rts", p.name);
    assert.equal(child.return_address, m.indirectCall + 3, p.name);
    const ret = g.edges.find(
      (e) => e.kind === "return" && e.frame_index === child.index,
    );
    assert.equal(ret.target_address, child.return_address, p.name);
  }
  const original = g.call_frames.find(
    (f) => g.states[f.call_state].address === m.outerCall,
  );
  assert.equal(original.kind, "rtl", p.name);
  assert.equal(
    proved(g).some((e) => e.frame_index === original.index),
    m.expected_original_outer_credit,
    p.name,
  );
  if (p.rawReturn)
    assert.equal(original.return_address, m.continuation, p.name);
}

function wordAliasCutAddresses(p, c) {
  const m = c.meta;
  if (
    p.name === "asl-word-nmi-carry-zero" ||
    p.name === "rol-word-raw-rti-carry-zero"
  )
    return [m.operationAt, m.rtiAt];
  if (
    [
      "lsr-word-irq-carry-zero",
      "ror-word-irq-carry-zero",
      "eor-unequal-byte-mask-zero",
      "and-sign-byte-mask-positive-nonzero",
    ].includes(p.name)
  )
    return [m.operationAt];
  return p.name === "asl-word-owned-php-carry-zero" ? [m.plpAt] : [];
}
function wordAliasMask(p) {
  if (p.operation === "EOR") return p.operand === 0x80 ? 0x11 : 0x15;
  if (p.operation === "AND") return 0x14;
  if (p.carry) return p.operation === "ROL" ? 0x33 : 0x30;
  const left = p.operation === "ASL" || p.operation === "ROL";
  return p.independentWord || p.replaceLow
    ? left
      ? 0x3f
      : 0xf
    : left
      ? 0x37
      : 0x7;
}
function wordAliasScalars(mask) {
  const value = (bit) => {
    let zero = false,
      one = false;
    for (let row = 0; row < 16; row++)
      if ((mask & (1 << row)) !== 0) {
        zero ||= (row & bit) === 0;
        one ||= (row & bit) !== 0;
      }
    return zero && one ? null : one;
  };
  return {
    carry: value(1),
    zero: value(2),
    negative: value(4),
    overflow: value(8),
  };
}
function wordAliasProduct(flags) {
  let mask = 0;
  for (let row = 0; row < 16; row++)
    if (
      [
        ["carry", 1],
        ["zero", 2],
        ["negative", 4],
        ["overflow", 8],
      ].every(
        ([key, bit]) =>
          flags[key] === null || flags[key] === ((row & bit) !== 0),
      )
    )
      mask |= 1 << row;
  return mask;
}
function verifyWordAliasInput(g, p, c) {
  const m = c.meta,
    input = at(g, m.inputAt),
    flags = at(g, m.independentFlagsAt),
    op = at(g, m.operationAt);
  assert.deepEqual(
    input.data_reads.map((b) => b.cpu_address),
    p.independentWord ? [0x2140, 0x2141] : [0x2140],
    p.name,
  );
  assert.ok(
    input.data_reads.every((b) => b.value === null),
    p.name,
  );
  assert.equal(op.instruction.mnemonic, p.operation, p.name);
  assert.equal(op.context.m, false, p.name);
  assert.equal(op.context.c, !!p.carry, p.name);
  assert.deepEqual([op.facts.a_low, op.facts.a_high], [null, null], p.name);
  assert.deepEqual(
    op.facts.register_aliases,
    m.expected_input_alias ? { a_high: "a_low" } : undefined,
    p.name,
  );
  assert.equal(flags.instruction.mnemonic, "LDX", p.name);
  assert.equal(flags.data_reads[0].cpu_address, 0x2142, p.name);
  assert.equal(flags.data_reads[0].value, null, p.name);
  assert.deepEqual(
    op.facts.condition_value,
    {
      origin_state: flags.index,
      width: true,
      register: "x",
      negative: true,
      zero: { known_mask: 65535, value: 0 },
    },
    p.name,
  );
  assert.equal(op.facts.condition_compare, null, p.name);
  assert.deepEqual(
    op.facts.condition_flags,
    { negative: null, zero: null, overflow: false },
    p.name,
  );
  if (!p.independentWord) {
    const push = at(g, m.pushAt),
      swap = at(g, m.swapAt),
      pull = at(g, m.pullAt),
      saved = g.stack_bytes.find((b) => b.origin_state === push.index);
    assert.equal(push.context.m, true, p.name);
    assert.equal(pull.context.m, true, p.name);
    assert.equal(saved.role, "data", p.name);
    assert.equal(saved.register_source, "a_low", p.name);
    assert.deepEqual(
      saved.register_identity,
      { save_index: saved.index, register_byte: "a_low" },
      p.name,
    );
    assert.equal(saved.physical_address, m.beforeInterruptSP, p.name);
    assert.equal(
      swap.facts_after.register_continuity.a_high.save_index,
      saved.index,
      p.name,
    );
    assert.deepEqual(
      pull.facts_after.register_aliases,
      { a_high: "a_low" },
      p.name,
    );
    const read = pull.data_reads[0];
    assert.equal(read.source, "ram", p.name);
    assert.equal(read.cpu_address, m.beforeInterruptSP, p.name);
    assert.equal(
      g.ram_writes[read.write_index].source.stack_index,
      saved.index,
      p.name,
    );
  }
  if (p.replaceLow) {
    const replacement = at(g, m.replacementAt);
    assert.equal(replacement.data_reads[0].cpu_address, 0x2141, p.name);
    assert.equal(replacement.data_reads[0].value, null, p.name);
    assert.equal(replacement.facts_after.register_aliases, undefined, p.name);
  }
}
function verifyWordAliasRestore(g, p, c) {
  const m = c.meta,
    op = at(g, m.operationAt),
    restore = at(g, m.rtiAt ?? m.plpAt),
    mask = wordAliasMask(p),
    scalars = wordAliasScalars(mask),
    { carry, ...flags } = scalars,
    expected =
      mask === wordAliasProduct(scalars)
        ? undefined
        : { origin_state: op.index, allowed_mask: mask };
  assert.deepEqual(op.facts_after.condition_support, expected, p.name);
  assert.deepEqual(op.facts_after.condition_flags, flags, p.name);
  assert.equal(op.instruction.context_after.c, carry, p.name);
  assert.deepEqual(restore.facts_after.condition_support, expected, p.name);
  assert.deepEqual(restore.facts_after.condition_flags, flags, p.name);
  assert.deepEqual(
    restore.instruction.context_after,
    { e: false, m: true, x: true, c: carry },
    p.name,
  );
  noValue(restore.facts_after, p.name);
  assert.deepEqual(
    [
      restore.facts_after.a_low,
      restore.facts_after.a_high,
      restore.facts_after.x_value,
      restore.facts_after.y_value,
      restore.facts_after.d_value,
      restore.facts_after.dbr_value,
    ],
    [0x40, 0, 0x55, 0x66, 0x40, 0x77],
    p.name,
  );
  if (p.php) {
    const saved = g.stack_bytes.find(
      (b) => b.origin_state === at(g, m.phpAt).index,
    );
    assert.equal(saved.role, "status", p.name);
    assert.equal(saved.physical_address, m.statusAt, p.name);
  } else {
    const edge = g.edges.find(
      (e) => e.kind === "return" && e.from_state === restore.index,
    );
    assert.equal(edge.target_address, m.queryAddress, p.name);
    assert.equal(edge.admission, "followed", p.name);
    assert.equal(edge.frame_index !== null, m.expected_complete_frame, p.name);
    const status = g.stack_bytes[edge.stack_reads[0]];
    assert.equal(status.role, "interrupt-status", p.name);
    assert.equal(status.physical_address, m.statusAt, p.name);
    if (p.rawReturn) assert.deepEqual(edge.stack_reads, [status.index], p.name);
    else {
      const frame = g.call_frames[edge.frame_index];
      assert.equal(frame.kind, "rti", p.name);
      assert.equal(frame.return_address, m.checkpoint, p.name);
      assert.deepEqual(
        edge.stack_reads,
        [...frame.stack_indices].reverse(),
        p.name,
      );
    }
  }
}
function verifyWordAlias(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  verifyWordAliasInput(g, p, c);
  verifyWordAliasRestore(g, p, c);
  const m = c.meta,
    second = at(g, m.secondBranch),
    edge = g.edges.find(
      (e) => e.kind === "branch-taken" && e.from_state === second.index,
    );
  assert.ok(at(g, m.firstBranch) && second, p.name);
  assert.equal(at(g, m.callee) !== undefined, !!p.control, p.name);
  assert.equal(at(g, m.alternate), undefined, p.name);
  assert.equal(at(g, m.continuation) !== undefined, !!p.control, p.name);
  assert.equal(edge.admission, p.control ? "followed" : "excluded", p.name);
  if (!p.control) {
    assert.equal(edge.to_state, null, p.name);
    assert.equal(at(g, m.query), undefined, p.name);
    assert.equal(at(g, m.indirectCall), undefined, p.name);
  } else {
    const call = at(g, m.indirectCall),
      child = g.call_frames.find((f) => f.call_state === call.index),
      callee = at(g, m.callee);
    assert.equal(child.kind, "rts", p.name);
    assert.equal(child.return_address, m.indirectCall + 3, p.name);
    assert.equal(callee.instruction.mnemonic, "RTS", p.name);
    assert.equal(callee.instruction.source_bytes[0].source, "ram", p.name);
    assert.ok(
      proved(g).some(
        (e) =>
          e.frame_index === child.index &&
          e.target_address === child.return_address,
      ),
      p.name,
    );
  }
  const original = g.call_frames.find(
    (f) => g.states[f.call_state].address === m.outerCall,
  );
  assert.equal(original.kind, "rtl", p.name);
  assert.equal(
    proved(g).some((e) => e.frame_index === original.index),
    m.expected_original_outer_credit,
    p.name,
  );
}
