import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const handler = [
  0xf4, 0x40, 0, 0x2b, 0xe2, 0x30, 0xa9, 0, 0xeb, 0xa2, 0x55, 0xa0, 0x66, 0xa9,
  0x77, 0x48, 0xab, 0xa9, 0x40, 0x40,
];
// These eleven byte programs, roots and metadata were captured before the producer change.
const profiles = [
  {
    name: "eor-self-word-nmi",
    meta: {
      name: "eor-self-word-nmi",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 77, 0, 9, 226, 48, 208, 1, 219,
        162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      initialStore: 8424070,
      operation: 8424074,
      checkpoint: 8424079,
      childCall: 8424084,
      childReturn: 8424087,
    },
    profile: {
      name: "eor-self-word-nmi",
      operation: "EOR",
      kind: "nmi",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "59c6b6f8c2b684009aba9bb87bf18319161ce8a258ce030e020041137e1b2ac6",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424079, kind: "nmi" }],
    },
  },
  {
    name: "trb-self-word-irq",
    meta: {
      name: "trb-self-word-irq",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 28, 0, 9, 175, 0, 9, 126, 226,
        48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      initialStore: 8424070,
      operation: 8424074,
      resultLoad: 8424077,
      checkpoint: 8424083,
      childCall: 8424088,
      childReturn: 8424091,
    },
    profile: {
      name: "trb-self-word-irq",
      operation: "TRB",
      kind: "irq",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "8b536bc069cee30a26afcdaacae2efe7811ef586878a11518608ef59974ff7e6",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424083, kind: "irq" }],
    },
  },
  {
    name: "eor-independent-overwrite-word-control",
    meta: {
      name: "eor-independent-overwrite-word-control",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 143, 0, 9, 126, 175, 66, 33, 0, 143, 0, 9,
        126, 138, 77, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      initialStore: 8424071,
      replacementLoad: 8424075,
      replacementStore: 8424079,
      operation: 8424084,
      checkpoint: 8424089,
      childCall: 8424094,
      childReturn: 8424097,
    },
    profile: {
      name: "eor-independent-overwrite-word-control",
      operation: "EOR",
      kind: "nmi",
      independent: true,
      expected_call: true,
    },
    expected_after: { ram_call: true, outer: true, original_rti: true },
    sha256: "47a886c9aca8c4394613c06216b0f2df5901c25f567cd850ad279d5d7c2152e5",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424089, kind: "nmi" }],
    },
  },
  {
    name: "and-self-nonzero-byte-nmi",
    meta: {
      name: "and-self-nonzero-byte-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 41, 3, 26, 143, 0, 9, 126, 45, 0, 9, 226, 48, 240, 1,
        219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: 8424075,
      checkpoint: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
    },
    profile: {
      name: "and-self-nonzero-byte-nmi",
      operation: "AND",
      nonzero: true,
      query: "BEQ",
      kind: "nmi",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "479e0373956adb2e35faf0cb79797daff18c6422af0c1a303cae1b1107bb1583",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424080, kind: "nmi" }],
    },
  },
  {
    name: "ora-self-word-compare-nmi",
    meta: {
      name: "ora-self-word-compare-nmi",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 13, 0, 9, 205, 0, 9, 226, 48,
        208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      initialStore: 8424070,
      operation: 8424074,
      comparison: 8424077,
      checkpoint: 8424082,
      childCall: 8424087,
      childReturn: 8424090,
    },
    profile: {
      name: "ora-self-word-compare-nmi",
      operation: "ORA",
      compare: true,
      query: "BNE",
      kind: "nmi",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "6cb5ed3243177c0ad88a2a2ab993c1658ba3e1b552de7c0ff125ace209d1ee1e",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
    },
  },
  {
    name: "bit-self-nonzero-byte-nmi",
    meta: {
      name: "bit-self-nonzero-byte-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 41, 3, 26, 143, 0, 9, 126, 44, 0, 9, 226, 48, 240, 1,
        219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: 8424075,
      checkpoint: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
    },
    profile: {
      name: "bit-self-nonzero-byte-nmi",
      operation: "BIT",
      nonzero: true,
      query: "BEQ",
      kind: "nmi",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "7052eb4e9fac42a093a6d97bc3de14eadda102ebf212b6ce107b74c291204ada",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424080, kind: "nmi" }],
    },
  },
  {
    name: "tsb-self-nonzero-byte-irq",
    meta: {
      name: "tsb-self-nonzero-byte-irq",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 41, 3, 26, 143, 0, 9, 126, 12, 0, 9, 226, 48, 240, 1,
        219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: 8424075,
      checkpoint: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
    },
    profile: {
      name: "tsb-self-nonzero-byte-irq",
      operation: "TSB",
      nonzero: true,
      query: "BEQ",
      kind: "irq",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "e1b9313ee454c6ad31a5e46a1202667a5cfc4d85787f4acb48dccbdd287cf3b3",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424080, kind: "irq" }],
    },
  },
  {
    name: "trb-self-nonzero-byte-flags-nmi",
    meta: {
      name: "trb-self-nonzero-byte-flags-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 41, 3, 26, 143, 0, 9, 126, 28, 0, 9, 226, 48, 240, 1,
        219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: 8424075,
      checkpoint: 8424080,
      childCall: 8424085,
      childReturn: 8424088,
    },
    profile: {
      name: "trb-self-nonzero-byte-flags-nmi",
      operation: "TRB",
      nonzero: true,
      query: "BEQ",
      kind: "nmi",
      expected_call: false,
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "9e1f146e1dbbd968e30745f843da85d0d24d45dfab02ebad089cf3a168250346",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424080, kind: "nmi" }],
    },
  },
  {
    name: "bit-self-zero-then-cmp-byte-nmi",
    meta: {
      name: "bit-self-zero-then-cmp-byte-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 44, 0, 9, 240, 1, 219, 201, 0, 226, 48,
        208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424068,
      operation: 8424072,
      checkpoint: 8424082,
      childCall: 8424087,
      childReturn: 8424090,
      zeroBranch: 8424075,
      comparison: 8424078,
    },
    profile: {
      name: "bit-self-zero-then-cmp-byte-nmi",
      operation: "BIT",
      nonzero: true,
      query: "BNE",
      kind: "nmi",
      expected_call: false,
    },
    expected: {
      assignments: 256,
      zero_branch_inputs: [0],
      comparison_result: 0,
      ram_call: false,
      outer: false,
      original_rti: true,
      reason:
        "A AND same A is zero iff A is zero; subsequent CMP #0 must set Z.",
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "478b9d9a75cf83c1bfeac414ded68063bf8a8900d2d67d6c8efe97eb43af742a",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
    },
  },
  {
    name: "tsb-self-zero-then-cmp-byte-nmi",
    meta: {
      name: "tsb-self-zero-then-cmp-byte-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 12, 0, 9, 240, 1, 219, 201, 0, 226, 48,
        208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424068,
      operation: 8424072,
      checkpoint: 8424082,
      childCall: 8424087,
      childReturn: 8424090,
      zeroBranch: 8424075,
      comparison: 8424078,
    },
    profile: {
      name: "tsb-self-zero-then-cmp-byte-nmi",
      operation: "TSB",
      nonzero: true,
      query: "BNE",
      kind: "nmi",
      expected_call: false,
    },
    expected: {
      assignments: 256,
      zero_branch_inputs: [0],
      comparison_result: 0,
      ram_call: false,
      outer: false,
      original_rti: true,
      reason:
        "A AND same A is zero iff A is zero; subsequent CMP #0 must set Z.",
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "47adc0e1f02b992c1ae56790fea06756442e39567ee0a42cc08307fbbf51aed5",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
    },
  },
  {
    name: "trb-self-zero-then-cmp-byte-nmi",
    meta: {
      name: "trb-self-zero-then-cmp-byte-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 28, 0, 9, 240, 1, 219, 201, 0, 226, 48,
        208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424064,
      nonzeroProducer: 8424070,
      initialStore: 8424068,
      operation: 8424072,
      checkpoint: 8424082,
      childCall: 8424087,
      childReturn: 8424090,
      zeroBranch: 8424075,
      comparison: 8424078,
    },
    profile: {
      name: "trb-self-zero-then-cmp-byte-nmi",
      operation: "TRB",
      nonzero: true,
      query: "BNE",
      kind: "nmi",
      expected_call: false,
    },
    expected: {
      assignments: 256,
      zero_branch_inputs: [0],
      comparison_result: 0,
      ram_call: false,
      outer: false,
      original_rti: true,
      reason:
        "A AND same A is zero iff A is zero; subsequent CMP #0 must set Z.",
    },
    expected_after: { ram_call: false, outer: false, original_rti: true },
    sha256: "9dbdd87064eb0d7efce3c3d99f71676dc22b15c811f1dba7a959ba21caa468f1",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
    },
  },
];
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, vs) => vs.flatMap((v, i) => store(a + i, v));

