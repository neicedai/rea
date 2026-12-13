import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (at, v) => [0xa9, v, 0x8f, at & 255, (at >>> 8) & 255, at >>> 16];
const copy = (at, bytes) => bytes.flatMap((v, i) => store(at + i, v));
const assembler = (base) => {
  const bytes = [];
  return {
    bytes,
    emit(...code) {
      const at = base + bytes.length;
      bytes.push(...code);
      return at;
    },
    pc() {
      return base + bytes.length;
    },
  };
};
const decoded = (g, at) =>
  g.states.find((s) => s.status === "decoded" && s.address === at);
const root = (address) => ({
  address,
  initial_cpu: { e: false, m: true, x: true, c: false },
  initial_direct_page: 0,
  initial_data_bank: 0,
  initial_interrupt_disable: false,
  initial_decimal_mode: false,
  hdma_events: [],
  interrupt_events: [],
});

function handler(options) {
  const code = assembler(0x7e0a00);
  code.emit(options.word ? 0xc2 : 0xe2, 0x20);
  if (options.constant) code.emit(0xa9, 0x0c);
  code.emit(options.cross ? 0xda : 0x48);
  if (options.nested) code.emit(0x22, 0, 0x0b, 0x7e);
  const load = code.emit(0xad, 0x40, 0x21);
  if (options.clobber) code.emit(0xc2, 0x20, 0xad, 0x40, 0x21, 0xe2, 0x20);
  if (options.unknown) code.emit(0x48, 0x28, 0xad, 0x40, 0x21, 0xe2, 0x30);
  if (options.identity) code.emit(0xc2, 0x20, 0x29, 0xff, 0xff, 0xe2, 0x20);
  if (options.page) code.emit(0xc2, 0x20, 0x18, 0x69, 0, 1, 0xe2, 0x20);
  if (options.alias) code.emit(0xa9, 0x55, 0x83, 1);
  const restore = code.emit(0x68),
    rti = code.emit(0x40);
  return { bytes: code.bytes, load, restore, rti };
}

