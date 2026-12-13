import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal mode/stack programs and independent byte/PC expectations. */
export async function verifyPackageSnesMode(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: null, m: true, x: true, c: false },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_condition_flags: {
          negative: false,
          zero: false,
          overflow: false,
        },
        initial_interrupt_disable: true,
        initial_decimal_mode: false,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const named = (g, mnemonic) =>
    g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === mnemonic,
    );
  const matched = (g, mnemonic) => {
    const states = named(g, mnemonic);
    assert.ok(states.length, `Missing ${mnemonic}`);
    for (const state of states) {
      const edge = g.edges.find(
        (e) => e.from_state === state.index && e.kind === "return",
      );
      assert.equal(edge?.admission, "followed");
      assert.notEqual(edge.frame_index, null);
    }
  };
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const callRam = [0x22, 0, 6, 0x7e, 0xdb];
  const run = async (name, main, extra = {}, pieces = [], budget = 4096) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of [[0x808000, main], ...pieces])
      original.set(
        code,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-mode-${name}.smc`);
    await writeFile(path, original);
    const roots = [root(extra)];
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
    const g = evidence.normalized_result.discovery;
    assert.equal(g.status, "derived");
    const check = (byte) => {
      if (byte.file_offset !== undefined)
        assert.equal(original[byte.file_offset], byte.value);
    };
    for (const state of g.states) {
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
      state.data_pointer?.source_bytes.forEach(check);
    }
    assert.deepEqual(await readFile(path), original);
    return g;
  };
  for (const field of ["m", "x"])
    for (const kind of ["none", "nmi", "irq", "brk", "cop"]) {
      const wordA = field === "m";
      const prefix =
        kind === "brk" ? [0, 0xa5] : kind === "cop" ? [2, 0xa5] : [];
      const vector =
        kind === "nmi"
          ? 0xffea
          : kind === "irq"
            ? 0xffee
            : kind === "brk"
              ? 0xffe6
              : 0xffe4;
      const graph = await run(
        `word-${field}-${kind}`,
        [
          ...prefix,
          0xa9,
          0x6b,
          ...(wordA ? [0] : []),
          0x8f,
          0,
          6,
          0x7e,
          ...callRam,
        ],
        {
          initial_cpu: { e: null, m: !wordA, x: wordA, c: false },
          initial_interrupt_disable: kind !== "irq",
          interrupt_events:
            kind === "nmi" || kind === "irq"
              ? [{ before_address: 0x808000, kind }]
              : [],
        },
        [
          [vector, [0, 0x81]],
          [0x808100, [0xe2, 0x20, ...store(0x7e0600, 0x6b), 0x40]],
        ],
      );
      assert.equal(graph.states[0].context.e, false);
      const load = named(graph, "LDA").find((s) => s.address >= 0x808000);
      assert.equal(load.instruction.source_bytes.length, wordA ? 3 : 2);
      if (kind !== "none") {
        matched(graph, "RTI");
        const frame = graph.call_frames.find((f) => f.kind === "rti");
        assert.equal(frame.stack_indices.length, 4);
        const resume = graph.edges.find(
          (edge) =>
            edge.from_state === named(graph, "RTI")[0].index &&
            edge.kind === "return",
        );
        assert.equal(resume.target_address, 0x808000 + prefix.length);
      }
      matched(graph, "RTL");
    }
  for (const [kind, code, returns] of [
    ["jsr", [0x20, 0, 0x81], "RTS"],
    ["jsl", [0x22, 0, 0x81, 0x80], "RTL"],
    ["indexed", [0xa2, 0, 0xfc, 0, 0x90], "RTS"],
  ]) {
    for (const sp of [0x1f0, 0x101, undefined]) {
      const good = sp === 0x1f0;
      const graph = await run(
        `ambiguous-${kind}-${sp}`,
        [...code, 0xdb],
        { initial_stack_pointer: sp },
        [
          [0x809000, [0, 0x81]],
          [
            0x808100,
            [
              ...(good ? [...store(0x7e0600, 0x6b), 0x22, 0, 6, 0x7e] : []),
              returns === "RTS" ? 0x60 : 0x6b,
            ],
          ],
        ],
      );
      if (good) {
        assert.ok(graph.states.every((s) => s.context.e === null));
        assert.equal(graph.call_frames.length, 2);
        assert.ok(graph.call_frames.every((f) => f.model === "physical-wram"));
        matched(graph, "RTL");
        matched(graph, returns);
      } else {
        const returnStates = named(graph, returns);
        assert.deepEqual(
          returnStates.map((s) => s.context.e),
          [false, true],
        );
        const physical = sp === 0x101;
        assert.equal(
          graph.call_frames.length,
          physical ? 2 : kind === "jsr" ? 1 : 0,
        );
        assert.equal(
          graph.stack_bytes.length,
          physical ? (kind === "jsl" ? 6 : 4) : kind === "jsr" ? 2 : 0,
        );
        for (const state of returnStates) {
          const followed = physical
            ? kind !== "jsl" || !state.context.e
            : kind === "jsr" && state.context.e;
          const edge = graph.edges.find(
            (e) => e.from_state === state.index && e.kind === "return",
          );
          assert.equal(edge.admission, followed ? "followed" : "unresolved");
          assert.equal(
            edge.target_address,
            followed ? 0x808000 + code.length : null,
          );
          assert.equal(
            edge.frame_index,
            followed ? (physical ? Number(state.context.e) : 0) : null,
          );
          if (physical) assert.equal(state.facts_after.sp_value, 0x101);
          else assert.deepEqual(state.data_reads, []);
        }
        for (const f of graph.call_frames) {
          assert.equal(f.parent_frame, null);
          assert.equal(
            f.model,
            physical ? "physical-wram" : "opaque-emulation",
          );
          assert.equal(f.return_address, 0x808000 + code.length);
        }
      }
    }
  }
  for (const value of [0, 0x10, 0x20, 0x30]) {
    const graph = await run(
      `plp-${value}`,
      [
        ...store(0x1f1, value),
        0x28,
        0xa9,
        0x6b,
        0xea,
        0xe2,
        0x20,
        0x8f,
        0,
        4,
        0x7e,
        0x22,
        0,
        4,
        0x7e,
        0xa2,
        0,
        0xea,
        0xfc,
        0,
        0xf6,
        0xdb,
      ],
      {},
      [
        [0x80f600, [0, 0x81]],
        [0x80e000, [0, 0x81]],
        [0x808100, [0x60]],
      ],
    );
    const pulls = named(graph, "PLP");
    assert.deepEqual(
      pulls.map((s) => s.context.e),
      [false, true],
    );
    for (const pull of pulls) {
      assert.equal(pull.data_reads.length, 1);
      assert.equal(pull.data_reads[0].cpu_address, 0x1f1);
      assert.equal(pull.data_reads[0].value, value);
      assert.deepEqual(pull.instruction.context_after, {
        e: pull.context.e,
        m: pull.context.e || !!(value & 0x20),
        x: pull.context.e || !!(value & 0x10),
        c: false,
      });
      assert.equal(pull.facts_after.sp_value, 0x1f1);
    }
    matched(graph, "RTL");
    matched(graph, "RTS");
    assert.deepEqual(
      graph.states
        .filter((s) => s.status === "mode-condition")
        .map((s) => [s.cause, s.flag]),
      [["stack-mode", "e"]],
    );
  }
  for (const [m, x] of [
    [true, true],
    [true, null],
    [null, true],
  ]) {
    const graph = await run(`php-${m}-${x}`, [0x08, 0x28, 0xea, 0xdb], {
      initial_cpu: { e: null, m, x, c: true },
      initial_condition_flags: { negative: true, zero: false, overflow: false },
      initial_interrupt_disable: true,
      initial_decimal_mode: true,
    });
    const saved = graph.stack_bytes;
    assert.deepEqual(
      saved.map((b) => b.status_context.e),
      [false, true],
    );
    for (const b of saved) {
      assert.equal(b.physical_address, 0x1f0);
      assert.equal(b.status_emulation_break, b.status_context.e ? true : null);
      assert.equal(
        b.value,
        b.status_context.e || (m === true && x === true) ? 0xbd : null,
      );
    }
    for (const restored of named(graph, "PLP")) {
      const e = restored.context.e;
      assert.deepEqual(restored.instruction.context_after, {
        e,
        m: e ? true : m,
        x: e ? true : x,
        c: true,
      });
      assert.deepEqual(restored.facts_after.condition_flags, {
        negative: true,
        zero: false,
        overflow: false,
      });
    }
  }
  const alias = await run(
    "ambiguous-stack-alias",
    [0x20, 0, 0x81, 0xdb, 0xdb],
    {},
    [[0x808100, [...store(0x7e01ef, 3), 0x60]]],
  );
  const aliasedReturn = named(alias, "RTS")[0];
  const constructed = alias.edges.find(
    (e) => e.from_state === aliasedReturn.index && e.kind === "return",
  );
  assert.equal(constructed.admission, "followed");
  assert.equal(constructed.target_address, 0x808004);
  assert.equal(constructed.frame_index, null);
  assert.deepEqual(
    aliasedReturn.data_reads.map((byte) => byte.cpu_address),
    [0x1ef, 0x1f0],
  );
  assert.ok(!alias.states.some((state) => state.address === 0x808003));
  for (const bank of [0x80]) {
    const graph = await run(
      `unknown-rti-${bank}`,
      [
        ...store(0x1f1, 0x30),
        ...store(0x1f2, 0),
        ...store(0x1f3, 0x81),
        ...store(0x1f4, bank),
        0x40,
      ],
      {},
      [[0x808100, [0xdb]]],
    );
    assert.equal(graph.coverage.mode_states, 1);
    const returns = named(graph, "RTI");
    assert.deepEqual(
      returns.map((state) => state.context.e),
      [false, true],
    );
    for (const rti of returns) {
      assert.deepEqual(
        rti.data_reads.map((byte) => [byte.cpu_address, byte.value]),
        [
          [0x1f1, 0x30],
          [0x1f2, 0],
          [0x1f3, 0x81],
          ...(rti.context.e ? [] : [[0x1f4, 0x80]]),
        ],
      );
      const edge = graph.edges.find(
        (e) => e.from_state === rti.index && e.kind === "return",
      );
      assert.equal(edge.admission, "followed");
      assert.equal(edge.target_address, 0x808100);
      assert.equal(edge.frame_index, null);
      assert.deepEqual(edge.stack_reads, []);
    }
    assert.equal(named(graph, "STP").length, 2);
  }
  for (const kind of ["nmi", "irq", "brk", "cop"]) {
    const graph = await run(
      `unknown-entry-${kind}`,
      kind === "brk"
        ? [0, 0xa5, 0xdb]
        : kind === "cop"
          ? [2, 0xa5, 0xdb]
          : [0xdb],
      {
        initial_interrupt_disable: false,
        interrupt_events:
          kind === "nmi" || kind === "irq"
            ? [{ before_address: 0x808000, kind }]
            : [],
      },
      [
        [
          kind === "nmi"
            ? 0xffea
            : kind === "irq"
              ? 0xffee
              : kind === "brk"
                ? 0xffe6
                : 0xffe4,
          [0, 0x90],
        ],
        [kind === "nmi" ? 0xfffa : kind === "cop" ? 0xfff4 : 0xfffe, [0, 0x91]],
        [0x809000, [0xdb]],
        [0x809100, [0xdb]],
      ],
    );
    assert.equal(graph.coverage.mode_states, 1);
    assert.deepEqual(
      graph.call_frames.map((frame) => frame.stack_indices.length),
      [4, 3],
    );
    assert.equal(graph.stack_bytes.length, 7);
    const checkpoint = graph.states.find(
      (state) => state.status === "mode-condition",
    );
    assert.deepEqual(checkpoint.data_reads, []);
    assert.equal(named(graph, "STP").length, 2);
    assert.ok(!graph.frontiers.some((f) => f.reason === "interrupt-target"));
  }
  for (const [name, prefix, sp] of [
    ["pha-wrap", [0xa9, 0x6b, 0x48], 0x100],
    ["pea-wrap", [0xf4, 0x30, 0x6b], 0x101],
  ]) {
    const graph = await run(name, [...prefix, 0x28, 0xa9, 0x6b, 0xea, 0xdb], {
      initial_stack_pointer: sp,
    });
    assert.equal(graph.stack_bytes.length, name === "pha-wrap" ? 2 : 4);
    assert.ok(
      graph.stack_bytes.every(
        (b) =>
          b.role === "data" &&
          b.status_context === null &&
          b.frame_index === null,
      ),
    );
    const pulls = named(graph, "PLP");
    assert.deepEqual(
      pulls.map((p) => p.context.e),
      [false, true],
    );
    for (const pull of pulls) {
      assert.deepEqual(
        pull.data_reads.map((b) => [b.cpu_address, b.value]),
        [[0x100, name === "pha-wrap" ? 0x6b : 0x30]],
      );
      assert.deepEqual(pull.instruction.context_after, {
        e: pull.context.e,
        m: true,
        x: pull.context.e || name === "pea-wrap",
        c: name === "pha-wrap",
      });
      assert.equal(pull.facts_after.stack_height, name === "pha-wrap" ? 0 : 1);
      assert.equal(pull.facts_after.sp_value, 0x100);
    }
    assert.deepEqual(
      graph.states
        .filter((s) => s.status === "mode-condition")
        .map((s) => [s.cause, s.flag]),
      [["stack-mode", "e"]],
    );
  }
  const nativePush = await run(
    "native-push-common-footprint",
    [0xf4, 0x30, 0x6b, 0x28, 0x68, 0x8f, 0, 6, 0x7e, ...callRam],
    { initial_stack_pointer: 0x103 },
  );
  assert.equal(named(nativePush, "PLA")[0].facts_after.a_low, 0x6b);
  assert.deepEqual(
    named(nativePush, "PLP").map((s) => [
      s.context.e,
      s.instruction.context_after.m,
      s.instruction.context_after.x,
    ]),
    [
      [false, true, true],
      [true, true, true],
    ],
  );
  assert.deepEqual(
    named(nativePush, "PLA").map((s) => [s.context.e, s.facts_after.a_low]),
    [
      [false, 0x6b],
      [true, 0x6b],
    ],
  );
  matched(nativePush, "RTL");
  const budget = await run(
    "plp-budget",
    [...store(0x1f1, 0x20), 0x28, 0xa9, 0x6b, 0xdb],
    {},
    [],
    3,
  );
  assert.equal(budget.termination, "work-limit");
  assert.equal(budget.coverage.examined_states, 3);
  const pending = budget.states.filter((s) => s.status === "pending");
  assert.deepEqual(
    pending.map((s) => [s.address, s.context]),
    [
      [0x808006, { e: false, m: true, x: true, c: false }],
      [0x808006, { e: true, m: true, x: true, c: false }],
    ],
  );
  assert.equal(named(budget, "PLP").length, 0);
  const check = budget.states[2];
  assert.equal(check.cause, "stack-mode");
  assert.deepEqual(check.facts_after, check.facts);
  assert.equal(named(budget, "LDA").length, 1);
  return { ok: true, workflows, original_unchanged: true };
}
