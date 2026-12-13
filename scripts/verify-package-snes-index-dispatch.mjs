import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const copy = (address, bytes) =>
  bytes.flatMap((value, index) =>
    value === undefined ? [] : store(address + index, value),
  );
const profiles = [
  { name: "jsr-byte-nmi", kind: "nmi" },
  { name: "jsr-word-irq", kind: "irq", word: true },
  { name: "jmp-byte-nmi", kind: "nmi", jump: true },
  { name: "jmp-word-irq", kind: "irq", word: true, jump: true },
  { name: "jsr-byte-constant-zero-control", kind: "nmi", constant: 0 },
  {
    name: "jsr-word-constant-high-control",
    kind: "irq",
    word: true,
    constant: 0x100,
  },
  { name: "jsr-byte-unknown-second-pointer", kind: "nmi", partial: "second" },
  {
    name: "jmp-word-unknown-first-pointer",
    kind: "irq",
    word: true,
    jump: true,
    partial: "first",
  },
  { name: "jsr-byte-table-wrap", kind: "nmi", wrap: true },
  {
    name: "jsr-byte-table-wrap-constant-control",
    kind: "irq",
    wrap: true,
    constant: 2,
  },
  { name: "staged-jsr-late-high-nmi", kind: "nmi", staged: true },
  {
    name: "staged-jsr-late-high-constant-control",
    kind: "irq",
    staged: true,
    constant: 2,
  },
  { name: "held-mdma-jsr-nmi", kind: "nmi", held: true },
  {
    name: "held-mdma-jsr-constant-control",
    kind: "irq",
    held: true,
    constant: 0,
  },
  {
    name: "unbounded-word-budget-control",
    kind: "irq",
    word: true,
    unbounded: true,
  },
];
function program(p) {
  const rootAddress = 0x808000,
    fun = 0x808a80,
    handlerAt = 0x7e0e00,
    stackPointer = 0x1ff0,
    step = p.word ? 0x100 : 2,
    tableOperand = p.staged ? 0x1f00 : p.wrap ? 0xffff : 0x1200,
    body = [];
  if (p.staged) body.push(0xe2, 0x30);
  const inputAt = p.unbounded ? null : handlerAt + body.length;
  if (!p.unbounded) {
    if (p.word)
      body.push(0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 0, 1, 0xaa, 0xe2, 0x20);
    else body.push(0xaf, 0x40, 0x21, 0, 0x29, 1, 0x0a, 0xaa);
  }
  if (p.constant !== undefined)
    body.push(0xa2, p.constant & 255, ...(p.word ? [p.constant >>> 8] : []));
  if (p.held) body.push(0xa9, 1, 0x8d, 0x0b, 0x42);
  const stagedAt = 0x7e1fe7,
    dispatchAt = 0x7e0f00;
  let callAt = handlerAt + body.length,
    controlAt = callAt,
    rtiAt;
  if (p.staged) {
    body.push(0x4c, 0xe7, 0x1f);
    callAt = controlAt = stagedAt;
    rtiAt = stagedAt + 3;
  } else if (p.jump) {
    body.push(0x20, 0, 0x0f, 0x40);
    controlAt = dispatchAt;
    rtiAt = callAt + 3;
  } else {
    body.push(0xfc, tableOperand & 255, tableOperand >>> 8, 0x40);
    rtiAt = callAt + 3;
  }
  const tableRows = [0, step].map((selector, index) => ({
    selector,
    base: 0x7e0000 | ((tableOperand + selector) & 65535),
    addresses: [0, 1].map(
      (position) => 0x7e0000 | ((tableOperand + selector + position) & 65535),
    ),
    bytes: [
      0,
      p.partial === (index ? "second" : "first") ? undefined : 0x0c + index,
    ],
    target: 0x7e0c00 + index * 0x100,
  }));
  const prefix = [
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...copy(handlerAt, body),
  ];
  if (p.jump)
    prefix.push(
      ...copy(dispatchAt, [0x7c, tableOperand & 255, tableOperand >>> 8]),
    );
  if (p.staged)
    prefix.push(
      ...copy(stagedAt, [0xfc, 0, 0x12, 0xdb]),
      ...copy(0x7e1200, [0, 0x0b, 0x10, 0x0b]),
      ...copy(0x7e0b00, [0xdb]),
      ...copy(0x7e0b10, [0xdb]),
    );
  for (const row of tableRows)
    for (const [index, value] of row.bytes.entries())
      if (value !== undefined)
        prefix.push(...store(row.addresses[index], value));
  if (p.held)
    prefix.push(
      ...[
        [0x420c, 0],
        [0x2181, callAt & 255],
        [0x2182, (callAt >>> 8) & 255],
        [0x2183, 0],
        [0x4300, 0],
        [0x4301, 0x80],
        [0x4302, 0],
        [0x4303, 0x92],
        [0x4304, 0x80],
        [0x4305, 3],
        [0x4306, 0],
      ].flatMap(([address, value]) => store(address, value)),
    );
  const outerCall = rootAddress + prefix.length,
    outerAt = outerCall + 4,
    prelude = p.staged ? [0xc2, 0x30, 0xe2, 0x40, 0xa9, 1, 0] : [],
    checkpoint = fun + prelude.length,
    bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  bytes.set([...prelude, 0xea, 0x6b], 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, 0x7e], 512 + 0x3000);
  bytes.set([0xdb, 0, 0x12], 512 + 0x1200);
  for (const vector of [0xffea, 0xffee])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const root = {
    address: rootAddress,
    initial_cpu: { e: false, m: true, x: !p.word, c: false },
    initial_stack_pointer: stackPointer,
    initial_direct_page: 0,
    initial_data_bank: 0,
    initial_interrupt_disable: false,
    initial_decimal_mode: false,
    initial_condition_flags: { negative: false, zero: false, overflow: false },
    hdma_events: [],
    interrupt_events: [{ before_address: checkpoint, kind: p.kind }],
  };
  const indices =
      p.constant !== undefined ? [p.constant] : p.unbounded ? null : [0, step],
    legal = tableRows.filter(
      (row) =>
        row.bytes.every((b) => b !== undefined) &&
        (indices === null || indices.includes(row.selector)),
    ),
    expectedAfter = {
      termination: p.unbounded ? "work-limit" : "queue-exhausted",
      decoded_targets: p.unbounded ? [] : legal.map((row) => row.target),
      rti: !p.unbounded && legal.length > 0,
      outer: !p.unbounded && legal.length > 0,
      unresolved_sibling: !!p.partial,
      pending: !!p.unbounded,
    };
  return {
    bytes,
    root,
    meta: {
      profile: p,
      rootAddress,
      fun,
      outerCall,
      outerAt,
      checkpoint,
      handlerAt,
      inputAt,
      callAt,
      controlAt,
      rtiAt,
      budget: 256,
      index_width: p.word ? 16 : 8,
      index_values: indices,
      index_bits:
        p.constant !== undefined
          ? { known_mask: 65535, value: p.constant }
          : p.unbounded
            ? { known_mask: 0, value: 0 }
            : p.word
              ? { known_mask: 0xfeff, value: 0 }
              : { known_mask: 0xfffd, value: 0 },
      table_operand: tableOperand,
      table_rows: tableRows.map((row) => ({
        ...row,
        bytes: row.bytes.map((b) => b ?? null),
      })),
      ram_targets: [0x7e0c00, 0x7e0d00],
      alternate_targets: p.staged ? [0x7e0b00, 0x7e0b10] : [],
      handler_bytes: body,
      prefix_bytes: prefix,
      staged_late_operand: p.staged
        ? {
            address: stagedAt + 2,
            before_value: 0x12,
            after_value: 0x1f,
            early_low_address: stagedAt + 1,
            early_low_value: 0,
            overwritten_low_value: 0xe9,
            continuation_status_opcode: 0x40,
            status_address: 0x1fea,
            sp_before: 0x1fe9,
          }
        : null,
      held_opcode: p.held
        ? {
            address: callAt,
            before_value: 0xfc,
            after_value: 0xdb,
            dma_payload: [0xdb, 0, 0x12],
            source_address: 0x809200,
          }
        : null,
      expected_after: expectedAfter,
    },
  };
}

