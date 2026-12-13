import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (at, value) => [
  0xa9,
  value,
  0x8f,
  at & 255,
  (at >>> 8) & 255,
  at >>> 16,
];
const copy = (at, bytes) => bytes.flatMap((value, i) => store(at + i, value));
const assembler = (base) => {
  const bytes = [],
    holes = [];
  return {
    bytes,
    emit(...values) {
      const at = base + bytes.length;
      bytes.push(...values);
      return at;
    },
    branch(opcode) {
      const at = base + bytes.length;
      bytes.push(opcode, 0);
      holes.push(bytes.length - 1);
      return at;
    },
    finish() {
      const stop = base + bytes.length;
      bytes.push(0xdb);
      for (const offset of holes)
        bytes[offset] = (stop - (base + offset + 1)) & 255;
    },
  };
};
const decoded = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);

function program(options) {
  const body = assembler(0x7e0900),
    handler = assembler(0x7e0b00);
  const parentSp = options.early
    ? 0x12c0
    : options.partial
      ? 0xffe
      : options.noLow
        ? 0x10ff
        : options.inconsistent
          ? 0xf00
          : 0x1300;
  body.emit(0xc2, 0x20, 0x3b);
  if (!options.noLow) body.emit(0xaa);
  if (options.partial) body.emit(0x18, 0x69, 0, 0x70);
  if (options.constant) body.emit(0xa9, 0, 0x13);
  if (options.clobber) body.emit(0xad, 0x40, 0x21);
  body.emit(0xe2, 0x20, 0xad, 0x40, 0x21, 0xc2, 0x20);
  const qualify = (code) => {
    if (!options.noLow) {
      code.emit(0xe0, parentSp & 255);
      code.branch(0xd0);
    }
    if (options.bitMask) {
      let branch;
      for (let bit = 0x100; bit <= 0x800; bit *= 2) {
        code.emit(0x89, bit & 255, bit >>> 8);
        branch = code.branch(parentSp & bit ? 0xf0 : 0xd0);
      }
      return branch;
    }
    code.emit(
      0xc9,
      options.partial ? 0 : 0xab,
      options.partial ? 0 : parentSp >>> 8,
    );
    return code.branch(options.partial ? 0x30 : 0xd0);
  };
  let compare;
  if (options.early) compare = qualify(body);
  const kind = options.kind ?? "nmi",
    software = kind === "cop" || kind === "brk";
  const checkpoint = body.emit(
    ...(software ? [kind === "cop" ? 2 : 0, 0xdb] : [0xea]),
  );
  const resume = software ? checkpoint + 2 : checkpoint;
  const outerReturn = body.emit(0x6b);
  body.finish();
  if (options.restored) handler.emit(0x48, 0xad, 0x40, 0x21, 0x68);
  if (!options.early) compare = qualify(handler);
  const work = handler.emit(0xe2, 0x20);
  const read = handler.emit(0xad, (parentSp + 1) & 255, (parentSp + 1) >>> 8);
  let alias;
  if (options.alias)
    alias = handler.emit(0x8d, (parentSp + 1) & 255, (parentSp + 1) >>> 8);
  const write = handler.emit(0x8f, 0, 0x12, 0x7e);
  const call = handler.emit(0x22, 0, 0x12, 0x7e),
    rti = handler.emit(0x40);
  handler.finish();
  const prefix = [
    ...copy(0x7e0900, body.bytes),
    ...copy(0x7e0b00, handler.bytes),
    0xc2,
    0x20,
    0xad,
    0x40,
    0x21,
    0x29,
    options.noLow ? 1 : 255,
    options.noLow ? 0 : 15,
    0x09,
    options.noLow ? 2 : 0,
    options.noLow ? 0x11 : 0x10,
    0x1b,
    0xe2,
    0x30,
  ];
  while ((prefix.length & 255) !== 0x68) prefix.push(0xea);
  const continuation = 0x808000 + prefix.length + 4;
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0, 9, 0x7e, 0xdb], 512);
  bytes.set([0x5c, 0, 0x0b, 0x7e], 512 + 0x3000);
  for (const vector of [0x7fea, 0x7fee, 0x7fe4, 0x7fe6])
    bytes.set([0, 0xb0], 512 + vector);
  return {
    bytes,
    parentSp,
    continuation,
    checkpoint,
    resume,
    outerReturn,
    compare,
    work,
    read,
    write,
    call,
    rti,
    alias,
    software,
    kind,
  };
}

