import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (at, v) => [0xa9, v, 0x8f, at & 255, (at >>> 8) & 255, at >>> 16];
const copy = (at, bytes) => bytes.flatMap((v, i) => store(at + i, v));
const partial = (e, mask = 15, base = 0x1e0) =>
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
const decoded = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);

/** Literal SP copies and byte identities; no production decoder or planner imports. */
export async function verifyPackageSnesStackCopy(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const program = async (name, body, options = {}) => {
    const e = options.e ?? false;
    const prefix = [
      ...copy(0x7e0900, body),
      ...copy(0x7e0a00, [0x6b]),
      ...(options.setup ?? []),
      ...(options.sp === undefined
        ? partial(e, options.mask ?? 15, options.base ?? 0x1e0)
        : []),
      ...(options.unknown ? [0xcf, 0x40, 0x21, 0, 0xfb] : []),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of [
      [0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]],
      ...(options.pieces ?? []),
    ])
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-stack-copy-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: true,
        interrupt_events: [],
        hdma_events: [],
        ...(options.sp === undefined
          ? {}
          : { initial_stack_pointer: options.sp }),
        ...options.root,
      },
    ];
    const input = { path, roots, max_work_items: 256 };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const g = evidence.normalized_result.discovery;
    assert.equal(g.status, "derived");
    assert.equal(g.termination, "queue-exhausted", name);
    const returns = g.edges.filter(
      (edge) =>
        edge.kind === "return" &&
        g.states[edge.from_state].address >= 0x7e0900 &&
        g.states[edge.from_state].address < 0x7e0a00,
    );
    assert.ok(returns.length > 0, name);
    if (options.lost) {
      assert.ok(
        returns.every((edge) => edge.frame_index === null),
        name,
      );
      assert.equal(
        decoded(g, continuation).length > 0,
        options.rawReturn === true,
        name,
      );
    } else if (options.unknown) {
      assert.equal(returns.length, 2, name);
      assert.equal(new Set(returns.map((e) => e.frame_index)).size, 2);
      for (const edge of returns) {
        const frame = g.call_frames[edge.frame_index],
          state = g.states[edge.from_state];
        assert.equal(frame.parent_frame, null);
        assert.equal(frame.return_address, continuation);
        assert.equal(g.states[frame.call_state].address, continuation - 4);
        assert.equal(g.states[frame.call_state].context.e, state.context.e);
        assert.equal(
          frame.model,
          state.context.e ? "opaque-emulation" : "opaque-native",
        );
        assert.equal(edge.target_address, continuation);
        assert.equal(edge.admission, "followed");
      }
    } else {
      assert.ok(
        returns.every(
          (edge) =>
            edge.target_address === continuation &&
            edge.frame_index === 0 &&
            edge.admission === "followed",
        ),
        name,
      );
      assert.ok(decoded(g, continuation).length > 0, name);
    }
    if (options.sp === undefined)
      assert.ok(
        g.stack_bytes.every((byte) => byte.physical_address === null),
        name,
      );
    return { g, input, continuation, name };
  };
  const basic = await program("native-a", [0x3b, 0x1b, 0x6b]);
  const originalCopy = decoded(basic.g, 0x7e0900)[0];
  const restored = decoded(basic.g, 0x7e0901)[0];
  assert.deepEqual(originalCopy.facts_after.stack_pointer_copies.a, {
    width: 16,
    offset: 0,
    origin_state: originalCopy.index,
  });
  assert.equal(restored.facts_after.sp_value, null);
  assert.equal(restored.facts_after.stack_height, 3);
  assert.equal(restored.facts_after.frame_index, 0);
  assert.deepEqual(restored.effects, []);
  assert.deepEqual(restored.facts_after.sp_domain, {
    ...restored.facts.sp_domain,
    origin_state: restored.index,
  });
  cutoffs.push({ ...basic, boundary: restored, child: 0x7e0902 });

  await program("native-x", [0xc2, 0x10, 0xba, 0x9a, 0x6b]);
  await program("emulation-x", [0xba, 0x9a, 0x6b], { e: true });
  await program("unknown-e", [0x3b, 0x1b, 0x6b], { unknown: true });
  await program("a-x", [0x3b, 0xc2, 0x10, 0xaa, 0x9a, 0x6b]);
  await program("x-y-x", [0xc2, 0x10, 0xba, 0x9b, 0xbb, 0x9a, 0x6b]);
  await program("direct-page", [0x3b, 0x5b, 0xa9, 7, 0x7b, 0x1b, 0x6b]);
  const balanced = await program(
    "balanced-status",
    [0x3b, 0x08, 0x28, 0x1b, 0x6b],
  );
  assert.equal(
    decoded(balanced.g, 0x7e0901)[0].facts_after.stack_pointer_copies.a.offset,
    1,
  );
  assert.equal(
    decoded(balanced.g, 0x7e0902)[0].facts_after.stack_pointer_copies.a.offset,
    0,
  );
  const nested = await program(
    "nested-call",
    [0x3b, 0x22, 0, 0x0a, 0x7e, 0x1b, 0x6b],
  );
  const nestedCall = decoded(nested.g, 0x7e0901)[0];
  assert.equal(nestedCall.facts_after.stack_pointer_copies.a.offset, 3);
  assert.equal(nested.g.call_frames[1].parent_frame, 0);
  cutoffs.push({ ...nested, boundary: nestedCall, child: 0x7e0a00 });
  await program("a-clobber", [0x3b, 0xa9, 0xe0, 0x1b, 0x6b], { lost: true });
  await program("native-byte-x", [0xba, 0x9a, 0x6b], { lost: true });
  await program("native-word-page1f", [0x3b, 0x1b, 0x6b], { base: 0x1fe0 });
  await program("native-byte-page00", [0xba, 0x9a, 0x6b], { base: 0xe0 });
  const projected = await program(
    "projected-native-copy",
    [0x3b, 0x38, 0xfb, 0x1b, 0x6b],
    { base: 0x1fe0, lost: true },
  );
  assert.equal(
    decoded(projected.g, 0x7e0902)[0].facts_after.stack_pointer_copies.a.width,
    8,
  );
  assert.equal(decoded(projected.g, 0x7e0903)[0].facts_after.stack_height, 0);
  const offset = await program("nonzero-offset", [0x3b, 0x08, 0x1b, 0x6b]);
  assert.equal(
    decoded(offset.g, 0x7e0902)[0].facts.stack_pointer_copies.a.offset,
    1,
  );
  assert.equal(decoded(offset.g, 0x7e0902)[0].facts_after.stack_height, 3);
  assert.equal(decoded(offset.g, 0x7e0902)[0].facts_after.frame_index, 0);
  await program("independent-mask", [...partial(false, 0x10, 0x1e0), 0x6b], {
    mask: 0x10,
    base: 0x1e3,
    lost: true,
  });
  for (const e of [false, true])
    await program(
      e ? "emulation-native" : "native-emulation",
      [0x3b, e ? 0x18 : 0x38, 0xfb, 0x1b, 0x6b],
      { e },
    );

  for (const hdma of [false, true])
    for (const alias of [false, true]) {
      const destination = alias ? 0x1ed : 0x0a00;
      const body = [
        0x3b,
        0x5b,
        ...(hdma ? [] : store(0x420b, 1)),
        ...(alias ? [] : [0x20, 0, 0x0a]),
        0x7b,
        0x1b,
        0x6b,
      ];
      const result = await program(
        `${hdma ? "hdma" : "dma"}-${alias ? "alias" : "code"}`,
        body,
        {
          setup: [
            ...store(0x2181, destination & 255),
            ...store(0x2182, destination >>> 8),
            ...store(0x2183, 0),
            ...store(0x4300, 0),
            ...store(0x4301, 0x80),
            ...store(0x4302, 0),
            ...store(0x4303, 0x94),
            ...store(0x4304, 0x80),
            ...store(0x4305, 1),
            ...store(0x4306, 0),
            ...(hdma ? store(0x420c, 1) : []),
          ],
          pieces: [[0x809400, hdma ? [1, 0x60, 0] : [0x60]]],
          lost: alias,
          root: {
            hdma_events: hdma
              ? ["frame-start", "scanline"].map((kind) => ({
                  before_address: 0x7e0902,
                  kind,
                }))
              : [],
          },
        },
      );
      const transfer = result.g.states.find((s) =>
        hdma
          ? s.status === "hdma-step" && s.hdma_step.kind === "transfer"
          : s.status === "dma-transfer",
      );
      assert.ok(transfer);
      assert.ok(transfer.facts.stack_pointer_copies.d);
      assert.deepEqual(
        transfer.facts_after.stack_pointer_copies,
        transfer.facts.stack_pointer_copies,
      );
      assert.equal(transfer.facts_after.frame_index, alias ? null : 0);
      if (!alias) {
        const child = decoded(result.g, 0x7e0a00)[0];
        const writer =
          result.g.ram_writes[child.instruction.source_bytes[0].write_index];
        assert.equal(writer.state_index, transfer.index);
        assert.deepEqual(writer.source, { kind: "data", read_index: 0 });
        if (hdma)
          cutoffs.push({ ...result, boundary: transfer, child: 0x7e0a00 });
      }
    }
  for (const e of [false, true])
    for (const kind of ["nmi", "irq", "brk", "cop"]) {
      const hardware = kind === "nmi" || kind === "irq";
      const opcode = kind === "brk" ? 0 : 2;
      const body = [
        0x3b,
        0x5b,
        ...(hardware ? [0xea] : [opcode, 0xea]),
        0x7b,
        0x1b,
        0x6b,
      ];
      const handler = [0x3b, 0x1b, 0x22, 0, 0x0a, 0x7e, 0x40];
      const vector = e
        ? kind === "nmi"
          ? 0xfffa
          : kind === "cop"
            ? 0xfff4
            : 0xfffe
        : kind === "nmi"
          ? 0xffea
          : kind === "irq"
            ? 0xffee
            : kind === "brk"
              ? 0xffe6
              : 0xffe4;
      const result = await program(
        `${e ? "emulation" : "native"}-${kind}`,
        body,
        {
          e,
          setup: copy(0x7e0700, handler),
          pieces: [
            [0xa000, [0x5c, 0, 7, 0x7e]],
            [vector, [0, 0xa0]],
          ],
          root: {
            interrupt_events: hardware
              ? [{ before_address: 0x7e0902, kind }]
              : [],
          },
        },
      );
      const rti = decoded(result.g, 0x7e0706)[0];
      assert.equal(rti.facts_after.stack_pointer_copies.d.offset, 0);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.equal(result.g.call_frames[1].kind, "rti");
      assert.equal(result.g.call_frames[1].parent_frame, 0);
      assert.equal(result.g.call_frames[2].parent_frame, 1);
      const edge = result.g.edges.find(
        (edge) => edge.kind === "return" && edge.from_state === rti.index,
      );
      assert.equal(edge.frame_index, 1);
      assert.equal(edge.target_address, hardware ? 0x7e0902 : 0x7e0904);
      assert.equal(edge.admission, "followed");
      if (!e && kind === "nmi")
        cutoffs.push({ ...result, boundary: rti, child: 0x7e0902 });
      if (e && kind === "cop")
        cutoffs.push({
          ...result,
          boundary: decoded(result.g, 0x7e0701)[0],
          child: 0x7e0702,
        });
    }
  const savedCases = [
    [
      "saved-a-word",
      [0xc2, 0x20, 0x3b, 0x48, 0xa9, 0x34, 0x12, 0x68, 0x1b, 0xe2, 0x20, 0x6b],
      7,
      "a",
      16,
      0,
      {},
    ],
    [
      "saved-x-word",
      [0xc2, 0x10, 0xba, 0xda, 0xa2, 0, 0, 0xfa, 0x9a, 0x6b],
      7,
      "x",
      16,
      0,
      {},
    ],
    [
      "saved-y-word",
      [0xc2, 0x10, 0xba, 0x9b, 0x5a, 0xa0, 0, 0, 0x7a, 0xbb, 0x9a, 0x6b],
      8,
      "y",
      16,
      0,
      {},
    ],
    [
      "saved-d-word",
      [0x3b, 0x5b, 0x0b, 0xa9, 0, 0x5b, 0x2b, 0x7b, 0x1b, 0x6b],
      6,
      "d",
      16,
      0,
      {},
    ],
    [
      "saved-x-to-a",
      [0xc2, 0x30, 0xba, 0xda, 0xa2, 0, 0, 0x68, 0x1b, 0xe2, 0x30, 0x6b],
      7,
      "a",
      16,
      0,
      {},
    ],
    [
      "saved-d-to-x",
      [0xc2, 0x10, 0x3b, 0x5b, 0x0b, 0xa9, 0, 0x5b, 0xfa, 0x9a, 0x6b],
      8,
      "x",
      16,
      0,
      {},
    ],
    [
      "saved-emulation-x",
      [0xba, 0xda, 0xa2, 0, 0xfa, 0x9a, 0x6b],
      4,
      "x",
      8,
      0,
      { e: true },
    ],
    [
      "saved-byte-x-page00",
      [0xba, 0xda, 0xa2, 0, 0xfa, 0x9a, 0x6b],
      4,
      "x",
      8,
      0,
      { base: 0xe3 },
    ],
    [
      "saved-byte-x-page01",
      [0xba, 0xda, 0xa2, 0, 0xfa, 0x9a, 0x6b],
      4,
      "x",
      8,
      0,
      { lost: true },
    ],
    [
      "saved-nested-locals",
      [
        0xc2, 0x20, 0x3b, 0x48, 0xa9, 0, 0, 0x08, 0x28, 0x68, 0x1b, 0xe2, 0x20,
        0x6b,
      ],
      9,
      "a",
      16,
      0,
      {},
    ],
    [
      "saved-nested-call",
      [
        0xc2, 0x20, 0x3b, 0x48, 0xa9, 0, 0, 0x22, 0, 0x0a, 0x7e, 0x68, 0x1b,
        0xe2, 0x20, 0x6b,
      ],
      11,
      "a",
      16,
      0,
      {},
    ],
    [
      "saved-constant",
      [0xc2, 0x20, 0xf4, 0xe0, 1, 0x68, 0x1b, 0xe2, 0x20, 0x6b],
      5,
      "a",
      null,
      0,
      { lost: true },
    ],
    [
      "saved-high-only",
      [
        0xc2, 0x20, 0x3b, 0x48, 0xa9, 0x34, 0x12, 0xe2, 0x20, 0x68, 0x68, 0x1b,
        0x6b,
      ],
      10,
      "a",
      null,
      0,
      { lost: true },
    ],
    [
      "saved-byte-to-word",
      [0x3b, 0x48, 0xa9, 0x55, 0xc2, 0x20, 0x68, 0x1b, 0x6b],
      6,
      "a",
      8,
      255,
      { lost: true },
    ],
    [
      "saved-common-e",
      [0x3b, 0x5b, 0x0b, 0xa9, 0, 0x5b, 0x2b, 0x7b, 0x1b, 0x6b],
      6,
      "d",
      16,
      0,
      { unknown: true },
    ],
    [
      "saved-pld-projection",
      [0xc2, 0x20, 0x3b, 0x48, 0xa9, 0, 0, 0x38, 0xfb, 0x2b, 0x7b, 0x1b, 0x6b],
      9,
      "d",
      16,
      256,
      { sp: 0x204, lost: true },
    ],
    [
      "saved-high-overwrite",
      [
        0xc2, 0x20, 0x3b, 0x48, 0xe2, 0x20, 0xa9, 1, 0x83, 2, 0xc2, 0x20, 0x68,
        0x1b, 0x6b,
      ],
      12,
      "a",
      8,
      0,
      { lost: true },
    ],
    [
      "saved-low-overwrite",
      [
        0xc2, 0x20, 0x3b, 0x48, 0xe2, 0x20, 0xa9, 0, 0x83, 1, 0xc2, 0x20, 0x68,
        0x1b, 0x6b,
      ],
      12,
      "a",
      null,
      0,
      { lost: true },
    ],
  ];
  savedCases.push([
    "saved-physical-high-overwrite",
    [
      0xc2, 0x20, 0x3b, 0x48, 0xe2, 0x20, 0xa9, 1, 0x83, 2, 0xc2, 0x20, 0x68,
      0x1b, 0x6b,
    ],
    12,
    "a",
    8,
    0,
    { sp: 0x1e3, lost: true, rawReturn: true },
  ]);
  for (const [
    name,
    body,
    pullOffset,
    register,
    width,
    offset,
    options,
  ] of savedCases) {
    const result = await program(name, body, { base: 0x1e3, ...options });
    const pulled = decoded(result.g, 0x7e0900 + pullOffset)[0];
    assert.ok(pulled, name);
    const copy = pulled.facts_after.stack_pointer_copies?.[register] ?? null;
    assert.deepEqual(
      copy,
      width === null ? null : { width, offset, origin_state: pulled.index },
      name,
    );
    if (name === "saved-high-only") {
      const first = decoded(result.g, 0x7e0909)[0];
      assert.deepEqual(first.facts_after.stack_pointer_copies.a, {
        width: 8,
        offset: 1,
        origin_state: first.index,
      });
    }
    if (name === "saved-pld-projection")
      assert.deepEqual(
        result.g.stack_bytes.map((byte) => byte.physical_address),
        [0x204, 0x203, 0x202, 0x201, 0x200],
      );
    if (
      ["saved-a-word", "saved-emulation-x", "saved-nested-call"].includes(name)
    )
      cutoffs.push({
        ...result,
        boundary: pulled,
        child: pulled.instruction.next_address,
      });
  }
  for (const e of [false, true])
    for (const kind of ["nmi", "irq"]) {
      const handler = e
        ? [0xba, 0xda, 0xa2, 0, 0x22, 0, 0x0a, 0x7e, 0xfa, 0x9a, 0x40]
        : [
            0xc2, 0x20, 0x3b, 0x48, 0xa9, 0, 0, 0x22, 0, 0x0a, 0x7e, 0x68, 0x1b,
            0xe2, 0x20, 0x40,
          ];
      const result = await program(
        `saved-${e ? "emulation" : "native"}-${kind}`,
        [0xea, 0x6b],
        {
          e,
          base: 0x1e7,
          setup: copy(0x7e0700, handler),
          pieces: [
            [0xa000, [0x5c, 0, 7, 0x7e]],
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
          root: { interrupt_events: [{ before_address: 0x7e0900, kind }] },
        },
      );
      const pulled = decoded(result.g, 0x7e0700 + (e ? 8 : 11))[0];
      assert.deepEqual(pulled.facts_after.stack_pointer_copies[e ? "x" : "a"], {
        width: e ? 8 : 16,
        offset: 0,
        origin_state: pulled.index,
      });
      const pivot = decoded(result.g, 0x7e0700 + (e ? 9 : 12))[0];
      assert.equal(pivot.facts_after.frame_index, 1);
      const rti = decoded(result.g, 0x7e0700 + handler.length - 1)[0];
      const returned = result.g.edges.find(
        (edge) => edge.from_state === rti.index && edge.kind === "return",
      );
      assert.equal(returned.admission, "followed");
      assert.equal(returned.frame_index, 1);
      assert.equal(returned.target_address, 0x7e0900);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      if ((!e && kind === "nmi") || (e && kind === "irq"))
        cutoffs.push({ ...result, boundary: rti, child: 0x7e0900 });
    }

  for (const { input, g, name, boundary, child } of cutoffs)
    for (const after of [false, true]) {
      const limit = boundary.index + (after ? 1 : 0);
      const evidence = await invoke("discover-snes-code", {
        ...input,
        max_work_items: limit,
      });
      workflows++;
      const graph = evidence.normalized_result.discovery;
      assert.equal(graph.status, "derived");
      assert.equal(graph.termination, "work-limit");
      assert.equal(graph.coverage.examined_states, limit);
      assert.equal(decoded(graph, child).length, 0, name);
      if (after)
        assert.deepEqual(
          graph.states[boundary.index],
          g.states[boundary.index],
        );
      else assert.equal(graph.states[boundary.index]?.status, "pending");
    }
  assert.equal(workflows, 73);
  return { ok: true, workflows, original_unchanged: true };
}
