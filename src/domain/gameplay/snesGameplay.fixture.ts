import { createHash } from "node:crypto";
import { snesCartridgeFixture } from "../snes.fixture.js";
import { parseSnesRom } from "../snes.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import {
  discoverSnesCode,
  type SnesDiscoveryRoot,
} from "../snesCodeDiscoveryDerivation.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscoveryReport,
} from "../snesCodeDiscovery.js";
import { err, ok } from "../result.js";

export const snesGameplayFlowFixtureCases = {
  "flow-button": {
    program: [
      0xad, 0x18, 0x42, 0x29, 0x80, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 0x80, 0xd0, 1,
      0xdb, 0xdb,
    ],
    input_address: 0x808000,
    input_write_address: 0x808005,
    write_address: 0x808005,
    read_address: 0x808008,
    branch_address: 0x80800d,
    ram_offset: 0x900,
  },
  "flow-input": {
    program: [
      0xad, 0x18, 0x42, 0x29, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 1, 0xd0, 1, 0xdb,
      0xdb,
    ],
    input_address: 0x808000,
    input_write_address: 0x808005,
    write_address: 0x808005,
    read_address: 0x808008,
    branch_address: 0x80800d,
    ram_offset: 0x900,
  },
  "flow-constant-overwrite": {
    program: [
      0xad, 0x18, 0x42, 0x29, 1, 0x8d, 0, 9, 0xa9, 1, 0x8d, 0, 9, 0xa9, 1, 0x8d,
      0, 9, 0xad, 0, 9, 0xc9, 1, 0xd0, 1, 0xdb, 0xdb,
    ],
    input_address: 0x808000,
    input_write_address: 0x808005,
    write_address: 0x80800f,
    read_address: 0x808012,
    branch_address: 0x808017,
    ram_offset: 0x900,
  },
} as const;

export type SnesGameplayFixtureKind =
  | keyof typeof snesGameplayFlowFixtureCases
  | "threshold"
  | "word-step"
  | "stack-input"
  | "overlapping-contexts"
  | "wrapped-sign"
  | "dma-byte"
  | "partial-bits"
  | "ram-code"
  | "subject-operands"
  | "input-mask"
  | "input-mask-compare"
  | "input-overwrite"
  | "input-register-overwrite"
  | "input-branch-boundary"
  | "input-phase-boundary"
  | "subject-input-rhs"
  | "subject-bit"
  | "subject-adc-input"
  | "subject-adc-ram"
  | "predicate-cpx"
  | "predicate-cpy-word"
  | "predicate-partial"
  | "predicate-word-sign"
  | "predicate-word-wrapped"
  | "predicate-bit-immediate"
  | "predicate-bit-independent-n"
  | "predicate-bit-coordinates"
  | "predicate-tsb"
  | "predicate-trb"
  | "predicate-memory-n"
  | "predicate-memory-v"
  | "input-state-copy"
  | "input-state-index"
  | "input-state-word"
  | "input-state-xba"
  | "input-state-mask-xba"
  | "input-state-and-ff"
  | "input-state-and-zero"
  | "input-state-clobber"
  | "input-state-ambiguous"
  | "input-state-branch"
  | "input-state-call"
  | "input-state-phase"
  | "flow-word-xba"
  | "flow-rmw"
  | "flow-disjoint"
  | "flow-overlap"
  | "flow-before-invalidation"
  | "flow-after-invalidation"
  | "flow-branch"
  | "flow-call"
  | "flow-stack"
  | "flow-phase"
  | "flow-mvn"
  | "flow-roots"
  | "flag-cpx-byte"
  | "flag-cpx-word"
  | "flag-cpy-byte"
  | "flag-cpy-word"
  | "flag-carry-history"
  | "flag-cell-history"
  | "flag-same-nz"
  | "flag-same-carry"
  | "flag-preserve-zero"
  | "flag-preserve-carry"
  | "flag-rep-preserve"
  | "flag-sep-zero"
  | "flag-rep-negative"
  | "flag-sep-overflow"
  | "flag-overflow-unknown"
  | "flag-bit-carry"
  | "flag-branch-boundary"
  | "flag-call-boundary"
  | "flag-stack-boundary"
  | "flag-phase"
  | "flag-roots"
  | "flag-partial-operand"
  | "flag-unknown-operand";
const subjectPrograms: Partial<
  Record<SnesGameplayFixtureKind, readonly number[]>