function assertProgram(g, p) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  assert.ok(
    g.states.every((s) => s.facts.sp_value === null),
    p.name,
  );
  assert.ok(
    g.stack_bytes.every((b) => b.physical_address === null),
    p.name,
  );
  for (const state of g.states.filter(
    (s) =>
      s.status === "decoded" && s.address >= 0x7e0900 && s.address <= 0x7e0b00,
  ))
    for (const byte of state.instruction.source_bytes) {
      assert.equal(byte.source, "ram", p.name);
      assert.equal(g.ram_writes[byte.write_index].value, byte.value);
      assert.equal(g.ram_writes[byte.write_index].ram_offset, byte.ram_offset);
    }
  const tcs = decoded(g, p.tcs);
  const returns = g.edges.filter(
    (e) => e.kind === "return" && g.states[e.from_state].address === p.rtl,
  );
  if (p.options.unknown) {
    const check = g.states.find(
      (s) => s.status === "mode-condition" && s.cause === "operand-width",
    );
    assert.ok(check);
    const loads = g.states.filter(
      (s) => s.status === "decoded" && s.address === check.address,
    );
    assert.deepEqual(loads.map((s) => s.context.m).sort(), [false, true]);
    for (const s of loads) {
      assert.equal(s.data_reads.length, s.context.m ? 1 : 2);
      assert.equal(
        s.facts_after.stack_pointer_copies?.a_high?.width ?? null,
        s.context.m ? 16 : null,
      );
    }
    const restored = g.states.filter(
      (s) => s.status === "decoded" && s.address === p.h.restore,
    );
    assert.deepEqual(
      restored
        .map((s) => s.facts_after.stack_pointer_copies.a.width)
        .sort((a, b) => a - b),
      [8, 16],
    );
    const tcsPaths = g.states.filter(
      (s) => s.status === "decoded" && s.address === p.tcs,
    );
    assert.ok(tcsPaths.some((s) => s.facts_after.frame_index === 0));
    assert.ok(tcsPaths.some((s) => s.facts_after.frame_index === null));
    assert.ok(
      returns.some(
        (e) =>
          e.frame_index === 0 &&
          e.admission === "followed" &&
          e.target_address === p.continuation,
      ),
    );
    assert.ok(
      returns.some(
        (e) => e.frame_index === null && e.admission === "unresolved",
      ),
    );
    for (const s of g.states.filter(
      (s) => s.status === "decoded" && s.address === p.h.rti,
    )) {
      const e = g.edges.find(
        (e) => e.from_state === s.index && e.kind === "return",
      );
      assert.equal(e.frame_index, 1);
      assert.equal(e.target_address, p.resume);
      assert.equal(e.admission, "followed");
    }
    assert.equal(decoded(g, p.continuation).instruction.mnemonic, "STP");
    return;
  }
  if (p.options.lost) {
    assert.equal(decoded(g, p.continuation), undefined, p.name);
    assert.ok(
      returns.every((e) => e.frame_index === null),
      p.name,
    );
    if (p.options.alias) assert.equal(tcs, undefined);
    else assert.equal(tcs.facts_after.frame_index, null);
  } else {
    assert.equal(tcs.facts_after.frame_index, 0, p.name);
    assert.equal(tcs.facts_after.stack_height, 3);
    assert.deepEqual(tcs.effects, []);
    assert.equal(returns.length, 1);
    assert.equal(returns[0].frame_index, 0);
    assert.equal(returns[0].target_address, p.continuation);
    assert.equal(returns[0].admission, "followed");
    assert.equal(decoded(g, p.continuation).instruction.mnemonic, "STP");
  }
  if (p.kind === "none") return;
  const load = decoded(g, p.kind === "direct" ? p.directLoad : p.h.load);
  if (p.options.word) assert.equal(load.facts_after.stack_pointer_copies, null);
  else {
    assert.equal(load.facts_after.stack_pointer_copies.a, null);
    assert.equal(load.facts_after.stack_pointer_copies.a_high.width, 16);
    assert.equal(
      load.facts_after.stack_pointer_copies.a_high.offset,
      p.kind === "direct" ? 1 : 5,
    );
  }
  if (p.options.alias) {
    // The same-SP store retires its saved byte, while its correlated WRAM-only
    // destinations leave the handler's separately written RAM instructions intact.
    const store = decoded(g, p.h.restore - 2);
    assert.equal(store.facts_after.frame_index, null);
    assert.equal(store.facts_after.stack_index, null);
    assert.deepEqual(store.ram_invalidations, [
      {
        start: 0xff9,
        end: 0x1ff9,
        write_position: 0,
        stack_relative_displacement: 1,
        reason:
          "Stack-relative operand addresses require a proven stack pointer.",
      },
    ]);
    assert.equal(decoded(g, p.h.restore).instruction.mnemonic, "PLA");
    assert.equal(
      decoded(g, p.h.restore).facts_after.stack_pointer_copies.a,
      null,
    );
    const rti = decoded(g, p.h.rti);
    assert.equal(rti.instruction.mnemonic, "RTI");
    assert.equal(rti.facts_after.stack_height, 0);
    assert.equal(rti.facts_after.frame_index, null);
    assert.ok(
      g.edges.some(
        (e) =>
          e.from_state === rti.index &&
          e.kind === "return" &&
          e.frame_index === null &&
          e.target_address === null,
      ),
    );
    return;
  }
  const restored = decoded(
    g,
    p.kind === "direct" ? p.directRestore : p.h.restore,
  );
  const relation = restored.facts_after.stack_pointer_copies?.a;
  if (p.options.constant) assert.equal(relation == null, true, p.name);
  else if (p.options.clobber || p.options.unknown) {
    assert.equal(relation.width, 8, p.name);
    assert.equal(restored.facts_after.stack_pointer_copies.a_high, undefined);
  } else {
    assert.equal(relation.width, 16, p.name);
    assert.equal(
      relation.offset,
      (p.kind === "direct" ? 0 : 4) + (p.options.page ? 256 : 0),
    );
    assert.equal(restored.facts_after.stack_pointer_copies.a_high, undefined);
  }
  if (p.kind === "direct") return;
  assert.equal(g.call_frames[1].kind, "rti");
  assert.equal(g.call_frames[1].parent_frame, 0);
  const rti = decoded(g, p.h.rti);
  const interruptReturn = g.edges.find(
    (e) => e.from_state === rti.index && e.kind === "return",
  );
  assert.equal(interruptReturn.frame_index, p.options.alias ? null : 1);
  assert.equal(
    interruptReturn.admission,
    p.options.alias ? "unresolved" : "followed",
  );
  if (!p.options.alias) assert.equal(interruptReturn.target_address, p.resume);
  if (p.options.nested) {
    assert.equal(g.call_frames[2].parent_frame, 1);
    assert.ok(
      g.edges.some(
        (e) =>
          e.kind === "return" &&
          e.frame_index === 2 &&
          e.admission === "followed",
      ),
    );
  }
}

