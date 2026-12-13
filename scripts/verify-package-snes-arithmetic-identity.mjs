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
const copy = (address, bytes) =>
  bytes.flatMap((value, index) => store(address + index, value));
const profiles = [
  {
    name: "adc-word-nmi-zero",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    branches: [0x10, 0xf0],
    flagsKnown: true,
  },
  {
    name: "adc-word-irq-overflow",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    kind: "irq",
    branches: [0x30, 0x70],
  },
  {
    name: "sbc-word-irq-zero",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    kind: "irq",
    branches: [0x10, 0xf0],
  },
  {
    name: "sbc-word-nmi-overflow",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    branches: [0x10, 0x70],
  },
  {
    name: "adc-word-owned-php-zero",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    php: true,
    branches: [0x10, 0xf0],
  },
  {
    name: "sbc-word-owned-php-overflow",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    php: true,
    branches: [0x10, 0x70],
  },
  {
    name: "adc-word-raw-rti-overflow",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    rawReturn: true,
    branches: [0x30, 0x70],
  },
  {
    name: "sbc-word-raw-rti-zero",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    rawReturn: true,
    kind: "irq",
    branches: [0x10, 0xf0],
  },
  {
    name: "adc-independent-word-control",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    independentWord: true,
    branches: [0x10, 0xf0],
    control: true,
  },
  {
    name: "sbc-independent-word-control",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    independentWord: true,
    kind: "irq",
    branches: [0x10, 0xf0],
    control: true,
  },
  {
    name: "adc-replaced-low-control",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    replaceLow: true,
    branches: [0x10, 0xf0],
    control: true,
  },
  {
    name: "sbc-replaced-low-owned-php-control",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    replaceLow: true,
    php: true,
    branches: [0x10, 0xf0],
    control: true,
  },
  {
    name: "adc-byte-width-control",
    operation: "ADC",
    operand: 0x80,
    carry: false,
    byte: true,
    branches: [0x10, 0x70],
    control: true,
  },
  {
    name: "sbc-byte-width-control",
    operation: "SBC",
    operand: 0x80,
    carry: true,
    byte: true,
    kind: "irq",
    branches: [0x30, 0x70],
    control: true,
  },
  {
    name: "adc-independent-operand-control",
    operation: "ADC",
    carry: false,
    memoryOperand: "partial",
    decimal: true,
    branches: [0x30, 0x70],
    control: true,
  },
  {
    name: "sbc-independent-operand-control",
    operation: "SBC",
    carry: false,
    memoryOperand: "partial",
    kind: "irq",
    branches: [0x10, 0x70],
    control: true,
  },
  {
    name: "adc-unknown-carry-overflow-control",
    operation: "ADC",
    operand: 0x0080,
    carry: null,
    branches: [0x30, 0x70],
    control: true,
  },
  {
    name: "sbc-unknown-carry-overflow-control",
    operation: "SBC",
    operand: 0x0080,
    carry: null,
    kind: "irq",
    branches: [0x10, 0x70],
    control: true,
  },
  {
    name: "adc-set-carry-overflow-control",
    operation: "ADC",
    operand: 0x0080,
    carry: true,
    branches: [0x30, 0x70],
    control: true,
  },
  {
    name: "sbc-clear-carry-overflow-control",
    operation: "SBC",
    operand: 0x0080,
    carry: false,
    php: true,
    branches: [0x10, 0x70],
    control: true,
  },
  {
    name: "adc-decimal-overflow-control",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    decimal: true,
    branches: [0x30, 0x70],
    control: true,
  },
  {
    name: "adc-unknown-decimal-overflow-control",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    decimal: null,
    kind: "irq",
    branches: [0x30, 0x70],
    control: true,
  },
  {
    name: "sbc-decimal-precorrection-overflow-control",
    operation: "SBC",
    operand: 0x8080,
    carry: true,
    decimal: true,
    branches: [0x10, 0x70],
    control: true,
  },
  {
    name: "sbc-unknown-decimal-precorrection-overflow-control",
    operation: "SBC",
    operand: 0x8080,
    carry: true,
    decimal: null,
    php: true,
    branches: [0x10, 0x70],
    control: true,
  },
  {
    name: "adc-decimal-zero",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    decimal: true,
    kind: "irq",
    branches: [0x10, 0xf0],
  },
  {
    name: "adc-unknown-decimal-zero",
    operation: "ADC",
    operand: 0x0080,
    carry: false,
    decimal: null,
    branches: [0x10, 0xf0],
  },
  {
    name: "sbc-decimal-zero",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    decimal: true,
    php: true,
    branches: [0x10, 0xf0],
  },
  {
    name: "sbc-unknown-decimal-zero",
    operation: "SBC",
    operand: 0x0080,
    carry: true,
    decimal: null,
    kind: "irq",
    branches: [0x10, 0xf0],
  },
  {
    name: "cmp-word-alias-zero",
    operation: "CMP",
    operand: 0x0080,
    carry: true,
    branches: [0x10, 0xf0],
  },
  {
    name: "dex-word-nmi-zero",
    operation: "DEX",
    carry: false,
    indexRegister: "x",
    branches: [0x10, 0xf0],
  },
  {
    name: "dey-word-irq-zero",
    operation: "DEY",
    carry: false,
    indexRegister: "y",
    kind: "irq",
    branches: [0x10, 0xf0],
  },
  {
    name: "cpx-word-independent-a-zero",
    operation: "CPX",
    operand: 0x0080,
    carry: true,
    indexRegister: "x",
    branches: [0x10, 0xf0],
  },
  {
    name: "memory-dec-independent-control",
    operation: "DEC",
    carry: false,
    memoryOperand: "full",
    branches: [0x10, 0xf0],
    control: true,
  },
];
const expectedByProfile = {
  "adc-word-nmi-zero": {
    support: 19,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 3,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 3,
        call_support: 0,
      },
    ],
  },
  "adc-word-irq-overflow": {
    support: 19,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 16,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 16,
        call_support: 0,
      },
    ],
  },
  "sbc-word-irq-zero": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "sbc-word-nmi-overflow": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "adc-word-owned-php-zero": {
    support: 19,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 3,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 3,
        call_support: 0,
      },
    ],
  },
  "sbc-word-owned-php-overflow": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "adc-word-raw-rti-overflow": {
    support: 19,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 16,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 16,
        call_support: 0,
      },
    ],
  },
  "sbc-word-raw-rti-zero": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "adc-independent-word-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 11,
    call_support: 8,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 4123,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 11,
        call_support: 8,
      },
    ],
  },
  "sbc-independent-word-control": {
    support: 570,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 522,
    call_support: 8,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 570,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 522,
        call_support: 8,
      },
    ],
  },
  "adc-replaced-low-control": {
    support: 4123,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 11,
    call_support: 8,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 4123,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 11,
        call_support: 8,
      },
    ],
  },
  "sbc-replaced-low-owned-php-control": {
    support: 570,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 522,
    call_support: 8,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 570,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 522,
        call_support: 8,
      },
    ],
  },
  "adc-byte-width-control": {
    support: 2576,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2560,
    call_support: 2560,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 2576,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2560,
        call_support: 2560,
      },
    ],
  },
  "sbc-byte-width-control": {
    support: 4106,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 4096,
    call_support: 4096,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 4106,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 4096,
        call_support: 4096,
      },
    ],
  },
  "adc-independent-operand-control": {
    support: 4119,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 4112,
    call_support: 4096,
    inputs: [
      {
        carry: false,
        decimal: true,
        support: 4119,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 4112,
        call_support: 4096,
      },
    ],
  },
  "sbc-independent-operand-control": {
    support: 562,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 514,
    call_support: 512,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 562,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 514,
        call_support: 512,
      },
    ],
  },
  "adc-unknown-carry-overflow-control": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 4112,
    call_support: 4096,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 16,
        call_support: 0,
      },
      {
        carry: true,
        decimal: false,
        support: 4115,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 4112,
        call_support: 4096,
      },
    ],
  },
  "sbc-unknown-carry-overflow-control": {
    support: 562,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 514,
    call_support: 512,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 562,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 514,
        call_support: 512,
      },
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "adc-set-carry-overflow-control": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 4112,
    call_support: 4096,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 4115,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 4112,
        call_support: 4096,
      },
    ],
  },
  "sbc-clear-carry-overflow-control": {
    support: 562,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 514,
    call_support: 512,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 562,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 514,
        call_support: 512,
      },
    ],
  },
  "adc-decimal-overflow-control": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 4112,
    call_support: 4096,
    inputs: [
      {
        carry: false,
        decimal: true,
        support: 4115,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 4112,
        call_support: 4096,
      },
    ],
  },
  "adc-unknown-decimal-overflow-control": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 4112,
    call_support: 4096,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 16,
        call_support: 0,
      },
      {
        carry: false,
        decimal: true,
        support: 4115,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 4112,
        call_support: 4096,
      },
    ],
  },
  "sbc-decimal-precorrection-overflow-control": {
    support: 4363,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 267,
    call_support: 256,
    inputs: [
      {
        carry: true,
        decimal: true,
        support: 4363,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 267,
        call_support: 256,
      },
    ],
  },
  "sbc-unknown-decimal-precorrection-overflow-control": {
    support: 4363,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 267,
    call_support: 256,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 4107,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 11,
        call_support: 0,
      },
      {
        carry: true,
        decimal: true,
        support: 4363,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 267,
        call_support: 256,
      },
    ],
  },
  "adc-decimal-zero": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 3,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: true,
        support: 4115,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 3,
        call_support: 0,
      },
    ],
  },
  "adc-unknown-decimal-zero": {
    support: 4115,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 3,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 19,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 3,
        call_support: 0,
      },
      {
        carry: false,
        decimal: true,
        support: 4115,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 3,
        call_support: 0,
      },
    ],
  },
  "sbc-decimal-zero": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: true,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "sbc-unknown-decimal-zero": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
      {
        carry: true,
        decimal: true,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "cmp-word-alias-zero": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "dex-word-nmi-zero": {
    support: 17,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 1,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 17,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 1,
        call_support: 0,
      },
    ],
  },
  "dey-word-irq-zero": {
    support: 17,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 1,
    call_support: 0,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 17,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 1,
        call_support: 0,
      },
    ],
  },
  "cpx-word-independent-a-zero": {
    support: 50,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 2,
    call_support: 0,
    inputs: [
      {
        carry: true,
        decimal: false,
        support: 50,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 2,
        call_support: 0,
      },
    ],
  },
  "memory-dec-independent-control": {
    support: 21,
    result_bits: {
      known_mask: 0,
      value: 0,
    },
    first_branch_support: 5,
    call_support: 4,
    inputs: [
      {
        carry: false,
        decimal: false,
        support: 21,
        result_bits: {
          known_mask: 0,
          value: 0,
        },
        first_branch_support: 5,
        call_support: 4,
      },
    ],
  },
};
function program(p) {
  const rootAddress = 0x808000,
    fun = 0x808a80,
    handlerAddress = 0x7f0e00,
    stackPointer = 0x1ff0,
    beforeInterruptSP = stackPointer - 3,
    statusAt = p.php ? beforeInterruptSP : beforeInterruptSP - 3,
    redirect = 0x800900,
    query = [],
    queryOffsets = { firstBranch: query.length };
  query.push(p.branches[0], 1, 0xdb);
  queryOffsets.secondBranch = query.length;
  query.push(p.branches[1], 1, 0xdb);
  queryOffsets.query = query.length;
  query.push(0xa2, 0x20, ...(p.indexRegister ? [0] : []));
  queryOffsets.indirectCall = query.length;
  query.push(0xfc, 0, 0x12, 0x6b);
  const handler = [
      ...(p.rawReturn
        ? [...store(statusAt + 1, 0), ...store(statusAt + 2, 9)]
        : []),
      0xf4,
      0x40,
      0,
      0x2b,
      0xe2,
      0x30,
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
    ],
    body = [];
  let operandInputAt = null,
    operandWriteAt = null;
  if (p.memoryOperand === "partial") {
    operandInputAt = fun + body.length;
    body.push(0xaf, 0x44, 0x21, 0, 0x29, 0x80);
    operandWriteAt = fun + body.length;
    body.push(0x8f, 0, 9, 0x7e, 0xa9, 0, 0x8f, 1, 9, 0x7e);
  }
  if (p.memoryOperand === "full") {
    body.push(0xc2, 0x20);
    operandInputAt = fun + body.length;
    body.push(0xaf, 0x44, 0x21, 0);
    operandWriteAt = fun + body.length;
    body.push(0x8f, 0, 9, 0x7e, 0xe2, 0x20);
  }
  const inputAt = fun + body.length + (p.independentWord ? 2 : 0);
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
    if (!p.byte) body.push(0xc2, 0x20);
  }
  let indexTransferAt = null,
    independentAAt = null;
  if (p.indexRegister) {
    body.push(0xc2, 0x10);
    indexTransferAt = fun + body.length;
    body.push(p.indexRegister === "x" ? 0xaa : 0xa8);
    independentAAt = fun + body.length;
    body.push(0xaf, 0x46, 0x21, 0);
  }
  const independentFlagsRegister = p.indexRegister === "x" ? "y" : "x",
    independentFlagsAt = fun + body.length;
  body.push(
    ...(p.flagsKnown
      ? [0xa2, 0]
      : [independentFlagsRegister === "y" ? 0xac : 0xae, 0x42, 0x21]),
  );
  const operationAt = fun + body.length;
  if (p.operation === "DEC") body.push(0xce, 0, 9);
  else if (p.operation === "DEX" || p.operation === "DEY")
    body.push(p.operation === "DEX" ? 0xca : 0x88);
  else if (p.memoryOperand)
    body.push(p.operation === "ADC" ? 0x6d : 0xed, 0, 9);
  else
    body.push(
      { ADC: 0x69, SBC: 0xe9, CMP: 0xc9, CPX: 0xe0 }[p.operation],
      p.operand & 255,
      ...(p.byte ? [] : [p.operand >>> 8]),
    );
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
  const decimal = "decimal" in p ? p.decimal : false,
    root = {
      address: rootAddress,
      initial_cpu: { e: false, m: true, x: true, c: p.carry },
      initial_stack_pointer: stackPointer,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: decimal,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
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
      expected_support: expectedByProfile[p.name].support,
      expected_result_bits: expectedByProfile[p.name].result_bits,
      expected_first_branch_support:
        expectedByProfile[p.name].first_branch_support,
      expected_call_support: expectedByProfile[p.name].call_support,
      expected_inputs: expectedByProfile[p.name].inputs,
      rootAddress,
      fun,
      outerCall,
      continuation,
      inputAt,
      pushAt,
      swapAt,
      pullAt,
      replacementAt,
      operandInputAt,
      operandWriteAt,
      indexTransferAt,
      independentAAt,
      independentFlagsRegister,
      independentFlagsAt,
      operationAt,
      operation: p.operation,
      operand: p.operand ?? null,
      operand_kind: p.memoryOperand ?? "immediate",
      operationWidth: p.byte ? 8 : 16,
      inputCarry: p.carry,
      inputDecimal: decimal,
      expected_input_alias: !p.independentWord && !p.replaceLow,
      lhs_register:
        p.indexRegister ?? (p.memoryOperand === "full" ? "memory" : "a"),
      expected_x_width: !p.indexRegister,
      originalQuery,
      queryAddress,
      query_bytes: query,
      firstBranch: queryAddress + queryOffsets.firstBranch,
      secondBranch: queryAddress + queryOffsets.secondBranch,
      indirectCall: queryAddress + queryOffsets.indirectCall,
      query: queryAddress + queryOffsets.query,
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
const decodedAt = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const at = (g, address) => decodedAt(g, address)[0];
const proved = (g) =>
  g.edges.filter(
    (e) =>
      e.kind === "return" &&
      e.frame_index !== null &&
      e.admission === "followed",
  );
const flagBits = [
  ["carry", 1],
  ["zero", 2],
  ["negative", 4],
  ["overflow", 8],
];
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
function aliasPair(facts, register) {
  const canonical = (field) => facts.register_aliases?.[field] ?? field;
  return canonical(register + "_low") === canonical(register + "_high");
}
function expectedInputs(m, state) {
  const matches = m.expected_inputs.filter(
    (x) =>
      (state.context.c === null || x.carry === state.context.c) &&
      (state.facts.decimal_mode === null ||
        x.decimal === state.facts.decimal_mode),
  );
  assert.ok(matches.length, m.profile.name + " actual input context");
  return matches;
}
function checkSupport(facts, context, mask, origin, label) {
  const flags = scalars(mask),
    { carry, ...nzv } = flags;
  assert.equal(effective(facts, context), mask, label + " effective support");
  assert.deepEqual(facts.condition_flags, nzv, label + " exact scalar flags");
  assert.equal(context.c, carry, label + " actual carry");
  assert.deepEqual(
    facts.condition_support,
    mask === product(flags)
      ? undefined
      : { origin_state: origin, allowed_mask: mask },
    label + " canonical support",
  );
}
function verifyResult(g, op, p, m) {
  if (p.operation === "CMP" || p.operation === "CPX") return;
  if (p.operation === "DEC") {
    const writes = op.ram_writes.map((index) => g.ram_writes[index]);
    assert.equal(writes.length, 2, p.name);
    assert.deepEqual(
      writes.map((w) => w.cpu_address),
      [0x901, 0x900],
      p.name,
    );
    for (const write of writes) {
      assert.equal(write.value, null, p.name);
      assert.equal(write.byte_facts, null, p.name);
      assert.equal(write.source.kind, "read-modify-write", p.name);
      assert.deepEqual(write.source.read_indices, [0, 1], p.name);
    }
    return;
  }
  const register = p.indexRegister ?? "a",
    facts = op.facts_after;
  let known_mask = 0,
    value = 0;
  for (const [position, part] of ["low", "high"].entries()) {
    if (p.byte && position === 1) continue;
    const scalar =
        register === "a" ? facts["a_" + part] : facts[register + "_value"],
      field = register + "_" + part;
    const bits =
      scalar === null
        ? (facts.register_byte_facts?.[field] ?? { known_mask: 0, value: 0 })
        : {
            known_mask: 255,
            value:
              register === "a" ? scalar : (scalar >>> (position * 8)) & 255,
          };
    known_mask |= bits.known_mask << (position * 8);
    value |= bits.value << (position * 8);
  }
  assert.deepEqual(
    { known_mask, value },
    m.expected_result_bits,
    p.name + " actual result bits",
  );
}

function verifyInput(g, p, c) {
  const m = c.meta,
    input = at(g, m.inputAt),
    lhs = m.lhs_register === "memory" ? "a" : m.lhs_register;
  assert.deepEqual(
    input.data_reads.map((b) => b.cpu_address),
    p.independentWord ? [0x2140, 0x2141] : [0x2140],
    p.name,
  );
  assert.ok(
    input.data_reads.every((b) => b.value === null),
    p.name,
  );
  if (!p.independentWord) {
    const push = at(g, m.pushAt),
      pull = at(g, m.pullAt),
      swap = at(g, m.swapAt),
      saved = g.stack_bytes.find((b) => b.origin_state === push.index);
    assert.equal(push.context.m, true, p.name);
    assert.equal(pull.context.m, true, p.name);
    assert.equal(saved.role, "data", p.name);
    assert.equal(saved.physical_address, m.beforeInterruptSP, p.name);
    assert.equal(saved.register_source, "a_low", p.name);
    assert.deepEqual(
      saved.register_identity,
      { save_index: saved.index, register_byte: "a_low" },
      p.name,
    );
    assert.equal(
      swap.facts_after.register_continuity.a_high.save_index,
      saved.index,
      p.name,
    );
    assert.equal(aliasPair(pull.facts_after, "a"), true, p.name);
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
    assert.equal(aliasPair(replacement.facts_after, "a"), false, p.name);
  }
  if (p.indexRegister) {
    const transfer = at(g, m.indexTransferAt),
      replacement = at(g, m.independentAAt);
    assert.equal(
      transfer.instruction.mnemonic,
      p.indexRegister === "x" ? "TAX" : "TAY",
      p.name,
    );
    assert.equal(aliasPair(transfer.facts_after, lhs), true, p.name);
    assert.deepEqual(
      replacement.data_reads.map((b) => b.cpu_address),
      [0x2146, 0x2147],
      p.name,
    );
    assert.ok(
      replacement.data_reads.every((b) => b.value === null),
      p.name,
    );
    assert.equal(aliasPair(replacement.facts_after, "a"), false, p.name);
  }
  const operations = decodedAt(g, m.operationAt);
  assert.ok(operations.length, p.name);
  for (const op of operations) {
    assert.equal(op.instruction.mnemonic, p.operation, p.name);
    assert.equal(op.context.m, !!p.byte, p.name);
    assert.equal(op.context.x, m.expected_x_width, p.name);
    assert.equal(aliasPair(op.facts, lhs), m.expected_input_alias, p.name);
    assert.equal(
      op.facts.condition_value?.register ?? null,
      p.flagsKnown ? null : m.independentFlagsRegister,
      p.name,
    );
    assert.equal(op.facts.condition_compare, null, p.name);
    if (p.indexRegister) assert.equal(aliasPair(op.facts, "a"), false, p.name);
    if (p.memoryOperand) {
      assert.deepEqual(
        op.data_reads.map((b) => b.cpu_address),
        [0x900, 0x901],
        p.name,
      );
      for (const [index, read] of op.data_reads.entries()) {
        assert.equal(read.source, "ram", p.name);
        assert.notEqual(read.write_index, null, p.name);
        const write = g.ram_writes[read.write_index];
        assert.equal(write.cpu_address, 0x7e0900 + index, p.name);
        assert.equal(
          write.value,
          p.memoryOperand === "partial" && index === 1 ? 0 : null,
          p.name,
        );
        if (p.memoryOperand === "partial" && index === 0)
          assert.deepEqual(
            {
              known_mask: write.byte_facts.known_mask,
              value: write.byte_facts.value,
            },
            { known_mask: 127, value: 0 },
            p.name,
          );
        else assert.equal(write.byte_facts, null, p.name);
      }
    } else assert.deepEqual(op.data_reads, [], p.name);
    const inputs = expectedInputs(m, op),
      mask = inputs.reduce((mask, x) => mask | x.support, 0);
    checkSupport(
      op.facts_after,
      op.instruction.context_after,
      mask,
      op.index,
      p.name + " producer",
    );
    verifyResult(g, op, p, m);
  }
  for (const input of m.expected_inputs)
    assert.ok(
      operations.some(
        (s) =>
          (s.context.c === null || s.context.c === input.carry) &&
          (s.facts.decimal_mode === null ||
            s.facts.decimal_mode === input.decimal),
      ),
      p.name + " all C/D inputs retained",
    );
}
function verifyRestoration(g, p, c) {
  const m = c.meta,
    operations = decodedAt(g, m.operationAt),
    restores = decodedAt(g, m.rtiAt ?? m.plpAt),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(restores.length, p.name);
  let union = 0;
  for (const restore of restores) {
    const mask = effective(
      restore.facts_after,
      restore.instruction.context_after,
    );
    union |= mask;
    const origin = restore.facts_after.condition_support?.origin_state,
      source =
        origin === undefined
          ? operations.find(
              (s) =>
                effective(s.facts_after, s.instruction.context_after) === mask,
            )
          : operations.find((s) => s.index === origin);
    assert.ok(source, p.name + " original arithmetic owner");
    assert.equal(
      restore.facts_after.decimal_mode,
      source.facts.decimal_mode,
      p.name,
    );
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
      p.name + " saved source support",
    );
    assert.equal(restore.facts_after.condition_value, null, p.name);
    assert.equal(restore.facts_after.condition_compare, null, p.name);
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
    assert.equal(restore.instruction.context_after.e, false, p.name);
    assert.equal(restore.instruction.context_after.m, true, p.name);
    assert.equal(
      restore.instruction.context_after.x,
      m.expected_x_width,
      p.name,
    );
    const edge = p.php
        ? undefined
        : g.edges.find(
            (e) => e.kind === "return" && e.from_state === restore.index,
          ),
      status =
        g.stack_bytes[p.php ? restore.facts.stack_index : edge.stack_reads[0]];
    assert.equal(status.role, p.php ? "status" : "interrupt-status", p.name);
    assert.equal(status.physical_address, m.statusAt, p.name);
    assert.equal(status.status_context.m, true, p.name);
    assert.equal(status.status_context.x, m.expected_x_width, p.name);
    assert.equal(
      status.status_decimal_mode,
      restore.facts_after.decimal_mode,
      p.name,
    );
    assert.equal(status.status_interrupt_disable, false, p.name);
    assert.deepEqual(
      status.status_condition_flags,
      restore.facts_after.condition_flags,
      p.name,
    );
    assert.equal(restore.facts_after.interrupt_disable, false, p.name);
    const read = restore.data_reads[0];
    assert.equal(read.cpu_address, m.statusAt, p.name);
    assert.equal(read.source, "ram", p.name);
    if (p.php)
      assert.equal(g.states[status.origin_state].address, m.phpAt, p.name);
    else {
      assert.equal(
        g.states[status.origin_state].status,
        "interrupt-entry",
        p.name,
      );
      assert.equal(edge.target_address, m.queryAddress, p.name);
      assert.equal(edge.admission, "followed", p.name);
      assert.equal(
        edge.frame_index !== null,
        m.expected_complete_frame,
        p.name,
      );
      if (p.rawReturn)
        assert.deepEqual(edge.stack_reads, [status.index], p.name);
      else {
        const frame = g.call_frames[edge.frame_index];
        assert.equal(frame.kind, "rti", p.name);
        assert.equal(frame.return_address, m.checkpoint, p.name);
        assert.equal(frame.parent_frame, outer.index, p.name);
        assert.deepEqual(
          edge.stack_reads,
          [...frame.stack_indices].reverse(),
          p.name,
        );
      }
    }
  }
  assert.equal(union, m.expected_support, p.name + " all restored C/D support");
}
function verifyCalls(g, p, c) {
  const m = c.meta,
    seconds = decodedAt(g, m.secondBranch);
  assert.ok(seconds.length, p.name);
  let firstUnion = 0;
  for (const second of seconds) {
    const mask = effective(second.facts, second.context);
    firstUnion |= mask;
    const edge = g.edges.find(
        (e) => e.kind === "branch-taken" && e.from_state === second.index,
      ),
      takes = (row) =>
        ({
          [0xf0]: (row & 2) !== 0,
          [0x70]: (row & 8) !== 0,
          [0xb0]: (row & 1) !== 0,
        })[p.branches[1]];
    let possible = false;
    for (let row = 0; row < 16; row++)
      if (mask & (1 << row)) possible ||= takes(row);
    assert.equal(edge.admission, possible ? "followed" : "excluded", p.name);
    if (!possible) assert.equal(edge.to_state, null, p.name);
  }
  assert.equal(
    firstUnion,
    m.expected_first_branch_support,
    p.name + " first-branch support",
  );
  assert.equal(at(g, m.callee) !== undefined, !!p.control, p.name);
  assert.equal(at(g, m.alternate), undefined, p.name);
  assert.equal(at(g, m.continuation) !== undefined, !!p.control, p.name);
  assert.equal(at(g, m.query) !== undefined, !!p.control, p.name);
  assert.equal(at(g, m.indirectCall) !== undefined, !!p.control, p.name);
  const outer = g.call_frames.find(
    (f) => g.states[f.call_state].address === m.outerCall,
  );
  assert.equal(outer.kind, "rtl", p.name);
  assert.equal(outer.return_address, m.continuation, p.name);
  assert.equal(outer.parent_frame, null, p.name);
  assert.equal(
    proved(g).some((e) => e.frame_index === outer.index),
    m.expected_original_outer_credit,
    p.name,
  );
  if (p.control) {
    for (const call of decodedAt(g, m.indirectCall)) {
      assert.equal(call.facts.x_value, 0x20, p.name);
      const child = g.call_frames.find((f) => f.call_state === call.index);
      assert.equal(child.kind, "rts", p.name);
      assert.equal(child.parent_frame, outer.index, p.name);
      assert.equal(child.return_address, m.indirectCall + 3, p.name);
      assert.ok(
        proved(g).some(
          (e) =>
            e.frame_index === child.index &&
            e.target_address === child.return_address,
        ),
        p.name,
      );
    }
    for (const callee of decodedAt(g, m.callee)) {
      const byte = callee.instruction.source_bytes[0];
      assert.equal(callee.instruction.mnemonic, "RTS", p.name);
      assert.equal(byte.source, "ram", p.name);
      assert.equal(byte.value, 0x60, p.name);
      assert.equal(
        g.ram_writes[byte.write_index].cpu_address,
        0x7e0c00,
        p.name,
      );
      assert.equal(g.ram_writes[byte.write_index].value, 0x60, p.name);
    }
    assert.ok(g.indirect_pointers.length, p.name);
    assert.ok(
      g.indirect_pointers.every(
        (pointer) => pointer.target_address === m.callee,
      ),
      p.name,
    );
  }
}
function cutPoints(p, c, g) {
  const m = c.meta,
    points = [];
  const add = (address, decimal) => {
    const state = decodedAt(g, address).find(
      (s) =>
        decimal === undefined ||
        (["RTI", "PLP"].includes(s.instruction.mnemonic)
          ? s.facts_after.decimal_mode
          : s.facts.decimal_mode) === decimal,
    );
    assert.ok(state, p.name + " cut state");
    points.push(state);
  };
  if (
    ["adc-word-nmi-zero", "adc-decimal-zero", "dex-word-nmi-zero"].includes(
      p.name,
    )
  ) {
    add(m.operationAt);
    add(m.rtiAt);
  }
  if (
    p.name === "sbc-word-irq-zero" ||
    p.name === "cpx-word-independent-a-zero" ||
    p.name === "memory-dec-independent-control"
  )
    add(m.operationAt);
  if (p.name === "sbc-decimal-zero") add(m.plpAt);
  if (p.name === "adc-unknown-decimal-overflow-control") {
    add(m.operationAt, true);
    add(m.rtiAt, true);
  }
  return points;
}
/** Literal actual-byte-identity arithmetic and owned-status restoration through both public adapters. */
export async function verifyPackageSnesArithmeticIdentity(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 256, suffix = "") => {
    const path = join(
      workspace,
      `literal-arithmetic-identity-${p.name}${suffix}.smc`,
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
          assert.equal(c.bytes[byte.file_offset], byte.value, p.name);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c, c.meta.budget);
    assert.equal(g.termination, "queue-exhausted", p.name);
    verifyInput(g, p, c);
    verifyRestoration(g, p, c);
    verifyCalls(g, p, c);
    for (const state of cutPoints(p, c, g)) cuts.push({ p, c, state });
  }
  for (const { p, c, state } of cuts)
    for (const after of [false, true]) {
      const budget = state.index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`),
        matches = (s) =>
          s.address === state.address &&
          s.context.e === state.context.e &&
          s.context.m === state.context.m &&
          s.context.x === state.context.x &&
          s.context.c === state.context.c &&
          s.facts.decimal_mode === state.facts.decimal_mode &&
          s.facts.stack_index === state.facts.stack_index &&
          s.facts.frame_index === state.facts.frame_index;
      assert.equal(g.termination, "work-limit", p.name);
      assert.equal(g.coverage.examined_states, budget, p.name);
      assert.equal(
        g.states.some((s) => s.status === "decoded" && matches(s)),
        after,
        p.name,
      );
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && matches(s)),
          p.name,
        );
      assert.equal(at(g, c.meta.callee), undefined, p.name);
      assert.equal(at(g, c.meta.continuation), undefined, p.name);
      const outer = g.call_frames.find(
        (f) => g.states[f.call_state].address === c.meta.outerCall,
      );
      assert.equal(
        proved(g).some((e) => e.frame_index === outer.index),
        false,
        p.name,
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