> = {
  "flow-button": snesGameplayFlowFixtureCases["flow-button"].program,
  "flow-input": snesGameplayFlowFixtureCases["flow-input"].program,
  "flow-constant-overwrite":
    snesGameplayFlowFixtureCases["flow-constant-overwrite"].program,
  "subject-operands": [0xad, 0, 9, 0xcd, 1, 9, 0x90, 1, 0xdb, 0xdb],
  "subject-input-rhs": [0xad, 0, 9, 0xcd, 0x18, 0x42, 0x90, 1, 0xdb, 0xdb],
  "subject-bit": [0xad, 0, 9, 0x2c, 1, 9, 0xf0, 1, 0xdb, 0xdb],
  "subject-adc-input": [
    0xd8, 0xa9, 0x7f, 0x18, 0x6d, 0x18, 0x42, 0x30, 1, 0xdb, 0xdb,
  ],
  "subject-adc-ram": [0xd8, 0xa9, 0x7f, 0x18, 0x6d, 0, 9, 0x30, 1, 0xdb, 0xdb],
  "predicate-cpx": [0xae, 0, 9, 0xe0, 0x80, 0xf0, 1, 0xdb, 0xdb],
  "predicate-cpy-word": [
    0xc2, 0x10, 0xac, 0, 9, 0xc0, 0, 0x80, 0xd0, 1, 0xdb, 0xdb,
  ],
  "predicate-partial": [
    0xad, 0x18, 0x42, 0x09, 0xa0, 0x8d, 0, 9, 0xad, 0x19, 0x42, 0xcd, 0, 9,
    0x90, 1, 0xdb, 0xdb,
  ],
  "predicate-word-sign": [0xc2, 0x20, 0xad, 0, 9, 0x30, 1, 0xdb, 0xdb],
  "predicate-word-wrapped": [
    0xc2, 0x20, 0xad, 0, 9, 0xc9, 0, 0x80, 0x30, 1, 0xdb, 0xdb,
  ],
  "predicate-bit-immediate": [0xad, 0, 9, 0x89, 0x10, 0xf0, 1, 0xdb, 0xdb],
  "predicate-bit-independent-n": [0xad, 0, 9, 0x89, 0x10, 0x30, 1, 0xdb, 0xdb],
  "predicate-bit-coordinates": [
    0xc2, 0x20, 0xad, 0x18, 0x42, 0xe2, 0x20, 0xeb, 0x8d, 0, 9, 0xeb, 0x2c, 0,
    9, 0xf0, 1, 0xdb, 0xdb,
  ],
  "predicate-tsb": [
    0xa9, 0x10, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0x0c, 0, 9, 0xf0, 1, 0xdb, 0xdb,
  ],
  "predicate-trb": [
    0xa9, 0x10, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0x1c, 0, 9, 0xf0, 1, 0xdb, 0xdb,
  ],
  "predicate-memory-n": [0xad, 0, 9, 0x2c, 1, 9, 0x30, 1, 0xdb, 0xdb],
  "predicate-memory-v": [0xad, 0, 9, 0x2c, 1, 9, 0x70, 1, 0xdb, 0xdb],
  "input-state-copy": [0xad, 0x18, 0x42, 0x8d, 0, 9, 0xdb],
  "input-state-index": [0xad, 0x18, 0x42, 0xa8, 0x8c, 0, 9, 0xdb],
  "input-state-word": [0xc2, 0x20, 0xad, 0x18, 0x42, 0x8d, 0, 9, 0xdb],
  "input-state-xba": [0xc2, 0x20, 0xad, 0x18, 0x42, 0xeb, 0x8d, 0, 9, 0xdb],
  "input-state-mask-xba": [
    0xc2, 0x20, 0xad, 0x18, 0x42, 0x29, 0xf0, 0x0f, 0xeb, 0x8d, 0, 9, 0xdb,
  ],
  "input-state-and-ff": [0xad, 0x18, 0x42, 0x29, 0xff, 0x8d, 0, 9, 0xdb],
  "input-state-and-zero": [0xad, 0x18, 0x42, 0x29, 0, 0x8d, 0, 9, 0xdb],
  "input-state-clobber": [0xad, 0x18, 0x42, 0x09, 1, 0x8d, 0, 9, 0xdb],
  "input-state-ambiguous": [0xad, 0x18, 0x42, 0x9d, 0, 9, 0xdb],
  "input-state-branch": [0xad, 0x18, 0x42, 0xf0, 1, 0xea, 0x8d, 0, 9, 0xdb],
  "input-state-call": [
    0xad, 0x18, 0x42, 0x20, 0x0a, 0x80, 0x8d, 0, 9, 0xdb, 0x60,
  ],
  "flow-word-xba": [
    0xc2, 0x20, 0xad, 0x18, 0x42, 0x29, 0xf0, 0x0f, 0xeb, 0x8d, 0, 9, 0xad, 0,
    9, 0xc9, 0, 0, 0xd0, 1, 0xdb, 0xdb,
  ],
  "flow-rmw": [
    0xc2, 0x20, 0xa9, 0x34, 0x12, 0x8d, 0, 9, 0xee, 0, 9, 0xad, 0, 9, 0xdb,
  ],
  "flow-disjoint": [
    0xa9, 1, 0x8d, 0, 9, 0xa9, 2, 0x9d, 0, 0x10, 0xad, 0, 9, 0xdb,
  ],
  "flow-overlap": [0xa9, 1, 0x8d, 0, 9, 0xa9, 2, 0x9d, 0, 9, 0xad, 0, 9, 0xdb],
  "flow-before-invalidation": [
    0xc2, 0x20, 0xee, 0xff, 0x1f, 0xe2, 0x20, 0xad, 0xff, 0x1f, 0xdb,
  ],
  "flow-after-invalidation": [
    0xc2, 0x20, 0xad, 0x18, 0x42, 0x8d, 0xff, 0x1f, 0xe2, 0x20, 0xad, 0xff,
    0x1f, 0xdb,
  ],
  "flow-branch": [
    0xa9, 1, 0x8d, 0, 9, 0xad, 0x18, 0x42, 0xf0, 1, 0xea, 0xad, 0, 9, 0xdb,
  ],
  "flow-call": [0xa9, 1, 0x8d, 0, 9, 0x20, 0x0c, 0x80, 0xad, 0, 9, 0xdb, 0x60],
  "flow-stack": [0xa9, 1, 0x8d, 0, 9, 0x48, 0x68, 0xad, 0, 9, 0xdb],
  "flow-roots": [0xa9, 1, 0x8d, 0, 9, 0xad, 0, 9, 0xdb],
  "flow-mvn": [
    0xc2, 0x30, 0xa9, 0, 0, 0xa0, 0, 9, 0x54, 0x7e, 0x40, 0xad, 0, 9, 0xdb,
  ],
  "flag-cpx-byte": [
    0xa9, 1, 0x8d, 0, 9, 0xae, 0, 9, 0xe0, 1, 0xd0, 1, 0xdb, 0xdb,
  ],
  "flag-cpx-word": [
    0xc2, 0x10, 0xa2, 0x34, 0x12, 0x8e, 0, 9, 0xae, 0, 9, 0xe0, 0x34, 0x12,
    0xd0, 1, 0xdb, 0xdb,
  ],
  "flag-cpy-byte": [
    0xa9, 1, 0x8d, 0, 9, 0xac, 0, 9, 0xc0, 1, 0xd0, 1, 0xdb, 0xdb,
  ],
  "flag-cpy-word": [
    0xc2, 0x10, 0xa0, 0x34, 0x12, 0x8c, 0, 9, 0xac, 0, 9, 0xc0, 0x34, 0x12,
    0xd0, 1, 0xdb, 0xdb,
  ],
  "flag-carry-history": [
    0xa9, 5, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 4, 0xa9, 0, 0xb0, 1, 0xdb, 0xdb,
  ],
  "flag-cell-history": [
    0xa9, 5, 0x8d, 0, 9, 0xad, 0, 9, 0xc9, 5, 0x9c, 0, 9, 0xf0, 1, 0xdb, 0xdb,
  ],
  "flag-same-nz": [0xa9, 1, 0xc9, 1, 0xa9, 0, 0xf0, 1, 0xdb, 0xdb],
  "flag-same-carry": [0xa9, 0, 0xc9, 1, 0x18, 0x90, 1, 0xdb, 0xdb],
  "flag-preserve-zero": [0xa9, 1, 0xc9, 1, 0x18, 0xf0, 1, 0xdb, 0xdb],
  "flag-preserve-carry": [0xa9, 1, 0xc9, 1, 0xb8, 0xb0, 1, 0xdb, 0xdb],
  "flag-rep-preserve": [0xa9, 1, 0xc9, 1, 0xc2, 1, 0xf0, 1, 0xdb, 0xdb],
  "flag-sep-zero": [0xa9, 1, 0xc9, 1, 0xe2, 2, 0xf0, 1, 0xdb, 0xdb],
  "flag-rep-negative": [0xa9, 1, 0xc9, 1, 0xc2, 0x80, 0x10, 1, 0xdb, 0xdb],
  "flag-sep-overflow": [0xa9, 1, 0xc9, 1, 0xe2, 0x40, 0xb0, 1, 0xdb, 0xdb],
  "flag-overflow-unknown": [0xa9, 1, 0xc9, 1, 0xe2, 0x40, 0x70, 1, 0xdb, 0xdb],
  "flag-bit-carry": [0xa9, 1, 0xc9, 1, 0x89, 0, 0xb0, 1, 0xdb, 0xdb],
  "flag-branch-boundary": [
    0xa9, 1, 0xc9, 1, 0xf0, 1, 0xea, 0xb0, 1, 0xdb, 0xdb,
  ],
  "flag-call-boundary": [
    0xa9, 1, 0xc9, 1, 0x20, 0x0b, 0x80, 0xb0, 1, 0xdb, 0xdb, 0x60,
  ],
  "flag-stack-boundary": [0xa9, 1, 0xc9, 1, 0x48, 0x68, 0xb0, 1, 0xdb, 0xdb],
  "flag-roots": [0xa9, 1, 0xc9, 1, 0xb0, 1, 0xdb, 0xdb],
  "flag-partial-operand": [
    0xad, 0x18, 0x42, 0x09, 0x80, 0x8d, 0, 9, 0xa9, 0, 0xcd, 0, 9, 0x9c, 0, 9,
    0x90, 1, 0xdb, 0xdb,
  ],
  "flag-unknown-operand": [0xa9, 0xff, 0xcd, 0, 9, 0xb0, 1, 0xdb, 0xdb],
};
const store = (address: number, value: number) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const phaseTails: Partial<Record<SnesGameplayFixtureKind, readonly number[]>> =
  {
    "flow-phase": [0xad, 0, 9, 0xdb],
    "input-state-phase": [0x8e, 4, 9, 0xdb],
    "input-phase-boundary": [0xe0, 5, 0x90, 1, 0xdb, 0xdb],
    "flag-phase": [0xb0, 1, 0xdb, 0xdb],
  };