async function verifyRootOwnership(invoke, workspace) {
  const bytes = snesCartridgeFixture("headered");
  bytes.set([0x3b, 0xdb], 512);
  bytes.set([0xea, 0xdb], 512 + 0x100);
  const path = join(workspace, "literal-accumulator-root-origin.smc");
  await writeFile(path, bytes);
  const roots = [
    { ...root(0x808000), initial_stack_pointer: 0x1f0 },
    { ...root(0x808100), initial_stack_pointer: 0x1e0 },
  ];
  const input = { path, roots, max_work_items: 32 };
  const evidence = await invoke("discover-snes-code", input);
  assert.deepEqual(evidence.parameters.roots, roots);
  assert.equal(
    evidence.subject.digest.sha256,
    createHash("sha256").update(bytes).digest("hex"),
  );
  assert.equal(evidence.normalized_result.discovery.status, "derived");
  assert.equal(evidence.normalized_result.discovery.coverage.decoded_states, 4);
  assert.deepEqual(await readFile(path), bytes);
}

async function verifySavedHigh(invoke, workspace) {
  let workflows = 0;
  const cuts = [];
  for (const [name, options] of [
    ["direct", { direct: true }],
    ["nmi", {}],
    ["irq", { kind: "irq" }],
    ["brk", { kind: "brk" }],
    ["cop", { kind: "cop" }],
    ["nested", { nested: true }],
    ["split", { split: true }],
    ["split-d", { split: true, directPage: true }],
    ["mismatch", { split: true, mismatch: true }],
    ["constant", { constant: true }],
    ["overwrite", { overwrite: true }],
  ]) {
    const kind = options.kind ?? "nmi",
      software = kind === "brk" || kind === "cop";
    const body = assembler(0x7e0900);
    body.emit(0xc2, 0x20, 0x3b, 0xaa);
    if (options.mismatch) body.emit(0xe8);
    if (options.constant) body.emit(0xa9, 0x34, 0x12, 0xe2, 0x20);
    else body.emit(0xe2, 0x20, 0xad, 0x40, 0x21);
    const checkpoint = body.pc();
    const h = assembler(options.direct ? checkpoint : 0x7e0a00);
    h.emit(0xc2, 0x20);
    const push = h.emit(0x48);
    if (options.split) h.emit(0xe2, 0x20, 0x68, 0xda, 0xc2, 0x20);
    if (options.nested) h.emit(0x22, 0, 0x0b, 0x7e);
    const load = h.emit(0xad, 0x40, 0x21);
    let store;
    if (options.overwrite) store = h.emit(0x83, 1);
    const restore = h.emit(options.directPage ? 0x2b : 0x68);
    if (options.directPage) h.emit(0x7b);
    const finish = h.emit(...(options.direct ? [0xe2, 0x20] : [0x40]));
    if (options.direct) body.emit(...h.bytes);
    else if (software) body.emit(kind === "brk" ? 0 : 2, 0xdb);
    const resume = body.emit(0x8a);
    body.emit(0xc2, 0x20);
    const tcs = body.emit(0x1b);
    body.emit(0xe2, 0x20);
    const rtl = body.emit(0x6b);
    const bytes = snesCartridgeFixture("headered");
    const prefix = [
      ...copy(0x7e0900, body.bytes),
      ...(options.direct ? [] : copy(0x7e0a00, h.bytes)),
      ...copy(0x7e0b00, [0xad, 0x40, 0x21, 0x6b]),
      0xc2,
      0x20,
      0xad,
      0x40,
      0x21,
      0x29,
      0xff,
      0x0f,
      0x09,
      0,
      0x10,
      0x1b,
      0xe2,
      0x30,
    ];
    const continuation = 0x808000 + prefix.length + 4;
    bytes.set([...prefix, 0x22, 0, 9, 0x7e, 0xdb], 512);
    bytes.set([0x5c, 0, 0x0a, 0x7e], 512 + 0x3000);
    for (const vector of [0x7fea, 0x7fee, 0x7fe6, 0x7fe4])
      bytes.set([0, 0xb0], 512 + vector);
    const path = join(workspace, `literal-accumulator-saved-high-${name}.smc`);
    await writeFile(path, bytes);
    const selected = root(0x808000);
    if (!options.direct && !software)
      selected.interrupt_events = [{ before_address: checkpoint, kind }];
    const digest = createHash("sha256").update(bytes).digest("hex");
    const run = async (limit = 256) => {
      const input = { path, roots: [selected], max_work_items: limit };
      const evidence = await invoke("discover-snes-code", input);
      workflows++;
      assert.equal(evidence.subject.digest.sha256, digest);
      assert.deepEqual(evidence.parameters.roots, input.roots);
      assert.equal(evidence.parameters.path, path);
      assert.equal(evidence.parameters.max_work_items, limit);
      assert.deepEqual(await readFile(path), bytes);
      const g = evidence.normalized_result.discovery;
      assert.equal(g.status, "derived");
      return g;
    };
    const g = await run(),
      saved = decoded(g, push);
    assert.equal(g.termination, "queue-exhausted", name);
    assert.ok(
      g.states.every((s) => s.facts.sp_value === null),
      name,
    );
    assert.ok(
      g.stack_bytes.every((b) => b.physical_address === null),
      name,
    );
    assert.equal(saved.facts.stack_pointer_copies?.a ?? null, null);
    assert.equal(
      saved.facts.stack_pointer_copies?.a_high?.offset ?? null,
      options.constant ? null : options.direct ? 0 : 4,
    );
    assert.equal(
      decoded(g, load).facts_after.stack_pointer_copies?.a_high,
      undefined,
    );
    if (options.overwrite) {
      assert.equal(decoded(g, store).facts_after.frame_index, null);
      assert.deepEqual(
        decoded(g, store).ram_invalidations.map((v) => ({
          start: v.start,
          end: v.end,
          d: v.stack_relative_displacement,
        })),
        [
          { start: 0xff8, end: 0x1ff8, d: 1 },
          { start: 0xff9, end: 0x1ff9, d: 2 },
        ],
      );
      const pulled = decoded(g, restore);
      assert.equal(pulled.instruction.mnemonic, "PLA");
      assert.equal(pulled.facts_after.stack_height, 0);
      assert.equal(pulled.facts_after.stack_pointer_copies?.a ?? null, null);
      assert.equal(pulled.facts_after.stack_pointer_copies?.a_high, undefined);
      assert.equal(decoded(g, resume), undefined);
      assert.ok(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.from_state === decoded(g, finish).index &&
            e.frame_index === null &&
            e.target_address === null,
        ),
      );
      continue;
    }
    const pulled = decoded(g, restore),
      relation = pulled.facts_after.stack_pointer_copies;
    const offset = options.direct ? 0 : 4;
    if (options.directPage) {
      assert.equal(relation.d.width, 16);
      assert.equal(relation.d.offset, offset);
      assert.equal(relation.a, null);
      assert.equal(relation.a_high, undefined);
    } else if (options.constant) assert.equal(relation?.a_high, undefined);
    else if (options.split && !options.mismatch) {
      assert.equal(relation.a.width, 16);
      assert.equal(relation.a.offset, offset);
      assert.equal(relation.a_high, undefined);
    } else {
      assert.equal(relation.a_high.offset, offset);
      assert.equal(relation.a_high.origin_state, pulled.index);
      assert.equal(relation.a?.width ?? null, options.mismatch ? 8 : null);
      if (options.mismatch) assert.equal(relation.a.offset, offset + 1);
    }
    if (!options.direct) {
      const frame = g.call_frames[1];
      assert.equal(frame.kind, "rti");
      assert.equal(frame.parent_frame, 0);
      const rti = g.edges.find(
        (e) => e.kind === "return" && e.from_state === decoded(g, finish).index,
      );
      assert.equal(rti.frame_index, 1);
      assert.equal(rti.target_address, resume);
      assert.equal(rti.admission, "followed");
    }
    const resumed = decoded(g, resume),
      changed = options.constant || options.mismatch;
    assert.equal(
      resumed.facts_after.stack_pointer_copies.a.width,
      changed ? 8 : 16,
    );
    const returned = g.edges.find(
      (e) => e.kind === "return" && e.from_state === decoded(g, rtl).index,
    );
    assert.equal(returned.frame_index, changed ? null : 0);
    assert.equal(returned.admission, changed ? "unresolved" : "followed");
    assert.equal(returned.target_address, changed ? null : continuation);
    assert.equal(decoded(g, tcs).facts_after.frame_index, changed ? null : 0);
    if (!changed)
      assert.equal(decoded(g, continuation).instruction.mnemonic, "STP");
    if (options.nested) {
      assert.equal(g.call_frames[2].parent_frame, 1);
      assert.ok(
        g.edges.some(
          (e) =>
            e.kind === "return" &&
            e.frame_index === 2 &&
            e.admission === "followed",
        ),
      );
    }
    if (name === "nmi") cuts.push({ run, g, load, restore, finish, resume });
  }
  for (const { run, g, load, restore, finish, resume } of cuts)
    for (const address of [load, restore, finish, resume]) {
      const boundary = decoded(g, address),
        limit = boundary.index + 1;
      const bounded = await run(limit),
        pending = bounded.states.at(-1);
      assert.equal(bounded.termination, "work-limit");
      assert.equal(bounded.coverage.examined_states, limit);
      assert.equal(bounded.coverage.pending_states, 1);
      assert.equal(pending.status, "pending");
      assert.equal(
        pending.address,
        address === finish ? resume : boundary.instruction.next_address,
      );
      assert.equal(
        pending.facts.frame_index,
        address === finish || address === resume ? 0 : 1,
      );
      assert.equal(pending.facts.sp_value, null);
      if (address === load)
        assert.equal(pending.facts.stack_pointer_copies.a_high, undefined);
      else if (address === resume)
        assert.equal(pending.facts.stack_pointer_copies.a.width, 16);
      else
        assert.equal(
          pending.facts.stack_pointer_copies.a_high.offset,
          address === finish ? 0 : 4,
        );
    }
  return { workflows, programs: 11, cutoff_workflows: 4 };
}

