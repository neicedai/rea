import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

export async function verifyPackageSnesConditions(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-conditions-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const state of graph.states) {
      const check = (byte) => {
        if (byte.file_offset !== undefined)
          assert.equal(bytes[byte.file_offset], byte.value);
      };
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
      state.data_pointer?.source_bytes.forEach(check);
    }
    assert.deepEqual(await readFile(path), bytes);
    return graph;
  };
  const states = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const at = (graph, address) => {
    const state = states(graph, address)[0];
    assert(state, `Missing decoded ${address.toString(16)}`);
    return state;
  };
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const flags = (state) => {
    const flag = state.facts_after.condition_flags;
    return [flag.negative, flag.zero, flag.overflow];
  };
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const trace = async (name, rows, extra = {}) => {
    const graph = await run(
      name,
      [[0x8000, [...rows.flatMap(([code]) => code), 0xdb]]],
      [root(extra)],
    );
    let address = 0x808000;
    for (const [code, expected] of rows) {
      if (expected) assert.deepEqual(flags(at(graph, address)), expected);
      address += code.length;
    }
  };
  const zero = await run("zero", [[0x8000, [0xa9, 0, 0xf0, 1, 0xea, 0xdb]]]);
  assert.equal(states(zero, 0x808004).length, 0);
  assert.deepEqual(flags(at(zero, 0x808000)), [false, true, null]);
  assert.equal(
    zero.edges.filter((edge) => edge.admission === "excluded").length,
    1,
  );
  const branches = [
    [0x90, "carry", false],
    [0xb0, "carry", true],
    [0xf0, "zero", true],
    [0xd0, "zero", false],
    [0x30, "negative", true],
    [0x10, "negative", false],
    [0x70, "overflow", true],
    [0x50, "overflow", false],
  ];
  const pieces = branches.map(([opcode], index) => [
    0x8000 + index * 32,
    [opcode, 1, 0xea, 0xdb],
  ]);
  const known = await run(
    "known-branches",
    pieces,
    branches.map((_, index) =>
      root({
        address: 0x808000 + index * 32,
        initial_cpu: { e: false, m: true, x: true, c: true },
        initial_condition_flags: { negative: true, zero: true, overflow: true },
      }),
    ),
  );
  for (const [index, [, , taken]] of branches.entries()) {
    const address = 0x808000 + index * 32;
    assert.equal(states(known, address + 2).length, taken ? 0 : 1);
    const edges = known.edges.filter(
      (edge) => edge.from_state === at(known, address).index,
    );
    assert.deepEqual(
      edges.map((edge) => edge.admission),
      taken ? ["followed", "excluded"] : ["excluded", "followed"],
    );
  }
  const unknown = await run(
    "unknown-branches",
    pieces,
    branches.map((_, index) => root({ address: 0x808000 + index * 32 })),
  );
  assert.equal(unknown.coverage.excluded_edges, 0);
  for (const [index, [, field]] of branches.entries()) {
    const joined = states(unknown, 0x808003 + index * 32);
    assert.equal(joined.length, 2);
    assert.deepEqual(
      new Set(
        joined.map((state) =>
          field === "carry"
            ? state.context.c
            : state.facts.condition_flags[field],
        ),
      ),
      new Set([false, true]),
    );
  }
  const correlated = await run("refined-join", [
    [0x8000, [0xf0, 2, 0xf0, 2, 0xf0, 1, 0xea, 0xdb]],
  ]);
  assert.equal(states(correlated, 0x808004).length, 2);
  assert.equal(states(correlated, 0x808007).length, 2);
  assert.equal(correlated.coverage.excluded_edges, 3);
  await trace(
    "register-8",
    [
      [
        [0xa9, 0, 0x80],
        [true, false, null],
      ],
      [
        [0xe2, 0x20],
        [true, false, null],
      ],
      [
        [0xa9, 0],
        [false, true, null],
      ],
      [[0x5b], [true, false, null]],
      [[0x7b], [true, false, null]],
      [[0xeb], [true, false, null]],
      [
        [0xa2, 0],
        [false, true, null],
      ],
      [[0x8a], [false, true, null]],
      [
        [0xe2, 0x40],
        [false, true, true],
      ],
      [
        [0xa0, 0x80],
        [true, false, true],
      ],
      [[0x98], [true, false, true]],
      [[0xaa], [true, false, true]],
      [[0x9b], [true, false, true]],
      [[0xe8], [true, false, true]],
      [[0xca], [true, false, true]],
      [[0xba], [true, false, true]],
    ],
    { initial_cpu: { e: false, m: false, x: true } },
  );
  await trace(
    "register-16",
    [
      [
        [0xa2, 0, 0x80],
        [true, false, null],
      ],
      [
        [0xa0, 0, 0],
        [false, true, null],
      ],
      [[0x9b], [true, false, null]],
      [[0xbb], [true, false, null]],
      [
        [0xa2, 255, 255],
        [true, false, null],
      ],
      [[0xe8], [false, true, null]],
      [[0xca], [true, false, null]],
      [
        [0xa9, 0, 0],
        [false, true, null],
      ],
      [[0xa8], [false, true, null]],
      [[0xaa], [false, true, null]],
      [[0x3b], [false, false, null]],
      [[0x5b], [false, false, null]],
      [[0x7b], [false, false, null]],
    ],
    { initial_cpu: { e: false, m: false, x: false } },
  );
  const unknownIndex = await run("index-high-zero", [
    [0x8000, [0xc2, 0x20, 0x8a, 0xdb]],
  ]);
  assert.equal(at(unknownIndex, 0x808002).facts_after.a_high, 0);
  assert.deepEqual(flags(at(unknownIndex, 0x808002)), [false, null, null]);
  await trace(
    "arithmetic-binary",
    [
      [[0xd8]],
      [[0x18]],
      [[0xa9, 255, 0x7f]],
      [
        [0x69, 1, 0],
        [true, false, true],
      ],
      [[0x38]],
      [
        [0xe9, 1, 0],
        [false, false, true],
      ],
      [[0xb8], [false, false, false]],
      [[0xa9, 255, 255]],
      [[0x18]],
      [
        [0x69, 1, 0],
        [false, true, false],
      ],
    ],
    { initial_cpu: { e: false, m: false, x: true } },
  );
  await trace("arithmetic-decimal", [
    [[0xf8]],
    [[0x18]],
    [[0xa9, 0x45]],
    [
      [0x69, 0x55],
      [false, true, true],
    ],
    [[0xa9, 0x80]],
    [[0x38]],
    [
      [0xe9, 1],
      [false, false, true],
    ],
    [[0xa9, 0]],
    [[0x38]],
    [
      [0xe9, 1],
      [true, false, false],
    ],
  ]);
  const ambiguous = await run("unknown-decimal-overflow", [
    [0x8000, [0xa9, 0x50, 0x18, 0x69, 0x50, 0x70, 1, 0xea, 0xdb]],
  ]);
  const arithmeticModes = states(ambiguous, 0x808003);
  assert.deepEqual(
    arithmeticModes.map((s) => [
      s.facts.decimal_mode,
      s.facts_after.a_low,
      ...flags(s),
      s.instruction.context_after.c,
    ]),
    [
      [false, 0xa0, true, false, true, false],
      [true, 0, false, true, true, true],
    ],
  );
  assert.equal(states(ambiguous, 0x808007).length, 0);
  const compared = await run(
    "compare",
    [
      [0x8000, [0xa9, 0x7f, 0xc9, 0x80, 0xdb]],
      [0x8100, [0xa2, 0, 0, 0xe0, 1, 0, 0xdb]],
      [0x8200, [0xa0, 0, 0, 0xc0, 0, 0, 0xdb]],
    ],
    [
      root({ initial_condition_flags: { overflow: true } }),
      root({
        address: 0x808100,
        initial_cpu: { e: false, m: false, x: false },
        initial_condition_flags: { overflow: true },
      }),
      root({
        address: 0x808200,
        initial_cpu: { e: false, m: false, x: false },
        initial_condition_flags: { overflow: true },
      }),
    ],
  );
  assert.deepEqual(flags(named(compared, "CMP")[0]), [true, false, true]);
  assert.deepEqual(flags(named(compared, "CPX")[0]), [true, false, true]);
  assert.deepEqual(flags(named(compared, "CPY")[0]), [false, true, true]);
  const bit = await run(
    "bit",
    [
      [0x8000, [0xa9, 0, 0xe2, 0x80, 0xb8, 0x89, 0, 0x2c, 0, 0xb0, 0xdb]],
      [0x8100, [0xa9, 0, 0, 0xe2, 0x80, 0xb8, 0x89, 0, 0, 0x2c, 0, 0xb0, 0xdb]],
      [0xb000, [0xc0, 0x40]],
    ],
    [
      root(),
      root({ address: 0x808100, initial_cpu: { e: false, m: false, x: true } }),
    ],
  );
  assert.deepEqual(flags(at(bit, 0x808005)), [true, true, false]);
  assert.deepEqual(flags(at(bit, 0x808007)), [true, true, true]);
  assert.deepEqual(flags(at(bit, 0x808106)), [true, true, false]);
  assert.deepEqual(flags(at(bit, 0x808109)), [false, true, true]);
  const tested = await run(
    "test-modify",
    [
      [
        0x8000,
        [
          ...store(0x7e4000, 1),
          0xa9,
          0x80,
          0x0c,
          0,
          0x40,
          0xa9,
          0x81,
          0x1c,
          0,
          0x40,
          0xdb,
        ],
      ],
    ],
    [
      root({
        initial_data_bank: 0x7e,
        initial_condition_flags: { overflow: true },
      }),
    ],
  );
  assert.deepEqual(flags(named(tested, "TSB")[0]), [true, true, true]);
  assert.deepEqual(flags(named(tested, "TRB")[0]), [true, false, true]);
  assert.equal(
    tested.ram_writes[named(tested, "TRB")[0].ram_writes[0]].value,
    0,
  );
  await trace(
    "modify",
    [
      [[0xa9, 0x80]],
      [[0x0a], [false, true, null]],
      [[0x2a], [false, false, null]],
      [[0x4a], [false, true, null]],
      [[0x6a], [true, false, null]],
      [[0xa9, 255]],
      [[0x1a], [false, true, null]],
      [[0x3a], [true, false, null]],
      [[0x8d, 0, 0x40]],
      [
        [0xee, 0, 0x40],
        [false, true, null],
      ],
      [
        [0xce, 0, 0x40],
        [true, false, null],
      ],
    ],
    { initial_data_bank: 0x7e },
  );
  const pulls = await run(
    "register-pulls",
    [
      [0x8000, [0xa9, 0, 0x80, 0x48, 0xa9, 0, 0, 0x68, 0xdb]],
      [0x8100, [0xa2, 0, 0x80, 0xda, 0xa2, 0, 0, 0xfa, 0xdb]],
      [0x8200, [0xa9, 0x80, 0x48, 0xab, 0xdb]],
    ],
    [
      root({
        initial_cpu: { e: false, m: false, x: true },
        initial_condition_flags: { overflow: true },
      }),
      root({
        address: 0x808100,
        initial_cpu: { e: false, m: true, x: false },
        initial_condition_flags: { overflow: true },
      }),
      root({ address: 0x808200, initial_condition_flags: { overflow: true } }),
    ],
  );
  for (const mnemonic of ["PLA", "PLX", "PLB"])
    assert.deepEqual(flags(named(pulls, mnemonic)[0]), [true, false, true]);
  const status = await run(
    "saved-status",
    [
      [0x8000, [0xe2, 0xc2, 8, 0xb8, 0xc2, 0x82, 0x28, 0xdb]],
      [0x8100, [0xa9, 0xc2, 0x48, 0x28, 0xdb]],
    ],
    [root(), root({ address: 0x808100 })],
  );
  for (const state of named(status, "PLP"))
    assert.deepEqual(flags(state), [true, true, true]);
  assert.deepEqual(
    status.stack_bytes.find((byte) => byte.role === "status")
      .status_condition_flags,
    { negative: true, zero: true, overflow: true },
  );
  const brokenPull = await run("unknown-pull", [
    [0x8000, [0xe2, 0xc2, 8, ...store(0x7e1ff0, 0), 0x28, 0xdb]],
  ]);
  assert.deepEqual(flags(named(brokenPull, "PLP")[0]), [false, false, false]);
  for (const kind of ["nmi", "irq", "brk", "cop", "emulation-nmi"]) {
    const software = kind === "brk" || kind === "cop",
      emulation = kind === "emulation-nmi";
    const main = [
      0xe2,
      0xc2,
      ...(software ? [kind === "brk" ? 0 : 2, 0xaa] : []),
      0xf0,
      1,
      0xea,
      ...call(0x7e4000),
      0xdb,
    ];
    const handler = [...store(0x7e4000, 0x6b), 0xa9, 1, 0xb8, 0x40];
    const vector =
      kind === "brk"
        ? 0xffe6
        : kind === "cop"
          ? 0xffe4
          : kind === "irq"
            ? 0xffee
            : emulation
              ? 0xfffa
              : 0xffea;
    const graph = await run(
      `interrupt-${kind}`,
      [
        [0x8000, main],
        [0x9000, handler],
        [vector, [0, 0x90]],
      ],
      [
        root({
          initial_cpu: { e: emulation, m: true, x: true },
          initial_stack_pointer: emulation ? 0x1f0 : 0x1ff0,
          initial_interrupt_disable: false,
          interrupt_events: software
            ? []
            : [
                {
                  before_address: 0x808002,
                  kind: kind === "irq" ? "irq" : "nmi",
                },
              ],
        }),
      ],
    );
    const entry = software
      ? named(graph, kind.toUpperCase())[0]
      : graph.states.find((state) => state.status === "interrupt-entry");
    assert.deepEqual(flags(entry), [true, true, true]);
    assert.deepEqual(flags(named(graph, "RTI")[0]), [true, true, true]);
    assert.equal(named(graph, "RTI")[0].facts_after.a_low, 1);
    const branchAddress = (emulation ? 0x8000 : 0x808000) + (software ? 4 : 2);
    assert.equal(states(graph, branchAddress + 2).length, 0);
    assert.equal(at(graph, 0x7e4000).instruction.mnemonic, "RTL");
    assert.deepEqual(flags(at(graph, 0x7e4000)), [true, true, true]);
    assert.equal(
      graph.edges.filter(
        (edge) => edge.kind === "return" && edge.admission === "followed",
      ).length,
      2,
    );
  }
  const brokenRti = await run(
    "broken-interrupt",
    [
      [0x8000, [0xe2, 0xc2, 0xea, 0xdb]],
      [0x9000, [...store(0x7e1fed, 0), 0x40]],
      [0xffea, [0, 0x90]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808002, kind: "nmi" }] })],
  );
  assert.deepEqual(flags(named(brokenRti, "RTI")[0]), [false, false, false]);
  const limited = await run(
    "pending-predicates",
    [[0x8000, [0xf0, 1, 0xea, 0xdb]]],
    [root()],
    1,
  );
  assert.equal(limited.coverage.examined_states, 1);
  assert.equal(limited.coverage.pending_states, 2);
  assert.deepEqual(
    new Set(
      limited.states
        .filter((state) => state.status === "pending")
        .map((state) => state.facts.condition_flags.zero),
    ),
    new Set([true, false]),
  );
  const assumptions = await run(
    "root-assumptions",
    [[0x8000, [0xd0, 1, 0xea, 0xdb]]],
    [
      root({ initial_condition_flags: { zero: false } }),
      root({ initial_condition_flags: { zero: null } }),
      root({ initial_condition_flags: { overflow: true } }),
    ],
  );
  assert.deepEqual(
    assumptions.roots.map(
      (entry) => assumptions.states[entry.state_index].facts.condition_flags,
    ),
    [
      { negative: null, zero: false, overflow: null },
      { negative: null, zero: null, overflow: null },
      { negative: null, zero: null, overflow: true },
    ],
  );
  const uncertainWidth = await run(
    "unknown-width",
    [
      [0x8000, [0xad, 0, 0xb0, 0x70, 1, 0xea, 0xdb]],
      [0xb000, [0, 0x80]],
    ],
    [
      root({
        initial_cpu: { e: false, m: null, x: true },
        initial_condition_flags: { overflow: true },
      }),
    ],
  );
  for (const state of states(uncertainWidth, 0x808000)) {
    assert.deepEqual(
      flags(state),
      state.context.m ? [false, true, true] : [true, false, true],
    );
    assert.deepEqual(
      state.data_reads.map((b) => b.value),
      state.context.m ? [0] : [0, 0x80],
    );
  }
  assert.equal(states(uncertainWidth, 0x808005).length, 0);
  return { ok: true, workflows, original_unchanged: true };
}