const operandCopySetup = [
  ...copy(0x7e1220, [0, 12]),
  ...copy(0x7e0c00, [0x60]),
  ...copy(0x7f0e00, handler),
];
// Seven complete inputs were frozen before RHS-copy support was added.
const operandCopyProfiles = [
  {
    name: "and-byte-rhs-eor-nmi",
    meta: {
      name: "and-byte-rhs-eor-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 169, 255, 45, 0, 9, 77, 0, 9, 226, 48,
        208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 2304,
      producer: 8424077,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424082,
      initialLoad: 8424064,
      initialStore: 8424068,
      identityLoad: 8424072,
      operation: 8424074,
      consumer: 8424077,
      checkpoint: 8424082,
      selectedIndex: 8424085,
      childCall: 8424087,
      childReturn: 8424090,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "and-byte-rhs-eor-nmi",
      operation: "AND",
      count: 8,
      identity: 255,
      kind: "nmi",
      expected_call: false,
    },
    expected: {
      tuples: 256,
      count: 8,
      result_count: 1,
      result_bits: { known_mask: 255, value: 0 },
      support: 4,
      query: ["BNE"],
      calls: 0,
      expected_call: false,
      witness: null,
      operand_copy_bytes: ["a_low"],
      exact_actual_read: null,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      original_rti: true,
      child_return: false,
      outer_return: false,
    },
    sha256: "821767637f8e88fe32d4964be995d6ed71e46dd9ecd49fe20508fb4e06c8f7ac",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
    },
  },
  {
    name: "ora-word-rhs-eor-irq",
    meta: {
      name: "ora-word-rhs-eor-irq",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 169, 0, 0, 13, 0, 9, 77, 0, 9,
        226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 2304,
      producer: 8424080,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424085,
      initialLoad: 8424066,
      initialStore: 8424070,
      identityLoad: 8424074,
      operation: 8424077,
      consumer: 8424080,
      checkpoint: 8424085,
      selectedIndex: 8424088,
      childCall: 8424090,
      childReturn: 8424093,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "ora-word-rhs-eor-irq",
      operation: "ORA",
      count: 16,
      identity: 0,
      kind: "irq",
      expected_call: false,
    },
    expected: {
      tuples: 65536,
      count: 16,
      result_count: 1,
      result_bits: { known_mask: 65535, value: 0 },
      support: 4,
      query: ["BNE"],
      calls: 0,
      expected_call: false,
      witness: null,
      operand_copy_bytes: ["a_low", "a_high"],
      exact_actual_read: null,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      original_rti: true,
      child_return: false,
      outer_return: false,
    },
    sha256: "59771269f686fdea61541dc61f7902a78c894c289a9da58c2990b1b81f304f32",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424085, kind: "irq" }],
    },
  },
  {
    name: "eor-byte-rhs-eor-nmi",
    meta: {
      name: "eor-byte-rhs-eor-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 169, 0, 77, 0, 9, 77, 0, 9, 226, 48,
        208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 2304,
      producer: 8424077,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424082,
      initialLoad: 8424064,
      initialStore: 8424068,
      identityLoad: 8424072,
      operation: 8424074,
      consumer: 8424077,
      checkpoint: 8424082,
      selectedIndex: 8424085,
      childCall: 8424087,
      childReturn: 8424090,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "eor-byte-rhs-eor-nmi",
      operation: "EOR",
      count: 8,
      identity: 0,
      kind: "nmi",
      expected_call: false,
    },
    expected: {
      tuples: 256,
      count: 8,
      result_count: 1,
      result_bits: { known_mask: 255, value: 0 },
      support: 4,
      query: ["BNE"],
      calls: 0,
      expected_call: false,
      witness: null,
      operand_copy_bytes: ["a_low"],
      exact_actual_read: null,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      original_rti: true,
      child_return: false,
      outer_return: false,
    },
    sha256: "fe2835c8bf11ff732b7dae713775a9cb28f42d3e2b119ba1e753738593373aeb",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424082, kind: "nmi" }],
    },
  },
  {
    name: "ora-byte-independent-overwrite-control",
    meta: {
      name: "ora-byte-independent-overwrite-control",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 169, 0, 13, 0, 9, 170, 175, 65, 33, 0,
        143, 0, 9, 126, 138, 77, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0,
        18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 2304,
      producer: 8424087,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424092,
      initialLoad: 8424064,
      initialStore: 8424068,
      identityLoad: 8424072,
      operation: 8424074,
      retainedCopy: 8424077,
      replacementLoad: 8424078,
      replacementStore: 8424082,
      restoredCopy: 8424086,
      consumer: 8424087,
      checkpoint: 8424092,
      selectedIndex: 8424095,
      childCall: 8424097,
      childReturn: 8424100,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "ora-byte-independent-overwrite-control",
      operation: "ORA",
      count: 8,
      identity: 0,
      kind: "irq",
      independent: true,
      expected_call: true,
    },
    expected: {
      tuples: 65536,
      count: 8,
      result_count: 256,
      result_bits: { known_mask: 0, value: 0 },
      support: 21,
      query: ["BNE"],
      calls: 65280,
      expected_call: true,
      witness: {
        original: 0,
        replacement: 1,
        copied: 0,
        result: 1,
        carry: false,
        negative: false,
        zero: false,
        overflow: false,
      },
      operand_copy_bytes: ["a_low"],
      exact_actual_read: null,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      original_rti: true,
      child_return: true,
      outer_return: true,
    },
    sha256: "7a6b3a1c24a90648833a44f98eaf8f8908cb9830e9550970c703e00c9022dad7",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424092, kind: "irq" }],
    },
  },
  {
    name: "and-word-partial-copy-control",
    meta: {
      name: "and-word-partial-copy-control",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 169, 255, 0, 45, 0, 9, 77, 0,
        9, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 2304,
      producer: 8424080,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424085,
      initialLoad: 8424066,
      initialStore: 8424070,
      identityLoad: 8424074,
      operation: 8424077,
      consumer: 8424080,
      checkpoint: 8424085,
      selectedIndex: 8424088,
      childCall: 8424090,
      childReturn: 8424093,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "and-word-partial-copy-control",
      operation: "AND",
      count: 16,
      identity: 255,
      kind: "nmi",
      expected_call: true,
    },
    expected: {
      tuples: 65536,
      count: 16,
      result_count: 256,
      result_bits: { known_mask: 255, value: 0 },
      support: 21,
      query: ["BNE"],
      calls: 65280,
      expected_call: true,
      witness: {
        original: 256,
        replacement: 256,
        copied: 0,
        result: 256,
        carry: false,
        negative: false,
        zero: false,
        overflow: false,
      },
      operand_copy_bytes: ["a_low"],
      exact_actual_read: null,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      original_rti: true,
      child_return: true,
      outer_return: true,
    },
    sha256: "0f722b9311e471a4c28acd3d36a3f606ca4892683f4e79bda283bfac4efc4fad",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424085, kind: "nmi" }],
    },
  },
  {
    name: "ora-wram-port-actual-read-nmi",
    meta: {
      name: "ora-wram-port-actual-read-nmi",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 169, 0, 143, 129, 33, 0, 169, 9, 143,
        130, 33, 0, 169, 0, 143, 131, 33, 0, 169, 0, 13, 128, 33, 77, 0, 9, 226,
        48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 8576,
      producer: 8424095,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424100,
      initialLoad: 8424064,
      initialStore: 8424068,
      portAddressLow: 8424072,
      portAddressMid: 8424078,
      portAddressHigh: 8424084,
      identityLoad: 8424090,
      operation: 8424092,
      consumer: 8424095,
      checkpoint: 8424100,
      selectedIndex: 8424103,
      childCall: 8424105,
      childReturn: 8424108,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "ora-wram-port-actual-read-nmi",
      operation: "ORA",
      count: 8,
      identity: 0,
      kind: "nmi",
      port: true,
      expected_call: false,
    },
    expected: {
      tuples: 256,
      count: 8,
      result_count: 1,
      result_bits: { known_mask: 255, value: 0 },
      support: 4,
      query: ["BNE"],
      calls: 0,
      expected_call: false,
      witness: null,
      operand_copy_bytes: ["a_low"],
      exact_actual_read: {
        cpu_address: 8576,
        ram_offset: 2304,
        post_read_cursor: 2305,
      },
    },
    expected_after: {
      ram_call: false,
      outer: false,
      original_rti: true,
      child_return: false,
      outer_return: false,
    },
    sha256: "85f21201ec7978f39928882e1837f6e40a6c9197b610da18432f54edbc1c1ccb",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424100, kind: "nmi" }],
    },
  },
  {
    name: "ora-rhs-reconnects-carry-negative-irq",
    meta: {
      name: "ora-rhs-reconnects-carry-negative-irq",
      fun: 8424064,
      body: [
        175, 64, 33, 0, 24, 105, 128, 143, 0, 9, 126, 170, 8, 169, 0, 40, 13, 0,
        9, 226, 48, 176, 1, 219, 48, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      ramOffset: 2304,
      operandAddress: 2304,
      producer: 8424080,
      statusAddress: 8170,
      originalOuterReturnAddress: 8421518,
      originalInterruptReturnAddress: 8424085,
      initialLoad: 8424064,
      originalArithmetic: 8424069,
      initialStore: 8424071,
      retainedCopy: 8424075,
      saveP: 8424076,
      identityLoad: 8424077,
      restoreP: 8424079,
      operation: 8424080,
      checkpoint: 8424085,
      secondBranch: 8424088,
      selectedIndex: 8424091,
      childCall: 8424093,
      childReturn: 8424096,
      handler: handler,
      setup: operandCopySetup,
    },
    profile: {
      name: "ora-rhs-reconnects-carry-negative-irq",
      operation: "ORA",
      count: 8,
      identity: 0,
      kind: "irq",
      late: true,
      expected_call: false,
    },
    expected: {
      tuples: 256,
      count: 8,
      result_count: 256,
      result_bits: { known_mask: 0, value: 0 },
      support: 2576,
      query: ["BCS", "BMI"],
      calls: 0,
      expected_call: false,
      witness: null,
      operand_copy_bytes: ["a_low"],
      exact_actual_read: null,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      original_rti: true,
      child_return: false,
      outer_return: false,
    },
    sha256: "e8a5530cb73e1da65e1d0b260e08bc376cdd5fa034004a82a1832a2be7b91815",
    root: {
      address: 8421376,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 8176,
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
      interrupt_events: [{ before_address: 8424085, kind: "irq" }],
    },
  },
];
function program(p) {
  const bytes = snesCartridgeFixture("headered"),
    setup = [
      ...copy(0x7e1220, [0, 12]),
      ...copy(0x7e0c00, [0x60]),
      ...copy(0x7f0e00, handler),
    ];
  bytes.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  if (p.meta.zeroBranch !== undefined)
    bytes.fill(0xdb, 512 + 0xa80, 512 + 0xac0);
  bytes.set(p.meta.body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (v & 0x7fff));
  return {
    bytes,
    root: p.root,
    meta: { ...p.meta, handler },
    profile: p.profile,
    expected_after: p.expected_after,
  };
}
const at = (g, a) =>
  g.states.filter((s) => s.status === "decoded" && s.address === a);
