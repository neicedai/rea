import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

// Literal ROM deltas and caller choices from the fourteen independently captured programs.
const profiles = [
  {
    name: "qualified-reload",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 15, 175, 0, 9, 126,
          201, 234, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424082,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-reload",
      fun: 8424064,
      checkpoint: 8424082,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 15, 175, 0, 9, 126, 201,
        234, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      expected_ram_call: false,
      expected_outer: false,
      scalar_reason:
        "Only first CMP equal path reaches reload; unchanged RAM retains exact A=EA.",
    },
    profile: {
      name: "qualified-reload",
      original: true,
      kind: "qualified",
      expected: "excluded",
      reason: "First CMP equal path proves unchanged saved A is EA.",
    },
    analysis: {
      original_exact: true,
      expected: "excluded",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: true,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: true,
      category: "excluded",
    },
    sha256: "6726268e8908cd3155ca9c89d54485cdf64750d0fd7309dcb5ce1397bc28572c",
  },
  {
    name: "pei-word-copy",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 0, 126, 212, 0, 169, 255, 255, 104,
          56, 237, 0, 0, 226, 32, 208, 1, 219, 162, 32, 252, 0, 18, 107,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424086,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "pei-word-copy",
      fun: 8424064,
      checkpoint: 8424086,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 0, 126, 212, 0, 169, 255, 255, 104, 56,
        237, 0, 0, 226, 32, 208, 1, 219, 162, 32, 252, 0, 18, 107,
      ],
      expected_ram_call: false,
      expected_outer: false,
      scalar_reason:
        "PEI pushes the exact DP word; PLA pulls it, binary SBC same word with C=1 is zero.",
    },
    profile: {
      name: "pei-word-copy",
      original: true,
      kind: "pei",
      expected: "excluded",
      reason: "Exact DP word copied via PEI and PLA equals saved RAM word.",
    },
    analysis: {
      original_exact: true,
      expected: "excluded",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: true,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: true,
      category: "excluded",
    },
    sha256: "43b44bf8bb439301f270ed648d7f17b396f0f61dd25ab2f5be8968e70a8f5f19",
  },
  {
    name: "qualified-independent-overwrite-control",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 23, 175, 66, 33, 0,
          143, 0, 9, 126, 175, 0, 9, 126, 201, 234, 208, 1, 219, 162, 32, 252,
          0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424090,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-independent-overwrite-control",
      fun: 8424064,
      checkpoint: 8424090,
      queryAt: 8424090,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424095,
      childReturn: 8424098,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 23, 175, 66, 33, 0, 143,
        0, 9, 126, 175, 0, 9, 126, 201, 234, 208, 1, 219, 162, 32, 252, 0, 18,
        107, 219,
      ],
      initialLoadAt: 8424064,
      storeAt: 8424068,
      qualifierAt: 8424072,
      firstBranch: 8424074,
      replacementAt: 8424076,
      overwriteAt: 8424080,
      reloadAt: 8424084,
      operationAt: 8424088,
      pointer_base: 0,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "legal",
      expected_matched_rti: true,
      scalar_reason: "Concrete independent witness retains a nonzero query.",
      witness: {
        original: 234,
        replacement: 0,
        result_compare_nonzero: true,
      },
    },
    profile: {
      name: "qualified-independent-overwrite-control",
      kind: "qualified",
      variant: "overwrite",
      expected: "legal",
      witness: {
        original: 234,
        replacement: 0,
        result_compare_nonzero: true,
      },
    },
    analysis: {
      expected: "legal",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "legal",
    },
    sha256: "3c746f2b237ef372f2f5edeae5088f6d24c549b0175129cc8d00a8013db81140",
  },
  {
    name: "qualified-partial-mask-control",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          175, 64, 33, 0, 41, 15, 9, 160, 143, 0, 9, 126, 137, 1, 240, 15, 175,
          0, 9, 126, 201, 161, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424086,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-partial-mask-control",
      fun: 8424064,
      checkpoint: 8424086,
      queryAt: 8424086,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424091,
      childReturn: 8424094,
      body: [
        175, 64, 33, 0, 41, 15, 9, 160, 143, 0, 9, 126, 137, 1, 240, 15, 175, 0,
        9, 126, 201, 161, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424064,
      storeAt: 8424072,
      qualifierAt: 8424076,
      firstBranch: 8424078,
      reloadAt: 8424080,
      operationAt: 8424084,
      pointer_base: 0,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "legal",
      expected_matched_rti: true,
      scalar_reason: "Concrete independent witness retains a nonzero query.",
      witness: {
        original: 163,
        query_constant: 161,
        result_compare_nonzero: true,
      },
    },
    profile: {
      name: "qualified-partial-mask-control",
      kind: "qualified",
      variant: "partial",
      expected: "legal",
      witness: {
        original: 163,
        query_constant: 161,
        result_compare_nonzero: true,
      },
    },
    analysis: {
      expected: "legal",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "legal",
    },
    sha256: "f2642940870a704b3428496913f1954f3dc6d1ef8888e169dd0b660d696a22f3",
  },
  {
    name: "qualified-live-x-reload",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 20, 170, 175, 66, 33,
          0, 175, 0, 9, 126, 201, 234, 208, 1, 219, 162, 32, 252, 0, 18, 107,
          219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424087,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-live-x-reload",
      fun: 8424064,
      checkpoint: 8424087,
      queryAt: 8424087,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424092,
      childReturn: 8424095,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 20, 170, 175, 66, 33, 0,
        175, 0, 9, 126, 201, 234, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424064,
      storeAt: 8424068,
      qualifierAt: 8424072,
      firstBranch: 8424074,
      replacementAt: 8424077,
      reloadAt: 8424081,
      operationAt: 8424085,
      pointer_base: 0,
      expected_ram_call: false,
      expected_outer: false,
      expected_category: "excluded",
      expected_matched_rti: true,
      scalar_reason:
        "A=EA is copied to X before independent A replacement; original RAM reload is still EA.",
      witness: null,
    },
    profile: {
      name: "qualified-live-x-reload",
      kind: "qualified",
      variant: "live-x",
      expected: "excluded",
      reason:
        "A=EA is copied to X before independent A replacement; original RAM reload is still EA.",
    },
    analysis: {
      expected: "excluded",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: true,
      category: "excluded",
    },
    sha256: "1d106f6fb37657fd281365c6b3b1de4d73b9f639b2e53cfa6c44efa458007118",
  },
  {
    name: "qualified-port-advanced-control",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 169,
          235, 143, 1, 9, 126, 169, 0, 143, 129, 33, 0, 169, 9, 143, 130, 33, 0,
          169, 0, 143, 131, 33, 0, 34, 128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 17, 173, 128, 33, 173,
          128, 33, 201, 234, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424084,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-port-advanced-control",
      fun: 8424064,
      checkpoint: 8424084,
      queryAt: 8424084,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421538,
      continuation: 8421542,
      childCall: 8424089,
      childReturn: 8424092,
      body: [
        175, 64, 33, 0, 143, 0, 9, 126, 201, 234, 208, 17, 173, 128, 33, 173,
        128, 33, 201, 234, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424064,
      storeAt: 8424068,
      qualifierAt: 8424072,
      firstBranch: 8424074,
      reloadAt: 8424076,
      secondReadAt: 8424079,
      operationAt: 8424082,
      pointer_base: 0,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "legal",
      expected_matched_rti: true,
      scalar_reason: "Concrete independent witness retains a nonzero query.",
      witness: {
        original: 234,
        first_port: 234,
        second_port: 235,
        query_constant: 234,
      },
    },
    profile: {
      name: "qualified-port-advanced-control",
      kind: "qualified",
      variant: "port",
      expected: "legal",
      witness: {
        original: 234,
        first_port: 234,
        second_port: 235,
        query_constant: 234,
      },
    },
    analysis: {
      expected: "legal",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "legal",
    },
    sha256: "e7c5e52ec6f039293054eaacafd363459301f29b58907ba8f40ce0ede63849ea",
  },
  {
    name: "qualified-word-to-byte-irq",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 201, 52, 18, 208, 17, 226,
          32, 175, 0, 9, 126, 201, 52, 208, 1, 219, 162, 32, 252, 0, 18, 107,
          219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424087,
          kind: "irq",
        },
      ],
    },
    meta: {
      name: "qualified-word-to-byte-irq",
      fun: 8424064,
      checkpoint: 8424087,
      queryAt: 8424087,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424092,
      childReturn: 8424095,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 201, 52, 18, 208, 17, 226, 32,
        175, 0, 9, 126, 201, 52, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424066,
      storeAt: 8424070,
      qualifierAt: 8424074,
      firstBranch: 8424077,
      reloadAt: 8424081,
      operationAt: 8424085,
      pointer_base: 0,
      expected_ram_call: false,
      expected_outer: false,
      expected_category: "excluded",
      expected_matched_rti: true,
      scalar_reason:
        "A=1234 word qualification; byte reload and CMP34 tests only original low.",
      witness: null,
    },
    profile: {
      name: "qualified-word-to-byte-irq",
      kind: "qualified",
      variant: "width",
      interrupt: "irq",
      expected: "excluded",
      reason:
        "A=1234 word qualification; byte reload and CMP34 tests only original low.",
    },
    analysis: {
      expected: "excluded",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: true,
      category: "excluded",
    },
    sha256: "7ae32dbcf548874f7a9b9adf6ae2f1ea1874cec78a264654401b375d22ac8a3e",
  },
  {
    name: "pei-pointer-low-overwritten-by-high-push",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 48, 244, 233, 31, 43, 59, 170, 56, 233, 4, 0, 27, 175, 64, 33, 0,
          143, 0, 9, 126, 143, 233, 31, 126, 212, 0, 169, 255, 255, 104, 143, 2,
          9, 126, 154, 175, 2, 9, 126, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162,
          32, 252, 0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424110,
          kind: "irq",
        },
      ],
    },
    meta: {
      name: "pei-pointer-low-overwritten-by-high-push",
      fun: 8424064,
      checkpoint: 8424110,
      queryAt: 8424110,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424115,
      childReturn: 8424118,
      body: [
        194, 48, 244, 233, 31, 43, 59, 170, 56, 233, 4, 0, 27, 175, 64, 33, 0,
        143, 0, 9, 126, 143, 233, 31, 126, 212, 0, 169, 255, 255, 104, 143, 2,
        9, 126, 154, 175, 2, 9, 126, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162,
        32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424077,
      storeAt: 8424081,
      pointerStoreAt: 8424085,
      peiAt: 8424089,
      plaAt: 8424094,
      pulledStoreAt: 8424095,
      restoreSPAt: 8424099,
      reloadAt: 8424100,
      operationAt: 8424105,
      pointer_base: 8169,
      expected_ram_call: false,
      expected_outer: false,
      expected_category: "excluded",
      expected_matched_rti: true,
      scalar_reason:
        "Both pointer bytes read before pushes; high push overwrites original DP low. Compare pulled captured word with disjoint saved900.",
      witness: null,
    },
    profile: {
      name: "pei-pointer-low-overwritten-by-high-push",
      kind: "pei",
      variant: "overlap-low",
      interrupt: "irq",
      expected: "excluded",
      reason:
        "Both pointer bytes read before pushes; high push overwrites original DP low. Compare pulled captured word with disjoint saved900.",
    },
    analysis: {
      expected: "excluded",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: true,
      category: "excluded",
    },
    sha256: "de241b0ed26e5955f8a8c3933da60268f2c543d7531a40be5cc062fa7b0c95a9",
  },
  {
    name: "pei-pointer-high-overwritten-by-low-push",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 48, 244, 231, 31, 43, 59, 170, 56, 233, 4, 0, 27, 175, 64, 33, 0,
          143, 0, 9, 126, 143, 231, 31, 126, 212, 0, 169, 255, 255, 104, 143, 2,
          9, 126, 154, 175, 2, 9, 126, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162,
          32, 252, 0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424110,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "pei-pointer-high-overwritten-by-low-push",
      fun: 8424064,
      checkpoint: 8424110,
      queryAt: 8424110,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424115,
      childReturn: 8424118,
      body: [
        194, 48, 244, 231, 31, 43, 59, 170, 56, 233, 4, 0, 27, 175, 64, 33, 0,
        143, 0, 9, 126, 143, 231, 31, 126, 212, 0, 169, 255, 255, 104, 143, 2,
        9, 126, 154, 175, 2, 9, 126, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162,
        32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424077,
      storeAt: 8424081,
      pointerStoreAt: 8424085,
      peiAt: 8424089,
      plaAt: 8424094,
      pulledStoreAt: 8424095,
      restoreSPAt: 8424099,
      reloadAt: 8424100,
      operationAt: 8424105,
      pointer_base: 8167,
      expected_ram_call: false,
      expected_outer: false,
      expected_category: "excluded",
      expected_matched_rti: true,
      scalar_reason:
        "High source value must outlive later low push over its original RAM position.",
      witness: null,
    },
    profile: {
      name: "pei-pointer-high-overwritten-by-low-push",
      kind: "pei",
      variant: "overlap-high",
      expected: "excluded",
      reason:
        "High source value must outlive later low push over its original RAM position.",
    },
    analysis: {
      expected: "excluded",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: true,
      category: "excluded",
    },
    sha256: "93ab2a4bd14fae075db76b13bfc21ace36e543c241a8b52a1aca42c98f2a3678",
  },
  {
    name: "pei-rom-independent-control",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 244, 0, 177, 43, 212, 0, 169,
          255, 255, 104, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0,
          18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [13056, [52, 18]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424090,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "pei-rom-independent-control",
      fun: 8424064,
      checkpoint: 8424090,
      queryAt: 8424090,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424095,
      childReturn: 8424098,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 244, 0, 177, 43, 212, 0, 169,
        255, 255, 104, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18,
        107, 219,
      ],
      initialLoadAt: 8424066,
      storeAt: 8424070,
      peiAt: 8424078,
      plaAt: 8424083,
      operationAt: 8424085,
      pointer_base: 45312,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "legal",
      expected_matched_rti: true,
      scalar_reason: "Concrete independent witness retains a nonzero query.",
      witness: {
        pulled: 4660,
        saved_rhs: 0,
        carry: true,
        result: 4660,
      },
    },
    profile: {
      name: "pei-rom-independent-control",
      kind: "pei",
      variant: "rom",
      expected: "legal",
      witness: {
        pulled: 4660,
        saved_rhs: 0,
        carry: true,
        result: 4660,
      },
    },
    analysis: {
      expected: "legal",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "legal",
    },
    sha256: "99b7055587fb3e46eb004758b4439284415aa8613c9f774eda32d5eef9548e7c",
  },
  {
    name: "pei-missing-high-pointer-control",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 226, 32, 169, 52, 143, 255,
          31, 126, 194, 32, 244, 255, 31, 43, 212, 0, 169, 255, 255, 104, 56,
          237, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424100,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "pei-missing-high-pointer-control",
      fun: 8424064,
      checkpoint: 8424100,
      queryAt: 8424100,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424105,
      childReturn: 8424108,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 226, 32, 169, 52, 143, 255, 31,
        126, 194, 32, 244, 255, 31, 43, 212, 0, 169, 255, 255, 104, 56, 237, 0,
        9, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18, 107, 219,
      ],
      initialLoadAt: 8424066,
      storeAt: 8424070,
      peiAt: 8424088,
      plaAt: 8424093,
      operationAt: 8424095,
      pointer_base: 8191,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "legal",
      expected_matched_rti: true,
      scalar_reason: "Concrete independent witness retains a nonzero query.",
      witness: {
        pointer_low: 52,
        unavailable_high: 0,
        saved_rhs: 0,
        carry: true,
        result: 52,
      },
    },
    profile: {
      name: "pei-missing-high-pointer-control",
      kind: "pei",
      variant: "missing",
      expected: "legal",
      witness: {
        pointer_low: 52,
        unavailable_high: 0,
        saved_rhs: 0,
        carry: true,
        result: 52,
      },
    },
    analysis: {
      expected: "legal",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      budget: 256,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "legal",
    },
    sha256: "7743b959a8d1b6670d8aaf77169edefe0a01c298a08b464ef949cc915d069f7a",
  },
  {
    name: "pei-unknown-sp-boundary-control",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 143, 0, 0, 126, 212, 0, 169,
          255, 255, 104, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0,
          18, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424090,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "pei-unknown-sp-boundary-control",
      fun: 8424064,
      checkpoint: 8424090,
      queryAt: 8424090,
      callee: 8391680,
      ram_targets: [8391680],
      rtiAt: 8326675,
      outerCall: 8421514,
      continuation: 8421518,
      childCall: 8424095,
      childReturn: 8424098,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 143, 0, 0, 126, 212, 0, 169,
        255, 255, 104, 56, 237, 0, 9, 226, 48, 208, 1, 219, 162, 32, 252, 0, 18,
        107, 219,
      ],
      initialLoadAt: 8424066,
      storeAt: 8424070,
      pointerStoreAt: 8424074,
      peiAt: 8424078,
      plaAt: 8424083,
      operationAt: 8424085,
      pointer_base: 0,
      expected_ram_call: false,
      expected_outer: false,
      expected_category: "unknown-boundary",
      expected_matched_rti: false,
      scalar_reason:
        "Unknown stack backing grants no protected outer/interrupt frame or guessed return. Do not require a complete RTI/child chain.",
      witness: null,
    },
    profile: {
      name: "pei-unknown-sp-boundary-control",
      kind: "pei",
      variant: "unknown-sp",
      expected: "unknown-boundary",
      reason:
        "Unknown stack backing grants no protected outer/interrupt frame or guessed return. Do not require a complete RTI/child chain.",
    },
    analysis: {
      expected: "unknown-boundary",
      expected_ram_call: false,
      expected_outer: false,
      expected_matched_rti: false,
      budget: 256,
    },
    expected_after: {
      ram_call: false,
      outer: false,
      matched_rti: false,
      category: "unknown-boundary",
    },
    sha256: "de1279aa63ce435a5b531c1986a52d2776715255818f8234c24015736d99eb83",
  },
  {
    name: "qualified-control-pointer",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 201, 0, 12, 208, 8, 162, 0,
          252, 0, 9, 226, 32, 107, 219, 0, 18, 107,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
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
      interrupt_events: [
        {
          before_address: 8424086,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-control-pointer",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 201, 0, 12, 208, 8, 162, 0,
        252, 0, 9, 226, 32, 107, 219,
      ],
      checkpoint: 8424086,
      queryAt: 8424086,
      callee: 8391680,
      outerCall: 8421514,
      continuation: 8421518,
      rtiAt: 8326675,
      initialLoadAt: 8424066,
      storeAt: 8424070,
      qualifierAt: 8424074,
      firstBranch: 8424077,
      operationAt: 8424081,
      reloadAt: null,
      childCall: 8424081,
      childReturn: 8424084,
      pointer_base: 2304,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "discovered",
      expected_matched_rti: true,
      scalar_reason:
        "First equality proves unchanged saved pointer=0C00; actual RAM bytes select RAM RTS in PBR80.",
      witness: {
        original: 3072,
        selected_pointer: 3072,
        callee: 8391680,
      },
    },
    profile: {
      name: "qualified-control-pointer",
      kind: "control-pointer",
      expected: "discovered",
      original: false,
    },
    analysis: {
      expected: "discovered",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      pointer_width: 16,
      scalar_input_count: 65536,
      qualifying_inputs: 1,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "discovered",
    },
    sha256: "57fed74c1d160f32858456dc3f0e8005428c4ec34946515a3de59799cb1f0642",
  },
  {
    name: "qualified-data-pointer",
    patches: [
      [
        512,
        [
          169, 0, 143, 32, 18, 126, 169, 12, 143, 33, 18, 126, 169, 96, 143, 0,
          12, 126, 169, 244, 143, 0, 14, 127, 169, 64, 143, 1, 14, 127, 169, 0,
          143, 2, 14, 127, 169, 43, 143, 3, 14, 127, 169, 226, 143, 4, 14, 127,
          169, 48, 143, 5, 14, 127, 169, 169, 143, 6, 14, 127, 169, 0, 143, 7,
          14, 127, 169, 235, 143, 8, 14, 127, 169, 162, 143, 9, 14, 127, 169,
          85, 143, 10, 14, 127, 169, 160, 143, 11, 14, 127, 169, 102, 143, 12,
          14, 127, 169, 169, 143, 13, 14, 127, 169, 119, 143, 14, 14, 127, 169,
          72, 143, 15, 14, 127, 169, 171, 143, 16, 14, 127, 169, 169, 143, 17,
          14, 127, 169, 64, 143, 18, 14, 127, 169, 64, 143, 19, 14, 127, 34,
          128, 138, 128, 219,
        ],
      ],
      [
        3200,
        [
          194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 201, 32, 18, 208, 14, 178, 0,
          143, 2, 9, 126, 162, 0, 252, 2, 9, 226, 32, 107, 219,
        ],
      ],
      [12800, [92, 0, 14, 127]],
      [33259, [176, 0, 128, 0, 176]],
      [33275, [176, 0, 128, 0, 176]],
    ],
    root: {
      address: 8421376,
      initial_cpu: {
        e: false,
        m: true,
        x: true,
        c: false,
      },
      initial_stack_pointer: 8176,
      initial_direct_page: 2304,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: [
        {
          before_address: 8424092,
          kind: "nmi",
        },
      ],
    },
    meta: {
      name: "qualified-data-pointer",
      fun: 8424064,
      body: [
        194, 32, 175, 64, 33, 0, 143, 0, 9, 126, 201, 32, 18, 208, 14, 178, 0,
        143, 2, 9, 126, 162, 0, 252, 2, 9, 226, 32, 107, 219,
      ],
      checkpoint: 8424092,
      queryAt: 8424092,
      callee: 8391680,
      outerCall: 8421514,
      continuation: 8421518,
      rtiAt: 8326675,
      initialLoadAt: 8424066,
      storeAt: 8424070,
      qualifierAt: 8424074,
      firstBranch: 8424077,
      operationAt: 8424079,
      reloadAt: 8424079,
      childCall: 8424087,
      childReturn: 8424090,
      pointer_base: 2304,
      expected_ram_call: true,
      expected_outer: true,
      expected_category: "discovered",
      expected_matched_rti: true,
      scalar_reason:
        "First equality proves saved pointer=1220; its actual two bytes select RAM table1220 containing0C00.",
      witness: {
        original: 4640,
        selected_pointer: 4640,
        callee: 8391680,
      },
    },
    profile: {
      name: "qualified-data-pointer",
      kind: "data-pointer",
      expected: "discovered",
      original: false,
    },
    analysis: {
      expected: "discovered",
      expected_ram_call: true,
      expected_outer: true,
      expected_matched_rti: true,
      pointer_width: 16,
      scalar_input_count: 65536,
      qualifying_inputs: 1,
    },
    expected_after: {
      ram_call: true,
      outer: true,
      matched_rti: true,
      category: "discovered",
    },
    sha256: "fdc6300d561a84fa1f829e12c3620d01512a5116bfe60a9478b5b15d91e3e088",
  },
];

