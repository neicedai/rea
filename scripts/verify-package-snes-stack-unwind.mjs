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
const decoded = (g, at) =>
  g.states.filter((s) => s.status === "decoded" && s.address === at);
const returns = (g, at) =>
  g.edges.filter(
    (edge) =>
      edge.kind === "return" && g.states[edge.from_state].address === at,
  );
const outer = (result, at = result.returnAt) => {
  const edges = returns(result.g, at);
  assert.ok(edges.length > 0, result.name);
  if (["unknown-common", "unknown-mode-loss"].includes(result.name)) {
    assert.equal(edges.length, 2);
    assert.equal(new Set(edges.map((e) => e.frame_index)).size, 2);
    for (const edge of edges) {
      const frame = result.g.call_frames[edge.frame_index],
        state = result.g.states[edge.from_state];
      assert.equal(frame.parent_frame, null);
      assert.equal(frame.return_address, result.continuation);
      assert.equal(
        result.g.states[frame.call_state].address,
        result.continuation - 4,
      );
      assert.equal(
        result.g.states[frame.call_state].context.e,
        state.context.e,
      );
      assert.equal(
        frame.model,
        result.name === "unknown-mode-loss"
          ? "physical-wram"
          : state.context.e
            ? "opaque-emulation"
            : "opaque-native",
      );
      assert.equal(edge.target_address, result.continuation);
      assert.equal(edge.admission, "followed");
    }
    return;
  }
  assert.ok(
    edges.every(
      (edge) =>
        edge.frame_index === 0 &&
        edge.target_address === result.continuation &&
        edge.admission === "followed",
    ),
    result.name,
  );
  assert.ok(decoded(result.g, result.continuation).length > 0, result.name);
};
const lost = (result, raw = false) => {
  const edges = returns(result.g, result.returnAt);
  assert.ok(edges.length > 0, result.name);
  assert.ok(
    edges.every(
      (edge) =>
        edge.frame_index === null &&
        edge.target_address === (raw ? result.continuation : null),
    ),
    result.name,
  );
  assert.ok(
    result.g.edges.some(
      (edge) =>
        edge.kind === "call-continuation" &&
        edge.frame_index === 0 &&
        edge.admission === "unresolved",
    ),
    result.name,
  );
};