const golden = {
  "eor-self-word-nmi": {
    op_support: 4,
    result: { known_mask: 65535, value: 0 },
    restored: 4,
  },
  "trb-self-word-irq": {
    op_support: 0x15,
    write: { known_mask: 65535, value: 0 },
    loaded: { known_mask: 65535, value: 0 },
    restored: 4,
  },
  "eor-independent-overwrite-word-control": {
    op_support: 0x15,
    result: { known_mask: 0, value: 0 },
    restored: 0x15,
  },
  "and-self-nonzero-byte-nmi": {
    op_support: 1,
    result: { known_mask: 248, value: 0 },
    restored: 1,
    copy: true,
  },
  "ora-self-word-compare-nmi": {
    op_support: 0x15,
    result: { known_mask: 0, value: 0 },
    restored: 8,
    copy: true,
  },
  "bit-self-nonzero-byte-nmi": { op_support: 1, restored: 1 },
  "tsb-self-nonzero-byte-irq": {
    op_support: 1,
    write: { known_mask: 248, value: 0 },
    restored: 1,
    copy: true,
  },
  "trb-self-nonzero-byte-flags-nmi": {
    op_support: 1,
    write: { known_mask: 255, value: 0 },
    restored: 1,
  },
  "bit-self-zero-then-cmp-byte-nmi": { op_support: 0x1115, restored: 8 },
  "tsb-self-zero-then-cmp-byte-nmi": {
    op_support: 0x15,
    write: { known_mask: 0, value: 0 },
    restored: 8,
    copy: true,
  },
  "trb-self-zero-then-cmp-byte-nmi": {
    op_support: 0x15,
    write: { known_mask: 255, value: 0 },
    restored: 8,
  },
};