function program(p) {
  const bytes = snesCartridgeFixture("headered");
  for (const [offset, values] of p.patches) bytes.set(values, offset);
  return {
    bytes,
    root: p.root,
    meta: p.meta,
    profile: p.profile,
    analysis: p.analysis,
  };
}
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const originalCoordinates = {
  "qualified-reload": {
    initialLoadAt: 0x808a80,
    storeAt: 0x808a84,
    qualifierAt: 0x808a88,
    firstBranch: 0x808a8a,
    reloadAt: 0x808a8c,
    operationAt: 0x808a90,
    queryAt: 0x808a92,
    callee: 0x800c00,
    outerCall: 0x80808a,
    continuation: 0x80808e,
    rtiAt: 0x7f0e13,
    childCall: 0x808a97,
    childReturn: 0x808a9a,
  },
  "pei-word-copy": {
    initialLoadAt: 0x808a82,
    storeAt: 0x808a86,
    pointerStoreAt: 0x808a86,
    peiAt: 0x808a8a,
    plaAt: 0x808a8f,
    operationAt: 0x808a91,
    queryAt: 0x808a96,
    callee: 0x800c00,
    outerCall: 0x80808a,
    continuation: 0x80808e,
    rtiAt: 0x7f0e13,
    childCall: 0x808a9b,
    childReturn: 0x808a9e,
    pointer_base: 0,
  },
};
const coordinate = (p, key) =>
  p.meta[key] ?? originalCoordinates[p.name]?.[key];