/** Literal live segments and raw PCs; no production stack/address planner imports. */
export async function verifyPackageSnesStackUnwind(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, body, options = {}) => {
    const e = options.e ?? false;
    const prefix = [
      ...copy(0x7e0900, body),
      ...copy(0x7e0a00, options.child ?? [0x6b]),
      ...(options.code ?? []).flatMap(([at, bytes]) => copy(at, bytes)),
      ...(options.setup ?? []),
      ...(options.sp === undefined
        ? partial(e, options.mask ?? 15, options.base ?? 0x1e0)
        : []),
      ...(options.callerCopy ? [0x3b, 0x5b] : []),
      ...(options.unknown ? [0xcf, 0x40, 0x21, 0, 0xfb] : []),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of [
      [0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]],
      ...(options.pieces ?? []),
    ])
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-stack-unwind-${name}.smc`);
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
    return {
      name,
      g,
      input,
      continuation,
      returnAt: 0x7e0900 + body.length - 1,
    };
  };

  const native = await run(
    "native-locals",
    [0x3b, 0x08, 0x8b, 0x0b, 0x1b, 0x6b],
  );
  outer(native);
  const nativeMove = decoded(native.g, 0x7e0904)[0];
  assert.equal(nativeMove.facts.stack_height, 7);
  assert.equal(nativeMove.facts_after.stack_height, 3);
  assert.equal(nativeMove.facts_after.stack_pointer_copies.a.offset, 0);
  assert.equal(nativeMove.facts_after.sp_value, null);
  assert.deepEqual(nativeMove.effects, [
    "TCS discards 4 currently owned stack bytes.",
  ]);
  assert.deepEqual(nativeMove.data_reads, []);
  cutoffs.push({ ...native, boundary: nativeMove, child: 0x7e0905 });
  outer(await run("native-x", [0xc2, 0x10, 0xba, 0x08, 0xda, 0x9a, 0x6b]));
  outer(await run("emulation-x", [0xba, 0x08, 0x8b, 0x9a, 0x6b], { e: true }));
  const wrap = await run("emulation-wrap", [0xba, 0x08, 0x8b, 0x9a, 0x6b], {
    e: true,
    sp: 0x104,
  });
  outer(wrap);
  const wrapped = decoded(wrap.g, 0x7e0903)[0];
  assert.equal(wrapped.facts.sp_value, 0x1ff);
  assert.equal(wrapped.facts_after.sp_value, 0x101);
  assert.equal(wrapped.facts_after.stack_height, 3);
  cutoffs.push({ ...wrap, boundary: wrapped, child: 0x7e0904 });
  outer(await run("native-underflow", [0xba, 0x08, 0x9a, 0x6b], { sp: 3 }));
  lost(await run("native-byte-cross", [0xba, 0x08, 0x9a, 0x6b], { sp: 0x103 }));
  outer(
    await run("unknown-common", [0x3b, 0x08, 0x08, 0x1b, 0x6b], {
      unknown: true,
    }),
  );
  const diverged = await run(
    "unknown-mode-loss",
    [0x3b, 0x08, 0x08, 0x1b, 0x6b],
    { sp: 0x104, unknown: true },
  );
  outer(diverged);
  const emptied = await run("whole-frame", [0x08, 0x7b, 0x1b, 0x6b], {
    callerCopy: true,
  });
  lost(emptied);
  assert.equal(decoded(emptied.g, 0x7e0902)[0].facts_after.stack_height, 0);
  const escaped = await run(
    "ancestor",
    [0x3b, 0x5b, 0x22, 0, 0x0a, 0x7e, 0xdb],
    { child: [0x08, 0x7b, 0x1b, 0x6b] },
  );
  outer(escaped, 0x7e0a03);
  const escape = decoded(escaped.g, 0x7e0a02)[0];
  assert.equal(escape.facts_after.frame_index, 0);
  assert.equal(escape.facts_after.stack_height, 3);
  assert.ok(
    escaped.g.edges.some(
      (edge) =>
        edge.kind === "call-continuation" &&
        edge.frame_index === 1 &&
        edge.admission === "unresolved",
    ),
  );
  assert.equal(decoded(escaped.g, 0x7e0906).length, 0);
  cutoffs.push({ ...escaped, boundary: escape, child: 0x7e0a03 });
  const deep = await run(
    "two-ancestors",
    [0x3b, 0x5b, 0x22, 0, 0x0a, 0x7e, 0xdb],
    {
      child: [0x22, 0, 0x0b, 0x7e, 0xdb],
      code: [[0x7e0b00, [0x08, 0x7b, 0x1b, 0x6b]]],
    },
  );
  outer(deep, 0x7e0b03);
  assert.deepEqual(
    deep.g.call_frames.map((frame) => frame.parent_frame),
    [null, 0, 1],
  );
  assert.equal(
    decoded(deep.g, 0x7e0b02)[0].facts.stack_pointer_copies.a.offset,
    7,
  );
  for (const frame of [1, 2])
    assert.ok(
      deep.g.edges.some(
        (edge) =>
          edge.kind === "call-continuation" &&
          edge.frame_index === frame &&
          edge.admission === "unresolved",
      ),
    );
  const rewound = await run(
    "partial-frame-rewind",
    [0xc2, 0x20, 0xa9, 0xee, 1, 0x1b, 0xa9, 0xed, 1, 0x1b, 0xe2, 0x20, 0x6b],
    { sp: 0x1f0 },
  );
  lost(rewound, true);
  const partialMove = decoded(rewound.g, 0x7e0905)[0];
  assert.equal(partialMove.facts_after.stack_height, 2);
  assert.equal(partialMove.facts_after.frame_index, null);
  assert.equal(decoded(rewound.g, 0x7e0909)[0].facts_after.stack_height, 2);
  assert.equal(decoded(rewound.g, 0x7e0909)[0].facts_after.stack_gap, 1);
  assert.equal(decoded(rewound.g, 0x7e0909)[0].facts_after.frame_index, null);
  const aliasBody = [
    0x3b,
    0x5b,
    0x08,
    ...store(0x7e01ef, 0x80),
    0x7b,
    0x1b,
    0x6b,
  ];
  const aliased = await run("bank-alias", aliasBody, { mask: 1, base: 0x1ee });
  lost(aliased);
  const aliasMove = decoded(aliased.g, 0x7e090a)[0];
  assert.equal(aliasMove.facts.stack_height, 3);
  assert.equal(aliasMove.facts_after.stack_height, 2);
  assert.equal(aliasMove.facts_after.frame_index, null);
  for (const hdma of [false, true])
    for (const alias of [false, true]) {
      const destination = alias ? (hdma ? 0x1eb : 0x1ed) : 0x0a00;
      const body = [
        0x3b,
        0x5b,
        0x08,
        0x8b,
        ...(hdma ? [] : store(0x420b, 1)),
        ...(alias ? [] : [0x20, 0, 0x0a]),
        0x7b,
        0x1b,
        0x6b,
      ];
      const result = await run(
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
          root: {
            hdma_events: hdma
              ? ["frame-start", "scanline"].map((kind) => ({
                  before_address: 0x7e0904,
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
      assert.equal(transfer.facts.stack_pointer_copies.d.offset, 2);
      assert.deepEqual(
        transfer.facts_after.stack_pointer_copies,
        transfer.facts.stack_pointer_copies,
      );
      if (alias) {
        lost(result);
        assert.equal(transfer.facts_after.stack_height, hdma ? 0 : 2);
        assert.equal(transfer.facts_after.frame_index, null);
      } else {
        outer(result);
        const child = decoded(result.g, 0x7e0a00)[0];
        const write =
          result.g.ram_writes[child.instruction.source_bytes[0].write_index];
        assert.equal(write.state_index, transfer.index);
        assert.deepEqual(write.source, { kind: "data", read_index: 0 });
        if (hdma)
          cutoffs.push({ ...result, boundary: transfer, child: 0x7e0a00 });
      }
    }
  const handler = [0x3b, 0x08, 0x8b, 0x1b, 0x22, 0, 0x0a, 0x7e, 0x40];
  for (const e of [false, true])
    for (const kind of ["nmi", "irq", "brk", "cop"]) {
      const hardware = kind === "nmi" || kind === "irq";
      const body = [
        0x3b,
        0x5b,
        ...(hardware ? [0xea] : [kind === "brk" ? 0 : 2, 0xea]),
        0x7b,
        0x1b,
        0x6b,
      ];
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
      const result = await run(`${e ? "emulation" : "native"}-${kind}`, body, {
        e,
        code: [[0x7e0700, handler]],
        pieces: [
          [0xa000, [0x5c, 0, 7, 0x7e]],
          [vector, [0, 0xa0]],
        ],
        root: {
          interrupt_events: hardware
            ? [{ before_address: 0x7e0902, kind }]
            : [],
        },
      });
      outer(result);
      const move = decoded(result.g, 0x7e0703)[0],
        rti = decoded(result.g, 0x7e0708)[0];
      assert.equal(move.facts.stack_height, e ? 8 : 9);
      assert.equal(move.facts_after.stack_height, e ? 6 : 7);
      assert.equal(move.facts_after.frame_index, 1);
      assert.deepEqual(move.data_reads, []);
      assert.equal(rti.facts_after.stack_pointer_copies.d.offset, 0);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      const edges = returns(result.g, 0x7e0708);
      assert.equal(edges.length, 1);
      assert.equal(edges[0].frame_index, 1);
      assert.equal(edges[0].target_address, hardware ? 0x7e0902 : 0x7e0904);
      assert.deepEqual(
        result.g.call_frames.map((frame) => frame.parent_frame),
        [null, 0, 1],
      );
      if (!e && kind === "nmi")
        cutoffs.push({ ...result, boundary: rti, child: 0x7e0902 });
    }
  const conditional = await run(
    "conditional-irq",
    [0x3b, 0x5b, 0xea, 0x7b, 0x1b, 0x6b],
    {
      code: [[0x7e0700, handler]],
      pieces: [
        [0xa000, [0x5c, 0, 7, 0x7e]],
        [0xffee, [0, 0xa0]],
      ],
      root: {
        initial_interrupt_disable: null,
        interrupt_events: [{ before_address: 0x7e0902, kind: "irq" }],
      },
    },
  );
  outer(conditional);
  assert.equal(returns(conditional.g, conditional.returnAt).length, 2);
  assert.deepEqual(
    new Set(
      decoded(conditional.g, conditional.continuation).map(
        (s) => s.facts.interrupt_disable,
      ),
    ),
    new Set([false, true]),
  );
  const nonlocal = await run("nmi-escape", [0x3b, 0x5b, 0xea, 0x6b], {
    code: [[0x7e0700, [0x08, 0x7b, 0x1b, 0x6b]]],
    pieces: [
      [0xa000, [0x5c, 0, 7, 0x7e]],
      [0xffea, [0, 0xa0]],
    ],
    root: { interrupt_events: [{ before_address: 0x7e0902, kind: "nmi" }] },
  });
  outer(nonlocal, 0x7e0703);
  const abandoned = decoded(nonlocal.g, 0x7e0702)[0];
  assert.equal(abandoned.facts_after.frame_index, 0);
  assert.equal(abandoned.facts_after.stack_height, 3);
  assert.equal(abandoned.facts_after.interrupt_disable, true);
  assert.equal(abandoned.facts_after.decimal_mode, false);
  assert.ok(
    nonlocal.g.edges.some(
      (edge) =>
        edge.kind === "interrupt-continuation" &&
        edge.frame_index === 1 &&
        edge.admission === "unresolved",
    ),
  );
  assert.equal(decoded(nonlocal.g, 0x7e0902).length, 0);
  const tailRti = await run("child-to-rti", [0xea, 0x6b], {
    child: [0x08, 0x7b, 0x1b, 0x40],
    code: [[0x7e0700, [0x3b, 0x5b, 0x22, 0, 0x0a, 0x7e, 0xdb]]],
    pieces: [
      [0xa000, [0x5c, 0, 7, 0x7e]],
      [0xffea, [0, 0xa0]],
    ],
    root: { interrupt_events: [{ before_address: 0x7e0900, kind: "nmi" }] },
  });
  outer(tailRti);
  const tailMove = decoded(tailRti.g, 0x7e0a02)[0],
    tailReturn = decoded(tailRti.g, 0x7e0a03)[0];
  assert.equal(tailMove.facts_after.frame_index, 1);
  assert.equal(tailMove.facts_after.stack_height, 7);
  assert.equal(returns(tailRti.g, 0x7e0a03)[0].frame_index, 1);
  assert.equal(returns(tailRti.g, 0x7e0a03)[0].target_address, 0x7e0900);
  assert.equal(tailReturn.facts_after.interrupt_disable, false);
  assert.equal(tailReturn.facts_after.decimal_mode, true);
  assert.ok(
    tailRti.g.edges.some(
      (edge) =>
        edge.kind === "call-continuation" &&
        edge.frame_index === 2 &&
        edge.admission === "unresolved",
    ),
  );
  assert.equal(decoded(tailRti.g, 0x7e0706).length, 0);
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
  assert.equal(workflows, 38);
  return { ok: true, workflows, original_unchanged: true };
}