Object.assign(golden, {
  "and-byte-rhs-eor-nmi": { restored: 4 },
  "ora-word-rhs-eor-irq": { restored: 4 },
  "eor-byte-rhs-eor-nmi": { restored: 4 },
  "ora-byte-independent-overwrite-control": { restored: 21 },
  "and-word-partial-copy-control": { restored: 21 },
  "ora-wram-port-actual-read-nmi": { restored: 4 },
  "ora-rhs-reconnects-carry-negative-irq": { restored: 2576 },
});
function bits(facts, word) {
  let known_mask = 0,
    value = 0;
  for (let i = 0; i < (word ? 2 : 1); i++) {
    const key = i ? "a_high" : "a_low",
      scalar = facts[key],
      b =
        scalar === null
          ? (facts.register_byte_facts?.[key] ?? { known_mask: 0, value: 0 })
          : { known_mask: 255, value: scalar };
    known_mask |= b.known_mask << (8 * i);
    value |= b.value << (8 * i);
  }
  return { known_mask, value };
}
function support(facts, context) {
  let mask = 0;
  for (let r = 0; r < 16; r++) {
    if (!((facts.condition_support?.allowed_mask ?? 65535) & (1 << r)))
      continue;
    if (context.c !== null && context.c !== Boolean(r & 1)) continue;
    if (
      Object.entries({ zero: 2, negative: 4, overflow: 8 }).some(
        ([key, bit]) =>
          facts.condition_flags[key] !== null &&
          facts.condition_flags[key] !== Boolean(r & bit),
      )
    )
      continue;
    mask |= 1 << r;
  }
  return mask;
}
function verifyData(g, p) {
  const q = golden[p.name],
    op = at(g, p.meta.operation)[0],
    initial = at(g, p.meta.initialStore)[0],
    word = !p.profile.nonzero;
  assert.ok(op, p.name + " actual producer");
  assert.ok(initial);
  assert.equal(op.instruction.mnemonic, p.profile.operation);
  const selected = p.profile.independent
    ? at(g, p.meta.replacementStore)[0]
    : initial;
  assert.ok(selected);
  assert.equal(op.data_reads.length, word ? 2 : 1);
  for (const [i, r] of op.data_reads.entries()) {
    assert.equal(r.source, "ram");
    assert.equal(r.cpu_address, 0x900 + i);
    assert.equal(r.ram_offset, 0x900 + i);
    assert.equal(r.value, null);
    assert.equal(r.write_index, selected.ram_writes[i]);
    const old = g.ram_writes[r.write_index];
    assert.equal(old.value, null);
    assert.equal(old.source.kind, "register");
    assert.equal(old.source.register, "a");
    assert.equal(old.source.part, i ? "high" : "low");
    if (p.profile.nonzero && p.meta.zeroBranch === undefined) {
      assert.equal(old.byte_facts.known_mask, 248);
      assert.equal(old.byte_facts.value, 0);
    }
  }
  if (p.profile.independent) {
    assert.notEqual(selected.index, initial.index);
    assert.notEqual(op.facts.register_ram_aliases?.a_low, 0x900);
    assert.notEqual(op.facts.register_ram_aliases?.a_high, 0x901);
  } else {
    assert.equal(op.facts.register_ram_aliases.a_low, 0x900);
    if (word) assert.equal(op.facts.register_ram_aliases.a_high, 0x901);
  }
  if (p.profile.nonzero && p.meta.zeroBranch === undefined) {
    assert.deepEqual(bits(op.facts, false), { known_mask: 248, value: 0 });
    assert.equal(op.facts.condition_flags.zero, false);
    assert.equal(
      op.facts.condition_value.origin_state,
      at(g, p.meta.nonzeroProducer)[0].index,
    );
  }
  assert.equal(
    support(op.facts_after, op.instruction.context_after),
    q.op_support,
    p.name + " complete logical flags",
  );
  if (q.result)
    assert.deepEqual(
      bits(op.facts_after, word),
      q.result,
      p.name + " complete result bits",
    );
  if (q.write) {
    assert.equal(op.ram_writes.length, word ? 2 : 1);
    for (const [i, index] of op.ram_writes.entries()) {
      const w = g.ram_writes[index],
        pos = word ? 1 - i : 0,
        mask = (q.write.known_mask >>> (8 * pos)) & 255,
        value = (q.write.value >>> (8 * pos)) & 255;
      assert.equal(w.cpu_address, 0x900 + pos);
      assert.equal(w.ram_offset, 0x900 + pos);
      assert.equal(w.source.kind, "read-modify-write");
      assert.deepEqual(w.source.read_indices, word ? [0, 1] : [0]);
      assert.equal(w.value, mask === 255 ? value : null);
      if (mask === 0) assert.equal(w.byte_facts, null);
      else if (mask !== 255) {
        assert.equal(w.byte_facts.known_mask, mask);
        assert.equal(w.byte_facts.value, value);
      }
    }
  }
  if (q.loaded) {
    const load = at(g, p.meta.resultLoad)[0];
    assert.ok(load);
    assert.deepEqual(bits(load.facts_after, true), q.loaded);
    assert.equal(load.facts_after.condition_flags.zero, true);
    assert.deepEqual(
      load.data_reads.map((r) => r.write_index),
      [...op.ram_writes].reverse(),
    );
  }
  if (q.copy) {
    assert.equal(op.facts_after.register_ram_aliases.a_low, 0x900);
    if (word) assert.equal(op.facts_after.register_ram_aliases.a_high, 0x901);
  }
  if (p.profile.compare) {
    const cmp = at(g, p.meta.comparison)[0];
    assert.ok(cmp);
    assert.equal(cmp.instruction.mnemonic, "CMP");
    assert.deepEqual(
      cmp.data_reads.map((r) => r.write_index),
      initial.ram_writes,
    );
    assert.equal(support(cmp.facts_after, cmp.instruction.context_after), 8);
  }
}
// Self BIT/TSB/TRB tests original A, independently of any RMW payload.
// Memory BIT also owns N/V from the same original operand, not a later P.
function assertSelfZero(zero, memoryFlags) {
  assert.ok(zero);
  for (let a = 0; a < 256; a++)
    for (let flags = 0; flags < 4; flags++) {
      let admitted = 1;
      if ("kind" in zero && zero.kind === "bit-joint") {
        for (const [bit, entry] of zero.tables.entries()) {
          const table =
              typeof entry === "number"
                ? entry
                : entry[(flags >>> (bit === 6 ? 1 : 0)) & 1],
            cell = (table >>> (2 * ((a >>> bit) & 1))) & 3;
          let next = 0;
          for (let left = 0; left < 2; left++)
            for (let right = 0; right < 2; right++)
              if (admitted & (1 << left) && cell & (1 << right))
                next |= 1 << (left | right);
          admitted = next;
        }
      } else {
        const definite = "kind" in zero ? zero.value : 255,
          possible =
            "kind" in zero ? (zero.value | ~zero.known_mask) & 255 : 255;
        admitted = (a & definite) !== 0 ? 2 : (a & possible) !== 0 ? 3 : 1;
      }
      const matches =
        !memoryFlags ||
        ((flags & 1) === Number(Boolean(a & 128)) &&
          flags >>> 1 === Number(Boolean(a & 64)));
      assert.equal(
        admitted,
        matches ? (a === 0 ? 1 : 2) : 0,
        "Actual self operand zero/N/V at " + a + "/" + flags,
      );
    }
}

