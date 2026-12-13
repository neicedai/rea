import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal instruction sizes, register outcomes and table addresses; no production interpreter. */
export async function verifyPackageSnesWidthCondition(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    [0xa9, value],
    [0x8f, address & 255, (address >>> 8) & 255, address >>> 16],
  ];
  const memory = (address) => [
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const checks = (graph) =>
    graph.states.filter(
      (state) =>
        state.status === "mode-condition" &&
        state.cause === "instruction-width",
    );
  const decoded = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const returned = (graph, state) =>
    graph.edges.find(
      (edge) => edge.from_state === state.index && edge.kind === "return",
    );
  const run = async (name, option = {}, budget) => {
    const flag = option.flag ?? "m";
    const opcode = option.opcode ?? (flag === "m" ? 0xa9 : 0xa2);
    const operand = option.operand ?? 1;
    const outer = option.ram || option.wrap || option.missing ? "rtl" : "rts";
    const mainEnd = option.constructed
      ? "STP"
      : outer === "rtl"
        ? "RTL"
        : "RTS";
    const end = option.constructed ? 0xdb : outer === "rtl" ? 0x6b : 0x60;
    const suffix = [
      [0xe2, 0x30],
      ...(option.transfer ? [] : store(0x7e0400, 0x6b)),
      [0x22, 0, 4, 0x7e],
      [end],
    ].flat();
    const code = option.code ?? [
      ...(option.alias ? [0x9c, 0xef, 1] : []),
      opcode,
      operand,
      0xea,
      ...suffix,
    ];
    const point = option.wrap
      ? 0x80ffff
      : option.ram || option.missing
        ? 0x7e0700
        : 0x808100 + (option.alias ? 3 : 0);
    const setup = [
      ...store(0x7e0400, option.transfer ? 0xea : 0x6b),
      ...store(0x7e0401, 0x6b),
      [0xa2, 0x6b],
      [0xa0, 0x6b],
      ...(option.setup ?? []),
    ];
    if (option.ram || option.missing)
      for (const [index, value] of (option.missing
        ? [opcode, 0x6b]
        : code
      ).entries())
        setup.push(...store(0x7e0700 + index, value));
    if (option.wrap)
      for (const [index, value] of [operand, 0xea, ...suffix].entries())
        setup.push(...store(index, value));
    if (option.transfer) {
      for (const [address, value] of [
        [0x2181, 0],
        [0x2182, 4],
        [0x2183, 0],
        [0x4300, 0],
        [0x4301, 0x80],
        [0x4302, 0],
        [0x4303, 0x92],
        [0x4304, 0x80],
        ...(option.transfer === "hdma"
          ? [
              [0x4307, 0],
              [0x420c, 1],
            ]
          : [
              [0x4305, 1],
              [0x4306, 0],
              [0x420c, 0],
              [0x420b, 1],
            ]),
      ])
        setup.push(...store(address, value));
    }
    if (option.constructed) {
      setup.push(
        [0xaf, 0, 9, 0x7e],
        [0x09, flag === "m" ? 0x10 : 0x20],
        [0x8f, 0xf1, 1, 0],
        ...store(0x1f2, 0),
        ...store(0x1f3, 0x81),
        ...store(0x1f4, 0x80),
      );
    } else if (option.known === undefined) {
      setup.push(
        [0xaf, 0, 9, 0x7e],
        [0x09, flag === "m" ? 0x10 : 0x20],
        [0x48],
        [0x28],
      );
    } else setup.push([option.known ? 0xe2 : 0xc2, flag === "m" ? 0x20 : 0x10]);
    setup.push([0x18], [0xd8], [0x58], [0x7b]);
    const prefix = setup.flat();
    const entry = option.wrap
      ? [0x22, 255, 255, 0x80]
      : option.ram || option.missing
        ? [0x22, 0, 7, 0x7e]
        : [0x20, 0, 0x81];
    const stop = 0x808000 + prefix.length + entry.length;
    const limit =
      typeof budget === "function" ? budget(setup.length + 1) : (budget ?? 256);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: {
          e: option.e === undefined ? false : option.e,
          m: true,
          x: true,
          c: false,
        },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0x6b,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        initial_condition_flags: {
          negative: false,
          zero: false,
          overflow: false,
        },
        interrupt_events: option.kind
          ? [{ before_address: point, kind: option.kind }]
          : [],
        hdma_events:
          option.transfer === "hdma"
            ? ["frame-start", "scanline"].map((kind) => ({
                before_address: point,
                kind,
              }))
            : [],
      },
    ];
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of [
      [
        0x808000,
        [...prefix, ...(option.constructed ? [0x40] : [...entry, 0xdb])],
      ],
      [0x808100, code],
      [0x9000, [0xe2, 0x30, ...store(0x7e0400, 0x6b).flat(), 0x40]],
      [0x9100, [0xe2, 0x30, ...store(0x7e0400, 0x6b).flat(), 0x40]],
      [0xffea, [0, 0x90]],
      [0xffee, [0, 0x90]],
      [0xfffa, [0, 0x91]],
      [0xfffe, [0, 0x91]],
      [0x9200, option.transfer === "hdma" ? [0x81, 0x6b, 0] : [0x6b]],
      ...(option.wrap ? [[0x80ffff, [opcode]]] : []),
      ...(option.pieces ?? []),
    ])
      original.set(
        bytes,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-width-condition-${name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: limit,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, limit);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const validateSource = (value) => {
      if (value === null || typeof value !== "object") return;
      if ("file_offset" in value && "value" in value) {
        assert.equal(original[value.file_offset], value.value);
        assert.equal(
          value.file_offset,
          512 +
            ((value.cpu_address >>> 16) & 127) * 0x8000 +
            (value.cpu_address & 0x7fff),
        );
      }
      for (const child of Object.values(value)) validateSource(child);
    };
    validateSource(graph);
    assert.deepEqual(await readFile(path), original);
    assert.equal(
      graph.coverage.mode_states,
      graph.states.filter((state) => state.status === "mode-condition").length,
    );
    for (const state of checks(graph)) {
      assert.ok(state.flag === "m" || state.flag === "x");
      assert.equal(state.context[state.flag], null);
      assert.deepEqual(state.facts_after, state.facts);
      assert.deepEqual(state.effects, []);
      assert.equal(state.source_bytes.length, 1);
      assert.equal(state.source_bytes[0].cpu_address, state.address);
      assert.deepEqual(state.data_reads, []);
      assert.equal(state.data_pointer, null);
      for (const field of [
        "ram_writes",
        "io_writes",
        "other_writes",
        "ram_invalidations",
        "dma_register_writes",
        "dma_triggers",
        "hdma_writes",
      ])
        assert.deepEqual(state[field], []);
      assert.equal(state.dma_invalidation, null);
      const edges = graph.edges.filter(
        (edge) => edge.from_state === state.index,
      );
      assert.deepEqual(
        edges.map((edge) => [
          edge.kind,
          edge.admission,
          edge.target_address,
          edge.frame_index,
          edge.pointer_index,
          edge.stack_reads,
        ]),
        [
          ["width-byte", "followed", state.address, null, null, []],
          ["width-word", "followed", state.address, null, null, []],
        ],
      );
      for (const [index, edge] of edges.entries()) {
        const child = graph.states[edge.to_state];
        assert.equal(child.context[state.flag], index === 0);
        if (index === 1) assert.equal(child.context.e, false);
        for (const field of [
          "ram_version",
          "frame_index",
          "stack_index",
          "stack_height",
          "sp_value",
          "interrupt_event_index",
          "hdma_event_index",
          "interrupt_disable",
          "decimal_mode",
        ])
          assert.equal(child.facts[field], state.facts[field]);
        assert.equal(child.context.c, state.context.c);
      }
    }
    return { graph, point, stop, limit, mainEnd };
  };
  const full = (result, count) => {
    const { graph, stop } = result;
    const calls = decoded(graph, 0x7e0400);
    assert.equal(calls.length, count);
    assert.ok(calls.every((state) => state.instruction.mnemonic === "RTL"));
    assert.ok(
      calls.every(
        (state) =>
          returned(graph, state).admission === "followed" &&
          returned(graph, state).frame_index !== null,
      ),
    );
    if (result.mainEnd !== "STP") {
      const returns = graph.edges.filter(
        (edge) =>
          edge.kind === "return" &&
          edge.frame_index !== null &&
          graph.call_frames[edge.frame_index].parent_frame === null,
      );
      assert.equal(returns.length, count);
      assert.ok(
        returns.every(
          (edge) =>
            edge.admission === "followed" && edge.target_address === stop,
        ),
      );
    }
    assert.equal(named(graph, "STP").length, count);
  };
  // Byte/word register values after one instruction, starting from A=X=Y=006B, C=D=0.
  const cases = [
    ["ORA", 0x09, "m", [0x6b, 0], [0x6b, 0xea], 2],
    ["AND", 0x29, "m", [1, 0], [1, 0], 2],
    ["EOR", 0x49, "m", [0x6a, 0], [0x6a, 0xea], 2],
    ["ADC", 0x69, "m", [0x6c, 0], [0x6c, 0xea], 2],
    ["BIT", 0x89, "m", [0x6b, 0], [0x6b, 0], 1],
    ["LDA", 0xa9, "m", [1, 0], [1, 0xea], 2],
    ["CMP", 0xc9, "m", [0x6b, 0], [0x6b, 0], 2],
    ["SBC", 0xe9, "m", [0x69, 0], [0x69, 0x16], 2],
    ["LDY", 0xa0, "x", [1], [0xea01], 1],
    ["LDX", 0xa2, "x", [1], [0xea01], 1],
    ["CPY", 0xc0, "x", [0x6b], [0x6b], 2],
    ["CPX", 0xe0, "x", [0x6b], [0x6b], 2],
  ];
  for (const [mnemonic, opcode, flag, byte, word, count] of cases) {
    const result = await run(mnemonic.toLowerCase(), { opcode, flag });
    assert.equal(checks(result.graph).length, 1);
    assert.equal(checks(result.graph)[0].flag, flag);
    const instructions = decoded(result.graph, result.point).sort(
      (a, b) => Number(b.context[flag]) - Number(a.context[flag]),
    );
    assert.equal(instructions.length, 2);
    for (const [index, state] of instructions.entries()) {
      assert.equal(state.instruction.mnemonic, mnemonic);
      assert.equal(state.instruction.source_bytes.length, index === 0 ? 2 : 3);
      const actual =
        flag === "m"
          ? [state.facts_after.a_low, state.facts_after.a_high]
          : [state.facts_after[mnemonic.endsWith("X") ? "x_value" : "y_value"]];
      assert.deepEqual(actual, index === 0 ? byte : word);
    }
    if (mnemonic === "AND") {
      // Both widths preserve A.high/D.high: the original high byte is zero and remains zero.
      assert.deepEqual(
        instructions.map((s) => s.facts_after.register_aliases ?? null),
        [{ d_high: "a_high" }, { d_high: "a_high" }],
      );
      const callees = decoded(result.graph, 0x7e0400);
      assert.equal(callees.length, 1);
      assert.deepEqual(callees[0].facts.register_aliases, { d_high: "a_high" });
      const joins = decoded(result.graph, result.point + 3);
      assert.equal(joins.length, 2);
      assert.ok(joins.every((state) => state.instruction.mnemonic === "SEP"));
      const destinations = joins.map((state) =>
        result.graph.edges.find(
          (edge) =>
            edge.from_state === state.index && edge.kind === "fallthrough",
        ),
      );
      assert.ok(
        destinations.every(
          (edge) => edge?.admission === "followed" && edge.to_state !== null,
        ),
      );
      const merged = destinations[0].to_state;
      assert.equal(destinations[1].to_state, merged);
      const reaches = (source, target) => {
        const pending = [source],
          seen = new Set(pending);
        for (let cursor = 0; cursor < pending.length; cursor++)
          for (const edge of result.graph.edges)
            if (
              edge.from_state === pending[cursor] &&
              edge.admission === "followed" &&
              edge.to_state !== null &&
              !seen.has(edge.to_state)
            ) {
              seen.add(edge.to_state);
              pending.push(edge.to_state);
            }
        return seen.has(target);
      };
      assert.ok(instructions.every((state) => reaches(state.index, merged)));
      assert.ok(reaches(merged, callees[0].index));
    }
    full(result, mnemonic === "AND" ? 1 : count);
  }
  const changedHigh = await run("and-high-changed", {
    opcode: 0x29,
    flag: "m",
    setup: [[0xf4, 0x6b, 0x04], [0x2b]],
  });
  const changedAnd = decoded(changedHigh.graph, changedHigh.point).sort(
    (a, b) => Number(b.context.m) - Number(a.context.m),
  );
  assert.equal(checks(changedHigh.graph).length, 1);
  assert.equal(changedAnd.length, 2);
  assert.deepEqual(
    changedAnd.map((state) => [
      state.facts_after.a_low,
      state.facts_after.a_high,
    ]),
    [
      [1, 4],
      [1, 0],
    ],
  );
  assert.deepEqual(
    changedAnd.map((state) => state.facts_after.register_aliases ?? null),
    [{ d_high: "a_high" }, null],
  );
  assert.deepEqual(
    decoded(changedHigh.graph, 0x7e0400)
      .map((state) => state.facts.register_aliases ?? null)
      .sort((a, b) => Number(a !== null) - Number(b !== null)),
    [null, { d_high: "a_high" }],
  );
  full(changedHigh, 2);
  for (const flag of ["m", "x"])
    for (const known of [true, false]) {
      const result = await run(`known-${flag}-${known}`, { flag, known });
      assert.equal(checks(result.graph).length, 0);
      assert.equal(
        decoded(result.graph, result.point)[0].instruction.source_bytes.length,
        known ? 2 : 3,
      );
      full(result, 1);
    }
  const emulation = await run("known-emulation", {
    flag: "m",
    known: true,
    e: true,
  });
  assert.equal(emulation.graph.coverage.mode_states, 0);
  full(emulation, 1);
  for (const flag of ["m", "x"]) {
    const result = await run(`unknown-e-${flag}`, { flag, e: null });
    const point = checks(result.graph)[0];
    assert.equal(point.context.e, false);
    assert.equal(
      result.graph.states.filter(
        (s) => s.status === "mode-condition" && s.cause === "stack-mode",
      ).length,
      1,
    );
    const edges = result.graph.edges.filter(
      (edge) => edge.from_state === point.index,
    );
    assert.equal(result.graph.states[edges[0].to_state].context.e, false);
    assert.equal(result.graph.states[edges[1].to_state].context.e, false);
    full(result, flag === "m" ? 3 : 2);
    const ram = await run(`ram-${flag}`, { flag, ram: true });
    assert.equal(checks(ram.graph)[0].source_bytes[0].source, "ram");
    full(ram, flag === "m" ? 2 : 1);
    const missing = await run(`missing-high-${flag}`, { flag, missing: true });
    const leaves = missing.graph.states.filter(
      (state) => state.address === missing.point,
    );
    assert.equal(
      leaves.find((state) => state.status === "decoded").instruction
        .source_bytes.length,
      2,
    );
    const incomplete = leaves.find((state) => state.status === "frontier");
    assert.equal(incomplete.context[flag], false);
    assert.equal(incomplete.reason, "unmapped-source");
    assert.deepEqual(
      incomplete.source_bytes.map((byte) => byte.value),
      [flag === "m" ? 0xa9 : 0xa2, 0x6b],
    );
    assert.equal(decoded(missing.graph, 0x7e0400).length, 0);
    const wrap = await run(`bank-wrap-${flag}`, { flag, wrap: true });
    assert.deepEqual(
      decoded(wrap.graph, wrap.point).map((state) =>
        state.instruction.source_bytes.map((byte) => byte.cpu_address),
      ),
      [
        [0x80ffff, 0x800000],
        [0x80ffff, 0x800000, 0x800001],
      ],
    );
    full(wrap, flag === "m" ? 2 : 1);
    for (const kind of ["nmi", "irq"]) {
      const result = await run(`after-${kind}-${flag}`, { flag, kind });
      assert.equal(checks(result.graph).length, 1);
      assert.equal(checks(result.graph)[0].facts.interrupt_event_index, 1);
      const rti = named(result.graph, "RTI");
      assert.equal(rti.length, 1);
      assert.equal(returned(result.graph, rti[0]).admission, "followed");
      assert.notEqual(returned(result.graph, rti[0]).frame_index, null);
      assert.equal(
        decoded(result.graph, result.point).filter(
          (state) => state.status === "decoded",
        ).length,
        2,
      );
      full(result, flag === "m" ? 2 : 1);
    }
    const constructed = await run(`constructed-rti-${flag}`, {
      flag,
      constructed: true,
    });
    assert.equal(checks(constructed.graph).length, 1);
    assert.equal(
      returned(constructed.graph, named(constructed.graph, "RTI")[0])
        .frame_index,
      null,
    );
    assert.equal(
      returned(constructed.graph, named(constructed.graph, "RTI")[0])
        .target_address,
      0x808100,
    );
    full(constructed, flag === "m" ? 2 : 1);
    for (const offset of [0, 1, 2]) {
      const result = await run(
        `budget-${flag}-${offset}`,
        { flag },
        (base) => base + offset,
      );
      assert.equal(result.graph.coverage.examined_states, result.limit);
      assert.equal(checks(result.graph).length, offset === 0 ? 0 : 1);
      assert.equal(
        result.graph.states.filter((state) => state.status === "pending")
          .length,
        offset === 0 ? 1 : 2,
      );
      assert.equal(decoded(result.graph, 0x7e0400).length, 0);
      const operandInstructions = decoded(result.graph, result.point);
      assert.equal(operandInstructions.length, offset === 2 ? 1 : 0);
      if (offset === 2)
        assert.equal(operandInstructions[0].instruction.source_bytes.length, 2);
    }
  }
  for (const [transfer, flag] of [
    ["dma", "m"],
    ["hdma", "x"],
  ]) {
    const result = await run(`${transfer}-before-width`, { transfer, flag });
    full(result, 2);
    const writes = result.graph.ram_writes.filter(
      (write) =>
        write.ram_offset === 0x400 &&
        result.graph.states[write.state_index].status ===
          (transfer === "dma" ? "dma-transfer" : "hdma-step"),
    );
    assert.equal(writes.length, 1);
    assert.ok(
      decoded(result.graph, 0x7e0400).every(
        (state) =>
          state.instruction.source_bytes[0].write_index === writes[0].index,
      ),
    );
    if (transfer === "hdma")
      assert.equal(checks(result.graph)[0].facts.hdma_event_index, 2);
  }
  for (const flag of ["m", "x"]) {
    const result = await run(`fixed-length-${flag}`, {
      flag,
      setup: [...store(0x7e0800, 0x6b)],
      code: [
        flag === "m" ? 0xaf : 0xae,
        ...memory(0x7e0800).slice(0, flag === "m" ? 3 : 2),
        0xe2,
        0x30,
        ...store(0x7e0400, 0x6b).flat(),
        0x22,
        0,
        4,
        0x7e,
        0x60,
      ],
    });
    assert.equal(checks(result.graph).length, 0);
    const operands = decoded(result.graph, result.point);
    assert.deepEqual(operands.map((s) => s.context[flag]).sort(), [
      false,
      true,
    ]);
    for (const state of operands) {
      assert.equal(state.data_reads.length, state.context[flag] ? 1 : 2);
      assert.equal(state.data_reads[0].value, 0x6b);
    }
    const memoryCheck = result.graph.states.find(
      (s) => s.status === "mode-condition" && s.address === result.point,
    );
    assert.equal(memoryCheck.cause, "operand-width");
    assert.equal(memoryCheck.flag, flag);
    full(result, flag === "m" ? 2 : 1);
  }
  const alias = await run("retired-caller", { alias: true });
  const aliasCheck = alias.graph.states.find(
    (s) => s.status === "mode-condition" && s.cause === "operand-width",
  );
  assert.ok(aliasCheck);
  assert.notEqual(aliasCheck.facts.frame_index, null);
  assert.equal(checks(alias.graph).length, 0);
  for (const s of named(alias.graph, "STZ"))
    assert.equal(s.facts_after.frame_index, null);
  assert.ok(
    named(alias.graph, "RTS").every(
      (state) => returned(alias.graph, state).frame_index === null,
    ),
  );
  assert.equal(decoded(alias.graph, alias.stop).length, 0);
  const tables = await run("indexed-tables", {
    flag: "x",
    operand: 0,
    code: [0xa2, 0, 0xea, 0xfc, 0, 0xf6, 0x60],
    pieces: [
      [0x80f600, [0, 0x82]],
      [0x80e000, [0, 0x83]],
      [0x808200, [...store(0x7e0400, 0x6b).flat(), 0x22, 0, 4, 0x7e, 0x60]],
      [0x808300, [...store(0x7e0400, 0x6b).flat(), 0x22, 0, 4, 0x7e, 0x60]],
    ],
  });
  assert.deepEqual(
    tables.graph.indirect_pointers
      .map((pointer) => pointer.source_bytes.map((byte) => byte.cpu_address))
      .sort((a, b) => a[0] - b[0]),
    [
      [0x80e000, 0x80e001],
      [0x80f600, 0x80f601],
    ],
  );
  full(tables, 2);
  return { ok: true, workflows, original_unchanged: true };
}
