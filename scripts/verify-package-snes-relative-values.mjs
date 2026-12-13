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
const partial = (e, base = 0x1e3, mask = 15) =>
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
        mask,
        0,
        0x09,
        base & 255,
        base >>> 8,
        0x1b,
        0xe2,
        0x30,
      ];
const decoded = (g, at) =>
  g.states.find((s) => s.status === "decoded" && s.address === at);
const relative = (g, at, offsets, values, pointer = false) => {
  const state = decoded(g, at);
  assert.equal(state.facts.sp_value, null);
  const bytes = pointer ? state.data_pointer.source_bytes : state.data_reads;
  assert.deepEqual(
    bytes.map((b) => [
      b.source,
      b.cpu_address,
      b.ram_offset,
      b.displacement,
      b.value,
    ]),
    offsets.map((offset, i) => [
      "stack-relative",
      null,
      null,
      offset,
      values[i],
    ]),
  );
  return state;
};
const followed = (g, at, target, frame) => {
  const state = decoded(g, at);
  const edge = g.edges.find(
    (e) => e.from_state === state.index && e.kind === "return",
  );
  assert.equal(edge.admission, "followed");
  assert.equal(edge.target_address, target);
  assert.equal(edge.frame_index, frame);
  assert.ok(decoded(g, target));
  return state;
};

