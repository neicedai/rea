import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal address bounds, port carries and RAM calls; no production address interpreter. */
export async function verifyPackageSnesPortFootprint(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [
    ...store(0x7e0600, 0x6b),
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
  ];
  const shape = (high = 1) => [
    0xc2,
    0x20,
    0xaf,
    0,
    9,
    0x7e,
    0x29,
    0xff,
    0,
    0x09,
    0,
    high,
    0x1b,
    0xe2,
    0x20,
  ];
  const tail = [
    0xe2, 0x30, 0xaf, 0x80, 0x21, 0, 0x8f, 0, 7, 0x7e, 0xa2, 0xf0, 0x9a, 0x22,
    0, 7, 0x7e, 0xdb,
  ];
  const run = async (name, code, extra = {}, pieces = [], budget = 128) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of [
      [0x808000, [...prefix, ...code]],
      ...pieces,
    ])
      original.set(
        bytes,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-port-footprint-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: true,
        initial_decimal_mode: false,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const check = (byte) => {
      if (byte.file_offset !== undefined)
        assert.equal(original[byte.file_offset], byte.value);
    };
    for (const state of graph.states) {
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
      state.data_pointer?.source_bytes.forEach(check);
    }
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const cursor = (facts) => [
    facts.wram_address_low,
    facts.wram_address_mid,
    facts.wram_address_high,
  ];
  const matched = (graph) => {
    const states = named(graph, "RTL");
    assert.ok(states.length, "Missing generated RAM RTL");
    for (const state of states) {
      const edge = graph.edges.find(
        (item) => item.from_state === state.index && item.kind === "return",
      );
      assert.equal(edge.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
    assert.equal(graph.termination, "queue-exhausted");
  };
  const uncertain = (graph, mnemonic, expected) => {
    const state = named(graph, mnemonic)[0];
    assert.ok(state, `Missing ${mnemonic}`);
    assert.equal(state.facts.sp_value, null);
    assert.deepEqual(state.data_reads, []);
    assert.deepEqual(cursor(state.facts_after), expected);
    assert.equal(state.facts_after.frame_index, null);
    assert.equal(state.facts_after.stack_index, null);
    return state;
  };
  for (const [mnemonic, opcode] of [
    ["PLA", 0x68],
    ["PLX", 0xfa],
    ["PLY", 0x7a],
    ["PLB", 0xab],
    ["PLD", 0x2b],
    ["PLP", 0x28],
  ]) {
    const graph = await run(`disjoint-${mnemonic}`, [
      ...shape(),
      opcode,
      ...tail,
    ]);
    const state = uncertain(graph, mnemonic, [0, 6, 0]);
    assert.equal(state.facts.sp_bits.known_mask, 0xff00);
    assert.equal(state.facts.sp_bits.value, 0x100);
    matched(graph);
  }
  for (const [mnemonic, opcode, low] of [
    ["PLA", 0x68, 0x7f],
    ["PLD", 0x2b, 0x7e],
  ]) {
    const graph = await run(`possible-${mnemonic}`, [
      0xa9,
      low,
      0x1b,
      opcode,
      ...store(0x2181, 0),
      ...tail,
    ]);
    uncertain(graph, mnemonic, [null, 6, 0]);
    matched(graph);
  }
  for (const high of [0, 1]) {
    const graph = await run(`possible-carry-${high}`, [
      ...store(0x2181, 255),
      ...store(0x2182, high ? 255 : 6),
      ...store(0x2183, high),
      0xa9,
      0x7f,
      0x1b,
      0x68,
      ...store(0x2181, 0),
      ...tail,
    ]);
    uncertain(graph, "PLA", [null, null, high ? null : 0]);
    assert.equal(named(graph, "RTL").length, 0);
    assert.ok(
      graph.states.some(
        (state) => state.status === "frontier" && state.address === 0x7e0700,
      ),
    );
  }
  for (const [mnemonic, opcode] of [
    ["RTS", 0x60],
    ["RTL", 0x6b],
    ["RTI", 0x40],
  ]) {
    const graph = await run(`disjoint-return-${mnemonic}`, [
      ...shape(),
      opcode,
    ]);
    const state = uncertain(graph, mnemonic, [0, 6, 0]);
    const edge = graph.edges.find(
      (item) => item.from_state === state.index && item.kind === "return",
    );
    assert.equal(edge.admission, "unresolved");
    assert.equal(edge.target_address, null);
    assert.deepEqual(edge.stack_reads, []);
  }
  const indexed = (graph, expected) => {
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, 128);
    assert.ok(graph.coverage.pending_states > 0);
    assert.ok(graph.coverage.index_states > 0);
    assert.deepEqual(graph.indirect_pointers, []);
    const checkpoints = graph.states.filter(
      (s) => s.status === "index-value-condition",
    );
    assert.ok(checkpoints.length > 0);
    for (const checkpoint of checkpoints) {
      assert.deepEqual(
        checkpoint.source_bytes.map((b) => b.value),
        [0x7c],
      );
      assert.deepEqual(checkpoint.facts_after, checkpoint.facts);
      assert.deepEqual(checkpoint.data_reads, []);
      assert.deepEqual(cursor(checkpoint.facts), expected);
    }
    const state = checkpoints[0];
    assert.deepEqual(cursor(state.facts_after), expected);
    return state;
  };
  for (const [name, operand, expected] of [
    ["byte-disjoint", 0, [0, 6, 0]],
    ["byte-wrap", 0xff00, [0, 6, 0]],
    ["byte-possible", 0x217f, [0, 6, 0]],
  ]) {
    indexed(await run(name, [0x7c, operand & 255, operand >>> 8]), expected);
  }
  const word = await run(
    "partial-word-disjoint",
    [
      0xc2, 0x30, 0xaf, 0, 9, 0x7e, 0x29, 0xff, 0, 0x09, 0, 0x10, 0xaa, 0x7c, 0,
      0,
    ],
  );
  const wordState = indexed(word, [0, 6, 0]);
  assert.equal(wordState.context.x, false);
  assert.equal(wordState.facts.register_byte_facts.x_high.value, 0x10);
  const nonzero = await run(
    "index-predicate-disjoint",
    [0xae, 0, 9, 0xd0, 1, 0xdb, 0x7c, 0x80, 0x21],
  );
  assert.equal(indexed(nonzero, [0, 6, 0]).facts.condition_flags.zero, false);
  const unrelated = await run(
    "unrelated-zero-flag",
    [0xa9, 1, 0x7c, 0x80, 0x21],
  );
  assert.equal(indexed(unrelated, [0, 6, 0]).facts.condition_flags.zero, false);
  const ramBank = await run("physical-ram-bank", [
    ...[0x7c, 0x7f, 0x21].flatMap((value, offset) =>
      store(0x7e0400 + offset, value),
    ),
    0x22,
    0,
    4,
    0x7e,
  ]);
  assert.equal(indexed(ramBank, [0, 6, 0]).facts_after.frame_index, 0);
  const interrupted = await run(
    "nmi-handler-pull",
    [0xdb],
    {
      interrupt_events: [
        { before_address: 0x808000 + prefix.length, kind: "nmi" },
      ],
    },
    [
      [0xffea, [0, 0x81]],
      [0x808100, [...shape(), 0x68, ...tail]],
    ],
  );
  uncertain(interrupted, "PLA", [0, 6, 0]);
  assert.equal(interrupted.call_frames[0].kind, "rti");
  assert.ok(
    !interrupted.edges.some(
      (edge) => edge.kind === "return" && edge.frame_index === 0,
    ),
  );
  matched(interrupted);
  for (const budget of [14, 15]) {
    const graph = await run(
      `pull-budget-${budget}`,
      [...shape(), 0x68, ...tail],
      {},
      [],
      budget,
    );
    assert.equal(graph.coverage.examined_states, budget);
    const pending = graph.states.find((state) => state.status === "pending");
    assert.equal(
      pending.address,
      0x808000 + prefix.length + shape().length + budget - 14,
    );
    assert.deepEqual(cursor(pending.facts), [0, 6, 0]);
    assert.ok(
      !graph.states.some((state) =>
        state.data_reads?.some((byte) => byte.source === "wram-port"),
      ),
    );
    assert.equal(named(graph, "RTL").length, 0);
  }
  const wrap = await run("disjoint-stack-wrap", [...shape(255), 0x68, ...tail]);
  const wrappedPull = uncertain(wrap, "PLA", [0, 6, 0]);
  assert.equal(wrappedPull.facts.sp_bits.value, 0xff00);
  assert.equal(wrappedPull.facts_after.sp_bits, null);
  matched(wrap);
  const unlocated = await run("unlocated-data-read", [
    0xbd,
    0x80,
    0x21,
    ...store(0x2181, 0),
    ...tail,
  ]);
  const load = named(unlocated, "LDA").find(
    (state) => state.instruction.addressing_mode === "absolute-x",
  );
  assert.deepEqual(load.data_reads, []);
  assert.deepEqual(cursor(load.facts_after), [null, 6, 0]);
  matched(unlocated);
  const wideUnknown = await run("word-index-possible", [0x7c, 0, 0], {
    initial_cpu: { e: false, m: true, x: false, c: false },
  });
  assert.equal(indexed(wideUnknown, [0, 6, 0]).context.x, false);
  return { ok: true, workflows, original_unchanged: true };
}