function verifyPredicate(g, p) {
  if (p.meta.zeroBranch === undefined) return;
  const op = at(g, p.meta.operation)[0],
    branch = at(g, p.meta.zeroBranch)[0],
    cmp = at(g, p.meta.comparison)[0];
  assert.ok(op);
  assert.ok(branch);
  assert.ok(cmp);
  assert.deepEqual(bits(op.facts, false), { known_mask: 0, value: 0 });
  const relation = op.facts_after.condition_value;
  assert.ok(relation);
  assert.equal(relation.origin_state, op.index);
  assert.equal(relation.register, "a");
  assert.equal(relation.width, true);
  assertSelfZero(relation.zero, p.profile.operation === "BIT");
  // The original expression describes A AND the same A; the actual RAM read stays unknown.
  assert.equal(op.data_reads[0].value, null);
  assert.equal(branch.instruction.mnemonic, "BEQ");
  const taken = g.edges.find(
    (e) => e.from_state === branch.index && e.kind === "branch-taken",
  );
  assert.ok(taken);
  assert.equal(taken.admission, "followed");
  assert.equal(taken.target_address, p.meta.comparison);
  assert.equal(taken.to_state, cmp.index);
  assert.deepEqual(bits(cmp.facts, false), { known_mask: 255, value: 0 });
  assert.equal(cmp.facts.condition_flags.zero, true);
  assert.equal(cmp.instruction.mnemonic, "CMP");
  assert.equal(cmp.instruction.addressing_mode, "immediate-m");
  assert.deepEqual(
    cmp.instruction.source_bytes.map((b) => b.value),
    [0xc9, 0],
  );
  assert.deepEqual(cmp.data_reads, []);
  assert.deepEqual(bits(cmp.facts_after, false), { known_mask: 255, value: 0 });
  assert.equal(support(cmp.facts_after, cmp.instruction.context_after), 8);
}
function verifyInterrupt(g, p) {
  const rti = at(g, p.meta.rti)[0],
    q = golden[p.name],
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === p.meta.outerCall,
    ),
    edge = g.edges.find(
      (e) =>
        e.from_state === rti?.index &&
        e.kind === "return" &&
        e.admission === "followed",
    );
  assert.ok(rti);
  assert.ok(outer);
  assert.ok(edge);
  assert.notEqual(edge.frame_index, null);
  const frame = g.call_frames[edge.frame_index],
    P = g.stack_bytes[edge.stack_reads[0]],
    saved = g.states[P.origin_state];
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(saved.status, "interrupt-entry");
  assert.equal(saved.interrupt_kind, p.profile.kind);
  assert.equal(saved.interrupt_frame, frame.index);
  assert.equal(edge.target_address, p.meta.checkpoint);
  assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
  assert.equal(P.role, "interrupt-status");
  assert.equal(P.physical_address, 0x1fea);
  assert.equal(P.frame_index, frame.index);
  assert.deepEqual(P.status_context, saved.context);
  assert.deepEqual(P.status_condition_flags, saved.facts.condition_flags);
  const read = rti.data_reads[0];
  assert.equal(read.source, "ram");
  assert.equal(read.cpu_address, P.physical_address);
  assert.equal(g.ram_writes[read.write_index].source.stack_index, P.index);
  assert.equal(support(saved.facts, saved.context), q.restored);
  assert.equal(
    support(rti.facts_after, rti.instruction.context_after),
    q.restored,
  );
  assert.equal(rti.facts_after.condition_value, null);
  assert.equal(rti.facts_after.condition_compare, null);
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
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.parent_frame, null);
  assert.equal(outer.return_address, p.meta.continuation);
}
function verifyControl(g, p) {
  const expected = p.expected_after.ram_call,
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === p.meta.outerCall,
    );
  assert.equal(at(g, p.meta.callee).length > 0, expected);
  assert.equal(at(g, p.meta.continuation).length > 0, expected);
  const branch = at(g, p.meta.checkpoint)[0],
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    );
  assert.ok(taken);
  assert.equal(taken.admission, expected ? "followed" : "excluded");
  if (!expected) {
    assert.equal(taken.to_state, null);
    assert.equal(at(g, p.meta.childCall).length, 0);
  }
  for (const call of at(g, p.meta.childCall)) {
    const frame = g.call_frames.find((f) => f.call_state === call.index);
    assert.ok(frame);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.parent_frame, outer.index);
    assert.equal(frame.return_address, p.meta.childReturn);
    assert.ok(
      returns.some(
        (e) =>
          e.frame_index === frame.index &&
          e.target_address === p.meta.childReturn,
      ),
    );
  }
  assert.equal(
    returns.some(
      (e) =>
        e.frame_index === outer.index &&
        e.target_address === p.meta.continuation,
    ),
    expected,
  );
  for (const callee of at(g, p.meta.callee)) {
    assert.equal(callee.instruction.mnemonic, "RTS");
    const b = callee.instruction.source_bytes[0];
    assert.equal(b.source, "ram");
    assert.equal(b.value, 0x60);
    assert.equal(g.ram_writes[b.write_index].cpu_address, 0x7e0c00);
  }
}