function assertGraph(g, p, options) {
  assert.equal(g.termination, "queue-exhausted");
  assert.ok(
    g.stack_bytes.slice(0, 3).every((b) => b.physical_address === null),
  );
  const unavailable =
    options.constant || options.clobber || options.inconsistent;
  const state = decoded(g, p.read),
    child = decoded(g, 0x7e1200);
  if (unavailable) {
    assert.equal(child, undefined);
    assert.equal(decoded(g, p.continuation), undefined);
    if (options.inconsistent) {
      assert.equal(state, undefined);
      const edge = g.edges.find(
        (e) =>
          e.from_state === decoded(g, p.compare).index &&
          e.kind === "branch-not-taken",
      );
      assert.equal(edge.admission, "excluded");
    } else {
      assert.equal(state.facts.sp_value, null);
      assert.equal(state.facts.stack_pointer_copies?.a_high, undefined);
      assert.equal(state.data_reads[0].source, "ram");
      assert.equal(state.data_reads[0].value, null);
    }
    return;
  }
  assert.equal(state.facts.sp_value, p.parentSp - 4);
  assert.equal(
    state.facts.a_high,
    ((p.parentSp + (options.partial ? 0x7000 : 0)) & 65535) >>> 8,
  );
  assert.equal(
    state.facts.a_low,
    options.partial || options.bitMask ? null : 0xab,
  );
  assert.equal(state.facts.stack_pointer_copies.a, null);
  if (options.noLow) assert.equal(state.facts.stack_pointer_copies.x, null);
  const source = state.data_reads[0];
  assert.deepEqual(source, {
    source: "stack",
    access: "ram",
    cpu_address: p.parentSp + 1,
    ram_offset: p.parentSp + 1,
    value: 0x6b,
    stack_index: 2,
  });
  assert.equal(child.instruction.mnemonic, "RTL");
  const instructionByte = child.instruction.source_bytes[0];
  assert.equal(instructionByte.source, "ram");
  const writer = g.ram_writes[instructionByte.write_index];
  assert.equal(writer.state_index, decoded(g, p.write).index);
  assert.equal(writer.ram_offset, 0x1200);
  assert.equal(writer.value, 0x6b);
  assert.deepEqual(writer.source, {
    kind: "register",
    register: "a",
    part: "low",
  });
  assert.equal(g.call_frames[0].model, "opaque-native");
  assert.equal(g.call_frames[1].parent_frame, 0);
  assert.equal(g.call_frames[1].kind, "rti");
  assert.equal(
    g.call_frames[1].model,
    options.early ? "physical-wram" : "opaque-native",
  );
  if (!options.early)
    assert.ok(
      g.call_frames[1].stack_indices.every(
        (i) => g.stack_bytes[i].physical_address === null,
      ),
    );
  assert.equal(g.call_frames[2].parent_frame, 1);
  assert.equal(g.call_frames[2].model, "physical-wram");
  for (const [address, frame, target] of [
    [0x7e1200, 2, p.rti],
    [p.rti, 1, p.resume],
    [p.outerReturn, 0, p.continuation],
  ]) {
    const edge = g.edges.find(
      (e) => e.kind === "return" && e.from_state === decoded(g, address).index,
    );
    if (options.alias && frame === 0) {
      assert.equal(edge.frame_index, null);
      assert.equal(edge.admission, "unresolved");
    } else {
      assert.equal(edge.frame_index, frame);
      assert.equal(edge.target_address, target);
      assert.equal(edge.admission, "followed");
    }
  }
  if (!options.early)
    assert.ok(
      decoded(g, p.rti).data_reads.every((byte) => byte.source === "stack"),
    );
  if (!options.alias)
    assert.equal(decoded(g, p.continuation).instruction.mnemonic, "STP");
}

