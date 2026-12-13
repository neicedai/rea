import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, vs) => vs.flatMap((v, i) => store(a + i, v));
const standardHandler = [
  244, 64, 0, 43, 226, 48, 169, 0, 235, 162, 85, 160, 102, 169, 119, 72, 171,
  169, 64, 64,
];
const handlerX = [
    0xda,
    ...standardHandler.slice(0, -1),
    0xc2,
    0x10,
    0xfa,
    0x40,
  ],
  handlerY = [0x5a, ...standardHandler.slice(0, -1), 0xc2, 0x10, 0x7a, 0x40];
const setupFor = (handler) => [
  ...copy(0x7e1220, [0, 12]),
  ...copy(0x7e0c00, [0x60]),
  ...copy(0x7f0e00, handler),
];
const rootBase = {
  address: 8421376,
  initial_cpu: { e: false, m: true, x: true, c: false },
  initial_stack_pointer: 8176,
  initial_direct_page: 0,
  initial_data_bank: 0,
  initial_interrupt_disable: false,
  initial_decimal_mode: false,
  initial_condition_flags: { negative: false, zero: false, overflow: false },
  hdma_events: [],
};
// Original1 and seven additional complete inputs were frozen before the compiled baseline.
const profiles = [
  {
    name: "cmp-cross-high-to-low-beq-cmp-zero-nmi",
    meta: {
      name: "cmp-cross-high-to-low-beq-cmp-zero-nmi",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 235, 226, 32, 141, 0, 9, 156, 1, 9, 194,
        32, 138, 205, 0, 9, 240, 1, 219, 201, 0, 0, 226, 48, 208, 1, 219, 162,
        32, 252, 0, 18, 107, 219,
      ],
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      initialLoad: 8424066,
      nonzeroProducer: 8424070,
      initialStore: 8424071,
      operation: 8424075,
      checkpoint: 8424094,
      childCall: 8424099,
      childReturn: 8424102,
      modeWord: 8424064,
      saveInputX: 8424070,
      swap: 8424071,
      operandLowStore: 8424074,
      operandHighZero: 8424077,
      restoreInput: 8424082,
      comparison: 8424083,
      equalityBranch: 8424086,
      zeroComparison: 8424089,
      handler: standardHandler,
    },
    profile: {
      name: "cmp-cross-high-to-low-beq-cmp-zero-nmi",
      model: "cross",
      register: "a",
      kind: "nmi",
      original: true,
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 1, 2],
      initial_support: 42,
      equality_count: 1,
      equality_inputs: [0],
      equality_lhs_bits: { known_mask: 65535, value: 0 },
      current_after_equality_bits: { known_mask: 65535, value: 0 },
      final_compare_support: 8,
      nonzero_inputs: 0,
      expected_call: false,
      witness: null,
      original_rhs_immutable: false,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: false,
    },
    sha256: "764c0b9c637b8b80e56f8493c6fe1ce84d67f8c3cde1a4bc3166aa357c800e68",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424094, kind: "nmi" }],
    },
  },
  {
    name: "cpx-cross-owned-irq-beq-zero",
    meta: {
      name: "cpx-cross-owned-irq-beq-zero",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 235, 226, 32, 141, 0, 9, 156, 1, 9, 194,
        32, 169, 170, 85, 236, 0, 9, 240, 1, 219, 224, 0, 0, 226, 48, 208, 1,
        219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424088,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      swap: 8424071,
      operandLowStore: 8424074,
      operandHighZero: 8424077,
      independentA: 8424082,
      comparison: 8424085,
      equalityBranch: 8424088,
      zeroComparison: 8424091,
      checkpoint: 8424096,
      childCall: 8424101,
      childReturn: 8424104,
      handler: handlerX,
      setup: setupFor(handlerX),
    },
    profile: {
      name: "cpx-cross-owned-irq-beq-zero",
      model: "cross",
      register: "x",
      kind: "irq",
      interrupt_before_equality: true,
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 1, 2],
      initial_support: 42,
      equality_count: 1,
      equality_inputs: [0],
      equality_lhs_bits: { known_mask: 65535, value: 0 },
      current_after_equality_bits: { known_mask: 65535, value: 0 },
      final_compare_support: 8,
      nonzero_inputs: 0,
      expected_call: false,
      witness: null,
      original_rhs_immutable: false,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: true,
    },
    sha256: "8f95364ffc340388155ad9826627cd5e404f01a4e8fec1b7bc512c5a903d17b8",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424088, kind: "irq" }],
    },
  },
  {
    name: "cpy-cross-owned-nmi-beq-zero",
    meta: {
      name: "cpy-cross-owned-nmi-beq-zero",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 168, 235, 226, 32, 141, 0, 9, 156, 1, 9, 194,
        32, 169, 187, 102, 204, 0, 9, 240, 1, 219, 192, 0, 0, 226, 48, 208, 1,
        219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421538,
      continuation: 8421542,
      callee: 8391680,
      rti: 8326679,
      interruptAt: 8424088,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      swap: 8424071,
      operandLowStore: 8424074,
      operandHighZero: 8424077,
      independentA: 8424082,
      comparison: 8424085,
      equalityBranch: 8424088,
      zeroComparison: 8424091,
      checkpoint: 8424096,
      childCall: 8424101,
      childReturn: 8424104,
      handler: handlerY,
      setup: setupFor(handlerY),
    },
    profile: {
      name: "cpy-cross-owned-nmi-beq-zero",
      model: "cross",
      register: "y",
      kind: "nmi",
      interrupt_before_equality: true,
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 1, 2],
      initial_support: 42,
      equality_count: 1,
      equality_inputs: [0],
      equality_lhs_bits: { known_mask: 65535, value: 0 },
      current_after_equality_bits: { known_mask: 65535, value: 0 },
      final_compare_support: 8,
      nonzero_inputs: 0,
      expected_call: false,
      witness: null,
      original_rhs_immutable: false,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: true,
    },
    sha256: "9da9797c60a957f3bb1a51d6acdf62baf095f02532100a497c84f57caee0f2a7",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424088, kind: "nmi" }],
    },
  },
  {
    name: "cmp-low-self-zero-high-control",
    meta: {
      name: "cmp-low-self-zero-high-control",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 226, 32, 141, 0, 9, 156, 1, 9, 194, 32,
        138, 205, 0, 9, 240, 1, 219, 201, 0, 0, 226, 48, 208, 1, 219, 162, 32,
        252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424093,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      operandLowStore: 8424073,
      operandHighZero: 8424076,
      restoreInput: 8424081,
      comparison: 8424082,
      equalityBranch: 8424085,
      zeroComparison: 8424088,
      checkpoint: 8424093,
      childCall: 8424098,
      childReturn: 8424101,
      handler: standardHandler,
      setup: setupFor(standardHandler),
    },
    profile: {
      name: "cmp-low-self-zero-high-control",
      model: "low-self",
      register: "a",
      kind: "irq",
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 0, 2],
      initial_support: 42,
      equality_count: 256,
      equality_inputs: [
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
        20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37,
        38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55,
        56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73,
        74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91,
        92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107,
        108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121,
        122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135,
        136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149,
        150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163,
        164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176, 177,
        178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 190, 191,
        192, 193, 194, 195, 196, 197, 198, 199, 200, 201, 202, 203, 204, 205,
        206, 207, 208, 209, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219,
        220, 221, 222, 223, 224, 225, 226, 227, 228, 229, 230, 231, 232, 233,
        234, 235, 236, 237, 238, 239, 240, 241, 242, 243, 244, 245, 246, 247,
        248, 249, 250, 251, 252, 253, 254, 255,
      ],
      equality_lhs_bits: { known_mask: 65280, value: 0 },
      current_after_equality_bits: { known_mask: 65280, value: 0 },
      final_compare_support: 10,
      nonzero_inputs: 255,
      expected_call: true,
      witness: {
        original_lhs: 1,
        original_rhs: 1,
        current_lhs: 1,
        final_result: 1,
      },
      original_rhs_immutable: false,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: false,
    },
    sha256: "45258a0b3bb6a78726544608d4d90dc92e2c20b5cab8cb5ed529f42a6777c15b",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424093, kind: "irq" }],
    },
  },
  {
    name: "cmp-swapped-equality-nonzero-control",
    meta: {
      name: "cmp-swapped-equality-nonzero-control",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 235, 141, 0, 9, 138, 205, 0, 9, 240, 1,
        219, 201, 0, 0, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424087,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      swap: 8424071,
      operandWordStore: 8424072,
      restoreInput: 8424075,
      comparison: 8424076,
      equalityBranch: 8424079,
      zeroComparison: 8424082,
      checkpoint: 8424087,
      childCall: 8424092,
      childReturn: 8424095,
      handler: standardHandler,
      setup: setupFor(standardHandler),
    },
    profile: {
      name: "cmp-swapped-equality-nonzero-control",
      model: "swap",
      register: "a",
      kind: "nmi",
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 1, 0],
      initial_support: 59,
      equality_count: 256,
      equality_inputs: [
        0, 257, 514, 771, 1028, 1285, 1542, 1799, 2056, 2313, 2570, 2827, 3084,
        3341, 3598, 3855, 4112, 4369, 4626, 4883, 5140, 5397, 5654, 5911, 6168,
        6425, 6682, 6939, 7196, 7453, 7710, 7967, 8224, 8481, 8738, 8995, 9252,
        9509, 9766, 10023, 10280, 10537, 10794, 11051, 11308, 11565, 11822,
        12079, 12336, 12593, 12850, 13107, 13364, 13621, 13878, 14135, 14392,
        14649, 14906, 15163, 15420, 15677, 15934, 16191, 16448, 16705, 16962,
        17219, 17476, 17733, 17990, 18247, 18504, 18761, 19018, 19275, 19532,
        19789, 20046, 20303, 20560, 20817, 21074, 21331, 21588, 21845, 22102,
        22359, 22616, 22873, 23130, 23387, 23644, 23901, 24158, 24415, 24672,
        24929, 25186, 25443, 25700, 25957, 26214, 26471, 26728, 26985, 27242,
        27499, 27756, 28013, 28270, 28527, 28784, 29041, 29298, 29555, 29812,
        30069, 30326, 30583, 30840, 31097, 31354, 31611, 31868, 32125, 32382,
        32639, 32896, 33153, 33410, 33667, 33924, 34181, 34438, 34695, 34952,
        35209, 35466, 35723, 35980, 36237, 36494, 36751, 37008, 37265, 37522,
        37779, 38036, 38293, 38550, 38807, 39064, 39321, 39578, 39835, 40092,
        40349, 40606, 40863, 41120, 41377, 41634, 41891, 42148, 42405, 42662,
        42919, 43176, 43433, 43690, 43947, 44204, 44461, 44718, 44975, 45232,
        45489, 45746, 46003, 46260, 46517, 46774, 47031, 47288, 47545, 47802,
        48059, 48316, 48573, 48830, 49087, 49344, 49601, 49858, 50115, 50372,
        50629, 50886, 51143, 51400, 51657, 51914, 52171, 52428, 52685, 52942,
        53199, 53456, 53713, 53970, 54227, 54484, 54741, 54998, 55255, 55512,
        55769, 56026, 56283, 56540, 56797, 57054, 57311, 57568, 57825, 58082,
        58339, 58596, 58853, 59110, 59367, 59624, 59881, 60138, 60395, 60652,
        60909, 61166, 61423, 61680, 61937, 62194, 62451, 62708, 62965, 63222,
        63479, 63736, 63993, 64250, 64507, 64764, 65021, 65278, 65535,
      ],
      equality_lhs_bits: { known_mask: 0, value: 0 },
      current_after_equality_bits: { known_mask: 0, value: 0 },
      final_compare_support: 42,
      nonzero_inputs: 255,
      expected_call: true,
      witness: {
        original_lhs: 257,
        original_rhs: 257,
        current_lhs: 257,
        final_result: 257,
      },
      original_rhs_immutable: false,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: false,
    },
    sha256: "ad9e803e00c1fdedd95fc5180acd7d6d111d7b0fe7b664ed87428784c2ac565d",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424087, kind: "nmi" }],
    },
  },
  {
    name: "cmp-independent-same-mask-control",
    meta: {
      name: "cmp-independent-same-mask-control",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 175, 66, 33, 0, 141, 0, 9, 138, 205, 0, 9,
        240, 1, 219, 201, 0, 0, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107,
        219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424090,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      independentLoad: 8424071,
      operandWordStore: 8424075,
      restoreInput: 8424078,
      comparison: 8424079,
      equalityBranch: 8424082,
      zeroComparison: 8424085,
      checkpoint: 8424090,
      childCall: 8424095,
      childReturn: 8424098,
      handler: standardHandler,
      setup: setupFor(standardHandler),
    },
    profile: {
      name: "cmp-independent-same-mask-control",
      model: "independent",
      register: "a",
      kind: "irq",
      expected_call: true,
    },
    expected: {
      method:
        "All65536 equality witnesses (A,B=A); full independent initial support has five explicit witnesses and unsigned/sign/zero exclusion proof.",
      integer_inputs: 65536,
      independent_raw_pair_count: 4294967296,
      expected_partition: null,
      initial_support: 59,
      equality_count: 65536,
      equality_inputs: null,
      equality_lhs_bits: { known_mask: 0, value: 0 },
      current_after_equality_bits: { known_mask: 0, value: 0 },
      final_compare_support: 42,
      nonzero_inputs: 65535,
      expected_call: true,
      witness: {
        original_lhs: 1,
        original_rhs: 1,
        current_lhs: 1,
        final_result: 1,
      },
      original_rhs_immutable: false,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: false,
    },
    sha256: "3ceeeccf81e19ed21b9089cb8b21b837f8d26198bdfae8a103b43c5ecac7e196",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424090, kind: "irq" }],
    },
  },
  {
    name: "cmp-historical-rhs-overwrite-php",
    meta: {
      name: "cmp-historical-rhs-overwrite-php",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 235, 226, 32, 141, 0, 9, 156, 1, 9, 194,
        32, 138, 205, 0, 9, 8, 169, 0, 1, 141, 0, 9, 138, 40, 240, 1, 219, 201,
        0, 0, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424103,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      swap: 8424071,
      operandLowStore: 8424074,
      operandHighZero: 8424077,
      restoreInput: 8424082,
      comparison: 8424083,
      saveP: 8424086,
      replacementLoad: 8424087,
      replacementStore: 8424090,
      restoredInput: 8424093,
      restoreP: 8424094,
      equalityBranch: 8424095,
      zeroComparison: 8424098,
      checkpoint: 8424103,
      childCall: 8424108,
      childReturn: 8424111,
      handler: standardHandler,
      setup: setupFor(standardHandler),
    },
    profile: {
      name: "cmp-historical-rhs-overwrite-php",
      model: "cross",
      register: "a",
      kind: "irq",
      overwrite_rhs: true,
      expected_call: false,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 1, 2],
      initial_support: 42,
      equality_count: 1,
      equality_inputs: [0],
      equality_lhs_bits: { known_mask: 65535, value: 0 },
      current_after_equality_bits: { known_mask: 65535, value: 0 },
      final_compare_support: 8,
      nonzero_inputs: 0,
      expected_call: false,
      witness: null,
      original_rhs_immutable: true,
      replacement_low_not_original: false,
      retained_compare_through_owned_RTI: false,
    },
    sha256: "b66496f71b83db6933a971f4c70ae4ac96b5a234ad7320f1671ad33f514eaf5b",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424103, kind: "irq" }],
    },
  },
  {
    name: "cmp-lost-low-replacement-control",
    meta: {
      name: "cmp-lost-low-replacement-control",
      fun: 8424064,
      body: [
        194, 48, 175, 64, 33, 0, 170, 235, 226, 32, 141, 0, 9, 156, 1, 9, 194,
        32, 138, 205, 0, 9, 8, 162, 170, 85, 226, 32, 169, 64, 40, 240, 1, 219,
        201, 0, 0, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      handlerAt: 8326656,
      outerCall: 8421514,
      continuation: 8421518,
      callee: 8391680,
      rti: 8326675,
      interruptAt: 8424103,
      statusAddress: 8170,
      modeWord: 8424064,
      initialLoad: 8424066,
      saveInput: 8424070,
      swap: 8424071,
      operandLowStore: 8424074,
      operandHighZero: 8424077,
      restoreInput: 8424082,
      comparison: 8424083,
      saveP: 8424086,
      retireOtherCarrier: 8424087,
      replaceLow: 8424092,
      restoreP: 8424094,
      equalityBranch: 8424095,
      zeroComparison: 8424098,
      checkpoint: 8424103,
      childCall: 8424108,
      childReturn: 8424111,
      handler: standardHandler,
      setup: setupFor(standardHandler),
    },
    profile: {
      name: "cmp-lost-low-replacement-control",
      model: "cross",
      register: "a",
      kind: "nmi",
      replace_low: true,
      expected_call: true,
    },
    expected: {
      method:
        "Exhaustive original 65536 word inputs; original RHS expression evaluated before any overwrite.",
      integer_inputs: 65536,
      independent_raw_pair_count: null,
      expected_partition: [0, 1, 1, 2],
      initial_support: 42,
      equality_count: 1,
      equality_inputs: [0],
      equality_lhs_bits: { known_mask: 65535, value: 0 },
      current_after_equality_bits: { known_mask: 65535, value: 64 },
      final_compare_support: 2,
      nonzero_inputs: 1,
      expected_call: true,
      witness: {
        original_lhs: 0,
        original_rhs: 0,
        current_lhs: 64,
        final_result: 64,
      },
      original_rhs_immutable: false,
      replacement_low_not_original: true,
      retained_compare_through_owned_RTI: false,
    },
    sha256: "5547ba10bf2cacfbffd44d0271b5e081d034c729ef3b31c457ba4daf1f9f02de",
    root: {
      ...rootBase,
      interrupt_events: [{ before_address: 8424103, kind: "nmi" }],
    },
  },
];

