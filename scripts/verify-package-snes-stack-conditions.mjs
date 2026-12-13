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
const call = (at) => [0x22, at & 255, (at >>> 8) & 255, at >>> 16];
const jump = (at) => [0x5c, at & 255, (at >>> 8) & 255, at >>> 16];
const bind = [0x3b, 0xc9, 0, 0xf0, 1, 0xdb];
const partial = (e, mask, base) =>
  e
    ? [0xaf, 0x40, 0x21, 0, 0x29, mask, 0x09, base & 255, 0x1b]
    : [
        0xc2,
        0x20,
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        mask & 255,
        mask >>> 8,
        0x09,
        base & 255,
        base >>> 8,
        0x1b,
        0xe2,
        0x30,
      ];
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const returned = (g, address, target, frame) => {
  const state = at(g, address);
  assert.ok(state, `Missing instruction ${address.toString(16)}`);
  const edge = g.edges.find(
    (e) => e.from_state === state.index && e.kind === "return",
  );
  assert.ok(edge, `Missing return ${address.toString(16)}`);
  assert.equal(edge.admission, "followed");
  assert.equal(edge.target_address, target);
  assert.equal(edge.frame_index, frame);
  assert.ok(at(g, target));
  return state;
};

/** Literal cartridge bytes and branch/stack/interrupt expectations, independent of production planners. */
export async function verifyPackageSnesStackConditions(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, body, options = {}) => {
    const e = options.e ?? false;
    const prefix = [
      ...copy(0x7f0900, body),
      ...copy(0x7f0a00, options.child ?? [0x6b]),
      ...(options.code ?? []).flatMap(([address, bytes]) =>
        copy(address, bytes),
      ),
      ...partial(e, options.mask ?? 15, options.base ?? 0x103),
      ...(options.unknown ? [0xcf, 0x40, 0x21, 0, 0xfb] : []),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of [
      [0x808000, [...prefix, ...call(0x7f0900), 0xdb]],
      ...(options.pieces ?? []),
    ])
      original.set(
        bytes,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-stack-conditions-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_decimal_mode: false,
        initial_interrupt_disable: false,
        interrupt_events: [],
        hdma_events: [],
        ...options.root,
      },
    ];
    const input = { path, roots, max_work_items: 384 };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 384);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const g = evidence.normalized_result.discovery;
    assert.equal(g.status, "derived");
    assert.equal(g.termination, "queue-exhausted", name);
    for (const byte of g.stack_bytes)
      if (g.states[byte.origin_state].facts.sp_value === null)
        assert.equal(
          byte.physical_address,
          null,
          `${name}: historical coordinates`,
        );
    return { name, g, input, continuation };
  };
  for (const e of [false, true]) {
    const result = await run(e ? "a-emulation" : "a-native", [...bind, 0x6b], {
      e,
    });
    const state = returned(result.g, 0x7f0906, result.continuation, 0);
    assert.equal(state.facts.sp_value, 0x100);
    assert.deepEqual(
      state.data_reads.map((b) => b.cpu_address),
      [0x101, 0x102, 0x103],
    );
    assert.ok(state.data_reads.every((b) => b.source === "stack"));
    assert.ok(result.g.stack_bytes.every((b) => b.physical_address === null));
    assert.ok(result.g.ram_writes.every((w) => w.source.kind !== "stack"));
    cutoffs.push({ ...result, boundary: state, child: result.continuation });
  }
  const unknown = await run("unknown-e", [...bind, 0x6b], { unknown: true });
  assert.equal(
    returned(unknown.g, 0x7f0906, unknown.continuation, 0).facts.sp_value,
    0x100,
  );
  for (const [name, prefix, compare, base, expected] of [
    ["x-byte", [0xba], [0xe0, 0], 0x103, 0x100],
    ["y-byte", [0xba, 0x9b], [0xc0, 0], 0x103, 0x100],
    ["a-word", [0xc2, 0x20, 0x3b], [0xc9, 0, 0], 3, 0],
    ["x-word", [0xc2, 0x10, 0xba], [0xe0, 0, 0], 3, 0],
    ["y-word", [0xc2, 0x10, 0xba, 0x9b], [0xc0, 0, 0], 3, 0],
    ["d-word", [0x3b, 0x5b], [], 3, 0],
    ["offset-dec", [0xba, 0xca], [0xe0, 255], 0x103, 0x100],
    ["offset-inc-word", [0xc2, 0x20, 0x3b, 0x1a], [0xc9, 1, 1], 0x103, 0x100],
  ]) {
    const body = [...prefix, ...compare, 0xf0, 1, 0xdb, 0x6b];
    const result = await run(name, body, { base });
    assert.equal(
      returned(result.g, 0x7f0900 + body.length - 1, result.continuation, 0)
        .facts.sp_value,
      expected,
    );
  }
  const moved = await run(
    "offset-push",
    [0xba, 0x08, 0xe0, 0, 0xf0, 1, 0xdb, 0x28, 0x6b],
  );
  assert.equal(at(moved.g, 0x7f0907).facts.sp_value, 255);
  assert.equal(at(moved.g, 0x7f0907).data_reads[0].source, "stack");
  returned(moved.g, 0x7f0908, moved.continuation, 0);
  assert.ok(moved.g.stack_bytes.every((b) => b.physical_address === null));
  const translated = await run("translated-domain", [...bind, 0x6b], {
    base: 0x100,
  });
  assert.equal(
    returned(translated.g, 0x7f0906, translated.continuation, 0).facts.sp_value,
    0x100,
  );
  const domainTsc = at(translated.g, 0x7f0900);
  assert.notEqual(domainTsc.facts.sp_domain, null);
  cutoffs.push({
    ...translated,
    boundary: at(translated.g, 0x7f0903),
    child: 0x7f0906,
  });

  for (const [name, branch, expected, mask] of [
    ["positive", 0x10, 0x100, 0x80],
    ["negative", 0x30, 0x180, 0x80],
    ["nonzero", 0xd0, 0x104, 4],
  ]) {
    const body = [
      0xba,
      ...(name === "nonzero" ? [0xe0, 0] : []),
      branch,
      1,
      0xdb,
      0x6b,
    ];
    const result = await run(name, body, { mask });
    assert.equal(
      returned(result.g, 0x7f0900 + body.length - 1, result.continuation, 0)
        .facts.sp_value,
      expected,
    );
  }
  const siblings = await run(
    "siblings",
    [0xba, 0xe0, 0, 0xd0, 1, 0xdb, 0xea, 0x6b],
    { mask: 4 },
  );
  assert.equal(at(siblings.g, 0x7f0905).facts.sp_value, 0x100);
  assert.equal(at(siblings.g, 0x7f0906).facts.sp_value, 0x104);
  returned(siblings.g, 0x7f0907, siblings.continuation, 0);

  for (const [name, body] of [
    ["unrelated-value", [0xa9, 0, 0xf0, 1, 0xdb, 0x6b]],
    ["overwritten-copy", [0xba, 0xa2, 0, 0xf0, 1, 0xdb, 0x6b]],
  ]) {
    const result = await run(name, body);
    const state = returned(
      result.g,
      0x7f0900 + body.length - 1,
      result.continuation,
      0,
    );
    assert.equal(state.facts.sp_value, null);
    assert.equal(
      state.facts.stack_pointer_copies?.[
        name === "unrelated-value" ? "a" : "x"
      ] ?? null,
      null,
    );
  }
  const retired = await run(
    "retired-frame",
    [0xba, 0xa9, 0, 0x8f, 1, 1, 0x7e, 0xe0, 0, 0xf0, 1, 0xdb, 0x6b],
  );
  assert.equal(at(retired.g, 0x7f090c).facts.sp_value, 0x100);
  assert.equal(at(retired.g, 0x7f090c).facts.frame_index, null);
  assert.equal(at(retired.g, retired.continuation), undefined);
  const later = await run("later-push", [...bind, 0x08, 0x28, 0x6b]);
  const status = later.g.stack_bytes.find((b) => b.role === "status");
  assert.equal(status.physical_address, 0x100);
  assert.ok(
    later.g.ram_writes.some(
      (w) =>
        w.source.kind === "stack" &&
        w.source.stack_index === status.index &&
        w.cpu_address === 0x100,
    ),
  );
  assert.ok(
    later.g.stack_bytes.slice(0, 3).every((b) => b.physical_address === null),
  );
  returned(later.g, 0x7f0908, later.continuation, 0);

  const pointerBody = [
    0xf4,
    0,
    0x0a,
    ...bind,
    0xaf,
    1,
    1,
    0x7e,
    0x85,
    0x10,
    0xaf,
    2,
    1,
    0x7e,
    0x85,
    0x11,
    0xa9,
    0x7f,
    0x85,
    0x12,
    0x68,
    0x68,
    0xdc,
    0x10,
    0,
  ];
  const pointer = await run("ram-pointer", pointerBody, { base: 0x105 });
  for (const [address, value] of [
    [0x7f0909, 0],
    [0x7f090f, 0x0a],
  ]) {
    const state = at(pointer.g, address);
    assert.equal(state.facts.sp_value, 0x100);
    assert.equal(state.data_reads[0].source, "stack");
    assert.equal(state.data_reads[0].value, value);
  }
  assert.equal(pointer.g.indirect_pointers[0].target_address, 0x7f0a00);
  returned(pointer.g, 0x7f0a00, pointer.continuation, 0);
  cutoffs.push({
    ...pointer,
    boundary: at(pointer.g, 0x7f091b),
    child: 0x7f0a00,
  });

  for (const e of [false, true])
    for (const kind of ["nmi", "irq"]) {
      const handler = [
        ...bind,
        ...(e ? [0x20, 0, 0x0a] : call(0x7f0a00)),
        0x40,
      ];
      const rtiAddress = e ? 0x7f0709 : 0x7f070a;
      const result = await run(
        `${e ? "emulation" : "native"}-${kind}`,
        [0xea, 0x6b],
        {
          e,
          base: e ? 0x106 : 0x107,
          child: e ? [0x60] : [0x6b],
          code: [[0x7f0700, handler]],
          pieces: [
            [0xa000, jump(0x7f0700)],
            [
              e
                ? kind === "nmi"
                  ? 0xfffa
                  : 0xfffe
                : kind === "nmi"
                  ? 0xffea
                  : 0xffee,
              [0, 0xa0],
            ],
          ],
          root: {
            initial_decimal_mode: true,
            interrupt_events: [{ before_address: 0x7f0900, kind }],
          },
        },
      );
      assert.equal(at(result.g, 0x7f0706).facts.sp_value, 0x100);
      returned(result.g, 0x7f0a00, rtiAddress, 2);
      const rti = returned(result.g, rtiAddress, 0x7f0900, 1);
      assert.deepEqual(
        rti.data_reads.map((b) => b.cpu_address),
        e ? [0x101, 0x102, 0x103] : [0x101, 0x102, 0x103, 0x104],
      );
      assert.ok(rti.data_reads.every((b) => b.source === "stack"));
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.equal(rti.facts_after.frame_index, 0);
      assert.deepEqual(
        result.g.call_frames.map((f) => f.model),
        [
          e ? "opaque-emulation" : "opaque-native",
          e ? "opaque-emulation" : "opaque-native",
          "physical-wram",
        ],
      );
      returned(result.g, 0x7f0901, result.continuation, 0);
      if (kind === "nmi")
        cutoffs.push({ ...result, boundary: rti, child: 0x7f0900 });
    }
  const aPointer = (high) => [
    0x85,
    0x10,
    ...(high === null ? [0xeb] : [0xa9, high]),
    0x85,
    0x11,
    0xa9,
    0x7f,
    0x85,
    0x12,
  ];
  const feedbackBind = [0xba, 0xe0, 0, 0xf0, 1, 0xdb];
  for (const [name, e, unknown, base, target, high] of [
    ["feedback-a-native", false, false, 0xa03, 0x7f0a03, null],
    ["feedback-a-emulation", true, false, 0x103, 0x7f0103, 1],
    ["feedback-common-e", false, true, 0x103, 0x7f0103, 1],
  ]) {
    const body = [...feedbackBind, ...aPointer(high), 0xdc, 0x10, 0];
    const result = await run(name, body, {
      e,
      unknown,
      base,
      child: [],
      code: [[target, [0x6b]]],
    });
    assert.equal(at(result.g, 0x7f0906).facts.a_low, 3);
    assert.equal(at(result.g, 0x7f0906).facts.sp_value, base & 0xff00);
    assert.equal(result.g.indirect_pointers[0].target_address, target);
    returned(result.g, target, result.continuation, 0);
    if (name === "feedback-a-native")
      cutoffs.push({
        ...result,
        boundary: at(result.g, 0x7f090f),
        child: target,
      });
  }
  for (const y of [false, true]) {
    const prefix = [
      0xc2,
      0x10,
      0xba,
      ...(y ? [0x9b] : []),
      0x3b,
      0xc9,
      0,
      0xf0,
      1,
      0xdb,
    ];
    const result = await run(
      y ? "feedback-y-word" : "feedback-x-word",
      [...prefix, y ? 0x84 : 0x86, 0x10, 0xa9, 0x7f, 0x85, 0x12, 0xdc, 0x10, 0],
      { base: 0xa03 },
    );
    assert.equal(
      at(result.g, 0x7f0900 + prefix.length).facts[y ? "y_value" : "x_value"],
      0xa00,
    );
    assert.equal(result.g.indirect_pointers[0].target_address, 0x7f0a00);
    returned(result.g, 0x7f0a00, result.continuation, 0);
  }
  const d = await run(
    "feedback-d-word",
    [
      0x3b,
      0x5b,
      ...feedbackBind,
      0xc2,
      0x20,
      0x7b,
      0x8f,
      0x10,
      0,
      0x7e,
      0xe2,
      0x20,
      0xa9,
      0x7f,
      0x8f,
      0x12,
      0,
      0x7e,
      0xdc,
      0x10,
      0,
    ],
    { base: 0xa03 },
  );
  assert.equal(at(d.g, 0x7f0908).facts.d_value, 0xa00);
  assert.equal(d.g.indirect_pointers[0].target_address, 0x7f0a00);
  returned(d.g, 0x7f0a00, d.continuation, 0);
  const pushed = await run(
    "feedback-push",
    [
      0xba,
      0x08,
      0xe0,
      0,
      0xf0,
      1,
      0xdb,
      ...aPointer(null),
      0x28,
      0xdc,
      0x10,
      0,
    ],
    { base: 0xa03, child: [], code: [[0x7f0a03, [0x6b]]] },
  );
  assert.equal(at(pushed.g, 0x7f0907).facts.sp_value, 0x9ff);
  assert.equal(at(pushed.g, 0x7f0907).facts.a_low, 3);
  assert.equal(pushed.g.indirect_pointers[0].target_address, 0x7f0a03);
  returned(pushed.g, 0x7f0a03, pushed.continuation, 0);
  const incremented = await run(
    "feedback-inc",
    [0x1a, ...feedbackBind, ...aPointer(null), 0xdc, 0x10, 0],
    { base: 0xa03, child: [], code: [[0x7f0a04, [0x6b]]] },
  );
  assert.equal(at(incremented.g, 0x7f0907).facts.a_low, 4);
  assert.equal(incremented.g.indirect_pointers[0].target_address, 0x7f0a04);
  returned(incremented.g, 0x7f0a04, incremented.continuation, 0);
  const independent = await run(
    "feedback-independent",
    [0xaf, 0x40, 0x21, 0, ...feedbackBind, ...aPointer(0x0a), 0xdc, 0x10, 0],
    { base: 0xa03 },
  );
  assert.equal(at(independent.g, 0x7f090a).facts.sp_value, 0xa00);
  assert.equal(at(independent.g, 0x7f090a).facts.a_low, null);
  assert.equal(
    at(independent.g, 0x7f090a).facts.stack_pointer_copies?.a ?? null,
    null,
  );
  assert.equal(independent.g.indirect_pointers[0].target_address, null);
  const partialValue = await run(
    "feedback-partial",
    [
      0xba, 0x30, 1, 0xdb, 0x8f, 0x20, 0, 0x7e, 0xa9, 0x55, 0xaf, 0x20, 0, 0x7e,
      0xdb,
    ],
    { base: 0x103, mask: 0x88 },
  );
  const partialStore = at(partialValue.g, 0x7f0904);
  assert.equal(partialStore.facts.sp_value, null);
  assert.equal(partialStore.facts.a_low, null);
  assert.deepEqual(
    [
      partialStore.facts.register_byte_facts.a_low.known_mask,
      partialStore.facts.register_byte_facts.a_low.value,
    ],
    [0xf7, 0x83],
  );
  const write = partialValue.g.ram_writes.find(
    (w) => w.state_index === partialStore.index,
  );
  assert.equal(write.value, null);
  assert.deepEqual(
    [write.byte_facts.known_mask, write.byte_facts.value],
    [0xf7, 0x83],
  );
  assert.deepEqual(
    [
      at(partialValue.g, 0x7f090e).facts.register_byte_facts.a_low.known_mask,
      at(partialValue.g, 0x7f090e).facts.register_byte_facts.a_low.value,
    ],
    [0xf7, 0x83],
  );
  cutoffs.push({ ...partialValue, boundary: partialStore, child: 0x7f0908 });
  const siblingValues = await run(
    "feedback-siblings",
    [0xba, 0xe0, 0, 0xd0, 5, 0x85, 0x20, 0x80, 3, 0xdb, 0x85, 0x20, 0xdb],
    { base: 0x103, mask: 4 },
  );
  assert.equal(at(siblingValues.g, 0x7f0905).facts.a_low, 3);
  assert.equal(at(siblingValues.g, 0x7f090a).facts.a_low, 7);
  assert.deepEqual(
    siblingValues.g.ram_writes
      .filter((w) => w.ram_offset === 0x20)
      .map((w) => w.value)
      .sort((a, b) => a - b),
    [3, 7],
  );
  for (const e of [false, true])
    for (const kind of ["nmi", "irq"]) {
      const target = e ? 0x7f0116 : 0x7f0a17;
      const handler = [
        0xba,
        0xe0,
        0x10,
        0xf0,
        1,
        0xdb,
        ...aPointer(e ? 1 : null),
        ...call(0x7f0800),
        0x40,
      ];
      const rtiAddress = 0x7f0700 + handler.length - 1;
      const result = await run(
        `feedback-${e ? "emulation" : "native"}-${kind}`,
        [0xea, 0x6b],
        {
          e,
          base: e ? 0x116 : 0xa17,
          child: [],
          code: [
            [0x7f0700, handler],
            [0x7f0800, [0xdc, 0x10, 0]],
            [target, [0x6b]],
          ],
          pieces: [
            [0xa000, jump(0x7f0700)],
            [
              e
                ? kind === "nmi"
                  ? 0xfffa
                  : 0xfffe
                : kind === "nmi"
                  ? 0xffea
                  : 0xffee,
              [0, 0xa0],
            ],
          ],
          root: {
            initial_decimal_mode: true,
            interrupt_events: [{ before_address: 0x7f0900, kind }],
          },
        },
      );
      assert.equal(at(result.g, 0x7f0706).facts.a_low, e ? 0x16 : 0x17);
      assert.equal(result.g.indirect_pointers[0].target_address, target);
      returned(result.g, target, rtiAddress, 2);
      const rti = returned(result.g, rtiAddress, 0x7f0900, 1);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.instruction.context_after.c, false);
      returned(result.g, 0x7f0901, result.continuation, 0);
      if ((!e && kind === "nmi") || (e && kind === "irq"))
        cutoffs.push({ ...result, boundary: rti, child: 0x7f0900 });
    }

  const pageWrap = await run("feedback-emulation-page-wrap", [0xea, 0x6b], {
    e: true,
    base: 0x106,
    child: [],
    code: [
      [0x7f0700, [...feedbackBind, ...aPointer(1), ...call(0x7f0800), 0x40]],
      [0x7f0800, [0xdc, 0x10, 0]],
      [0x7f0106, [0x6b]],
    ],
    pieces: [
      [0xa000, jump(0x7f0700)],
      [0xfffa, [0, 0xa0]],
    ],
    root: { interrupt_events: [{ before_address: 0x7f0900, kind: "nmi" }] },
  });
  assert.equal(pageWrap.g.indirect_pointers[0].target_address, 0x7f0106);
  const wrappedChild = at(pageWrap.g, 0x7f0106);
  assert.ok(wrappedChild);
  const wrappedReturn = pageWrap.g.edges.find(
    (edge) => edge.from_state === wrappedChild.index && edge.kind === "return",
  );
  assert.equal(wrappedReturn.admission, "unresolved");
  assert.equal(wrappedReturn.frame_index, null);
  assert.equal(wrappedReturn.target_address, null);
  assert.equal(at(pageWrap.g, pageWrap.continuation), undefined);
  cutoffs.push({
    ...pageWrap,
    boundary: at(pageWrap.g, 0x7f0800),
    child: 0x7f0106,
  });

  for (const { g, input, boundary, child } of cutoffs) {
    const limit = boundary.index + 1;
    const evidence = await invoke("discover-snes-code", {
      ...input,
      max_work_items: limit,
    });
    workflows++;
    assert.equal(evidence.parameters.max_work_items, limit);
    const partial = evidence.normalized_result.discovery;
    assert.equal(partial.status, "derived");
    assert.equal(partial.termination, "work-limit");
    assert.equal(partial.coverage.examined_states, limit);
    assert.deepEqual(partial.states[boundary.index], g.states[boundary.index]);
    assert.equal(at(partial, child), undefined);
    assert.ok(
      partial.edges.some(
        (e) =>
          e.from_state === boundary.index &&
          e.target_address === child &&
          e.admission === "followed" &&
          partial.states[e.to_state].status === "pending",
      ),
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