const golden = {
  "qualified-reload": { support: 8, reload: { known_mask: 255, value: 234 } },
  "pei-word-copy": { support: 8, result: { known_mask: 65535, value: 0 } },
  "qualified-independent-overwrite-control": {
    support: 0x1b,
    reload: { known_mask: 0, value: 0 },
  },
  "qualified-partial-mask-control": {
    support: 0xa,
    reload: { known_mask: 0xf1, value: 0xa1 },
  },
  "qualified-live-x-reload": {
    support: 8,
    reload: { known_mask: 255, value: 234 },
  },
  "qualified-port-advanced-control": {
    support: 2,
    reload: { known_mask: 255, value: 234 },
    second: { known_mask: 255, value: 235 },
  },
  "qualified-word-to-byte-irq": {
    support: 8,
    reload: { known_mask: 255, value: 52 },
  },
  "pei-pointer-low-overwritten-by-high-push": {
    support: 8,
    result: { known_mask: 65535, value: 0 },
  },
  "pei-pointer-high-overwritten-by-low-push": {
    support: 8,
    result: { known_mask: 65535, value: 0 },
  },
  "pei-rom-independent-control": {
    support: 0x101b,
    result: { known_mask: 0, value: 0 },
  },
  "pei-missing-high-pointer-control": {
    support: 0x123b,
    result: { known_mask: 0, value: 0 },
  },
  "qualified-control-pointer": { support: 8 },
  "qualified-data-pointer": {
    support: 2,
    restored_support: 8,
    reload: { known_mask: 65535, value: 0x0c00 },
  },
};
function bits(facts, width) {
  let known_mask = 0,
    value = 0;
  for (let pos = 0; pos < width / 8; pos++) {
    const part = pos === 0 ? "low" : "high",
      scalar = facts["a_" + part],
      b =
        scalar === null
          ? (facts.register_byte_facts?.["a_" + part] ?? {
              known_mask: 0,
              value: 0,
            })
          : { known_mask: 255, value: scalar };
    known_mask |= b.known_mask << (pos * 8);
    value |= b.value << (pos * 8);
  }
  return { known_mask, value };
}
function support(facts, context) {
  let result = 0;
  for (let row = 0; row < 16; row++) {
    if (!((facts.condition_support?.allowed_mask ?? 65535) & (1 << row)))
      continue;
    const f = facts.condition_flags;
    if (context.c !== null && context.c !== Boolean(row & 1)) continue;
    if (f.zero !== null && f.zero !== Boolean(row & 2)) continue;
    if (f.negative !== null && f.negative !== Boolean(row & 4)) continue;
    if (f.overflow !== null && f.overflow !== Boolean(row & 8)) continue;
    result |= 1 << row;
  }
  return result;
}
function producer(g, p) {
  const op = at(g, coordinate(p, "operationAt"))[0];
  assert.ok(op, p.name + " actual producer");
  return op;
}
// Interpret the advertised expression directly, without using the producer's
// projection code. Bit 0 admits a zero contribution; bit 1 admits nonzero.
function zeroContributions(zero, original, negative, overflow) {
  if (zero.kind !== "bit-joint") {
    const definite = zero.kind === "bit-test" ? zero.value : 65535,
      possible =
        zero.kind === "bit-test" ? zero.value | ~zero.known_mask : 65535;
    return original & definite ? 2 : original & possible ? 3 : 1;
  }
  let allZero = true,
    anyNonzero = false;
  for (const [offset, entry] of zero.tables.entries()) {
    const table =
        typeof entry === "number"
          ? entry
          : entry[Number(offset === 6 ? overflow : negative)],
      row =
        ((original >>> offset) & 1) | (((original >>> (offset + 8)) & 1) << 1),
      choices = (table >>> (2 * row)) & 3;
    if (choices === 0) return 0;
    allZero &&= (choices & 1) !== 0;
    anyNonzero ||= (choices & 2) !== 0;
  }
  return Number(allZero) | (Number(anyNonzero) << 1);
}
function verifyReadKnowledge(g, p) {
  const q = golden[p.name];
  if (q === undefined) return;
  const initial = at(g, coordinate(p, "initialLoadAt"))[0],
    word = p.profile.kind !== "qualified" || p.profile.variant === "width";
  assert.ok(initial);
  assert.deepEqual(
    initial.data_reads.map((r) => r.cpu_address),
    word ? [0x2140, 0x2141] : [0x2140],
  );
  assert.ok(
    initial.data_reads.every(
      (r) => r.value === null && r.source === "unavailable",
    ),
  );
  const saved = at(g, coordinate(p, "storeAt"))[0];
  assert.ok(saved);
  for (const index of saved.ram_writes) {
    const w = g.ram_writes[index];
    assert.equal(w.value, null, p.name + " historical unknown store");
    assert.equal(w.source.kind, "register");
  }
  const reloadAt = coordinate(p, "reloadAt");
  if (q.reload && reloadAt !== undefined) {
    const reload = at(g, reloadAt)[0];
    assert.ok(reload);
    const width = p.profile.kind === "data-pointer" ? 16 : 8;
    assert.deepEqual(
      bits(reload.facts_after, width),
      q.reload,
      p.name + " actual qualified reload bits",
    );
    if (p.profile.kind !== "data-pointer") {
      assert.equal(reload.data_reads.length, 1);
      const read = reload.data_reads[0];
      assert.equal(
        read.value,
        null,
        p.name + " historical read remains unknown",
      );
      assert.ok(read.source === "ram" || read.source === "wram-port");
      assert.equal(read.ram_offset, 0x900);
      if (p.profile.variant !== "overwrite")
        assert.equal(read.write_index, saved.ram_writes[0]);
    }
  }
  if (p.profile.variant === "partial") {
    const reload = at(g, reloadAt)[0],
      write = g.ram_writes[saved.ram_writes[0]];
    assert.equal(write.byte_facts.known_mask, 0xf0);
    assert.equal(write.byte_facts.value, 0xa0);
    assert.deepEqual(bits(reload.facts, widthFor(p)), {
      known_mask: 0xf0,
      value: 0xa0,
    });
    assert.equal(reload.facts.condition_flags.zero, false);
    const { zero, ...owner } = reload.facts.condition_value;
    assert.deepEqual(owner, {
      origin_state: at(g, p.meta.qualifierAt)[0].index,
      register: "a",
      width: true,
      value_snapshot: { known_mask: 0xf0, value: 0xa0 },
      negative: false,
    });
    // The expression may retain the original A0..AF input domain. Its
    // contribution still has exactly the literal BIT #01 truth for each byte.
    for (let original = 0xa0; original <= 0xaf; original++)
      assert.equal(
        zeroContributions(zero, original, false, false),
        original & 1 ? 2 : 1,
        p.name + " original BIT #01 truth at " + original,
      );
  }
  if (p.profile.variant === "overwrite") {
    const overwrite = at(g, p.meta.overwriteAt)[0],
      reload = at(g, reloadAt)[0];
    assert.equal(reload.data_reads[0].write_index, overwrite.ram_writes[0]);
    assert.notEqual(reload.data_reads[0].write_index, saved.ram_writes[0]);
  }
  if (p.profile.variant === "live-x") {
    const reload = at(g, reloadAt)[0];
    assert.equal(reload.facts.x_value, 234);
    assert.equal(reload.facts.a_low, null);
    assert.equal(reload.facts_after.a_low, 234);
  }
  if (p.profile.variant === "width") {
    const reload = at(g, reloadAt)[0];
    assert.equal(reload.context.m, true);
    assert.equal(reload.facts.a_high, 0x12);
    assert.equal(reload.facts_after.a_high, 0x12);
  }
  if (p.profile.variant === "port") {
    const first = at(g, reloadAt)[0],
      second = at(g, p.meta.secondReadAt)[0];
    assert.equal(first.data_reads[0].source, "wram-port");
    assert.equal(first.data_reads[0].ram_offset, 0x900);
    assert.equal(second.data_reads[0].source, "wram-port");
    assert.equal(second.data_reads[0].ram_offset, 0x901);
    assert.equal(second.data_reads[0].value, 0xeb);
    assert.deepEqual(bits(second.facts_after, 8), q.second);
  }
  const op = producer(g, p);
  assert.equal(
    support(op.facts_after, op.instruction.context_after),
    q.support,
    p.name + " complete producer flags",
  );
  if (q.result)
    assert.deepEqual(
      bits(op.facts_after, 16),
      q.result,
      p.name + " complete arithmetic result bits",
    );
}
const widthFor = (p) => (p.profile.kind === "data-pointer" ? 16 : 8);
function verifyPei(g, p) {
  if (p.profile.kind !== "pei" || p.profile.variant === "unknown-sp") return;
  const pei = at(g, coordinate(p, "peiAt"))[0],
    pla = at(g, coordinate(p, "plaAt"))[0];
  assert.ok(pei);
  assert.ok(pla);
  assert.equal(pei.instruction.mnemonic, "PEI");
  assert.equal(pla.instruction.mnemonic, "PLA");
  assert.ok(pei.data_pointer);
  assert.equal(pei.data_pointer.base_address, coordinate(p, "pointer_base"));
  assert.equal(pei.data_pointer.source_bytes.length, 2);
  assert.equal(pei.ram_writes.length, 2);
  assert.equal(pla.data_reads.length, 2);
  const pointer = pei.data_pointer.source_bytes,
    writes = pei.ram_writes.map((i) => g.ram_writes[i]);
  for (let i = 0; i < 2; i++) {
    assert.equal(writes[i].state_index, pei.index);
    assert.equal(writes[i].value, pointer[1 - i].value);
    assert.equal(writes[i].source.kind, "stack");
    const byte = g.stack_bytes[writes[i].source.stack_index];
    assert.equal(byte.role, "data");
    assert.equal(byte.frame_index, null);
    assert.equal(byte.register_source, undefined);
    assert.equal(pla.data_reads[i].write_index, writes[1 - i].index);
  }
  assert.deepEqual(
    writes.map((w) => w.cpu_address),
    [pei.facts.sp_value, (pei.facts.sp_value - 1) & 65535],
  );
  assert.equal(pla.facts_after.sp_value, pei.facts.sp_value);
  if (p.profile.variant === "rom") {
    assert.ok(pointer.every((r) => r.source === "rom"));
    assert.deepEqual(
      pointer.map((r) => r.cpu_address),
      [0xb100, 0xb101],
    );
    assert.deepEqual(
      pointer.map((r) => r.value),
      [0x34, 0x12],
    );
    assert.deepEqual(bits(pla.facts_after, 16), {
      known_mask: 65535,
      value: 0x1234,
    });
  } else if (p.profile.variant === "missing") {
    assert.equal(pointer[0].source, "ram");
    assert.equal(pointer[0].cpu_address, 0x1fff);
    assert.equal(pointer[0].value, 0x34);
    assert.equal(pointer[1].source, "unavailable");
    assert.equal(pointer[1].cpu_address, 0x2000);
    assert.equal(pointer[1].value, null);
    assert.deepEqual(bits(pla.facts_after, 16), {
      known_mask: 255,
      value: 0x34,
    });
  } else {
    assert.ok(pointer.every((r) => r.source === "ram" && r.value === null));
    assert.equal(pla.facts.a_low, 255);
    assert.equal(pla.facts.a_high, 255);
    assert.deepEqual(bits(pla.facts_after, 16), { known_mask: 0, value: 0 });
    const rhs = producer(g, p).data_reads;
    assert.ok(rhs.every((r) => r.source === "ram" && r.value === null));
  }
  if (
    p.profile.variant === "overlap-low" ||
    p.profile.variant === "overlap-high"
  ) {
    const overlap = p.profile.variant === "overlap-low" ? 0 : 1;
    assert.equal(
      pointer[overlap].cpu_address,
      writes[overlap === 0 ? 0 : 1].cpu_address,
    );
    assert.notEqual(
      pointer[overlap].write_index,
      writes[overlap === 0 ? 0 : 1].index,
    );
    assert.ok(
      pointer.every((r) => r.write_index < pei.ram_writes[0]),
      p.name + " pointer latched before both writes",
    );
    const restored = at(g, p.meta.restoreSPAt)[0];
    assert.equal(restored.instruction.mnemonic, "TXS");
    assert.equal(restored.facts.x_value, 0x1fed);
    assert.equal(restored.facts_after.sp_value, 0x1fed);
  }
}
function verifyPointer(g, p) {
  if (!["control-pointer", "data-pointer"].includes(p.profile.kind)) return;
  const call = at(g, p.meta.childCall)[0];
  assert.ok(call);
  assert.equal(call.facts.x_value, 0);
  const pointer = g.indirect_pointers.find((r) => r.state_index === call.index);
  assert.ok(pointer);
  assert.equal(pointer.target_address, 0x800c00);
  if (p.profile.kind === "control-pointer") {
    assert.deepEqual(
      pointer.source_bytes.map((r) => r.ram_offset),
      [0x900, 0x901],
    );
    assert.ok(
      pointer.source_bytes.every((r) => r.source === "ram" && r.value === null),
    );
    assert.deepEqual(bits(call.facts, 16), { known_mask: 65535, value: 0xc00 });
  } else {
    const load = producer(g, p);
    assert.equal(load.data_pointer.value, 0x1220);
    assert.equal(load.data_pointer.data_address, 0x1220);
    assert.deepEqual(
      load.data_pointer.source_bytes.map((r) => r.ram_offset),
      [0x900, 0x901],
    );
    assert.ok(
      load.data_pointer.source_bytes.every(
        (r) => r.source === "ram" && r.value === null,
      ),
    );
    assert.deepEqual(
      load.data_reads.map((r) => r.cpu_address),
      [0x1220, 0x1221],
    );
    assert.deepEqual(
      load.data_reads.map((r) => r.value),
      [0, 12],
    );
    assert.deepEqual(
      pointer.source_bytes.map((r) => r.ram_offset),
      [0x902, 0x903],
    );
  }
  for (const byte of pointer.source_bytes) {
    assert.equal(byte.source, "ram");
    assert.notEqual(byte.write_index, null);
    assert.ok(g.ram_writes[byte.write_index]);
  }
}
function verifyReturns(g, p) {
  const callee = coordinate(p, "callee"),
    outerAddress = coordinate(p, "continuation"),
    returns = g.edges.filter(
      (e) => e.kind === "return" && e.admission === "followed",
    ),
    expected = p.expected_after.ram_call;
  assert.equal(
    at(g, callee).length > 0,
    expected,
    p.name + " actual RAM target",
  );
  assert.equal(
    at(g, outerAddress).length > 0,
    p.expected_after.outer,
    p.name + " actual outer continuation",
  );
  if (p.profile.expected === "unknown-boundary") {
    assert.equal(g.call_frames.length, 0);
    assert.equal(returns.length, 0);
    assert.ok(g.frontiers.some((f) => f.reason === "return-target"));
    assert.ok(g.frontiers.some((f) => f.reason === "call-return-context"));
    assert.ok(
      g.frontiers.some(
        (f) => f.reason === "unmapped-source" && f.address === 0x7f0e00,
      ),
    );
    return;
  }
  const outer = g.call_frames.find(
    (f) => g.states[f.call_state].address === coordinate(p, "outerCall"),
  );
  assert.ok(outer);
  assert.equal(outer.kind, "rtl");
  assert.equal(outer.parent_frame, null);
  assert.equal(outer.return_address, outerAddress);
  const rti = at(g, coordinate(p, "rtiAt"))[0];
  assert.ok(rti);
  const edge = returns.find((e) => e.from_state === rti.index);
  assert.ok(edge);
  assert.notEqual(edge.frame_index, null);
  const interrupt = g.call_frames[edge.frame_index];
  assert.equal(interrupt.kind, "rti");
  assert.equal(interrupt.parent_frame, outer.index);
  assert.equal(edge.target_address, p.meta.checkpoint);
  assert.deepEqual(edge.stack_reads, [...interrupt.stack_indices].reverse());
  const P = g.stack_bytes[edge.stack_reads[0]],
    read = rti.data_reads[0];
  assert.equal(P.role, "interrupt-status");
  assert.equal(P.physical_address, 0x1fea);
  assert.equal(read.cpu_address, P.physical_address);
  assert.equal(read.source, "ram");
  assert.equal(g.ram_writes[read.write_index].source.stack_index, P.index);
  const saved = g.states[P.origin_state],
    restoredSupport = golden[p.name].restored_support ?? golden[p.name].support;
  assert.equal(saved.status, "interrupt-entry");
  assert.equal(saved.interrupt_frame, interrupt.index);
  assert.deepEqual(P.status_context, saved.context);
  assert.deepEqual(P.status_condition_flags, saved.facts.condition_flags);
  assert.equal(support(saved.facts, saved.context), restoredSupport);
  assert.equal(
    support(rti.facts_after, rti.instruction.context_after),
    restoredSupport,
    p.name + " restores the actual saved P flags",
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
  assert.equal(
    returns.some(
      (e) => e.frame_index === outer.index && e.target_address === outerAddress,
    ),
    p.expected_after.outer,
  );
  const childCall = coordinate(p, "childCall"),
    childReturn = coordinate(p, "childReturn");
  for (const call of at(g, childCall)) {
    if (!expected) assert.fail(p.name + " impossible child call");
    const frame = g.call_frames.find((f) => f.call_state === call.index);
    assert.ok(frame);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.parent_frame, outer.index);
    assert.equal(frame.return_address, childReturn);
    assert.ok(
      returns.some(
        (e) =>
          e.frame_index === frame.index && e.target_address === childReturn,
      ),
    );
  }
  if (expected) {
    assert.ok(
      returns.some(
        (e) => g.states[e.from_state].instruction?.mnemonic === "RTS",
      ),
    );
    for (const ram of at(g, callee)) {
      const byte = ram.instruction.source_bytes[0];
      assert.equal(ram.instruction.mnemonic, "RTS");
      assert.equal(byte.source, "ram");
      assert.equal(byte.value, 0x60);
      assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
    }
  }
  const branch = at(g, p.meta.checkpoint)[0];
  if (branch.instruction.mnemonic === "BNE") {
    const taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    );
    assert.ok(taken);
    assert.equal(taken.admission, expected ? "followed" : "excluded");
    if (!expected) assert.equal(taken.to_state, null);
  }
}
function cutoff(g, p) {
  const name = {
    "qualified-reload": "reloadAt",
    "pei-word-copy": "peiAt",
    "pei-pointer-low-overwritten-by-high-push": "plaAt",
    "qualified-word-to-byte-irq": "rtiAt",
    "qualified-control-pointer": "childCall",
  }[p.name];
  return name === undefined ? [] : [at(g, coordinate(p, name))[0]];
}
/** Qualified read payloads and actual pointer/PEI consumers retain their original physical witnesses. */
export async function verifyPackageSnesReadKnowledge(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 256, suffix = "") => {
    const path = join(
      workspace,
      `literal-read-knowledge-${p.name}${suffix}.smc`,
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
    verifyReadKnowledge(g, p);
    verifyPei(g, p);
    verifyPointer(g, p);
    verifyReturns(g, p);
    for (const state of cutoff(g, p)) {
      assert.ok(state);
      cuts.push({ p, c, state });
    }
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
          s.facts.stack_index === state.facts.stack_index &&
          s.facts.frame_index === state.facts.frame_index;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(
        g.states.some((s) => s.status === "decoded" && match(s)),
        after,
      );
      if (!after)
        assert.ok(g.states.some((s) => s.status === "pending" && match(s)));
      assert.equal(at(g, coordinate(p, "continuation")).length, 0);
      assert.equal(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.target_address === coordinate(p, "continuation"),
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