function verifyOperandCopy(g, p) {
  const word = p.profile.count === 16,
    op = at(g, p.meta.operation)[0],
    initial = at(g, p.meta.initialStore)[0];
  assert.ok(op);
  assert.ok(initial);
  assert.equal(op.instruction.mnemonic, p.profile.operation);
  assert.deepEqual(
    op.instruction.source_bytes.map((b) => b.value),
    p.meta.body.slice(
      p.meta.operation - p.meta.fun,
      p.meta.operation - p.meta.fun + 3,
    ),
  );
  assert.equal(op.data_reads.length, word ? 2 : 1);
  for (const [i, read] of op.data_reads.entries()) {
    assert.equal(read.source, p.profile.port ? "wram-port" : "ram");
    assert.equal(read.cpu_address, p.meta.operandAddress + i);
    assert.equal(read.ram_offset, 0x900 + i);
    assert.equal(read.value, null);
    assert.equal(read.write_index, initial.ram_writes[i]);
    const writer = g.ram_writes[read.write_index];
    assert.equal(writer.value, null);
    assert.equal(writer.byte_facts, null);
    assert.deepEqual(writer.source, {
      kind: "register",
      register: "a",
      part: i ? "high" : "low",
    });
  }
  assert.deepEqual(bits(op.facts, word), {
    known_mask: word ? 65535 : 255,
    value: p.profile.identity,
  });
  const partial = word && p.profile.identity === 255;
  assert.deepEqual(bits(op.facts_after, word), {
    known_mask: partial ? 65280 : 0,
    value: 0,
  });
  assert.equal(op.facts_after.register_ram_aliases.a_low, 0x900);
  if (word && !partial)
    assert.equal(op.facts_after.register_ram_aliases.a_high, 0x901);
  if (partial)
    assert.notEqual(op.facts_after.register_ram_aliases.a_high, 0x901);
  assert.equal(
    support(op.facts_after, op.instruction.context_after),
    p.profile.late ? 0xa10 : partial ? 5 : 0x15,
  );
  assert.deepEqual(op.ram_writes, []);
  if (p.profile.port) {
    assert.deepEqual(
      [
        op.facts.wram_address_low,
        op.facts.wram_address_mid,
        op.facts.wram_address_high,
      ],
      [0, 9, 0],
    );
    assert.deepEqual(
      [
        op.facts_after.wram_address_low,
        op.facts_after.wram_address_mid,
        op.facts_after.wram_address_high,
      ],
      [1, 9, 0],
    );
    assert.notEqual(op.facts_after.register_ram_aliases.a_low, 0x901);
  }
  if (p.profile.late) {
    verifyOwnedCopyStatus(g, p, op);
    return;
  }
  verifyOperandCopyConsumer(g, p, initial, word);
}
function verifyOwnedCopyStatus(g, p, op) {
  const restored = at(g, p.meta.restoreP)[0],
    saved = at(g, p.meta.saveP)[0];
  assert.ok(restored);
  assert.ok(saved);
  assert.equal(restored.instruction.mnemonic, "PLP");
  assert.equal(
    support(restored.facts_after, restored.instruction.context_after),
    0xa10,
  );
  assert.equal(op.facts.register_ram_aliases.x_low, 0x900);
  assert.equal(op.facts.a_low, 0);
  assert.equal(op.facts_after.register_aliases.x_low, "a_low");
  const byte = g.stack_bytes.find(
    (b) => b.origin_state === saved.index && b.role === "status",
  );
  assert.ok(byte, p.name + " actual owned PHP status");
  assert.equal(byte.physical_address, 0x1fed);
  assert.deepEqual(byte.status_condition_flags, saved.facts.condition_flags);
  assert.equal(
    g.ram_writes[restored.data_reads[0].write_index].source.stack_index,
    byte.index,
  );
}
function verifyOperandCopyConsumer(g, p, initial, word) {
  const result = at(g, p.meta.consumer)[0];
  assert.ok(result);
  const selected = p.profile.independent
    ? at(g, p.meta.replacementStore)[0]
    : initial;
  assert.ok(selected);
  for (const [i, read] of result.data_reads.entries()) {
    assert.equal(read.source, "ram");
    assert.equal(read.cpu_address, 0x900 + i);
    assert.equal(read.ram_offset, 0x900 + i);
    assert.equal(read.value, null);
    assert.equal(read.write_index, selected.ram_writes[i]);
    if (p.profile.independent)
      assert.notEqual(read.write_index, initial.ram_writes[i]);
  }
  if (p.profile.independent) {
    assert.notEqual(result.facts.register_ram_aliases?.a_low, 0x900);
    assert.notEqual(result.facts.register_ram_aliases?.x_low, 0x900);
  }
  assert.deepEqual(bits(result.facts_after, word), p.expected.result_bits);
  assert.equal(
    support(result.facts_after, result.instruction.context_after),
    p.expected.support,
  );
}
function verifyOperandCopyControl(g, p) {
  if (!p.profile.late) {
    verifyControl(g, p);
    return;
  }
  const first = at(g, p.meta.checkpoint)[0],
    second = at(g, p.meta.secondBranch)[0];
  assert.ok(first);
  assert.ok(second);
  assert.equal(first.instruction.mnemonic, "BCS");
  assert.equal(second.instruction.mnemonic, "BMI");
  const edge = (state, kind) =>
    g.edges.find((e) => e.from_state === state.index && e.kind === kind);
  assert.equal(edge(first, "branch-taken").admission, "followed");
  assert.equal(edge(first, "branch-taken").to_state, second.index);
  assert.equal(edge(second, "branch-taken").admission, "excluded");
  assert.equal(edge(second, "branch-taken").to_state, null);
  assert.equal(second.instruction.context_before.c, true);
  assert.equal(second.facts.condition_flags.negative, false);
  for (const address of [p.meta.childCall, p.meta.callee, p.meta.continuation])
    assert.equal(at(g, address).length, 0);
  assert.equal(
    g.edges.some(
      (e) =>
        e.kind === "return" &&
        e.admission === "followed" &&
        e.target_address === p.meta.continuation,
    ),
    false,
  );
}