/** Literal word-relative stack addressing and RAM destinations; no production decoder or planner imports. */
export async function verifyPackageSnesRelativeValues(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, body, options = {}) => {
    const e = options.e ?? false;
    const target = options.rom ? 0x809000 : 0x7f0900;
    const prefix = [
      ...(options.rom ? [] : copy(target, body)),
      ...copy(0x7f0a00, options.child ?? [0x6b]),
      ...(options.code ?? []).flatMap(([at, bytes]) => copy(at, bytes)),
      ...(options.setup ?? []),
      ...partial(e, options.base, options.mask),
      ...(options.unknown ? [0xcf, 0x40, 0x21, 0, 0xfb] : []),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of [
      [
        0x808000,
        [
          ...prefix,
          options.jump ? 0x5c : 0x22,
          target & 255,
          (target >>> 8) & 255,
          target >>> 16,
          0xdb,
        ],
      ],
      ...(options.rom ? [[target, body]] : []),
      ...(options.pieces ?? []),
    ])
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-relative-values-${name}.smc`);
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
    const sha256 = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, sha256);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, sha256);
    assert.deepEqual(await readFile(path), original);
    const g = evidence.normalized_result.discovery;
    assert.equal(g.status, "derived");
    assert.equal(g.termination, "queue-exhausted", name);
    return { name, g, input, continuation };
  };
  const body = [
    0xf4,
    0,
    0x0a,
    0xa3,
    1,
    0x85,
    0x10,
    0xa3,
    2,
    0x85,
    0x11,
    ...store(0x12, 0x7f),
    0x68,
    0x68,
    0xdc,
    0x10,
    0,
  ];
  const result = await run("pointer", body);
  const { g, continuation } = result;
  for (const [at, displacement, value] of [
    [0x7f0903, 1, 0],
    [0x7f0907, 2, 0x0a],
  ]) {
    const state = decoded(g, at);
    assert.equal(state.facts.sp_value, null);
    assert.equal(state.facts_after.a_low, value);
    assert.deepEqual(state.data_reads, [
      {
        source: "stack-relative",
        cpu_address: null,
        ram_offset: null,
        stack_index: displacement === 1 ? 4 : 3,
        displacement,
        value,
      },
    ]);
  }
  const pointer = g.indirect_pointers[0];
  assert.equal(pointer.target_address, 0x7f0a00);
  assert.ok(decoded(g, 0x7f0a00));
  const returned = g.edges.find((edge) => edge.kind === "return");
  assert.equal(returned.frame_index, 0);
  assert.equal(returned.target_address, continuation);
  assert.equal(returned.admission, "followed");
  assert.ok(decoded(g, continuation));
  assert.ok(g.stack_bytes.every((byte) => byte.physical_address === null));
  cutoffs.push({ ...result, boundary: decoded(g, 0x7f0903), child: 0x7f0905 });
  for (const [name, options] of [
    ["emulation-pointer", { e: true }],
    ["common-pointer", { unknown: true }],
  ]) {
    const result = await run(name, body, options);
    relative(result.g, 0x7f0903, [1], [0]);
    relative(result.g, 0x7f0907, [2], [0x0a]);
    followed(result.g, 0x7f0a00, result.continuation, 0);
  }
  for (const [name, e, word] of [
    ["indirect-native", false, false],
    ["indirect-emulation", true, false],
    ["indirect-word", false, true],
  ]) {
    const before = [0xf4, 0, 0x0a, 0xa0, 0, ...(word ? [0xc2, 0x20] : [])];
    const code = [
      ...before,
      0xb3,
      1,
      0x8f,
      0,
      0x0b,
      0x7f,
      ...(word ? [0xe2, 0x20] : []),
      0x68,
      0x68,
      0x22,
      0,
      0x0b,
      0x7f,
      0x6b,
    ];
    const result = await run(name, code, {
      e,
      child: [0x6b, 0xdb],
      root: { initial_data_bank: 0x7f },
    });
    const state = relative(
      result.g,
      0x7f0900 + before.length,
      [1, 2],
      [0, 0x0a],
      true,
    );
    assert.equal(state.data_pointer.base_address, null);
    assert.equal(state.data_pointer.value, 0x0a00);
    assert.equal(state.data_pointer.data_address, 0x7f0a00);
    assert.equal(state.facts_after.a_low, 0x6b);
    if (word) assert.equal(state.facts_after.a_high, 0xdb);
    const child = followed(result.g, 0x7f0b00, 0x7f0900 + code.length - 1, 1);
    assert.equal(child.instruction.source_bytes[0].source, "ram");
    followed(result.g, 0x7f0900 + code.length - 1, result.continuation, 0);
    if (name === "indirect-native")
      cutoffs.push({
        ...result,
        boundary: state,
        child: state.instruction.next_address,
      });
  }
  const arithmetic = await run(
    "adc-relative-sp",
    [0xf4, 2, 2, 0x3b, 0x18, 0x63, 1, 0x1b, 0x6b],
  );
  const adc = relative(arithmetic.g, 0x7f0905, [1], [2]);
  assert.equal(adc.facts_after.stack_pointer_copies.a.offset, 2);
  assert.equal(decoded(arithmetic.g, 0x7f0907).facts_after.stack_height, 3);
  followed(arithmetic.g, 0x7f0908, arithmetic.continuation, 0);

  const status = await run(
    "partial-status",
    [0x08, 0xa3, 1, 0x85, 0x10, 0x28, 0x6b],
    { root: { initial_decimal_mode: true, initial_interrupt_disable: true } },
  );
  const saved = relative(status.g, 0x7f0901, [1], [null]);
  const written = status.g.ram_writes.find(
    (w) => w.state_index === decoded(status.g, 0x7f0903).index,
  );
  assert.equal(written.byte_facts.known_mask, 0xbf);
  assert.equal(written.byte_facts.value, 0x3c);
  assert.equal(
    written.byte_facts.origin_state,
    status.g.stack_bytes[saved.data_reads[0].stack_index].origin_state,
  );
  followed(status.g, 0x7f0906, status.continuation, 0);

  const partialPointer = await run(
    "partial-pointer",
    [0xf4, 0x0a, 0, 0xa0, 0, 0xa9, 0xea, 0x93, 0, 0xea, 0x68, 0x68, 0x6b],
    { root: { initial_data_bank: 0x7f } },
  );
  const storeState = relative(partialPointer.g, 0x7f0907, [1], [0x0a], true);
  assert.equal(storeState.data_pointer.value, null);
  assert.equal(storeState.data_pointer.data_address, null);
  assert.deepEqual(
    storeState.ram_invalidations.map(({ start, end }) => [start, end]),
    [[0x10a00, 0x10b00]],
  );
  assert.equal(storeState.facts_after.frame_index, 0);
  followed(partialPointer.g, 0x7f090c, partialPointer.continuation, 0);
  for (const e of [false, true])
    for (const kind of ["nmi", "irq"]) {
      const handler = [
        0xf4, 0x6b, 0xdb, 0xa3, 1, 0x8f, 0, 0x0b, 0x7f, 0x68, 0x68, 0x22, 0,
        0x0b, 0x7f, 0x40,
      ];
      const result = await run(
        `${e ? "emulation" : "native"}-${kind}`,
        [0xea, 0x6b],
        {
          e,
          code: [[0x7f0700, handler]],
          pieces: [
            [0xa000, [0x5c, 0, 7, 0x7f]],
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
      relative(result.g, 0x7f0703, [1], [0x6b]);
      followed(result.g, 0x7f0b00, 0x7f070f, 2);
      const rti = followed(result.g, 0x7f070f, 0x7f0900, 1);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.frame_index, 0);
      assert.deepEqual(
        result.g.call_frames.map((frame) => frame.parent_frame),
        [null, 0, 1],
      );
      followed(result.g, 0x7f0901, result.continuation, 0);
      if (!e && kind === "nmi")
        cutoffs.push({ ...result, boundary: rti, child: 0x7f0900 });
    }
  const crossing = await run(
    "emulation-word-crossing",
    [0xa9, 0x6b, 0x48, 0xa3, 1, 0xdb],
    {
      e: true,
      base: 0x100,
      mask: 7,
      jump: true,
    },
  );
  const crossed = decoded(crossing.g, 0x7f0903);
  assert.equal(crossed.facts.stack_height, 1);
  assert.equal(crossed.facts_after.a_low, null);
  assert.deepEqual(crossed.data_reads, []);
  const unknownY = await run("unknown-y", [0xf4, 0, 0x0a, 0xb3, 1, 0xdb], {
    root: { initial_data_bank: 0x7f },
  });
  const indexed = relative(unknownY.g, 0x7f0903, [1, 2], [0, 0x0a], true);
  assert.equal(indexed.data_pointer.value, 0x0a00);
  assert.equal(indexed.data_pointer.data_address, null);
  assert.match(indexed.data_pointer.reason, /proven Y/);
  const aliased = await run(
    "relative-store-alias",
    [0xf4, 0x6b, 0xdb, 0xa9, 0xea, 0x83, 1, 0xa3, 1, 0xdb],
  );
  const afterAlias = decoded(aliased.g, 0x7f0907);
  assert.equal(afterAlias.facts.stack_height, 0);
  assert.equal(afterAlias.facts.frame_index, null);
  assert.deepEqual(afterAlias.data_reads, []);
  assert.equal(afterAlias.facts_after.a_low, null);

  const ringBody = [0xa9, 0x11, 0x48, 0xa9, 0x22, ...Array(255).fill(0x48)];
  const full = await run("emulation-full-ring", [...ringBody, 0xa3, 0, 0xdb], {
    e: true,
    mask: 255,
    base: 0x100,
    rom: true,
    jump: true,
  });
  const oldest = relative(full.g, 0x809000 + ringBody.length, [0], [0x11]);
  assert.equal(oldest.facts.stack_height, 256);
  assert.equal(oldest.data_reads[0].stack_index, 0);
  const overflow = await run(
    "emulation-overflow",
    [...ringBody, 0xa9, 0x33, 0x48, 0xa3, 0, 0xdb],
    { e: true, mask: 255, base: 0x100, rom: true, jump: true },
  );
  const retired = relative(
    overflow.g,
    0x809000 + ringBody.length + 3,
    [0],
    [0x22],
  );
  assert.equal(retired.facts.stack_height, 256);
  assert.equal(retired.facts_after.a_low, 0x22);
  assert.equal(retired.data_reads[0].stack_index, 1);
  assert.equal(overflow.g.stack_bytes.at(-1).value, 0x33);
  const wordEnd = await run(
    "native-high-position-256",
    [...ringBody, 0xc2, 0x20, 0xa3, 255, 0xdb],
    { rom: true, jump: true },
  );
  const high = relative(
    wordEnd.g,
    0x809000 + ringBody.length + 2,
    [255, 256],
    [0x22, 0x11],
  );
  assert.equal(high.facts_after.a_low, 0x22);
  assert.equal(high.facts_after.a_high, 0x11);

  const unknownWidth = await run(
    "unknown-width-query",
    [
      0xf4, 0, 0x0a, 0xa0, 0, 0xaf, 0x40, 0x21, 0, 0x48, 0xa9, 0xea, 0x28, 0x93,
      1, 0xdb,
    ],
    { root: { initial_data_bank: 0 } },
  );
  const widthStore = relative(
    unknownWidth.g,
    0x7f090d,
    [1, 2],
    [0, 0x0a],
    true,
  );
  assert.equal(widthStore.instruction.context_before.m, true);
  assert.equal(
    unknownWidth.g.states.some(
      (s) =>
        s.status === "mode-condition" &&
        s.address === 0x7f090d &&
        s.cause === "operand-width",
    ),
    true,
  );
  assert.deepEqual(
    widthStore.ram_writes.map((i) => {
      const write = unknownWidth.g.ram_writes[i];
      return [write.cpu_address, write.value, write.definite];
    }),
    [[0x0a00, 0xea, true]],
  );
  const widthWord = unknownWidth.g.states.find(
    (s) =>
      s.status === "decoded" && s.address === 0x7f090d && s.context.m === false,
  );
  assert.ok(widthWord);
  assert.deepEqual(
    widthWord.data_pointer.source_bytes,
    widthStore.data_pointer.source_bytes,
  );
  assert.deepEqual(
    widthWord.ram_writes.map((i) => {
      const write = unknownWidth.g.ram_writes[i];
      return [write.cpu_address, write.value, write.definite];
    }),
    [
      [0x0a00, 0xea, true],
      [0x0a01, 1, true],
    ],
  );

  for (const { g, input, name, boundary, child } of cutoffs)
    for (const after of [false, true]) {
      const max_work_items = boundary.index + (after ? 1 : 0);
      const evidence = await invoke("discover-snes-code", {
        ...input,
        max_work_items,
      });
      workflows++;
      const graph = evidence.normalized_result.discovery;
      assert.equal(graph.termination, "work-limit");
      assert.equal(graph.coverage.examined_states, max_work_items);
      assert.equal(decoded(graph, child), undefined, name);
      if (after)
        assert.deepEqual(
          graph.states[boundary.index],
          g.states[boundary.index],
        );
      else assert.equal(graph.states[boundary.index].status, "pending");
    }
  assert.equal(workflows, 26);
  return { ok: true, workflows, original_unchanged: true };
}
