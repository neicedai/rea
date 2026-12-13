import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
// Hex fragments preserve every complete before-baseline ROM; metadata remains in original coordinates.
const shared = [
  [
    244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72, 171,
    169, 64, 64,
  ],
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424090, kind: "nmi" }],
  },
  [
    72, 244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72,
    171, 169, 64, 194, 32, 104, 64,
  ],
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424089, kind: "nmi" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424094, kind: "irq" }],
  },
  [
    169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0, 12,
    126, 169, 72, 143, 0, 14, 127, 169, 244, 143, 1, 14, 127, 169, 64, 143, 2,
    14, 127, 169, 0, 143, 3, 14, 127, 169, 43, 143, 4, 14, 127, 169, 226, 143,
    5, 14, 127, 169, 48, 143, 6, 14, 127, 169, 169, 143, 7, 14, 127, 169, 0,
    143, 8, 14, 127, 169, 235, 143, 9, 14, 127, 169, 162, 143, 10, 14, 127, 169,
    85, 143, 11, 14, 127, 169, 160, 143, 12, 14, 127, 169, 102, 143, 13, 14,
    127, 169, 169, 143, 14, 14, 127, 169, 119, 143, 15, 14, 127, 169, 72, 143,
    16, 14, 127, 169, 171, 143, 17, 14, 127, 169, 169, 143, 18, 14, 127, 169,
    64, 143, 19, 14, 127, 169, 194, 143, 20, 14, 127, 169, 32, 143, 21, 14, 127,
    169, 104, 143, 22, 14, 127, 169, 64, 143, 23, 14, 127,
  ],
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424089, kind: "irq" }],
  },
  [
    169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0, 12,
    126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0, 143, 2,
    14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127, 169, 48, 143,
    5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7, 14, 127, 169, 235,
    143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169, 85, 143, 10, 14, 127, 169,
    160, 143, 11, 14, 127, 169, 102, 143, 12, 14, 127, 169, 169, 143, 13, 14,
    127, 169, 119, 143, 14, 14, 127, 169, 72, 143, 15, 14, 127, 169, 171, 143,
    16, 14, 127, 169, 169, 143, 17, 14, 127, 169, 64, 143, 18, 14, 127, 169, 64,
    143, 19, 14, 127,
  ],
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424107, kind: "nmi" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424095, kind: "irq" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424100, kind: "nmi" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424113, kind: "nmi" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424098, kind: "irq" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424082, kind: "irq" }],
  },
  {
    address: 8421376,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 8176,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
  },
];
const profiles = [
  {
    name: "bit-cross-nonzero-cmp-101-nmi",
    sha256: "5fc1609fc2847ccbd6d2b3f79a9228085e55405da2c9b848c145d56abf0756cc",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9f48f000e7fa9408f010e7fa9008f020e7fa92b8f030e7fa9e28f040e7fa9308f050e7fa9a98f060e7fa9008f070e7fa9eb8f080e7fa9a28f090e7fa9558f0a0e7fa9a08f0b0e7fa9668f0c0e7fa9a98f0d0e7fa9778f0e0e7fa9488f0f0e7fa9ab8f100e7fa9a98f110e7fa9408f120e7fa9408f130e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaeb8d00098a2c0009d001dbc90101e230d001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[1],
    meta: {
      name: "bit-cross-nonzero-cmp-101-nmi",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaeb8d00098a2c0009d001dbc90101e230d001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[0],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: "BIT",
      checkpoint: 8424090,
      childCall: 8424095,
      childReturn: 8424098,
      modeWord: 8424064,
      originalMask: 8424070,
      saveInput: 8424073,
      swap: 8424074,
      operandStore: 8424075,
      restoreInput: 8424078,
      bit: 8424079,
      positive: 8424082,
      lowTest: 8424085,
      comparison: 257,
    },
    observation_meta: {
      operation: 8424079,
      branch: 8424082,
      consumer: 8424085,
      checkpoint: 8424090,
      rti: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      childCall: 8424095,
      childReturn: 8424098,
    },
    profile: {
      name: "bit-cross-nonzero-cmp-101-nmi",
      operation: "BIT",
      model: "swap",
      mask: 257,
      width: 16,
      test: "nonzero",
      consumer: "CMP",
      constant: 257,
      kind: "nmi",
      timing: "late",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 16384,
      selected: [257],
      current_inputs: [257],
      outputs: [0],
      input_bits: { known_mask: 65535, value: 257 },
      result_bits: { known_mask: 65535, value: 0 },
      original_write_payload_bits: { known_mask: 65278, value: 0 },
      initial_support: 5,
      final_support: 8,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
  {
    name: "tsb-cross-nonzero-cmp-101-nmi",
    sha256: "21c47a9206507583316900a86caed399b34f8842fb7d84187d6a2f4c51f0a36a",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9f48f000e7fa9408f010e7fa9008f020e7fa92b8f030e7fa9e28f040e7fa9308f050e7fa9a98f060e7fa9008f070e7fa9eb8f080e7fa9a28f090e7fa9558f0a0e7fa9a08f0b0e7fa9668f0c0e7fa9a98f0d0e7fa9778f0e0e7fa9488f0f0e7fa9ab8f100e7fa9a98f110e7fa9408f120e7fa9408f130e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaeb8d00098a0c0009d001dbc90101e230d001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[1],
    meta: {
      name: "tsb-cross-nonzero-cmp-101-nmi",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaeb8d00098a0c0009d001dbc90101e230d001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[0],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: "TSB",
      checkpoint: 8424090,
      childCall: 8424095,
      childReturn: 8424098,
      modeWord: 8424064,
      originalMask: 8424070,
      saveInput: 8424073,
      swap: 8424074,
      operandStore: 8424075,
      restoreInput: 8424078,
      bit: 8424079,
      positive: 8424082,
      lowTest: 8424085,
      comparison: 257,
    },
    observation_meta: {
      operation: 8424079,
      branch: 8424082,
      consumer: 8424085,
      checkpoint: 8424090,
      rti: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      childCall: 8424095,
      childReturn: 8424098,
    },
    profile: {
      name: "tsb-cross-nonzero-cmp-101-nmi",
      operation: "TSB",
      model: "swap",
      mask: 257,
      width: 16,
      test: "nonzero",
      consumer: "CMP",
      constant: 257,
      kind: "nmi",
      timing: "late",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 16384,
      selected: [257],
      current_inputs: [257],
      outputs: [0],
      input_bits: { known_mask: 65535, value: 257 },
      result_bits: { known_mask: 65535, value: 0 },
      original_write_payload_bits: { known_mask: 65278, value: 0 },
      initial_support: 5,
      final_support: 8,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
  {
    name: "trb-cross-nonzero-cmp-101-nmi",
    sha256: "32f0a523a8b8c1f20649ef5b2926003d3d32096ce34fac7bbb6625f27728dbfa",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9f48f000e7fa9408f010e7fa9008f020e7fa92b8f030e7fa9e28f040e7fa9308f050e7fa9a98f060e7fa9008f070e7fa9eb8f080e7fa9a28f090e7fa9558f0a0e7fa9a08f0b0e7fa9668f0c0e7fa9a98f0d0e7fa9778f0e0e7fa9488f0f0e7fa9ab8f100e7fa9a98f110e7fa9408f120e7fa9408f130e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaeb8d00098a1c0009d001dbc90101e230d001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[1],
    meta: {
      name: "trb-cross-nonzero-cmp-101-nmi",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaeb8d00098a1c0009d001dbc90101e230d001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[0],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: "TRB",
      checkpoint: 8424090,
      childCall: 8424095,
      childReturn: 8424098,
      modeWord: 8424064,
      originalMask: 8424070,
      saveInput: 8424073,
      swap: 8424074,
      operandStore: 8424075,
      restoreInput: 8424078,
      bit: 8424079,
      positive: 8424082,
      lowTest: 8424085,
      comparison: 257,
    },
    observation_meta: {
      operation: 8424079,
      branch: 8424082,
      consumer: 8424085,
      checkpoint: 8424090,
      rti: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      childCall: 8424095,
      childReturn: 8424098,
    },
    profile: {
      name: "trb-cross-nonzero-cmp-101-nmi",
      operation: "TRB",
      model: "swap",
      mask: 257,
      width: 16,
      test: "nonzero",
      consumer: "CMP",
      constant: 257,
      kind: "nmi",
      timing: "late",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 16384,
      selected: [257],
      current_inputs: [257],
      outputs: [0],
      input_bits: { known_mask: 65535, value: 257 },
      result_bits: { known_mask: 65535, value: 0 },
      original_write_payload_bits: { known_mask: 65278, value: 0 },
      initial_support: 5,
      final_support: 8,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
  {
    name: "bit-cross-nonzero-cmp-100-nmi",
    sha256: "dd98899598d49ec456b255bad9c9fc578e371d822138bdd6b31b8ef9fb838883",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9f48f000e7fa9408f010e7fa9008f020e7fa92b8f030e7fa9e28f040e7fa9308f050e7fa9a98f060e7fa9008f070e7fa9eb8f080e7fa9a28f090e7fa9558f0a0e7fa9a08f0b0e7fa9668f0c0e7fa9a98f0d0e7fa9778f0e0e7fa9488f0f0e7fa9ab8f100e7fa9a98f110e7fa9408f120e7fa9408f130e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaeb8d00098a2c0009d001dbc90001e230d001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[1],
    meta: {
      name: "bit-cross-nonzero-cmp-100-nmi",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaeb8d00098a2c0009d001dbc90001e230d001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[0],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: "BIT",
      checkpoint: 8424090,
      childCall: 8424095,
      childReturn: 8424098,
      modeWord: 8424064,
      originalMask: 8424070,
      saveInput: 8424073,
      swap: 8424074,
      operandStore: 8424075,
      restoreInput: 8424078,
      bit: 8424079,
      positive: 8424082,
      lowTest: 8424085,
      comparison: 256,
    },
    observation_meta: {
      operation: 8424079,
      branch: 8424082,
      consumer: 8424085,
      checkpoint: 8424090,
      rti: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      childCall: 8424095,
      childReturn: 8424098,
    },
    profile: {
      name: "bit-cross-nonzero-cmp-100-nmi",
      operation: "BIT",
      model: "swap",
      mask: 257,
      width: 16,
      test: "nonzero",
      consumer: "CMP",
      constant: 256,
      kind: "nmi",
      timing: "late",
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 16384,
      selected: [257],
      current_inputs: [257],
      outputs: [1],
      input_bits: { known_mask: 65535, value: 257 },
      result_bits: { known_mask: 65535, value: 1 },
      original_write_payload_bits: { known_mask: 65278, value: 0 },
      initial_support: 5,
      final_support: 2,
      calls: 16384,
      expected_call: true,
      witness: { original: 257, a: 257, b: 257, current: 257, result: 1 },
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
  {
    name: "bit-cross-zero-adc-f-eff-owned-nmi",
    sha256: "60c1c2bf149b019dac8a5ba54bec98bd7a957a19d0245b19fc58c9fc660efe67",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaebe2208d00099c0109c2208a2c0009f001db1869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[3],
    meta: {
      name: "bit-cross-zero-adc-f-eff-owned-nmi",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaebe2208d00099c0109c2208a2c0009f001db1869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swap: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      restoreInput: 8424085,
      operation: 8424086,
      equalityBranch: 8424089,
      arithmetic: 8424093,
      checkpoint: 8424098,
      childCall: 8424103,
      childReturn: 8424106,
    },
    observation_meta: {
      operation: 8424086,
      branch: 8424089,
      consumer: 8424093,
      checkpoint: 8424098,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424103,
      childReturn: 8424106,
    },
    profile: {
      name: "bit-cross-zero-adc-f-eff-owned-nmi",
      operation: "BIT",
      model: "cross",
      mask: 257,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "nmi",
      timing: "owned",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 49152,
      selected: [0, 1, 256],
      current_inputs: [0, 1, 256],
      outputs: [65279, 65280, 65535],
      input_bits: { known_mask: 65278, value: 0 },
      result_bits: { known_mask: 65024, value: 65024 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 16,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "bit-independent-mask-zero-adc-control",
    sha256: "19d1a1e73d1687c6d51a5263f466fb62a77148cc20643a90ef3d775621629901",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aae220af42210029018d00099c0109c2208a2c0009f001db1869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[4],
    meta: {
      name: "bit-independent-mask-zero-adc-control",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aae220af42210029018d00099c0109c2208a2c0009f001db1869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      independentLoad: 8424076,
      boundOperand: 8424080,
      operandLowStore: 8424082,
      operandHighZero: 8424085,
      restoreInput: 8424090,
      operation: 8424091,
      equalityBranch: 8424094,
      arithmetic: 8424098,
      checkpoint: 8424103,
      childCall: 8424108,
      childReturn: 8424111,
    },
    observation_meta: {
      operation: 8424091,
      branch: 8424094,
      consumer: 8424098,
      checkpoint: 8424103,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424108,
      childReturn: 8424111,
    },
    profile: {
      name: "bit-independent-mask-zero-adc-control",
      operation: "BIT",
      model: "independent",
      mask: 257,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "irq",
      timing: "owned",
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 131072,
      admitted: 98304,
      selected: [0, 1, 256, 257],
      current_inputs: [0, 1, 256, 257],
      outputs: [0, 65279, 65280, 65535],
      input_bits: { known_mask: 65278, value: 0 },
      result_bits: { known_mask: 0, value: 0 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 24,
      calls: 16384,
      expected_call: true,
      witness: { original: 257, a: 257, b: 0, current: 257, result: 0 },
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 61,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "tsb-cross-zero-adc-owned-irq",
    sha256: "4d4e09b0fb0fe438f552c18d47633613c6b0423f0d0be284cfd886ddf48e0c6b",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaebe2208d00099c0109c2208a0c0009f001db1869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[6],
    meta: {
      name: "tsb-cross-zero-adc-owned-irq",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaebe2208d00099c0109c2208a0c0009f001db1869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      setup: shared[5],
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424089,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      restoreInput: 8424085,
      operation: 8424086,
      branch: 8424089,
      consumer: 8424093,
      checkpoint: 8424098,
      childCall: 8424103,
      childReturn: 8424106,
    },
    observation_meta: {
      operation: 8424086,
      branch: 8424089,
      consumer: 8424093,
      checkpoint: 8424098,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424103,
      childReturn: 8424106,
    },
    profile: {
      name: "tsb-cross-zero-adc-owned-irq",
      operation: "TSB",
      model: "cross",
      mask: 257,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "irq",
      timing: "owned",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 49152,
      selected: [0, 1, 256],
      current_inputs: [0, 1, 256],
      outputs: [65279, 65280, 65535],
      input_bits: { known_mask: 65278, value: 0 },
      result_bits: { known_mask: 65024, value: 65024 },
      original_write_payload_bits: { known_mask: 65278, value: 0 },
      initial_support: 5,
      final_support: 16,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "trb-cross-zero-historical-php-adc",
    sha256: "3b4b35be04033be85966cde60ef9ec2149efaf884159223cf25ebade0ddbd257",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9f48f000e7fa9408f010e7fa9008f020e7fa92b8f030e7fa9e28f040e7fa9308f050e7fa9a98f060e7fa9008f070e7fa9eb8f080e7fa9a28f090e7fa9558f0a0e7fa9a08f0b0e7fa9668f0c0e7fa9a98f0d0e7fa9778f0e0e7fa9488f0f0e7fa9ab8f100e7fa9a98f110e7fa9408f120e7fa9408f130e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaebe2208d00099c0109c2208a1c000908a9ffff8d00098a28f001db1869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[8],
    meta: {
      name: "trb-cross-zero-historical-php-adc",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaebe2208d00099c0109c2208a1c000908a9ffff8d00098a28f001db1869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[0],
      handlerAt: 8326656,
      setup: shared[7],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424107,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      restoreInput: 8424085,
      operation: 8424086,
      saveP: 8424089,
      replacementLoad: 8424090,
      replacementStore: 8424093,
      restoreA: 8424096,
      restoreP: 8424097,
      branch: 8424098,
      consumer: 8424102,
      checkpoint: 8424107,
      childCall: 8424112,
      childReturn: 8424115,
    },
    observation_meta: {
      operation: 8424086,
      branch: 8424098,
      consumer: 8424102,
      checkpoint: 8424107,
      rti: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      childCall: 8424112,
      childReturn: 8424115,
    },
    profile: {
      name: "trb-cross-zero-historical-php-adc",
      operation: "TRB",
      model: "cross",
      mask: 257,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "nmi",
      timing: "late",
      historical: true,
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 49152,
      selected: [0, 1, 256],
      current_inputs: [0, 1, 256],
      outputs: [65279, 65280, 65535],
      input_bits: { known_mask: 65278, value: 0 },
      result_bits: { known_mask: 65024, value: 65024 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 16,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "bit-cross-swapped-snapshot-control",
    sha256: "cfdede3a1e281dd766d008782df71defa2bd1dfb905394325bffff35d529f166",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290301aaebe2208d00099c0109c2208a2c000908a2aa55eb28f001db1869fffde230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[9],
    meta: {
      name: "bit-cross-swapped-snapshot-control",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290301aaebe2208d00099c0109c2208a2c000908a2aa55eb28f001db1869fffde230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      setup: shared[5],
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424095,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      restoreInput: 8424085,
      operation: 8424086,
      saveP: 8424089,
      retireX: 8424090,
      swapView: 8424093,
      restoreP: 8424094,
      branch: 8424095,
      consumer: 8424099,
      checkpoint: 8424104,
      childCall: 8424109,
      childReturn: 8424112,
    },
    observation_meta: {
      operation: 8424086,
      branch: 8424095,
      consumer: 8424099,
      checkpoint: 8424104,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424109,
      childReturn: 8424112,
    },
    profile: {
      name: "bit-cross-swapped-snapshot-control",
      operation: "BIT",
      model: "cross",
      mask: 259,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65023,
      kind: "irq",
      timing: "owned",
      swap_view: true,
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 49152,
      selected: [0, 1, 2, 3, 256, 258],
      current_inputs: [0, 1, 256, 512, 513, 768],
      outputs: [0, 255, 65023, 65024, 65279, 65535],
      input_bits: { known_mask: 64766, value: 0 },
      result_bits: { known_mask: 0, value: 0 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 26,
      calls: 8192,
      expected_call: true,
      witness: { original: 258, a: 258, b: 1, current: 513, result: 0 },
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "bit-cross-lost-high-replacement-control",
    sha256: "18f5413711e998a35115eb9c4c1190bcfb00aa70c34ec08953fe3072832601b8",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaebe2208d00099c0109c2208a2c000908a2aa55ebe220a901eb28f001db1869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[10],
    meta: {
      name: "bit-cross-lost-high-replacement-control",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaebe2208d00099c0109c2208a2c000908a2aa55ebe220a901eb28f001db1869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      setup: shared[5],
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424100,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      restoreInput: 8424085,
      operation: 8424086,
      saveP: 8424089,
      retireX: 8424090,
      swapView: 8424093,
      replaceHigh: 8424096,
      rejoinView: 8424098,
      restoreP: 8424099,
      branch: 8424100,
      consumer: 8424104,
      checkpoint: 8424109,
      childCall: 8424114,
      childReturn: 8424117,
    },
    observation_meta: {
      operation: 8424086,
      branch: 8424100,
      consumer: 8424104,
      checkpoint: 8424109,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424114,
      childReturn: 8424117,
    },
    profile: {
      name: "bit-cross-lost-high-replacement-control",
      operation: "BIT",
      model: "cross",
      mask: 257,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "nmi",
      timing: "owned",
      lose_high: true,
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 49152,
      selected: [0, 1, 256],
      current_inputs: [256, 257],
      outputs: [0, 65535],
      input_bits: { known_mask: 65534, value: 256 },
      result_bits: { known_mask: 0, value: 0 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 24,
      calls: 16384,
      expected_call: true,
      witness: { original: 1, a: 1, b: 0, current: 257, result: 0 },
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "bit-byte-hidden-high-word-adc-control",
    sha256: "c1f31ba990863fb2d7ad1ccf1baf53520d8303f39b08b9d08aaae7b9ca4f1ace",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9f48f000e7fa9408f010e7fa9008f020e7fa92b8f030e7fa9e28f040e7fa9308f050e7fa9a98f060e7fa9008f070e7fa9eb8f080e7fa9a28f090e7fa9558f0a0e7fa9a08f0b0e7fa9668f0c0e7fa9a98f0d0e7fa9778f0e0e7fa9488f0f0e7fa9ab8f100e7fa9a98f110e7fa9408f120e7fa9408f130e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaebe2208d00099c0109c2208ae2202c000908a2aa55ebe220a901eb28f001dbc2201869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[11],
    meta: {
      name: "bit-byte-hidden-high-word-adc-control",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaebe2208d00099c0109c2208ae2202c000908a2aa55ebe220a901eb28f001dbc2201869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[0],
      handlerAt: 8326656,
      setup: shared[7],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424113,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      restoreInput: 8424085,
      operation: 8424088,
      saveP: 8424091,
      retireX: 8424092,
      swapView: 8424095,
      replaceHigh: 8424098,
      rejoinView: 8424100,
      restoreP: 8424101,
      branch: 8424102,
      consumer: 8424108,
      checkpoint: 8424113,
      childCall: 8424118,
      childReturn: 8424121,
    },
    observation_meta: {
      operation: 8424088,
      branch: 8424102,
      consumer: 8424108,
      checkpoint: 8424113,
      rti: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      childCall: 8424118,
      childReturn: 8424121,
    },
    profile: {
      name: "bit-byte-hidden-high-word-adc-control",
      operation: "BIT",
      model: "cross",
      mask: 257,
      width: 8,
      coordinate_width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "nmi",
      timing: "late",
      lose_high: true,
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 49152,
      selected: [0, 1, 256],
      current_inputs: [256, 257],
      outputs: [0, 65535],
      input_bits: { known_mask: 65534, value: 256 },
      result_bits: { known_mask: 0, value: 0 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 24,
      calls: 16384,
      expected_call: true,
      witness: { original: 1, a: 1, b: 0, current: 257, result: 0 },
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 49,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
  {
    name: "bit-cross-independent-rhs-overwrite-control",
    sha256: "b3b3fdbfe4688b57a6b76bdb08f40fdbe6cfc2672ace557a47ea5b0c0216348c",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100290101aaebe2208d00099c0109af42210029018d0009c2208a2c0009f001db1869fffee230f001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[12],
    meta: {
      name: "bit-cross-independent-rhs-overwrite-control",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100290101aaebe2208d00099c0109af42210029018d0009c2208a2c0009f001db1869fffee230f001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      setup: shared[5],
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424098,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandLowStore: 8424077,
      operandHighZero: 8424080,
      independentLoad: 8424083,
      boundOperand: 8424087,
      replacementStore: 8424089,
      restoreInput: 8424094,
      operation: 8424095,
      branch: 8424098,
      consumer: 8424102,
      checkpoint: 8424107,
      childCall: 8424112,
      childReturn: 8424115,
    },
    observation_meta: {
      operation: 8424095,
      branch: 8424098,
      consumer: 8424102,
      checkpoint: 8424107,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424112,
      childReturn: 8424115,
    },
    profile: {
      name: "bit-cross-independent-rhs-overwrite-control",
      operation: "BIT",
      model: "independent-overwrite",
      mask: 257,
      width: 16,
      test: "zero",
      consumer: "ADC",
      constant: 65279,
      kind: "irq",
      timing: "owned",
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 131072,
      admitted: 98304,
      selected: [0, 1, 256, 257],
      current_inputs: [0, 1, 256, 257],
      outputs: [0, 65279, 65280, 65535],
      input_bits: { known_mask: 65278, value: 0 },
      result_bits: { known_mask: 0, value: 0 },
      original_write_payload_bits: { known_mask: 65534, value: 0 },
      initial_support: 5,
      final_support: 24,
      calls: 16384,
      expected_call: true,
      witness: { original: 257, a: 257, b: 0, current: 257, result: 0 },
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 254,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: 0,
          byte_facts: null,
          mnemonic: "STZ",
        },
      },
    ],
  },
  {
    name: "bit-cross-v-guard-zero-cmp-owned-irq",
    sha256: "2e58f66f2b266dc55068b2e5e4062748815eec79565a4ac3febc33c12f884967",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100294040aaeb8d00098a2c00097001dbf001dbc94000e230d001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[13],
    meta: {
      name: "bit-cross-v-guard-zero-cmp-owned-irq",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100294040aaeb8d00098a2c00097001dbf001dbc94000e230d001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      setup: shared[5],
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424082,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandWordStore: 8424075,
      restoreInput: 8424078,
      operation: 8424079,
      guard: 8424082,
      branch: 8424085,
      consumer: 8424088,
      checkpoint: 8424093,
      childCall: 8424098,
      childReturn: 8424101,
    },
    observation_meta: {
      operation: 8424079,
      branch: 8424085,
      consumer: 8424088,
      checkpoint: 8424093,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424098,
      childReturn: 8424101,
    },
    profile: {
      name: "bit-cross-v-guard-zero-cmp-owned-irq",
      operation: "BIT",
      model: "swap",
      mask: 16448,
      width: 16,
      test: "zero",
      consumer: "CMP",
      constant: 64,
      guard: "overflow",
      kind: "irq",
      timing: "owned",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 16384,
      selected: [64],
      current_inputs: [64],
      outputs: [0],
      input_bits: { known_mask: 65535, value: 64 },
      result_bits: { known_mask: 65535, value: 0 },
      original_write_payload_bits: { known_mask: 49087, value: 0 },
      initial_support: 1284,
      final_support: 2048,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 191,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: {
            known_mask: 191,
            value: 0,
            origin_state: 57,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
  {
    name: "bit-cross-n-guard-zero-cmp-owned-nmi",
    sha256: "683168eb3e844288e9492e1b497be3f3451bfb47ad77019985d4740d1f0f1f75",
    patches: [
      [
        512,
        "a9008f20127ea90c8f21127ea9608f000c7ea9488f000e7fa9f48f010e7fa9408f020e7fa9008f030e7fa92b8f040e7fa9e28f050e7fa9308f060e7fa9a98f070e7fa9008f080e7fa9eb8f090e7fa9a28f0a0e7fa9558f0b0e7fa9a08f0c0e7fa9668f0d0e7fa9a98f0e0e7fa9778f0f0e7fa9488f100e7fa9ab8f110e7fa9a98f120e7fa9408f130e7fa9c28f140e7fa9208f150e7fa9688f160e7fa9408f170e7f22808a80db",
      ],
      [
        3200,
        "c230af402100298080aaeb8d00098a2c00093001dbf001dbc98000e230d001dba220fc00126bdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdb",
      ],
      [12800, "5c000e7f"],
      [33259, "b0"],
      [33263, "b0"],
      [33275, "b0"],
      [33279, "b0"],
    ],
    root: shared[14],
    meta: {
      name: "bit-cross-n-guard-zero-cmp-owned-nmi",
      fun: 8424064,
      body: [
        ...Buffer.from(
          "c230af402100298080aaeb8d00098a2c00093001dbf001dbc98000e230d001dba220fc00126bdb",
          "hex",
        ),
      ],
      handler: shared[2],
      handlerAt: 8326656,
      setup: shared[5],
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424082,
      modeWord: 8424064,
      initialLoad: 8424066,
      boundInput: 8424070,
      saveInput: 8424073,
      swapOperand: 8424074,
      operandWordStore: 8424075,
      restoreInput: 8424078,
      operation: 8424079,
      guard: 8424082,
      branch: 8424085,
      consumer: 8424088,
      checkpoint: 8424093,
      childCall: 8424098,
      childReturn: 8424101,
    },
    observation_meta: {
      operation: 8424079,
      branch: 8424085,
      consumer: 8424088,
      checkpoint: 8424093,
      rti: 8326679,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      childCall: 8424098,
      childReturn: 8424101,
    },
    profile: {
      name: "bit-cross-n-guard-zero-cmp-owned-nmi",
      operation: "BIT",
      model: "swap",
      mask: 32896,
      width: 16,
      test: "zero",
      consumer: "CMP",
      constant: 128,
      guard: "negative",
      kind: "nmi",
      timing: "owned",
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive65536 raw A words; independent RHS uses its complete two-value canonical known-bit domain; integer binary operations, no production import.",
      assignments: 65536,
      admitted: 16384,
      selected: [128],
      current_inputs: [128],
      outputs: [0],
      input_bits: { known_mask: 65535, value: 128 },
      result_bits: { known_mask: 65535, value: 0 },
      original_write_payload_bits: { known_mask: 32639, value: 0 },
      initial_support: 84,
      final_support: 8,
      calls: 0,
      expected_call: false,
      witness: null,
    },
    raw_witness: [
      {
        read: {
          source: "ram",
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2304,
          ram_offset: 2304,
          value: null,
          byte_facts: {
            known_mask: 127,
            value: 0,
            origin_state: 57,
            origin_byte: 1,
          },
          mnemonic: "STA",
        },
      },
      {
        read: {
          source: "ram",
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: null,
        },
        writer: {
          cpu_address: 2305,
          ram_offset: 2305,
          value: null,
          byte_facts: {
            known_mask: 127,
            value: 0,
            origin_state: 57,
            origin_byte: 0,
          },
          mnemonic: "STA",
        },
      },
    ],
  },
];
function program(p) {
  const bytes = snesCartridgeFixture("headered");
  for (const [offset, hex] of p.patches)
    bytes.set(Buffer.from(hex, "hex"), offset);
  return { bytes, root: p.root };
}
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
function state(g, address) {
  const s = at(g, address)[0];
  assert.ok(s, "Actual decoded state " + address.toString(16));
  return s;
}
function bits(facts) {
  let known_mask = 0,
    value = 0;
  for (const [i, key] of ["a_low", "a_high"].entries()) {
    const byte =
      facts[key] === null
        ? (facts.register_byte_facts?.[key] ?? { known_mask: 0, value: 0 })
        : { known_mask: 255, value: facts[key] };
    known_mask |= byte.known_mask << (i * 8);
    value |= byte.value << (i * 8);
  }
  return { known_mask, value };
}
function support(facts, context) {
  let mask = 0;
  for (let row = 0; row < 16; row++) {
    if (!((facts.condition_support?.allowed_mask ?? 65535) & (1 << row)))
      continue;
    if (context.c !== null && context.c !== Boolean(row & 1)) continue;
    if (
      Object.entries({ zero: 2, negative: 4, overflow: 8 }).some(
        ([key, bit]) =>
          facts.condition_flags[key] !== null &&
          facts.condition_flags[key] !== Boolean(row & bit),
      )
    )
      continue;
    mask |= 1 << row;
  }
  return mask;
}
function zeroAdmits(zero, a, row, width) {
  if (!("kind" in zero))
    return (a & (width ? 255 : 65535)) === 0
      ? Boolean(row & 2)
      : !Boolean(row & 2);
  if (zero.kind === "bit-test") {
    const full = width ? 255 : 65535,
      definite = a & zero.value & full,
      possible = a & (zero.value | ~zero.known_mask) & full;
    return row & 2 ? definite === 0 : possible !== 0;
  }
  let contributions = 1;
  for (const [offset, entry] of zero.tables.entries()) {
    const table =
        typeof entry === "number"
          ? entry
          : entry[Number(Boolean(row & (offset === 6 ? 8 : 4)))],
      cell =
        (table >>>
          (2 * (((a >>> offset) & 1) | (((a >>> (offset + 8)) & 1) << 1)))) &
        3;
    let joined = 0;
    for (let left = 0; left < 2; left++)
      for (let right = 0; right < 2; right++)
        if (contributions & (1 << left) && cell & (1 << right))
          joined |= 1 << (left | right);
    contributions = joined;
  }
  return (contributions & (row & 2 ? 1 : 2)) !== 0;
}
function verifyExpression(g, p, op) {
  const relation = op.facts_after.condition_value,
    coordinateWidth = p.profile.coordinate_width ?? p.profile.width,
    coordinateFull = coordinateWidth === 8 ? 255 : 65535;
  assert.ok(relation, p.name + " original expression");
  assert.equal(relation.origin_state, op.index);
  assert.equal(relation.width, coordinateWidth === 8);
  assert.equal(
    relation.operation_width,
    coordinateWidth === p.profile.width ? undefined : p.profile.width,
  );
  assert.equal(relation.register, "a");
  assert.ok(relation.zero);
  assert.deepEqual(relation.value_snapshot, {
    known_mask: coordinateFull & ~p.profile.mask,
    value: 0,
  });
  const operationFull = p.profile.width === 8 ? 255 : 65535,
    mask = p.profile.mask,
    actual = support(op.facts_after, op.instruction.context_after);
  assert.equal(actual, p.expected.initial_support);
  for (let a = 0; a < 65536; a++)
    if ((a & ~mask) === 0) {
      let expected = 0;
      const bs =
        p.profile.width === 8 && coordinateWidth === 8
          ? [0, 1]
          : p.profile.model === "swap"
            ? [((a & 255) << 8) | (a >>> 8)]
            : p.profile.model.startsWith("independent")
              ? [0, 1]
              : [a >>> 8];
      for (const b of bs) {
        const n =
            p.profile.operation === "BIT"
              ? Boolean(b & (p.profile.width === 8 ? 128 : 32768))
              : Boolean(a & 32768),
          v =
            p.profile.operation === "BIT" &&
            Boolean(b & (p.profile.width === 8 ? 64 : 16384));
        expected |=
          1 <<
          (2 * Number((a & b & operationFull) === 0) +
            4 * Number(n) +
            8 * Number(v));
      }
      let admitted = 0;
      for (let row = 0; row < 16; row++)
        if (
          actual & (1 << row) &&
          zeroAdmits(relation.zero, a, row, relation.width)
        )
          admitted |= 1 << row;
      assert.equal(
        admitted,
        expected,
        p.name + " original expression at " + a.toString(16),
      );
    }
}
function verifyReads(g, p, op) {
  assert.equal(op.instruction.mnemonic, p.profile.operation);
  assert.equal(op.instruction.context_before.m, p.profile.width === 8);
  assert.equal(op.data_reads.length, p.profile.width / 8);
  for (const [i, read] of op.data_reads.entries()) {
    const expected = p.raw_witness[i],
      writer = g.ram_writes[read.write_index];
    assert.deepEqual(
      {
        source: read.source,
        cpu_address: read.cpu_address,
        ram_offset: read.ram_offset,
        value: read.value,
        byte_facts: read.byte_facts ?? null,
      },
      expected.read,
    );
    assert.deepEqual(
      {
        cpu_address: writer.cpu_address,
        ram_offset: writer.ram_offset,
        value: writer.value,
        byte_facts: writer.byte_facts ?? null,
        mnemonic: g.states[writer.state_index].instruction.mnemonic,
      },
      expected.writer,
    );
  }
  assert.equal(
    op.ram_writes.length,
    p.profile.operation === "BIT" ? 0 : p.profile.width / 8,
  );
  for (const [i, index] of op.ram_writes.entries()) {
    const write = g.ram_writes[index],
      position = p.profile.width === 16 ? 1 - i : 0,
      mask =
        (p.expected.original_write_payload_bits.known_mask >>> (position * 8)) &
        255,
      value =
        (p.expected.original_write_payload_bits.value >>> (position * 8)) & 255;
    assert.equal(write.ram_offset, 0x900 + position);
    assert.equal(write.source.kind, "read-modify-write");
    assert.deepEqual(
      write.source.read_indices,
      p.profile.width === 16 ? [0, 1] : [0],
    );
    assert.equal(write.value, mask === 255 ? value : null);
    if (mask !== 255)
      assert.deepEqual(
        {
          known_mask: write.byte_facts?.known_mask ?? 0,
          value: write.byte_facts?.value ?? 0,
        },
        { known_mask: mask, value },
      );
  }
}
function verifyConsumer(g, p) {
  const s = state(g, p.observation_meta.consumer);
  assert.equal(s.instruction.mnemonic, p.profile.consumer);
  assert.equal(s.instruction.context_before.m, false);
  assert.equal(
    support(s.facts_after, s.instruction.context_after),
    p.expected.final_support,
  );
  assert.deepEqual(bits(s.facts), p.expected.input_bits);
  if (p.profile.consumer === "ADC")
    assert.deepEqual(bits(s.facts_after), p.expected.result_bits);
  assert.deepEqual(s.data_reads, []);
  const branch = state(g, p.observation_meta.branch),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    );
  assert.ok(taken);
  assert.equal(taken.admission, "followed");
  if (p.meta.guard !== undefined) {
    const guard = state(g, p.meta.guard);
    assert.equal(
      guard.instruction.mnemonic,
      p.profile.guard === "overflow" ? "BVS" : "BMI",
    );
    const edge = g.edges.find(
      (e) => e.from_state === guard.index && e.kind === "branch-taken",
    );
    assert.equal(edge?.admission, "followed");
  }
}
function verifyRetainedExpression(g, p, restored) {
  const original = state(g, p.observation_meta.operation).facts_after
      .condition_value,
    relation = restored.facts_after.condition_value;
  assert.ok(original);
  assert.ok(relation, p.name + " restored original expression");
  assert.equal(relation.origin_state, original.origin_state);
  assert.equal(relation.width, original.width);
  assert.equal(relation.operation_width, original.operation_width);
  assert.deepEqual(relation.zero, original.zero);
  assert.deepEqual(relation.value_snapshot, original.value_snapshot);
  if (
    p.profile.lose_high &&
    (p.profile.coordinate_width ?? p.profile.width) === 16
  ) {
    assert.equal(relation.register, null);
    assert.deepEqual(relation.byte_sources, { low: "a_low", high: null });
    assert.equal(restored.facts_after.a_high, 1);
  } else {
    assert.equal(relation.register, "a");
    assert.equal(relation.byte_swap, p.profile.swap_view ? true : undefined);
    assert.equal(relation.byte_sources, undefined);
  }
}
function verifyPlp(g, p) {
  if (p.meta.restoreP === undefined) return;
  const save = state(g, p.meta.saveP),
    restore = state(g, p.meta.restoreP),
    byte = g.stack_bytes.find(
      (b) => b.origin_state === save.index && b.role === "status",
    ),
    read = restore.data_reads[0];
  assert.ok(byte);
  assert.equal(byte.physical_address, 0x1fed);
  assert.equal(byte.frame_index, null);
  assert.deepEqual(byte.status_context, save.instruction.context_before);
  assert.deepEqual(byte.status_condition_flags, save.facts.condition_flags);
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, byte.physical_address);
  assert.deepEqual(g.ram_writes[read.write_index].source, {
    kind: "stack",
    stack_index: byte.index,
  });
  verifyRetainedExpression(g, p, restore);
  if (p.profile.historical) {
    const replacement = state(g, p.meta.replacementStore);
    assert.deepEqual(
      replacement.ram_writes.map((i) => g.ram_writes[i].value),
      [255, 255],
    );
    assert.equal(
      state(g, p.observation_meta.operation).data_reads[0].value,
      null,
    );
  }
  if (p.profile.lose_high) {
    assert.equal(restore.facts_after.a_high, 1);
    assert.equal(restore.facts_after.x_value, 0x55aa);
  }
}
function verifyOwnedA(g, p) {
  if (p.profile.timing !== "owned") return;
  const save = state(g, 0x7f0e00),
    pull = state(g, p.observation_meta.rti - 1);
  assert.equal(save.instruction.mnemonic, "PHA");
  assert.equal(save.instruction.context_before.m, false);
  assert.equal(pull.instruction.mnemonic, "PLA");
  assert.equal(pull.instruction.context_before.m, false);
  assert.deepEqual(
    pull.data_reads.map((r) => r.write_index),
    [...save.ram_writes].reverse(),
  );
  for (const [i, read] of pull.data_reads.entries()) {
    assert.equal(read.source, "ram");
    const write = g.ram_writes[read.write_index],
      byte = g.stack_bytes[write.source.stack_index];
    assert.equal(write.source.kind, "stack");
    assert.equal(byte.origin_state, save.index);
    assert.equal(byte.role, "data");
    assert.equal(byte.frame_index, null);
    assert.equal(byte.register_source, i ? "a_high" : "a_low");
    assert.ok(byte.register_identity);
    assert.equal(byte.physical_address, read.ram_offset);
  }
}
function verifyInterrupt(g, p) {
  const m = p.observation_meta,
    rti = state(g, m.rti),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    ),
    edge = g.edges.find(
      (e) =>
        e.from_state === rti.index &&
        e.kind === "return" &&
        e.admission === "followed",
    );
  assert.ok(outer);
  assert.ok(edge);
  assert.notEqual(edge.frame_index, null);
  const frame = g.call_frames[edge.frame_index],
    P = g.stack_bytes[edge.stack_reads[0]],
    entry = g.states[P.origin_state],
    read = rti.data_reads[0];
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(frame.return_address, p.root.interrupt_events[0].before_address);
  assert.equal(edge.target_address, frame.return_address);
  assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
  assert.equal(P.role, "interrupt-status");
  assert.equal(P.physical_address, 0x1fea);
  assert.equal(P.frame_index, frame.index);
  assert.equal(P.origin_state, frame.call_state);
  assert.equal(entry.status, "interrupt-entry");
  assert.equal(entry.interrupt_kind, p.profile.kind);
  assert.deepEqual(P.status_context, entry.context);
  assert.deepEqual(P.status_condition_flags, entry.facts.condition_flags);
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, P.physical_address);
  assert.deepEqual(g.ram_writes[read.write_index].source, {
    kind: "stack",
    stack_index: P.index,
  });
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.parent_frame, null);
  assert.equal(outer.return_address, m.continuation);
  if (p.profile.timing === "late") {
    assert.equal(
      support(rti.facts_after, rti.instruction.context_after),
      p.expected.final_support,
    );
    assert.deepEqual(
      [
        rti.facts_after.a_low,
        rti.facts_after.a_high,
        rti.facts_after.x_value,
        rti.facts_after.y_value,
        rti.facts_after.d_value,
        rti.facts_after.dbr_value,
      ],
      [64, 0, 85, 102, 64, 119],
    );
  }
  if (p.profile.timing === "owned") verifyRetainedExpression(g, p, rti);
  verifyOwnedA(g, p);
}
function verifyControl(g, p) {
  const m = p.observation_meta,
    expected = p.profile.expected_call,
    branch = state(g, m.checkpoint),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    ),
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    );
  assert.ok(taken);
  assert.ok(outer);
  assert.equal(taken.admission, expected ? "followed" : "excluded");
  assert.equal(at(g, m.callee).length > 0, expected);
  assert.equal(at(g, m.continuation).length > 0, expected);
  if (!expected) {
    assert.equal(taken.to_state, null);
    assert.equal(at(g, m.childCall).length, 0);
  }
  for (const call of at(g, m.childCall)) {
    const frame = g.call_frames.find((f) => f.call_state === call.index);
    assert.ok(frame);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.parent_frame, outer.index);
    assert.equal(frame.return_address, m.childReturn);
    assert(
      returns.some(
        (e) =>
          e.frame_index === frame.index && e.target_address === m.childReturn,
      ),
    );
  }
  assert.equal(
    returns.some(
      (e) =>
        e.frame_index === outer.index && e.target_address === m.continuation,
    ),
    expected,
  );
  for (const callee of at(g, m.callee)) {
    assert.equal(callee.instruction.mnemonic, "RTS");
    const byte = callee.instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
}
const cutFields = {
  "tsb-cross-nonzero-cmp-101-nmi": "operation",
  "bit-cross-zero-adc-f-eff-owned-nmi": "consumer",
  "trb-cross-zero-historical-php-adc": "restoreP",
  "bit-cross-swapped-snapshot-control": "rti",
  "bit-cross-lost-high-replacement-control": "branch",
  "bit-cross-v-guard-zero-cmp-owned-irq": "guard",
};
export async function verifyPackageSnesBitExpressions(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, budget = 256, suffix = "") => {
    const c = program(p),
      path = join(workspace, `literal-bit-expressions-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const sha = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(sha, p.sha256);
    assert.equal(e.subject.digest.sha256, sha);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    return g;
  };
  for (const p of profiles) {
    const g = await run(p);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    const op = state(g, p.observation_meta.operation);
    verifyReads(g, p, op);
    verifyExpression(g, p, op);
    verifyConsumer(g, p);
    verifyPlp(g, p);
    verifyInterrupt(g, p);
    verifyControl(g, p);
    const field = cutFields[p.name];
    if (field !== undefined)
      cuts.push({
        p,
        full: state(
          g,
          typeof p.meta[field] === "number"
            ? p.meta[field]
            : p.observation_meta[field],
        ),
      });
  }
  for (const { p, full } of cuts)
    for (const after of [false, true]) {
      const budget = full.index + Number(after),
        g = await run(p, budget, `-cut-${cutoff_workflows++}`),
        match = (s) =>
          s.address === full.address &&
          s.context.e === full.context.e &&
          s.context.m === full.context.m &&
          s.context.x === full.context.x &&
          s.context.c === full.context.c &&
          s.facts.frame_index === full.facts.frame_index &&
          s.facts.stack_index === full.facts.stack_index;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(
        g.states.some((s) => s.status === "decoded" && match(s)),
        after,
      );
      if (!after)
        assert(g.states.some((s) => s.status === "pending" && match(s)));
      assert.equal(at(g, p.observation_meta.continuation).length, 0);
      assert.equal(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.target_address === p.observation_meta.continuation,
        ),
        false,
      );
    }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
