import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal programs and masks; no production ALU, CPU, status or memory interpreter. */
export async function verifyPackageSnesBinaryFlags(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) => ({
    address: 0x808000,
    initial_cpu: { e: false, m: true, x: true, c: false },
    initial_stack_pointer: 0x1ff0,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: true,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: null, zero: null, overflow: true },
    interrupt_events: [],
    hdma_events: [],
    ...extra,
  });
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const flags = (state, carry, negative, zero, overflow) => {
    assert.ok(state);
    assert.equal(state.instruction.context_after.c, carry);
    assert.deepEqual(state.facts_after.condition_flags, {
      negative,
      zero,
      overflow,
    });
  };
  const bits = (numeric, facts, mask, value) => {
    if (mask === 255) {
      assert.equal(numeric, value);
      assert.ok(facts == null);
    } else {
      assert.equal(numeric, null);
      if (mask === 0) assert.ok(facts == null);
      else {
        assert.equal(facts.known_mask, mask);
        assert.equal(facts.value, value);
      }
    }
  };
  const register = (state, name, width, mask, value = 0) => {
    for (let byte = 0; byte < width / 8; byte++) {
      const field = `${name}_${byte === 0 ? "low" : "high"}`,
        number =
          name === "a"
            ? state.facts_after[field]
            : state.facts_after[`${name}_value`],
        numeric =
          name === "a" || number === null
            ? number
            : (number >>> (8 * byte)) & 255;
      bits(
        numeric,
        state.facts_after.register_byte_facts?.[field],
        (mask >>> (8 * byte)) & 255,
        (value >>> (8 * byte)) & 255,
      );
    }
  };
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      original.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-binary-flags-${name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(original).digest("hex"),
    );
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
  const unknown = [0xaf, 0, 9, 0x7e],
    branch = [0xf0, 2, 0xdb, 0xea, 0xdb];
  const excluded = (graph) => {
    const state = named(graph, "BEQ")[0];
    assert.ok(
      graph.edges.some(
        (edge) =>
          edge.from_state === state.index &&
          edge.kind === "branch-taken" &&
          edge.admission === "excluded",
      ),
    );
    assert.ok(
      !graph.states.some((target) => target.address === state.address + 4),
    );
  };
  const matched = (graph, mnemonic) => {
    const state = named(graph, mnemonic)[0];
    assert.ok(state, `Missing ${mnemonic}`);
    const edge = graph.edges.find(
      (edge) => edge.from_state === state.index && edge.kind === "return",
    );
    assert.equal(edge.admission, "followed");
    assert.notEqual(edge.frame_index, null);
  };
  // 0..15 + 1 and 16..31 - 1 (word: 0..255 + 1 and 256..511 - 1)
  // are nonzero even though no bit of the result is always one.
  for (const width of [8, 16])
    for (const [name, mnemonic, down, operation, destination] of [
      ["adc", "ADC", false, [0x69], "a"],
      ["sbc", "SBC", true, [0xe9], "a"],
      ["inc-a", "INC", false, [0x1a], "a"],
      ["dec-a", "DEC", true, [0x3a], "a"],
      ["inc-memory", "INC", false, [0x8d, 0, 4, 0xee, 0, 4], null],
      ["dec-memory", "DEC", true, [0x8d, 0, 4, 0xce, 0, 4], null],
      ["inx", "INX", false, [0xaa, 0xe8], "x"],
      ["dex", "DEX", true, [0xaa, 0xca], "x"],
      ["iny", "INY", false, [0xa8, 0xc8], "y"],
      ["dey", "DEY", true, [0xa8, 0x88], "y"],
    ]) {
      const immediate = (opcode, value) =>
        width === 8 ? [opcode, value] : [opcode, value & 255, value >>> 8];
      const arithmetic = name === "adc" || name === "sbc",
        mask = width === 8 ? 0xe0 : 0xfe00;
      const graph = await run(
        `${name}-${width}`,
        [
          [
            0x808000,
            [
              ...unknown,
              ...immediate(0x29, width === 8 ? 15 : 255),
              ...(down ? immediate(0x09, width === 8 ? 16 : 256) : []),
              ...operation,
              ...(arithmetic ? (width === 8 ? [1] : [1, 0]) : []),
              ...branch,
            ],
          ],
        ],
        [
          root({
            initial_cpu: {
              e: false,
              m: width === 8,
              x: width === 8,
              c: name !== "adc",
            },
          }),
        ],
      );
      const state = named(graph, mnemonic)[0];
      flags(state, name !== "adc", false, false, !arithmetic);
      if (destination) register(state, destination, width, mask);
      else {
        assert.deepEqual(
          state.ram_writes.map((index) => graph.ram_writes[index].ram_offset),
          width === 8 ? [0x400] : [0x401, 0x400],
        );
        for (const index of state.ram_writes) {
          const write = graph.ram_writes[index],
            byte = write.ram_offset - 0x400;
          bits(write.value, write.byte_facts, (mask >>> (8 * byte)) & 255, 0);
          assert.equal(write.source.kind, "read-modify-write");
        }
      }
      excluded(graph);
    }
  for (const [name, program, mnemonic] of [
    ["adc-unknown-carry", [0xa9, 1, 0x69, 0], "ADC"],
    ["sbc-unknown-carry", [0xa9, 2, 0xe9, 0], "SBC"],
  ]) {
    const graph = await run(
      name,
      [[0x808000, [...program, ...branch]]],
      [root({ initial_cpu: { e: false, m: true, x: true, c: null } })],
    );
    const ops = named(graph, mnemonic);
    assert.deepEqual(
      ops.map((s) => s.context.c),
      [false, true],
    );
    for (const s of ops) {
      flags(s, mnemonic === "SBC", false, false, false);
      bits(
        s.facts_after.a_low,
        s.facts_after.register_byte_facts?.a_low,
        255,
        s.context.c ? 2 : 1,
      );
    }
    excluded(graph);
  }
  const decimal = await run(
    "unknown-decimal",
    [[0x808000, [...unknown, 0x29, 15, 0x69, 1, ...branch]]],
    [root({ initial_decimal_mode: null })],
  );
  flags(named(decimal, "ADC")[0], false, false, false, false);
  excluded(decimal);
  const width = await run(
    "unknown-m",
    [
      [
        0x808000,
        [...unknown, 0x2f, 0, 0x90, 0x80, 0x6f, 0x10, 0x90, 0x80, ...branch],
      ],
      [0x809000, [15, 0]],
      [0x809010, [1, 0]],
    ],
    [root({ initial_cpu: { e: false, m: null, x: true, c: false } })],
  );
  for (const state of named(width, "ADC"))
    flags(state, false, false, false, false);
  for (const mnemonic of ["AND", "ADC"])
    for (const state of named(width, mnemonic))
      assert.equal(state.data_reads.length, state.context.m ? 1 : 2);
  excluded(width);
  const index = await run(
    "unknown-x",
    [[0x808000, [...unknown, 0x29, 15, 0xaa, 0xe8, ...branch]]],
    [root({ initial_cpu: { e: false, m: true, x: null, c: false } })],
  );
  assert.deepEqual(
    named(index, "INX")
      .map((s) => s.context.x)
      .sort(),
    [false, true],
  );
  for (const state of named(index, "INX"))
    flags(state, false, state.context.x ? false : null, false, true);
  excluded(index);
  for (const [mnemonic, operation] of [
    ["CMP", [0xc9, 16]],
    ["CPX", [0xaa, 0xe0, 16]],
    ["CPY", [0xa8, 0xc0, 16]],
  ]) {
    const graph = await run(mnemonic.toLowerCase(), [
      [0x808000, [...unknown, 0x29, 15, ...operation, ...branch]],
    ]);
    flags(named(graph, mnemonic)[0], false, true, false, true);
    register(named(graph, mnemonic)[0], "a", 8, 0xf0);
    excluded(graph);
  }
  const prefix = [...unknown, 0x29, 15, 0x69, 1];
  for (const kind of ["nmi", "irq", "brk"]) {
    const software = kind === "brk";
    const graph = await run(
      `${kind}-generated-ram-return`,
      [
        [
          0x808000,
          [...prefix, ...(software ? [0, 0x5a] : []), 0x22, 0, 6, 0x7e, 0xdb],
        ],
        [kind === "nmi" ? 0xffea : software ? 0xffe6 : 0xffee, [0, 0x81]],
        [0x008100, [0x08, 0x68, 0x49, 0x4f, 0x8f, 0, 6, 0x7e, 0x40]],
      ],
      [
        root({
          initial_cpu: { e: false, m: true, x: false, c: false },
          initial_interrupt_disable: kind !== "irq",
          interrupt_events: software
            ? []
            : [{ before_address: 0x808008, kind }],
        }),
      ],
    );
    assert.equal(
      graph.ram_writes.find((write) => write.ram_offset === 0x600).value,
      0x6b,
    );
    const saved = graph.stack_bytes.find(
      (byte) => byte.origin_state === named(graph, "PHP")[0].index,
    );
    assert.equal(saved.value, 0x24);
    assert.equal(saved.status_condition_flags.zero, false);
    flags(named(graph, "RTI")[0], false, false, false, false);
    assert.equal(
      named(graph, "RTI")[0].facts_after.interrupt_disable,
      kind !== "irq",
    );
    matched(graph, "RTI");
    matched(graph, "RTL");
  }
  const pointer = await run(
    "status-derived-bank",
    [
      [0x808000, [0x22, 0, 0x81, 0x80, 0xdb]],
      [
        0x808100,
        [
          0xa9,
          0,
          0x8d,
          0,
          4,
          0xa9,
          6,
          0x8d,
          1,
          4,
          0xa9,
          0x6b,
          0x8f,
          0,
          6,
          0x7e,
          ...prefix,
          0x08,
          0x68,
          0x49,
          0x5a,
          0x8d,
          2,
          4,
          0xdc,
          0,
          4,
        ],
      ],
    ],
    [root({ initial_cpu: { e: false, m: true, x: false, c: false } })],
  );
  assert.equal(pointer.indirect_pointers[0].target_address, 0x7e0600);
  matched(pointer, "RTL");
  const reload = await run("reload-keeps-only-encoded-bits", [
    [0x808000, [...prefix, 0x8d, 0, 4, 0xad, 0, 4, ...branch]],
  ]);
  assert.equal(named(reload, "ADC")[0].facts_after.condition_flags.zero, false);
  assert.equal(
    named(reload, "LDA").at(-1).facts_after.condition_flags.zero,
    null,
  );
  assert.equal(
    reload.edges.filter(
      (edge) => edge.kind === "branch-taken" && edge.admission === "followed",
    ).length,
    1,
  );
  const possibleZero = await run(
    "zero-still-admitted",
    [[0x808000, [0xa9, 0, 0x69, 0, ...branch]]],
    [root({ initial_cpu: { e: false, m: true, x: true, c: null } })],
  );
  assert.deepEqual(
    named(possibleZero, "ADC").map((s) => [s.context.c, s.facts_after.a_low]),
    [
      [false, 0],
      [true, 1],
    ],
  );
  for (const s of named(possibleZero, "ADC"))
    flags(s, false, false, !s.context.c, false);
  assert.equal(
    possibleZero.edges.filter(
      (edge) => edge.kind === "branch-taken" && edge.admission === "followed",
    ).length,
    1,
  );
  for (const budget of [2, 3]) {
    const graph = await run(
      `budget-${budget}`,
      [[0x808000, [...prefix, ...branch]]],
      [root()],
      budget,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(named(graph, "ADC").length, budget === 3 ? 1 : 0);
    assert.ok(
      graph.states.some(
        (state) =>
          state.status === "pending" &&
          state.address === (budget === 2 ? 0x808006 : 0x808008),
      ),
    );
    if (budget === 3) flags(named(graph, "ADC")[0], false, false, false, false);
  }
  return { ok: true, workflows, original_unchanged: true };
}