/** Literal cross-page SP copies and interrupt byte identities; no production analysis helpers. */
export async function verifyPackageSnesAccumulatorCopy(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  for (const [name, options] of [
    ["none", { kind: "none" }],
    ["direct-byte", { kind: "direct" }],
    ["word-save", { word: true }],
    ["nmi", {}],
    ["irq", { kind: "irq" }],
    ["brk", { kind: "brk" }],
    ["cop", { kind: "cop" }],
    ["nested", { nested: true }],
    ["cross-x", { cross: true }],
    ["word-identity", { identity: true }],
    ["page-compensated", { page: true, compensate: true }],
    ["page-uncompensated", { page: true, lost: true }],
    ["word-clobber", { clobber: true, lost: true }],
    ["unknown-width", { unknown: true, lost: true }],
    ["constant-low", { constant: true, lost: true }],
    ["low-alias", { alias: true, lost: true }],
  ]) {
    const kind = options.kind ?? "nmi",
      software = kind === "brk" || kind === "cop";
    const body = assembler(0x7e0900),
      h = handler(options);
    body.emit(0xc2, 0x20, 0x3b);
    if (options.cross) body.emit(0xaa);
    body.emit(0xe2, 0x20);
    const checkpoint = body.pc();
    if (software) body.emit(kind === "brk" ? 0 : 2, 0xdb);
    let directLoad, directRestore;
    if (kind === "direct") {
      body.emit(0x48);
      directLoad = body.emit(0xad, 0x40, 0x21);
      directRestore = body.emit(0x68);
    }
    const resume = body.pc();
    body.emit(0xc2, 0x20);
    if (options.compensate) body.emit(0x38, 0xe9, 0, 1);
    const tcs = body.emit(0x1b);
    body.emit(0xe2, 0x20);
    const rtl = body.emit(0x6b);
    const bytes = snesCartridgeFixture("headered");
    const prefix = [
      ...copy(0x7e0900, body.bytes),
      ...copy(0x7e0a00, h.bytes),
      ...copy(0x7e0b00, [0x6b]),
      0xc2,
      0x20,
      0xad,
      0x40,
      0x21,
      0x29,
      0xff,
      0x0f,
      0x09,
      0,
      0x10,
      0x1b,
      0xe2,
      0x30,
    ];
    const continuation = 0x808000 + prefix.length + 4;
    bytes.set([...prefix, 0x22, 0, 9, 0x7e, 0xdb], 512);
    bytes.set([0x5c, 0, 0x0a, 0x7e], 512 + 0x3000);
    for (const vector of [0x7fea, 0x7fee, 0x7fe6, 0x7fe4])
      bytes.set([0, 0xb0], 512 + vector);
    const path = join(workspace, `literal-accumulator-${name}.smc`);
    await writeFile(path, bytes);
    const selected = root(0x808000);
    if (["nmi", "irq"].includes(kind))
      selected.interrupt_events = [{ before_address: checkpoint, kind }];
    const input = { path, roots: [selected], max_work_items: 256 };
    const digest = createHash("sha256").update(bytes).digest("hex");
    const run = async (limit = 256) => {
      const request = { ...input, max_work_items: limit };
      const evidence = await invoke("discover-snes-code", request);
      workflows++;
      assert.equal(evidence.subject.digest.sha256, digest);
      assert.equal(
        evidence.normalized_result.cartridge.artifact.sha256,
        digest,
      );
      assert.deepEqual(evidence.parameters.roots, input.roots);
      assert.equal(evidence.parameters.path, path);
      assert.equal(evidence.parameters.max_work_items, limit);
      const g = evidence.normalized_result.discovery;
      assert.equal(g.status, "derived");
      assert.deepEqual(await readFile(path), bytes);
      return g;
    };
    const g = await run();
    const info = {
      name,
      kind,
      options,
      h,
      directLoad,
      directRestore,
      resume,
      tcs,
      rtl,
      continuation,
    };
    assertProgram(g, info);
    if (name === "nmi") cutoffs.push({ run, g, info });
  }
  for (const { run, g, info } of cutoffs)
    for (const address of [info.h.load, info.h.restore, info.h.rti]) {
      const boundary = decoded(g, address),
        limit = boundary.index + 1;
      const bounded = await run(limit);
      assert.equal(bounded.termination, "work-limit");
      assert.equal(bounded.coverage.examined_states, limit);
      assert.equal(bounded.coverage.pending_states, 1);
      const pending = bounded.states.at(-1);
      assert.equal(pending.status, "pending");
      assert.equal(
        pending.address,
        address === info.h.rti
          ? info.resume
          : boundary.instruction.next_address,
      );
      assert.equal(pending.facts.frame_index, address === info.h.rti ? 0 : 1);
      assert.equal(pending.facts.sp_value, null);
      if (address === info.h.load) {
        assert.equal(pending.facts.stack_pointer_copies.a, null);
        assert.equal(pending.facts.stack_pointer_copies.a_high.offset, 5);
      } else {
        assert.equal(pending.facts.stack_pointer_copies.a.width, 16);
        assert.equal(
          pending.facts.stack_pointer_copies.a.offset,
          address === info.h.rti ? 0 : 4,
        );
      }
    }
  await verifyRootOwnership(invoke, workspace);
  workflows++;
  const saved = await verifySavedHigh(invoke, workspace);
  return {
    ok: true,
    workflows: workflows + saved.workflows,
    programs: 17 + saved.programs,
    cutoff_workflows: 3 + saved.cutoff_workflows,
    original_unchanged: true,
    scope:
      "Conditional static accumulator high/low SP-copy witnesses, native interrupts and RAM return ownership; no hardware timing or observed execution.",
  };
}
