import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "../verify-package-snes-fixture.mjs";
const store = (a, v) => [0xa9, v, 0x8f, a & 255, (a >>> 8) & 255, a >>> 16],
  copy = (a, b) => b.flatMap((v, i) => store(a + i, v));
function program(p) {
  const emu = !!p.emu,
    bank = emu ? 0 : 0x80,
    base = (bank << 16) | 0x8000,
    fun = (bank << 16) | 0x8a80,
    handlerBank = p.consume || !emu ? 0x7f : 0,
    handlerAt = (handlerBank << 16) | 0xe00;
  const body = p.opaque
    ? [
        ...(!emu ? [0xc2, 0x20] : []),
        0x3b,
        0x5b,
        ...(!emu ? [0xa9, 0, 0x1f, 0xe2, 0x20] : []),
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        2,
        0x09,
        emu ? 0xa0 : 0x80,
        0x1b,
      ]
    : [];
  body.push(...(p.prologue ?? []));
  const producer =
    fun +
    body.length +
    (p.before_compare?.length ?? 0) +
    (p.reg === "d"
      ? p.before_save_alias
        ? 6
        : 7
      : p.reg === "dbr"
        ? 5
        : p.value === "split"
          ? 0
          : p.reg === "a"
            ? 4
            : 3);
  body.push(
    ...(p.reg === "d"
      ? [
          0xc2,
          0x20,
          0xaf,
          0x40,
          0x21,
          0,
          ...(p.before_save_alias ? [0x5b] : [0x48, 0x2b]),
          0xe2,
          0x20,
        ]
      : p.reg === "dbr"
        ? [0xaf, 0x40, 0x21, 0, 0x48, 0xab]
        : p.reg === "a"
          ? [0xaf, 0x40, 0x21, 0]
          : [p.reg === "x" ? 0xae : 0xac, 0x40, 0x21]),
  );
  body.push(...(p.before_compare ?? []));
  if (p.reg === "d" || p.reg === "dbr") {
    assert.equal(p.value, true);
  } else if (p.value) {
    if (p.value !== "split") body.push(0x29, 1);
  } else
    body.push(
      p.reg === "a" ? 0xc9 : p.reg === "x" ? 0xe0 : 0xc0,
      0x20,
      ...((p.reg === "a" ? p.a_word : p.word) ? [p.compare_high ?? 0] : []),
    );
  const plps = [],
    phps = [];
  if (p.data) {
    body.push(0xa9, 0x32, 0x48);
    plps.push(fun + body.length);
    body.push(0x28);
  } else if (!p.plain && !p.interrupt && !p.consume) {
    phps.push(fun + body.length);
    body.push(0x08);
    if (p.nested) {
      phps.push(fun + body.length);
      body.push(0x08);
    }
    body.push(...(p.middle ?? []));
    if (!p.unbalanced) {
      plps.push(fun + body.length);
      body.push(0x28);
      if (p.nested) {
        plps.push(fun + body.length);
        body.push(0x28);
      }
    }
  }
  const suspended = fun + body.length;
  body.push(
    0xf0,
    1,
    0xdb,
    ...(p.reg === "d" ? [0x7b] : p.reg === "dbr" ? [0x8b, 0x68] : []),
    ...(p.value ? [0x09, 0x20] : []),
    ...(p.finish ??
      (["a", "d", "dbr"].includes(p.reg)
        ? [0xaa]
        : p.reg === "y"
          ? [0xbb]
          : [])),
  );
  let indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, ...(p.opaque ? [0x7b, 0x1b] : []), 0x6b);
  const handler = p.handler ?? [0x08, 0x28, 0x40];
  let dropAt = null;
  if (p.consume) {
    handler.splice(
      0,
      handler.length,
      0x28,
      0xf0,
      1,
      0xdb,
      0xfc,
      0,
      0x12,
      ...(!p.decimal ? [0xd8] : []),
      0xc2,
      0x20,
      0x3b,
      0x18,
      0x69,
      emu ? 2 : 3,
      ...(!emu ? [0] : []),
    );
    dropAt = handlerAt + handler.length;
    handler.push(0x1b, 0x6b);
    plps.push(handlerAt);
    indirect = handlerAt + 4;
  } else if (p.interrupt) {
    if (handler[0] === 0x08) {
      phps.push(handlerAt);
      plps.push(handlerAt + handler.length - 2);
    }
  }
  const prefix = [
    ...copy(p.consume ? 0x7f1220 : 0x7e1220, [0, 0x0c]),
    ...copy(p.consume ? 0x7f0c00 : 0x7e0c00, [0x60]),
    ...(p.interrupt || p.consume
      ? copy(((handlerBank || 0x7e) << 16) | 0xe00, handler)
      : []),
  ];
  assert.ok(prefix.length + 5 < 0xa80);
  assert.ok(body.length < 256 && handler.length < 256);
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, handlerBank], 512 + 0x3000);
  for (const a of [0xffea, 0xfffa, 0xffee, 0xfffe])
    bytes.set([0, 0xb0], 512 + (a & 0x7fff));
  return {
    bytes,
    producer,
    plps,
    phps,
    dropAt,
    branch: p.consume ? handlerAt + 1 : suspended,
    suspended,
    indirect,
    handlerAt,
    rtiAt: p.interrupt ? handlerAt + handler.length - 1 : null,
    code: p.consume ? 0x7f0c00 : (bank << 16) | 0xc00,
    continuation: base + prefix.length + 4,
    root: {
      address: base,
      initial_cpu: { e: emu, m: true, x: !p.word, c: false },
      initial_stack_pointer: emu ? 0x1f0 : 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: true,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events:
        p.interrupt || p.consume
          ? [
              { before_address: suspended, kind: p.kind ?? "nmi" },
              ...(p.nested_interrupt
                ? [{ before_address: handlerAt + 3, kind: "nmi" }]
                : []),
            ]
          : [],
    },
  };
}
const at = (g, address) =>
    g.states.find((s) => s.status === "decoded" && s.address === address),
  proven = (g) =>
    g.edges.filter((e) => e.kind === "return" && e.frame_index !== null);