const phasePrefixes: Partial<
  Record<SnesGameplayFixtureKind, readonly number[]>
> = {
  "flow-phase": [0xa9, 1, 0x8d, 0, 9],
  "flag-phase": [0xa9, 1, 0xc9, 1],
};
/** Independent literal machine rules; this is not a commercial game or gameplay observation. */
export const snesGameplayFixtureBytes = (
  kind: SnesGameplayFixtureKind = "threshold",
) => {
  const bytes = snesCartridgeFixture({ copierHeader: true }),
    literal = subjectPrograms[kind];
  let program: number[];
  if (literal !== undefined) program = [...literal];
  else if (kind === "word-step")
    program = [
      0xc2, 0x20, 0xad, 2, 9, 0xc9, 5, 0, 0x90, 1, 0xdb, 0xee, 2, 9, 0xdb,
    ];
  else if (kind === "stack-input")
    program = [0xad, 0x16, 0x40, 0x48, 0x68, 0x8d, 4, 9, 0xdb];
  else if (kind === "overlapping-contexts") program = [0xa9, 0xdb, 0xdb, 0xdb];
  else if (kind === "partial-bits")
    program = [0xad, 0x18, 0x42, 0x09, 0xa0, 0x8d, 6, 9, 0xad, 6, 9, 0xdb];
  else if (kind === "ram-code")
    program = [0xa9, 0xdb, 0x8f, 0, 0x0c, 0x7e, 0x5c, 0, 0x0c, 0x7e];
  else if (kind === "input-mask")
    program = [0xad, 0x18, 0x42, 0x29, 0x10, 0xf0, 1, 0xdb, 0xdb];
  else if (kind === "input-mask-compare")
    program = [0xad, 0x18, 0x42, 0x29, 0x10, 0xc9, 0x10, 0xf0, 1, 0xdb, 0xdb];
  else if (kind === "input-overwrite")
    program = [
      0xad, 0x18, 0x42, 0x29, 0xfe, 0x8d, 0, 9, 0xad, 0x19, 0x42, 0x29, 0xfe,
      0x8d, 0, 9, 0xad, 0, 9, 0xc9, 0x80, 0x90, 1, 0xdb, 0xdb,
    ];
  else if (kind === "input-register-overwrite")
    program = [0xad, 0x18, 0x42, 0xa9, 1, 0xc9, 2, 0x90, 1, 0xdb, 0xdb];
  else if (kind === "input-branch-boundary")
    program = [
      0xad, 0x18, 0x42, 0x29, 0x10, 0xf0, 1, 0xea, 0xc9, 1, 0x90, 1, 0xdb, 0xdb,
    ];
  else if (
    [
      "dma-byte",
      "input-phase-boundary",
      "input-state-phase",
      "flow-phase",
      "flag-phase",
    ].includes(kind)
  ) {
    const configuration = [
      [0x420c, 0],
      [0x2181, 5],
      [0x2182, 9],
      [0x2183, 0],
      [0x4300, 0],
      [0x4301, 0x80],
      [0x4302, 0],
      [0x4303, 0x92],
      [0x4304, 0x80],
      [0x4305, 1],
      [0x4306, 0],
      [0x420b, 1],
    ];
    program =
      kind === "dma-byte"
        ? [
            ...configuration.flatMap(([address, value]) =>
              store(address!, value!),
            ),
            0xdb,
          ]
        : [
            ...configuration
              .slice(0, -1)
              .flatMap(([address, value]) => store(address!, value!)),
            ...(phasePrefixes[kind] ?? [0xae, 0x18, 0x42]),
            ...store(0x420b, 1),
            ...(phaseTails[kind] ?? []),
          ];
    bytes[512 + 0x1200] = 7;
  } else
    program = [
      0xad,
      0x18,
      0x42,
      0x8d,
      0,
      9,
      0xad,
      0,
      9,
      0xc9,
      5,
      kind === "wrapped-sign" ? 0x30 : 0x90,
      6,
      0xa9,
      1,
      0x8d,
      1,
      9,
      0xdb,
      0xee,
      0,
      9,
      0xdb,
    ];
  bytes.set(program, 512);
  return {
    bytes,
    program,
    root: 0x808000,
    branch: kind === "word-step" ? 0x808008 : 0x80800b,
    low_write: kind === "word-step" ? 0x80800b : 0x808013,
    high_write: 0x80800f,
  };
};
export async function snesGameplayFixture(
  kind: SnesGameplayFixtureKind = "threshold",
  maxWorkItems = 128,
): Promise<{
  report: SnesCodeDiscoveryReport;
  expected: ReturnType<typeof snesGameplayFixtureBytes>;
}> {
  const expected = snesGameplayFixtureBytes(kind),
    parsed = parseSnesRom(expected.bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const root: SnesDiscoveryRoot = {
    address: expected.root,
    entry_source: "caller",
    context: { e: false, m: true, x: true, c: null },
    stack_pointer: 0x1ff0,
    data_bank: 0,
    direct_page: 0,
    interrupt_events: [],
    hdma_events: [],
  };
  const discovery = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(parsed.value, address);
      return mapped.status === "rom"
        ? ok({
            value: expected.bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside the literal cartridge ROM");
    },
    kind === "flag-roots"
      ? [
          root,
          { ...root, address: 0x808004, context: { ...root.context, c: true } },
        ]
      : kind === "flow-roots"
        ? [root, { ...root, address: 0x808005 }]
        : kind === "overlapping-contexts"
          ? [root, { ...root, context: { ...root.context, m: false } }]
          : [root],
    { maxWorkItems },
  );
  return {
    expected,
    report: snesCodeDiscoveryReportSchema.parse({
      cartridge: {
        artifact: {
          path: `/synthetic/snes-gameplay-${kind}.smc`,
          bytes: expected.bytes.length,
          sha256: createHash("sha256").update(expected.bytes).digest("hex"),
        },
        header: parsed.value,
        address_lookup: null,
        offset_lookup: null,
        limitations: [
          "In-memory synthetic machine-rule fixture; no real game or player input is implied.",
        ],
      },
      discovery: { ...discovery, status: "derived" },
    }),
  };
}