/** Independent literals for hidden-high SP qualification, late stack reads and copied RAM returns. */
export async function verifyPackageSnesHighStack(invoke, workspace) {
  let workflows = 0;
  const cuts = [];
  for (const [name, options] of [
    ["early-nmi", { early: true }],
    ["late-nmi", {}],
    ["late-irq", { kind: "irq" }],
    ["late-cop", { kind: "cop" }],
    ["late-brk", { kind: "brk" }],
    ["restored-high", { restored: true }],
    ["partial-sign", { partial: true }],
    ["high-only", { noLow: true }],
    ["constant", { constant: true }],
    ["clobber", { clobber: true }],
    ["inconsistent", { inconsistent: true }],
    ["alias", { alias: true }],
    ["bit-early-nmi", { bitMask: true, early: true }],
    ["bit-late-nmi", { bitMask: true }],
    ["bit-late-irq", { bitMask: true, kind: "irq" }],
    ["bit-constant", { bitMask: true, constant: true }],
  ]) {
    const p = program(options),
      path = join(workspace, `literal-high-stack-${name}.smc`);
    await writeFile(path, p.bytes);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: p.software
          ? []
          : [{ before_address: p.checkpoint, kind: p.kind }],
      },
    ];
    const digest = createHash("sha256").update(p.bytes).digest("hex");
    const run = async (max_work_items = 512) => {
      const input = { path, roots, max_work_items },
        evidence = await invoke("discover-snes-code", input);
      workflows++;
      assert.equal(evidence.subject.digest.sha256, digest);
      assert.equal(
        evidence.normalized_result.cartridge.artifact.sha256,
        digest,
      );
      assert.equal(evidence.parameters.path, path);
      assert.deepEqual(evidence.parameters.roots, roots);
      assert.equal(evidence.parameters.max_work_items, max_work_items);
      assert.deepEqual(await readFile(path), p.bytes);
      const g = evidence.normalized_result.discovery;
      assert.equal(g.status, "derived");
      return g;
    };
    const g = await run();
    assertGraph(g, p, options);
    if (name === "late-nmi" || name === "bit-late-nmi")
      cuts.push({ run, g, p });
  }
  for (const { run, g, p } of cuts)
    for (const address of [p.work, p.read, p.write, p.call]) {
      const boundary = decoded(g, address),
        limit = boundary.index + 1,
        bounded = await run(limit);
      assert.equal(bounded.termination, "work-limit");
      assert.equal(bounded.coverage.examined_states, limit);
      const pending = bounded.states.find(
        (s) =>
          s.status === "pending" &&
          s.address ===
            (address === p.call ? 0x7e1200 : boundary.instruction.next_address),
      );
      assert.ok(pending);
      assert.equal(
        pending.facts.sp_value,
        p.parentSp - (address === p.call ? 7 : 4),
      );
      assert.equal(pending.facts.frame_index, address === p.call ? 2 : 1);
      assert.ok(
        bounded.stack_bytes
          .slice(0, 7)
          .every((b) => b.physical_address === null),
      );
      assert.equal(bounded.call_frames.length, address === p.call ? 3 : 2);
      assert.equal(decoded(bounded, 0x7e1200), undefined);
      assert.equal(
        bounded.edges.some((e) => e.kind === "return"),
        false,
      );
      assert.equal(
        bounded.ram_writes.some(
          (w) => w.ram_offset === 0x1200 && w.value === 0x6b,
        ),
        address === p.write || address === p.call,
      );
    }
  return {
    ok: true,
    workflows,
    programs: 16,
    cutoff_workflows: 8,
    original_unchanged: true,
    scope:
      "Conditional static high-only SP qualification and stack-derived RAM code/RTI relationships; no measured execution or device timing.",
  };
}