/** These original 512-item cases retain eight genuinely unknown selector bits. */
export function assertSnesPendingRegisterDispatch(g, c, domain) {
  assert.equal(g.termination, "work-limit");
  assert.equal(g.coverage.examined_states, 512);
  assert.ok(g.coverage.pending_states > 0);
  const checks = g.states.filter(
    (s) => s.status === "index-value-condition" && s.address === c.indirect,
  );
  assert.equal(checks.length, 255);
  assert.equal(g.coverage.index_states, checks.length);
  assert.equal(checks[0].bit_index, domain.known_mask === 255 ? 8 : 0);
  if (domain.known_mask === 255) {
    assert.equal(checks[0].context.x, false);
    assert.equal(checks[0].facts.a_low, domain.value);
    assert.equal(checks[0].facts.register_aliases.x_low, "a_low");
  } else assert.equal(checks[0].context.x, true);
  for (const check of checks) {
    assert.deepEqual(check.facts_after, check.facts);
    assert.deepEqual(
      check.source_bytes.map((b) => b.value),
      [0xfc],
    );
    assert.deepEqual(check.effects, []);
    assert.deepEqual(check.ram_writes, []);
  }
  const pointers = g.indirect_pointers.filter(
    (p) => g.states[p.state_index].address === c.indirect,
  );
  assert.ok(pointers.length > 0 && pointers.length < 256);
  for (const pointer of pointers) {
    const call = g.states[pointer.state_index];
    assert.equal(call.status, "decoded");
    assert.equal(call.instruction.mnemonic, "JSR");
    assert.equal(call.facts.x_value, pointer.x_value);
    assert.equal(pointer.x_value & domain.known_mask, domain.value);
    const base =
      (call.address & 0xff0000) | ((0x1200 + pointer.x_value) & 65535);
    assert.equal(pointer.base_address, base);
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.cpu_address),
      [base, (base & 0xff0000) | ((base + 1) & 65535)],
    );
  }
  const selected = pointers.find(
    (p) => p.x_value === 0x20 && p.target_address === c.code,
  );
  assert.ok(selected, "The actual X=$20 path reads the authored RAM entry.");
  assert.deepEqual(
    selected.source_bytes.map((b) => b.value),
    [0, 0x0c],
  );
  const frame = g.call_frames.find(
    (f) => f.call_state === selected.state_index,
  );
  assert.ok(frame);
  const pending = g.states.find(
    (s) =>
      s.status === "pending" &&
      s.address === c.code &&
      s.facts.x_value === 0x20 &&
      s.facts.frame_index === frame.index,
  );
  assert.ok(
    pending,
    "The real callee remains admitted but unexamined at the original budget.",
  );
  assert.equal(at(g, c.code), undefined);
  assert.equal(at(g, c.continuation), undefined);
  assert.equal(
    proven(g).some((e) => e.frame_index === frame.index),
    false,
  );
  assert.equal(
    proven(g).some((e) => e.frame_index === 0),
    false,
  );
  assert.ok(g.states.length <= g.roots.length + 2 * g.coverage.examined_states);
}
function verify(g, p, c) {
  // The independent replacement AND #1 / OR #$20 has two current values even
  // though the original PHP relation was correctly retired.
  const replacementPair = p.name === "native-reload-a";
  const pendingDispatch = p.lost && !replacementPair;
  assert.equal(
    g.termination,
    pendingDispatch ? "work-limit" : "queue-exhausted",
    p.name,
  );
  for (const state of g.states)
    for (const facts of [
      state.facts,
      ...("facts_after" in state ? [state.facts_after] : []),
    ]) {
      if (facts.register_continuity !== undefined)
        assert.ok(Object.keys(facts.register_continuity).length <= 11, p.name);
      if (facts.register_aliases !== undefined)
        assert.ok(Object.keys(facts.register_aliases).length <= 8, p.name);
      if (facts.stack_height === 0)
        assert.equal(facts.register_continuity, undefined, p.name);
    }
  const branch = at(g, c.branch),
    code = !p.lost || replacementPair,
    returned = code && !p.unbalanced && !p.unreturned;
  if (p.loop) {
    assert.ok(g.coverage.examined_states < 40, p.name);
    const save = g.stack_bytes.find((b) => b.role === "status");
    assert.ok(save, p.name);
    const headers = g.states.filter(
      (s) => s.status === "decoded" && s.address === c.phps[0] + 1,
    );
    assert.ok(headers.length >= 2, p.name);
    for (const s of headers)
      assert.deepEqual(s.facts.register_continuity.x_low, {
        save_index: save.index,
        register_byte: "x_low",
      });
    assert.equal(at(g, c.continuation), undefined, p.name);
    assert.equal(proven(g).length, 0, p.name);
    return;
  }
  assert.ok(branch, p.name);
  if (pendingDispatch)
    assertSnesPendingRegisterDispatch(
      g,
      c,
      p.name === "native-transfer-truncated"
        ? { known_mask: 255, value: 0x20 }
        : { known_mask: 65280, value: 0 },
    );
  else assert.equal(g.indirect_pointers[0].target_address, c.code, p.name);
  if (replacementPair) {
    assert.equal(g.coverage.index_states, 1);
    assert.deepEqual(
      g.indirect_pointers.map((q) => q.x_value),
      [0x20, 0x21],
    );
    assert.deepEqual(
      g.indirect_pointers.map((q) => q.target_address),
      [c.code, null],
    );
    const checkpoint = g.states.find(
      (s) => s.status === "index-value-condition",
    );
    assert.equal(checkpoint.bit_index, 0);
    assert.equal(checkpoint.facts.condition_compare, null);
    assert.equal(checkpoint.facts.condition_value, null);
  }
  assert.equal(at(g, c.code) !== undefined, code, p.name);
  assert.equal(at(g, c.continuation) !== undefined, returned, p.name);
  assert.equal(
    g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
    ).length,
    c.plps.length,
    p.name,
  );
  for (const address of c.plps) {
    const s = at(g, address);
    assert.ok(s, p.name);
    const key = p.value ? "condition_value" : "condition_compare";
    if (p.lost) assert.equal(s.facts_after[key], null, p.name);
    else {
      const relation = s.facts_after[key];
      assert.ok(relation, p.name);
      assert.equal(
        relation.register,
        p.relation_reg === undefined ? p.reg : p.relation_reg,
      );
      assert.equal(relation.width, !(p.a_word || p.word));
      assert.equal(relation.origin_state, at(g, c.producer).index);
    }
    assert.equal(s.facts_after.interrupt_disable, !!p.interrupt);
    assert.equal(
      s.facts_after.decimal_mode,
      p.interrupt ? false : p.alias || p.data ? false : true,
    );
    if (p.opaque) {
      assert.equal(s.facts.sp_value, null);
      assert.equal(s.facts_after.sp_value, null);
    }
  }
  if (p.relation_reg !== undefined && p.interrupt) {
    const restored = at(g, c.rtiAt).facts_after[
      p.value ? "condition_value" : "condition_compare"
    ];
    assert.ok(restored, p.name);
    assert.equal(restored.register, p.relation_reg, p.name);
    assert.equal(restored.width, !(p.a_word || p.word), p.name);
    assert.equal(restored.origin_state, at(g, c.producer).index, p.name);
  }
  if (p.same_byte_word) {
    const push = g.states.find(
      (s) =>
        s.status === "decoded" &&
        s.instruction.mnemonic === "PHA" &&
        s.context.m === false,
    );
    assert.ok(push, p.name);
    const bytes = g.stack_bytes.filter((b) => b.origin_state === push.index);
    assert.deepEqual(
      bytes.map((b) => b.register_source),
      ["a_high", "a_low"],
    );
    assert.deepEqual(
      bytes.map((b) => b.register_identity),
      bytes.map(() => ({
        save_index: bytes[0].index,
        register_byte: "a_high",
      })),
    );
  }
  if (p.relation_bytes !== undefined) {
    const restores = [...c.plps, ...(p.interrupt ? [c.rtiAt] : [])];
    for (const address of restores) {
      const relation = at(g, address).facts_after.condition_compare;
      assert.deepEqual(
        relation,
        {
          register: null,
          width: false,
          origin_state: at(g, c.producer).index,
          byte_sources: p.relation_bytes,
          operand: { known_mask: 65535, value: 0x20 },
          active_flags: { negative: true, zero: true, carry: true },
        },
        p.name,
      );
    }
  }
  const saved = c.continuation - 1;
  assert.deepEqual(
    g.stack_bytes.slice(0, 3).map((b) => b.value),
    [c.root.address >>> 16, (saved >>> 8) & 255, saved & 255],
  );
  assert.deepEqual(
    g.stack_bytes.slice(0, 3).map((b) => b.physical_address),
    [0, 1, 2].map((i) => c.root.initial_stack_pointer - i),
  );
  for (const address of c.phps) {
    const s = at(g, address),
      byte = g.stack_bytes.find(
        (b) => b.origin_state === s.index && b.role === "status",
      );
    assert.ok(byte, p.name);
    assert.equal(byte.status_context.e, !!p.emu);
    if (p.opaque) assert.equal(byte.physical_address, null);
  }
  if (code) {
    const s = at(g, c.code),
      b = s.instruction.source_bytes[0];
    assert.equal(s.instruction.mnemonic, "RTS");
    assert.equal(b.source, "ram");
    const w = g.ram_writes[b.write_index];
    assert.equal(w.cpu_address, p.consume ? 0x7f0c00 : 0x7e0c00);
    assert.equal(w.value, 0x60);
    assert.equal(at(g, c.indirect).facts.x_value, 0x20);
  }
  assert.deepEqual(
    proven(g).map((e) => e.frame_index),
    p.lost && !replacementPair
      ? p.interrupt
        ? p.constructed_status
          ? []
          : [1]
        : []
      : p.consume
        ? [2, ...(!p.unreturned ? [0] : [])]
        : p.interrupt
          ? p.nested_interrupt
            ? [2, 1, 3, 0]
            : [1, 2, 0]
          : [1, ...(!p.unbalanced ? [0] : [])],
    p.name,
  );
  for (const edge of proven(g)) {
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  }
  if (p.consume) {
    assert.equal(at(g, c.plps[0]).facts_after.frame_index, 0);
    assert.equal(g.call_frames[2].parent_frame, 0);
    assert.equal(g.call_frames[2].caller_stack_height, p.emu ? 5 : 6);
    assert.equal(
      proven(g).some((e) => e.frame_index === 1),
      false,
    );
    assert.equal(at(g, c.suspended), undefined);
    assert.ok(
      g.edges.some(
        (e) =>
          e.kind === "interrupt-continuation" &&
          e.frame_index === 1 &&
          e.admission === "unresolved",
      ),
    );
  }
}
/** Literal P ownership, copied RAM calls and interrupted callers; no production stack/status solvers. */
export async function verifySnesRegisterFlow(
  invoke,
  workspace,
  profiles,
  prefix,
  selectCuts,
) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `${prefix}-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const s of g.states)
      for (const b of [
        ...("source_bytes" in s ? s.source_bytes : []),
        ...(s.status === "decoded" ? s.instruction.source_bytes : []),
        ...("data_reads" in s ? s.data_reads : []),
      ])
        if (b.file_offset !== undefined)
          assert.equal(c.bytes[b.file_offset], b.value);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    verify(g, p, c);
    const addresses = selectCuts(p, c);
    for (const address of addresses)
      cuts.push({ p, c, address, index: at(g, address).index });
  }
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === address),
        );
      assert.equal(
        proven(g).some((e) => e.frame_index === 0),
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