function cutpoint(g, p) {
  const field = {
    "eor-self-word-nmi": "operation",
    "trb-self-word-irq": "operation",
    "ora-self-word-compare-nmi": "operation",
    "tsb-self-nonzero-byte-irq": "rti",
  }[p.name];
  return field === undefined ? [] : [at(g, p.meta[field])[0]];
}
/** Full ROM, current operand classes, write payloads and original returns share one public workflow. */
export async function verifyPackageSnesLogicalOperands(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 256, suffix = "") => {
    const path = join(
      workspace,
      `literal-logical-operands-${p.name}${suffix}.smc`,
    );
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
    const c = program(p),
      g = await run(p, c);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyData(g, p);
    verifyPredicate(g, p);
    verifyInterrupt(g, p);
    verifyControl(g, p);
    for (const state of cutpoint(g, p)) {
      assert.ok(state);
      cuts.push({ p, c, state });
    }
  }
  for (const p of operandCopyProfiles) {
    const c = program(p),
      g = await run(p, c);
    assert.equal(g.termination, "queue-exhausted");
    assert.equal(g.coverage.pending_states, 0);
    verifyOperandCopy(g, p);
    verifyInterrupt(g, p);
    verifyOperandCopyControl(g, p);
  }
  for (const { p, c, state } of cuts)
    for (const after of [false, true]) {
      const budget = state.index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`),
        match = (s) =>
          s.address === state.address &&
          s.context.e === state.context.e &&
          s.context.m === state.context.m &&
          s.context.x === state.context.x &&
          s.context.c === state.context.c &&
          s.facts.frame_index === state.facts.frame_index &&
          s.facts.stack_index === state.facts.stack_index;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(
        g.states.some((s) => s.status === "decoded" && match(s)),
        after,
      );
      if (!after)
        assert.ok(g.states.some((s) => s.status === "pending" && match(s)));
      assert.equal(at(g, p.meta.continuation).length, 0);
      assert.equal(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.target_address === p.meta.continuation,
        ),
        false,
      );
    }
  return {
    ok: true,
    programs: profiles.length + operandCopyProfiles.length,
    workflows,
    cutoff_workflows,
  };
}