const decodedAt = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const qualifiersAt = (g, address) =>
  g.states.filter(
    (s) => s.status === "index-value-condition" && s.address === address,
  );
const controlsAt = (g, address) =>
  g.states.filter(
    (s) =>
      s.address === address &&
      (s.status === "decoded" ||
        (s.status === "stack-step" && s.stack_result?.kind === "call")),
  );
const numericX = (s) => {
  if (s.facts.x_value !== null) return s.facts.x_value;
  const b = s.facts.register_byte_facts;
  if (b?.x_low?.known_mask !== 255) return null;
  if (s.context.x === true) return b.x_low.value;
  return b?.x_high?.known_mask === 255
    ? b.x_low.value | (b.x_high.value << 8)
    : null;
};
function verifyWitnesses(g, original) {
  for (const s of g.states)
    for (const b of [
      ...(s.status === "decoded"
        ? s.instruction.source_bytes
        : (s.source_bytes ?? [])),
      ...(s.data_reads ?? []),
      ...(s.data_pointer?.source_bytes ?? []),
    ]) {
      if (b.file_offset !== undefined)
        assert.equal(b.value, original[b.file_offset]);
      if (b.source === "ram" && b.write_index !== null) {
        const w = g.ram_writes[b.write_index];
        assert.ok(w);
        assert.equal(b.ram_offset, w.ram_offset);
        assert.equal(b.value, w.value);
      }
    }
  for (const pointer of g.indirect_pointers)
    for (const b of pointer.source_bytes) {
      assert.equal(b.source, "ram");
      if (b.write_index !== null) {
        assert.equal(g.ram_writes[b.write_index].ram_offset, b.ram_offset);
        assert.equal(g.ram_writes[b.write_index].value, b.value);
      }
    }
}
function verifyQualifiers(g, p, meta) {
  const conditions = qualifiersAt(g, meta.controlAt);
  assert.equal(conditions.length > 0, p.constant === undefined, p.name);
  assert.equal(g.coverage.index_states ?? 0, conditions.length, p.name);
  for (const s of conditions) {
    assert.equal(s.register, "x");
    assert.equal(s.context.x, !p.word);
    assert.deepEqual(
      s.source_bytes.map((b) => b.value),
      [p.jump ? 0x7c : 0xfc],
    );
    assert.equal(s.bit_index >= 0 && s.bit_index < meta.index_width, true);
    assert.deepEqual(s.facts_after, s.facts);
    assert.equal(s.data_pointer, null);
    for (const field of [
      "data_reads",
      "ram_writes",
      "ram_invalidations",
      "io_writes",
      "other_writes",
      "effects",
    ])
      assert.deepEqual(s[field], []);
    assert.equal(
      g.call_frames.some((f) => f.call_state === s.index),
      false,
    );
    const edges = g.edges.filter((e) => e.from_state === s.index);
    assert.equal(edges.length, 2);
    assert.ok(
      edges.every(
        (e) => e.admission === "followed" && e.target_address === s.address,
      ),
    );
    assert.notEqual(edges[0].kind, edges[1].kind);
    if (!p.unbounded) {
      assert.equal(s.bit_index, p.word ? 8 : 1);
      for (const e of edges) {
        const next = g.states[e.to_state];
        assert.equal(next.address, s.address);
        assert.ok(
          meta.index_values.includes(numericX(next)),
          p.name + " real qualified X",
        );
        assert.equal(next.facts.prefetch_index, s.facts.prefetch_index);
        assert.equal(next.facts.sp_value, s.facts.sp_value);
        assert.equal(next.facts.frame_index, s.facts.frame_index);
        assert.equal(next.facts.ram_version, s.facts.ram_version);
        assert.equal(
          next.facts.interrupt_event_index,
          s.facts.interrupt_event_index,
        );
      }
    }
  }
}
function verifyPointers(g, p, meta) {
  const controls = controlsAt(g, meta.controlAt);
  if (p.unbounded) {
    assert.deepEqual(controls, []);
    assert.deepEqual(g.indirect_pointers, []);
    return;
  }
  assert.deepEqual(
    [...new Set(controls.map(numericX))].sort((a, b) => a - b),
    meta.index_values,
  );
  assert.equal(g.indirect_pointers.length, meta.index_values.length);
  for (const s of controls) {
    const pointer = g.indirect_pointers.find((q) => q.state_index === s.index);
    const row = meta.table_rows.find((row) => row.selector === numericX(s));
    assert.ok(pointer);
    assert.ok(row);
    assert.equal(pointer.x_value, row.selector);
    assert.equal(pointer.base_address, row.base);
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.cpu_address),
      row.addresses,
    );
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.value),
      row.bytes,
    );
    assert.equal(
      pointer.target_address,
      row.bytes.includes(null) ? null : row.target,
    );
    const outcome = g.edges.find(
      (e) => e.from_state === s.index && e.kind === (p.jump ? "jump" : "call"),
    );
    assert.ok(outcome);
    assert.equal(outcome.pointer_index, pointer.index);
    assert.equal(outcome.target_address, pointer.target_address);
    assert.equal(
      outcome.admission,
      pointer.target_address === null ? "unresolved" : "followed",
    );
    if (p.jump)
      assert.equal(
        outcome.frame_index,
        null,
        "tail jump adds no return authority",
      );
    const frame =
      g.call_frames[p.jump ? s.facts.frame_index : outcome.frame_index];
    assert.ok(frame);
    assert.equal(frame.kind, "rts");
    assert.equal(frame.return_address, meta.callAt + 3);
    assert.equal(
      p.jump ? frame.index : frame.parent_frame,
      s.facts.frame_index,
    );
    if (p.jump) {
      assert.equal(g.states[frame.call_state].address, meta.callAt);
      assert.equal(
        g.call_frames.some((f) => f.call_state === s.index),
        false,
      );
    } else assert.equal(frame.call_state, s.index);
  }
}
function verifyReturns(g, p, meta) {
  const returns = g.edges.filter(
    (e) => e.kind === "return" && e.admission === "followed",
  );
  if (p.unbounded) {
    assert.deepEqual(returns, []);
    return;
  }
  assert.ok(returns.length >= 3);
  for (const edge of returns) {
    assert.notEqual(edge.frame_index, null);
    const frame = g.call_frames[edge.frame_index],
      state = g.states[edge.from_state];
    assert.equal(state.status, "decoded");
    assert.equal(state.instruction.mnemonic.toLowerCase(), frame.kind);
    assert.equal(edge.target_address, frame.return_address);
    assert.deepEqual(edge.stack_reads, frame.stack_indices.toReversed());
    if (frame.kind === "rts") {
      assert.ok(meta.expected_after.decoded_targets.includes(state.address));
      assert.equal(frame.return_address, meta.callAt + 3);
      const interrupted = g.call_frames[frame.parent_frame];
      assert.equal(interrupted.kind, "rti");
      assert.equal(interrupted.return_address, meta.checkpoint);
    } else if (frame.kind === "rti") {
      assert.equal(state.address, meta.rtiAt);
      assert.equal(state.facts_after.sp_value, 0x1fed);
      assert.equal(state.instruction.context_after.m, !p.staged);
      assert.equal(
        state.instruction.context_after.x,
        p.staged ? false : !p.word,
      );
      assert.equal(state.instruction.context_after.c, false);
      const savedP = g.stack_bytes[frame.stack_indices.at(-1)];
      const lastPrefixValue = p.staged ? 1 : meta.prefix_bytes.at(-5);
      assert.deepEqual(savedP.status_condition_flags, {
        negative: !!(lastPrefixValue & 0x80),
        zero: lastPrefixValue === 0,
        overflow: !!p.staged,
      });
      assert.deepEqual(
        state.facts_after.condition_flags,
        savedP.status_condition_flags,
      );
      assert.equal(g.call_frames[frame.parent_frame].kind, "rtl");
    } else {
      assert.equal(frame.kind, "rtl");
      assert.equal(frame.return_address, meta.outerAt);
      assert.equal(frame.parent_frame, null);
    }
  }
  assert.ok(returns.some((e) => g.call_frames[e.frame_index].kind === "rti"));
  assert.ok(returns.some((e) => e.target_address === meta.outerAt));
}
function verifyBusOrder(g, p, meta) {
  const controls = controlsAt(g, meta.controlAt);
  if (p.staged) {
    const starts = g.states.filter(
      (s) =>
        s.address === meta.controlAt &&
        s.status === "stack-step" &&
        s.stack_action === "start-instruction",
    );
    assert.equal(starts.length, meta.index_values.length);
    for (const s of starts) {
      assert.deepEqual(
        s.source_bytes.map((b) => b.value),
        [0xfc, 0],
      );
      assert.ok(s.index > (qualifiersAt(g, meta.controlAt)[0]?.index ?? -1));
    }
    const pushes = g.states.filter(
      (s) =>
        s.address === meta.controlAt &&
        s.status === "stack-step" &&
        s.stack_action === "push",
    );
    assert.equal(pushes.length, 2 * meta.index_values.length);
    for (const x of meta.index_values) {
      const actual = pushes
        .filter((s) => numericX(s) === x)
        .flatMap((s) => s.ram_writes)
        .map((index) => g.ram_writes[index]);
      assert.deepEqual(
        actual.map((w) => [w.ram_offset, w.value]),
        [
          [0x1fe9, 0x1f],
          [0x1fe8, 0xe9],
        ],
      );
    }
    for (const s of controls) {
      assert.deepEqual(
        s.stack_instruction.source_bytes.map((b) => b.value),
        [0xfc, 0, 0x1f],
      );
      const late = s.stack_instruction.source_bytes[2];
      assert.equal(g.ram_writes[late.write_index].ram_offset, 0x1fe9);
      assert.equal(g.ram_writes[late.write_index].source.kind, "unowned-stack");
      const writer = g.states[g.ram_writes[late.write_index].state_index];
      assert.equal(writer.status, "stack-step");
      assert.equal(writer.stack_action, "push");
      assert.equal(numericX(writer), numericX(s));
    }
  }
  if (p.held) {
    assert.equal(g.prefetches.length, 1);
    const prefetch = g.prefetches[0];
    assert.equal(prefetch.byte.value, 0xfc);
    const transfers = g.states.filter((s) => s.status === "dma-transfer");
    assert.equal(transfers.length, 3);
    assert.deepEqual(
      transfers
        .flatMap((s) => s.ram_writes)
        .map((index) => g.ram_writes[index].value),
      [0xdb, 0, 0x12],
    );
    assert.ok(
      (qualifiersAt(g, meta.controlAt)[0]?.index ?? controls[0].index) >
        transfers[2].index,
    );
    for (const s of controls) {
      assert.equal(s.facts.prefetch_index, prefetch.index);
      assert.equal(
        s.instruction.source_bytes[0].write_index,
        prefetch.byte.write_index,
      );
      assert.equal(s.instruction.source_bytes[0].value, 0xfc);
      assert.deepEqual(
        s.instruction.source_bytes.slice(1).map((b) => b.value),
        [0, 0x12],
      );
    }
  }
}
function verifyFull(g, p, meta) {
  const expected = meta.expected_after;
  assert.equal(g.termination, expected.termination, p.name);
  assert.equal(g.coverage.pending_states > 0, expected.pending, p.name);
  assert.deepEqual(
    meta.ram_targets.filter((address) => decodedAt(g, address).length),
    expected.decoded_targets,
  );
  assert.deepEqual(
    meta.alternate_targets.filter((address) => decodedAt(g, address).length),
    [],
  );
  assert.equal(decodedAt(g, meta.rtiAt).length > 0, expected.rti);
  assert.equal(decodedAt(g, meta.outerAt).length > 0, expected.outer);
  verifyQualifiers(g, p, meta);
  verifyPointers(g, p, meta);
  verifyReturns(g, p, meta);
  verifyBusOrder(g, p, meta);
  if (p.partial) {
    const unknown = g.indirect_pointers.filter(
      (pointer) => pointer.target_address === null,
    );
    assert.equal(unknown.length, 1);
    assert.equal(unknown[0].source_bytes[1].write_index, null);
    assert.ok(
      g.frontiers.some(
        (f) =>
          f.state_index === unknown[0].state_index &&
          f.reason === "indirect-target",
      ),
    );
  }
  if (p.unbounded) {
    assert.equal(g.coverage.examined_states, 256);
    assert.ok(g.states.some((s) => s.status === "pending"));
    assert.equal(
      g.call_frames.length,
      2,
      "numeric constraints do not invent child calls",
    );
  }
}
const cutPoints = [
  ["jsr-byte-nmi", "index"],
  ["jsr-word-irq", "index"],
  ["jmp-byte-nmi", "index"],
  ["jsr-byte-unknown-second-pointer", "child-return"],
  ["staged-jsr-late-high-nmi", "start-instruction"],
  ["staged-jsr-late-high-nmi", "fetch-late"],
  ["held-mdma-jsr-nmi", "index"],
  ["jsr-byte-nmi", "rti"],
];
function cutState(g, meta, kind) {
  const state =
    kind === "index"
      ? qualifiersAt(g, meta.controlAt)[0]
      : g.states.find((s) =>
          kind === "rti"
            ? s.status === "decoded" && s.address === meta.rtiAt
            : kind === "child-return"
              ? s.status === "decoded" &&
                meta.expected_after.decoded_targets.includes(s.address)
              : s.status === "stack-step" &&
                s.address === meta.controlAt &&
                s.stack_action === kind,
        );
  assert.ok(state, meta.profile.name + " cutoff " + kind);
  return state;
}
function verifyCut(g, full, checkpoint, budget) {
  assert.equal(g.termination, "work-limit");
  assert.equal(g.coverage.examined_states, budget);
  assert.ok(g.coverage.pending_states > 0);
  assert.ok(g.states.some((s) => s.status === "pending"));
  assert.equal(
    g.edges.some(
      (e) =>
        e.kind === "return" &&
        e.admission === "followed" &&
        g.call_frames[e.frame_index]?.kind === "rtl",
    ),
    false,
  );
  assert.deepEqual(g.ram_writes, full.ram_writes.slice(0, g.ram_writes.length));
  assert.deepEqual(
    g.stack_bytes,
    full.stack_bytes.slice(0, g.stack_bytes.length),
  );
  if (budget === checkpoint.index + 1) {
    const actual = g.states.find((s) => s.index === checkpoint.index);
    assert.ok(actual);
    assert.equal(actual.status, checkpoint.status);
    assert.deepEqual(actual.facts, checkpoint.facts);
    assert.deepEqual(actual.facts_after, checkpoint.facts_after);
  }
}
/** Literal per-path tables, bus order and byte-owned return frames. */
export async function verifyPackageSnesIndexDispatch(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const run = async (p, candidate, suffix = "", budget = 256) => {
    const path = join(
      workspace,
      `literal-index-dispatch-${p.name}${suffix}.smc`,
    );
    await writeFile(path, candidate.bytes);
    const input = { path, roots: [candidate.root], max_work_items: budget };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, input.roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(candidate.bytes).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), candidate.bytes);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    verifyWitnesses(graph, candidate.bytes);
    return graph;
  };
  for (const p of profiles) {
    const candidate = program(p),
      full = await run(p, candidate);
    verifyFull(full, p, candidate.meta);
    for (const [, kind] of cutPoints.filter(([name]) => name === p.name)) {
      const checkpoint = cutState(full, candidate.meta, kind);
      for (const budget of [checkpoint.index, checkpoint.index + 1]) {
        const cut = await run(p, candidate, `-cut-${kind}-${budget}`, budget);
        cutoff_workflows++;
        verifyCut(cut, full, checkpoint, budget);
      }
    }
  }
  assert.equal(workflows, 31);
  assert.equal(cutoff_workflows, 16);
  return {
    ok: true,
    programs: 15,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