function program(p) {
  const bytes = snesCartridgeFixture("headered"),
    setup = setupFor(p.meta.handler);
  assert.equal(0x808000 + setup.length, p.meta.outerCall);
  bytes.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.fill(0xdb, 512 + 0xa80, 512 + 0xa80 + 96);
  bytes.set(p.meta.body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  return { bytes, root: p.root, meta: p.meta };
}
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
function state(g, address) {
  const s = at(g, address)[0];
  assert.ok(s, "actual decoded state " + address.toString(16));
  return s;
}
function bits(facts, register) {
  let known_mask = 0,
    value = 0;
  for (let position = 0; position < 2; position++) {
    const field = register + (position ? "_high" : "_low"),
      word = register === "a" ? null : facts[register + "_value"],
      scalar =
        register === "a"
          ? facts[field]
          : word === null
            ? null
            : (word >>> (position * 8)) & 255,
      byte =
        scalar === null
          ? (facts.register_byte_facts?.[field] ?? { known_mask: 0, value: 0 })
          : { known_mask: 255, value: scalar };
    known_mask |= byte.known_mask << (position * 8);
    value |= byte.value << (position * 8);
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
function predicate(s, p, origin) {
  const c = s.facts_after.condition_compare;
  assert.ok(c, p.name + " actual retained comparison");
  assert.equal(c.origin_state, origin);
  assert.equal(c.width, false);
  assert.deepEqual(
    c.operand,
    p.profile.model === "cross" || p.profile.model === "low-self"
      ? { known_mask: 65280, value: 0 }
      : { known_mask: 0, value: 0 },
  );
  assert.deepEqual(
    c.operand_partition,
    p.expected.expected_partition ?? undefined,
  );
  assert.equal(c.input_snapshot, undefined);
  return c;
}
function verifyProducer(g, p) {
  const comparison = state(g, p.meta.comparison),
    mnemonic = { a: "CMP", x: "CPX", y: "CPY" }[p.profile.register];
  assert.equal(comparison.instruction.mnemonic, mnemonic);
  assert.equal(comparison.instruction.addressing_mode, "absolute");
  assert.equal(
    p.profile.register === "a"
      ? comparison.instruction.context_before.m
      : comparison.instruction.context_before.x,
    false,
  );
  assert.deepEqual(bits(comparison.facts, p.profile.register), {
    known_mask: 0,
    value: 0,
  });
  assert.equal(comparison.data_reads.length, 2);
  for (const [i, read] of comparison.data_reads.entries()) {
    assert.equal(read.source, "ram");
    assert.equal(read.cpu_address, 0x900 + i);
    assert.equal(read.ram_offset, 0x900 + i);
    assert.equal(
      read.value,
      i === 1 && (p.profile.model === "cross" || p.profile.model === "low-self")
        ? 0
        : null,
    );
    const writer = g.ram_writes[read.write_index];
    assert.equal(writer.ram_offset, read.ram_offset);
    assert.equal(writer.value, read.value);
    assert.equal(
      g.states[writer.state_index].instruction.mnemonic,
      read.value === 0 ? "STZ" : "STA",
    );
  }
  assert.equal(
    support(comparison.facts_after, comparison.instruction.context_after),
    p.expected.initial_support,
  );
  assert.equal(
    predicate(comparison, p, comparison.index).register,
    p.profile.register,
  );
  if (p.profile.register !== "a")
    assert.deepEqual(bits(comparison.facts, "a"), {
      known_mask: 65535,
      value: p.profile.register === "x" ? 0x55aa : 0x66bb,
    });
  return comparison;
}
function verifyEquality(g, p) {
  const next = state(g, p.meta.zeroComparison),
    branch = state(g, p.meta.equalityBranch),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    );
  assert.ok(taken);
  assert.equal(taken.admission, "followed");
  assert.equal(taken.target_address, next.address);
  assert.equal(taken.to_state, next.index);
  assert.equal(branch.instruction.mnemonic, "BEQ");
  assert.equal(
    next.instruction.mnemonic,
    { a: "CMP", x: "CPX", y: "CPY" }[p.profile.register],
  );
  assert.equal(
    next.instruction.addressing_mode,
    p.profile.register === "a" ? "immediate-m" : "immediate-x",
  );
  assert.deepEqual(
    bits(next.facts, p.profile.register),
    p.expected.current_after_equality_bits,
  );
  assert.equal(next.facts.condition_flags.zero, true);
  assert.deepEqual(next.data_reads, []);
  assert.deepEqual(
    next.instruction.source_bytes.map((b) => b.value),
    [{ a: 0xc9, x: 0xe0, y: 0xc0 }[p.profile.register], 0, 0],
  );
  assert.equal(
    support(next.facts_after, next.instruction.context_after),
    p.expected.final_compare_support,
  );
  if (p.profile.replace_low) {
    assert.equal(next.facts.a_low, 0x40);
    assert.equal(next.facts.a_high, 0);
    assert.equal(next.facts.x_value, 0x55aa);
  }
}
function verifyOwnedPlp(g, p, comparison) {
  if (p.meta.restoreP === undefined) return;
  const restored = state(g, p.meta.restoreP),
    saved = state(g, p.meta.saveP),
    c = predicate(restored, p, comparison.index),
    byte = g.stack_bytes.find(
      (b) => b.origin_state === saved.index && b.role === "status",
    ),
    read = restored.data_reads[0];
  assert.ok(byte);
  assert.equal(byte.physical_address, 0x1fed);
  assert.equal(byte.frame_index, null);
  assert.deepEqual(byte.status_context, saved.instruction.context_before);
  assert.deepEqual(byte.status_condition_flags, saved.facts.condition_flags);
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, byte.physical_address);
  assert.equal(g.ram_writes[read.write_index].source.stack_index, byte.index);
  if (p.profile.overwrite_rhs) {
    const replacement = state(g, p.meta.replacementStore);
    assert.deepEqual(
      replacement.ram_writes.map((i) => g.ram_writes[i].value),
      [0, 1],
    );
    assert.equal(c.register, "a");
    assert.notEqual(restored.facts_after.register_ram_aliases?.a_high, 0x900);
    assert.notEqual(
      comparison.data_reads[0].write_index,
      replacement.ram_writes[0],
    );
    assert.equal(comparison.data_reads[0].value, null);
  }
  if (p.profile.replace_low) {
    assert.equal(c.register, null);
    assert.deepEqual(c.byte_sources, { low: null, high: "a_high" });
    assert.equal(restored.facts_after.a_low, 0x40);
    assert.equal(restored.facts_after.x_value, 0x55aa);
  }
}
function verifyRecoveredIndex(g, p) {
  const save = state(g, 0x7f0e00),
    pull = state(g, p.meta.rti - 1),
    r = p.profile.register;
  assert.equal(save.instruction.mnemonic, r === "x" ? "PHX" : "PHY");
  assert.equal(pull.instruction.mnemonic, r === "x" ? "PLX" : "PLY");
  assert.equal(save.instruction.context_before.x, false);
  assert.equal(pull.instruction.context_before.x, false);
  assert.deepEqual(
    pull.data_reads.map((read) => read.write_index),
    [...save.ram_writes].reverse(),
  );
  for (const [i, read] of pull.data_reads.entries()) {
    assert.equal(read.source, "ram");
    assert.equal(read.value, null);
    const writer = g.ram_writes[read.write_index],
      byte = g.stack_bytes[writer.source.stack_index];
    assert.equal(writer.source.kind, "stack");
    assert.equal(byte.origin_state, save.index);
    assert.equal(byte.role, "data");
    assert.equal(byte.frame_index, null);
    assert.equal(byte.register_source, r + (i ? "_high" : "_low"));
    assert.equal(byte.physical_address, read.ram_offset);
    assert.ok(byte.register_identity);
  }
}
function verifyInterrupt(g, p, comparison) {
  const rti = state(g, p.meta.rti),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === p.meta.outerCall,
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
    interruptAt = p.root.interrupt_events[0].before_address;
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(frame.return_address, interruptAt);
  assert.equal(edge.target_address, interruptAt);
  assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
  assert.equal(entry.status, "interrupt-entry");
  assert.equal(entry.interrupt_kind, p.profile.kind);
  assert.equal(P.role, "interrupt-status");
  assert.equal(P.frame_index, frame.index);
  assert.equal(P.physical_address, 0x1fea);
  assert.deepEqual(P.status_context, entry.context);
  assert.deepEqual(P.status_condition_flags, entry.facts.condition_flags);
  const read = rti.data_reads[0];
  assert.equal(read.source, "ram");
  assert.equal(read.ram_offset, P.physical_address);
  assert.equal(g.ram_writes[read.write_index].source.stack_index, P.index);
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.parent_frame, null);
  assert.equal(outer.return_address, p.meta.continuation);
  if (p.profile.interrupt_before_equality) {
    assert.equal(
      predicate(rti, p, comparison.index).register,
      p.profile.register,
    );
    assert.equal(
      support(rti.facts_after, rti.instruction.context_after),
      p.expected.initial_support,
    );
    assert.deepEqual(bits(rti.facts_after, p.profile.register), {
      known_mask: 0,
      value: 0,
    });
    verifyRecoveredIndex(g, p);
  } else {
    assert.equal(rti.facts_after.condition_compare, null);
    assert.equal(
      support(rti.facts_after, rti.instruction.context_after),
      p.expected.final_compare_support,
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
}
function verifyControl(g, p) {
  const expected = p.profile.expected_call,
    branch = state(g, p.meta.checkpoint),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    ),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === p.meta.outerCall,
    ),
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    );
  assert.ok(taken);
  assert.ok(outer);
  assert.equal(taken.admission, expected ? "followed" : "excluded");
  assert.equal(at(g, p.meta.callee).length > 0, expected);
  assert.equal(at(g, p.meta.continuation).length > 0, expected);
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
    assert(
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
    const byte = callee.instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
}
function cutpoint(g, p) {
  const field = {
    "cmp-cross-high-to-low-beq-cmp-zero-nmi": "comparison",
    "cpx-cross-owned-irq-beq-zero": "rti",
    "cmp-historical-rhs-overwrite-php": "restoreP",
    "cmp-lost-low-replacement-control": "equalityBranch",
  }[p.name];
  return field === undefined ? [] : [state(g, p.meta[field])];
}
export async function verifyPackageSnesComparisonOperands(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 256, suffix = "") => {
    const path = join(
      workspace,
      `literal-comparison-operands-${p.name}${suffix}.smc`,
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
    const comparison = verifyProducer(g, p);
    verifyEquality(g, p);
    verifyOwnedPlp(g, p, comparison);
    verifyInterrupt(g, p, comparison);
    verifyControl(g, p);
    for (const s of cutpoint(g, p)) cuts.push({ p, c, state: s });
  }
  for (const { p, c, state: full } of cuts)
    for (const after of [false, true]) {
      const budget = full.index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`),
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
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
