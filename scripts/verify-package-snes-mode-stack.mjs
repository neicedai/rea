import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (at, v) => [0xa9, v, 0x8f, at & 255, (at >>> 8) & 255, at >>> 16];
const copy = (at, bytes) => bytes.flatMap((v, i) => store(at + i, v));
const nativePartial = (mask = 15, base = 0x1e0) => [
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
const emulationPartial = (mask = 15, base = 0xe0) => [
  0xaf,
  0x40,
  0x21,
  0,
  0x29,
  mask,
  0x09,
  base,
  0x1b,
];
const decoded = (g, at) =>
  g.states.filter((s) => s.status === "decoded" && s.address === at);

/** Literal E/SP projections and saved bytes; no production stack or address planner imports. */
export async function verifyPackageSnesModeStack(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, pieces, extra = {}) => {
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of pieces)
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-mode-stack-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      },
    ];
    const input = { path, roots, max_work_items: 256 },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, roots);
    assert.equal(e.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    assert.equal(g.termination, "queue-exhausted", name);
    return { g, input };
  };
  for (const emulation of [false, true]) {
    const prefix = [
      ...copy(0x7e0900, [emulation ? 0x18 : 0x38, 0xfb, 0x6b]),
      ...(emulation ? emulationPartial() : nativePartial()),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const result = await run(
      emulation ? "emulation-native" : "native-emulation",
      [[0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]]],
      { initial_cpu: { e: emulation, m: true, x: true, c: false } },
    );
    const { g } = result;
    const xce = decoded(g, 0x7e0901)[0];
    assert.equal(xce.facts_after.sp_value, null);
    assert.equal(xce.facts_after.stack_height, 3);
    assert.equal(xce.facts_after.frame_index, 0);
    assert.deepEqual(xce.effects, []);
    assert.equal(xce.instruction.context_after.e, !emulation);
    assert.ok(g.stack_bytes.every((b) => b.physical_address === null));
    const edge = g.edges.find((e) => e.kind === "return");
    assert.equal(edge.target_address, continuation);
    assert.equal(edge.frame_index, 0);
    assert.equal(edge.admission, "followed");
    assert.equal(decoded(g, continuation).length, 1);
    assert.equal(
      g.call_frames[0].model,
      emulation ? "opaque-emulation" : "opaque-native",
    );
    if (!emulation)
      cutoffs.push({
        ...result,
        boundary: xce,
        child: 0x7e0902,
        name: "native-emulation",
      });
  }
  const commonPrefix = [
    ...copy(
      0x7e0900,
      [
        0x08, 0x28, 0x0b, 0x2b, 0x8b, 0xab, 0x20, 0, 0x0a, 0xa2, 0, 0xfc, 0,
        0x0b, 0x6b,
      ],
    ),
    ...copy(0x7e0a00, [0x60]),
    ...copy(0x7e0b00, [0, 0x0a]),
    ...nativePartial(),
    0xcf,
    0x40,
    0x21,
    0,
    0xfb,
  ];
  const commonContinuation = 0x808000 + commonPrefix.length + 4;
  const common = await run("common-calls", [
    [0x808000, [...commonPrefix, 0x22, 0, 9, 0x7e, 0xdb]],
  ]);
  assert.equal(common.g.call_frames.length, 6);
  const roots = common.g.call_frames.filter((f) => f.parent_frame === null);
  assert.equal(roots.length, 2);
  for (const f of common.g.call_frames) {
    const call = common.g.states[f.call_state];
    assert.notEqual(call.context.e, null);
    assert.equal(
      f.model,
      call.context.e ? "opaque-emulation" : "opaque-native",
    );
    assert.equal(f.sp_before, null);
    assert.equal(f.sp_after, null);
    if (f.parent_frame !== null) {
      const parent = common.g.call_frames[f.parent_frame];
      assert.equal(parent.parent_frame, null);
      assert.equal(
        common.g.states[parent.call_state].context.e,
        call.context.e,
      );
    }
    const edge = common.g.edges.find(
      (e) => e.kind === "return" && e.frame_index === f.index,
    );
    assert.ok(edge);
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      f.parent_frame === null
        ? commonContinuation
        : call.address === 0x7e0906
          ? 0x7e0909
          : 0x7e090e,
    );
  }
  assert.ok(common.g.stack_bytes.every((b) => b.physical_address === null));
  assert.equal(common.g.indirect_pointers.length, 2);
  for (const pointer of common.g.indirect_pointers) {
    assert.equal(pointer.target_address, 0x7e0a00);
    assert.ok(
      pointer.source_bytes.every(
        (b) => b.source === "ram" && b.write_index !== null,
      ),
    );
  }
  assert.deepEqual(
    decoded(common.g, commonContinuation)
      .map((s) => s.context.e)
      .sort(),
    [false, true],
  );
  const widthPrefix = [
    ...copy(0x7e0900, [0x48, 0xda, 0x5a, 0x7a, 0xfa, 0x68, 0x6b]),
    ...nativePartial(),
    0xaf,
    0x40,
    0x21,
    0,
    0x48,
    0x28,
    0xfb,
  ];
  const widthContinuation = 0x808000 + widthPrefix.length + 4;
  const widths = await run("common-widths", [
    [0x808000, [...widthPrefix, 0x22, 0, 9, 0x7e, 0xdb]],
  ]);
  assert.equal(widths.g.call_frames.length, 2);
  assert.deepEqual(
    widths.g.call_frames.map((f) => f.model),
    ["opaque-native", "opaque-emulation"],
  );
  const widthReturns = widths.g.edges.filter((e) => e.kind === "return");
  assert.equal(widthReturns.length, 5);
  assert.equal(widthReturns.filter((e) => e.frame_index === 0).length, 4);
  assert.equal(widthReturns.filter((e) => e.frame_index === 1).length, 1);
  assert.ok(
    widthReturns.every(
      (e) =>
        e.frame_index === Number(widths.g.states[e.from_state].context.e) &&
        e.target_address === widthContinuation &&
        e.admission === "followed",
    ),
  );
  cutoffs.push({
    ...common,
    boundary: decoded(common.g, 0x808000 + commonPrefix.length)[0],
    child: 0x7e0900,
    name: "common-call",
  });

  for (const physical of [false, true]) {
    const prefix = [
      ...copy(0x7e0900, [0x38, 0xfb, 0x60]),
      ...(physical ? [] : nativePartial(0xf0, 0x101)),
    ];
    const continuation = 0x808000 + prefix.length + 3;
    const result = await run(
      physical ? "physical-wrap" : "opaque-wrap",
      [[0x808000, [...prefix, 0x20, 0, 9, 0xdb]]],
      physical ? { initial_stack_pointer: 0x101 } : {},
    );
    const { g } = result;
    const xce = decoded(g, 0x800901)[0];
    assert.equal(xce.facts_after.stack_height, 2);
    assert.equal(xce.facts_after.frame_index, 0);
    if (physical) {
      assert.equal(xce.facts.sp_value, 0xff);
      assert.equal(xce.facts_after.sp_value, 0x1ff);
    } else {
      assert.equal(xce.facts.sp_domain.width, 16);
      assert.equal(xce.facts_after.sp_domain, null);
      assert.equal(xce.facts_after.sp_bits.value, 15);
    }
    const edge = g.edges.find((e) => e.kind === "return");
    assert.equal(edge.frame_index, 0);
    assert.equal(edge.target_address, continuation);
    assert.equal(edge.admission, "followed");
    if (!physical)
      cutoffs.push({
        ...result,
        boundary: xce,
        child: 0x800902,
        name: "opaque-wrap",
      });
  }

  for (const [name, destination, retained, opcode] of [
    ["common-disjoint", 0x1f0, 3, 0x6b],
    ["common-bank-alias", 0x1ef, 2, 0x60],
    ["common-low-alias", 0x1ed, 0, 0x60],
  ]) {
    const prefix = nativePartial(1, 0x1ee),
      continuation = 0x808000 + prefix.length + 4;
    const body = [
      0xcf,
      0x40,
      0x21,
      0,
      0xfb,
      ...store(destination, 0x80),
      opcode,
    ];
    const { g } = await run(name, [
      [0x808000, [...prefix, 0x22, 0, 0x82, 0x80, 0xdb]],
      [0x808200, body],
    ]);
    const writers = decoded(g, 0x808207);
    assert.deepEqual(
      writers.map((s) => s.context.e),
      [false, true],
    );
    for (const writer of writers) {
      assert.equal(writer.facts_after.stack_height, retained);
      assert.equal(writer.facts_after.frame_index, retained === 3 ? 0 : null);
    }
    const edges = g.edges.filter((e) => e.kind === "return");
    assert.equal(edges.length, 2);
    for (const edge of edges) {
      assert.equal(edge.frame_index, retained === 3 ? 0 : null);
      assert.equal(edge.target_address, retained >= 2 ? continuation : null);
    }
  }

  const divergentPrefix = [
    ...copy(0x7e0900, [0xcf, 0x40, 0x21, 0, 0xfb, 0xfb, 0x60]),
    ...nativePartial(0xf0, 0x101),
  ];
  const divergent = await run("lost-mode-correlation", [
    [0x808000, [...divergentPrefix, 0x20, 0, 9, 0xdb]],
  ]);
  const exchanges = divergent.g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
  );
  assert.equal(exchanges.length, 4);
  for (const s of exchanges) {
    const lost = s.context.e === true && s.context.c === false;
    assert.equal(s.facts_after.stack_height, lost ? 0 : 2);
    assert.equal(s.facts_after.frame_index, lost ? null : 0);
  }
  const divergentReturns = divergent.g.edges.filter((e) => e.kind === "return");
  assert.equal(divergentReturns.length, 2);
  for (const edge of divergentReturns) {
    const lost = divergent.g.states[edge.from_state].context.c;
    assert.equal(edge.frame_index, lost ? null : 0);
    assert.equal(
      edge.target_address,
      lost ? null : 0x808000 + divergentPrefix.length + 3,
    );
    assert.equal(edge.admission, lost ? "unresolved" : "followed");
  }

  const boundaryPrefix = [
    ...nativePartial(1, 0x100),
    0xcf,
    0x40,
    0x21,
    0,
    0xfb,
  ];
  const boundary = await run("common-final-wrap", [
    [0x808000, [...boundaryPrefix, 0x48, 0x68, 0xdb]],
  ]);
  assert.equal(boundary.g.stack_bytes.length, 2);
  assert.equal(boundary.g.call_frames.length, 0);
  const pushes = boundary.g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "PHA",
  );
  assert.deepEqual(
    pushes.map((s) => s.context.e),
    [false, true],
  );
  for (const push of pushes) {
    assert.deepEqual(push.effects, []);
    assert.equal(push.facts_after.stack_height, 1);
  }
  for (const [kind, emulation] of [
    ["nmi", false],
    ["irq", false],
    ["brk", true],
    ["cop", true],
  ]) {
    const handler = [emulation ? 0x18 : 0x38, 0xfb, 0xfb, 0x20, 0, 9, 0x40];
    const prefix = [
      ...copy(0x7e0700, handler),
      ...copy(0x7e0900, [0x60]),
      ...(emulation ? emulationPartial() : nativePartial()),
    ];
    const checkpoint = 0x808000 + prefix.length,
      software = kind === "brk" || kind === "cop",
      continuation = checkpoint + (software ? 2 : 0);
    const { g } = await run(
      kind,
      [
        [
          0x808000,
          [
            ...prefix,
            ...(software ? [kind === "brk" ? 0 : 2, 0x55] : []),
            0xdb,
          ],
        ],
        [0xa000, [0x5c, 0, 7, 0x80]],
        ...[0xffea, 0xffee, 0xfffa, 0xfffe, 0xffe6, 0xffe4, 0xfff4].map(
          (at) => [at, [0, 0xa0]],
        ),
      ],
      {
        initial_cpu: { e: emulation, m: true, x: true, c: false },
        initial_interrupt_disable: false,
        initial_decimal_mode: true,
        interrupt_events: software
          ? []
          : [{ before_address: checkpoint, kind }],
      },
    );
    for (const xce of g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
    ))
      assert.equal(xce.facts_after.frame_index, 0);
    const returned = g.edges.find(
      (e) => e.kind === "return" && e.frame_index === 0,
    );
    assert.equal(returned.target_address, continuation);
    assert.equal(returned.admission, "followed");
    const resumed = decoded(g, continuation)[0];
    assert.equal(resumed.context.e, emulation);
    assert.equal(resumed.context.c, false);
    assert.equal(resumed.facts.interrupt_disable, false);
    assert.equal(resumed.facts.decimal_mode, true);
    assert.equal(
      g.edges.find((e) => e.kind === "return" && e.frame_index === 1)
        .target_address,
      0x800706,
    );
  }

  const partialPrefix = [
    ...copy(0x7e0700, [0x38, 0xfb, 0x28, 0x20, 0, 9, 0x40]),
    ...copy(0x7e0900, [0x60]),
    ...nativePartial(1, 0x202),
    0x08,
  ];
  const partialCheckpoint = 0x808000 + partialPrefix.length;
  const partial = await run(
    "partial-interrupt",
    [
      [0x808000, [...partialPrefix, 0xdb]],
      [0xa000, [0x5c, 0, 7, 0x80]],
      [0xffea, [0, 0xa0]],
    ],
    {
      initial_interrupt_disable: false,
      initial_decimal_mode: true,
      interrupt_events: [{ before_address: partialCheckpoint, kind: "nmi" }],
    },
  );
  const trimmed = decoded(partial.g, 0x800701)[0];
  assert.equal(trimmed.facts.stack_height, 5);
  assert.equal(trimmed.facts_after.stack_height, 1);
  assert.equal(trimmed.facts_after.frame_index, null);
  const restored = decoded(partial.g, 0x800702)[0];
  assert.equal(restored.facts_after.stack_height, 0);
  assert.equal(restored.facts_after.interrupt_disable, false);
  assert.equal(restored.facts_after.decimal_mode, true);
  assert.equal(partial.g.call_frames[1].parent_frame, null);
  assert.equal(partial.g.call_frames[1].caller_stack_height, 0);
  assert.equal(
    partial.g.edges.find((e) => e.kind === "return" && e.frame_index === 1)
      .target_address,
    0x800706,
  );
  const incomplete = partial.g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.from_state === decoded(partial.g, 0x800706)[0].index,
  );
  assert.equal(incomplete.target_address, null);
  assert.equal(incomplete.frame_index, null);
  cutoffs.push({
    ...partial,
    boundary: trimmed,
    child: 0x800702,
    name: "partial-interrupt",
  });

  for (const emulation of [false, true]) {
    const prefix = [
      ...copy(0x7e0700, [emulation ? 0x18 : 0x38, 0xfb, 0x40]),
      ...(emulation ? emulationPartial() : nativePartial()),
    ];
    const checkpoint = 0x808000 + prefix.length;
    const { g } = await run(
      emulation ? "rti-native-mismatch" : "rti-emulation-mismatch",
      [
        [0x808000, [...prefix, 0xdb]],
        [0xa000, [0x5c, 0, 7, 0x80]],
        [emulation ? 0xfffa : 0xffea, [0, 0xa0]],
      ],
      {
        initial_cpu: { e: emulation, m: true, x: true, c: false },
        interrupt_events: [{ before_address: checkpoint, kind: "nmi" }],
      },
    );
    const edge = g.edges.find((e) => e.kind === "return");
    assert.equal(edge.frame_index, null);
    assert.equal(edge.stack_reads.length, 3);
    assert.equal(edge.target_address, emulation ? null : checkpoint);
    assert.equal(g.call_frames[0].stack_indices.length, emulation ? 3 : 4);
  }

  const projectedPrefix = nativePartial(255, 0x100);
  const projected = await run(
    "projected-status",
    [[0x808000, [...projectedPrefix, 0x08, 0x38, 0xfb, 0x28, 0xdb]]],
    { initial_interrupt_disable: false, initial_decimal_mode: true },
  );
  const projectedChange = projected.g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
  );
  assert.equal(projectedChange.facts_after.stack_height, 1);
  assert.equal(projectedChange.facts_after.sp_bits, null);
  assert.equal(projectedChange.facts_after.sp_domain, null);
  const projectedPull = projected.g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "PLP",
  );
  assert.equal(projectedPull.facts_after.decimal_mode, true);
  assert.equal(projectedPull.facts_after.interrupt_disable, false);
  assert.equal(projectedPull.instruction.context_after.c, false);
  assert.equal(projectedPull.data_reads.length, 0);
  const commonNmiPrefix = [
    ...copy(0x7e0700, [0xfb, 0xfb, 0x40]),
    ...copy(0x7e0900, [0xea, 0x6b]),
    ...nativePartial(),
    0xcf,
    0x40,
    0x21,
    0,
    0xfb,
  ];
  const commonNmiContinuation = 0x808000 + commonNmiPrefix.length + 4;
  const commonNmi = await run(
    "common-nmi",
    [
      [0x808000, [...commonNmiPrefix, 0x22, 0, 9, 0x7e, 0xdb]],
      [0xa000, [0x5c, 0, 7, 0x7e]],
      [0xffea, [0, 0xa0]],
      [0xfffa, [0, 0xa0]],
    ],
    {
      initial_interrupt_disable: false,
      interrupt_events: [{ before_address: 0x7e0900, kind: "nmi" }],
    },
  );
  assert.equal(commonNmi.g.call_frames.length, 4);
  assert.deepEqual(
    commonNmi.g.call_frames.slice(0, 2).map((f) => [f.model, f.parent_frame]),
    [
      ["opaque-native", null],
      ["opaque-emulation", null],
    ],
  );
  assert.deepEqual(
    new Set(commonNmi.g.call_frames.slice(2).map((f) => f.model)),
    new Set(["opaque-native", "opaque-emulation"]),
  );
  const hardwareReturns = commonNmi.g.edges.filter(
    (e) => e.kind === "return" && e.target_address === 0x7e0900,
  );
  assert.equal(hardwareReturns.length, 2);
  for (const edge of hardwareReturns) {
    const frame = commonNmi.g.call_frames[edge.frame_index];
    assert.equal(frame.kind, "rti");
    assert.notEqual(frame.parent_frame, null);
    const parent = commonNmi.g.call_frames[frame.parent_frame];
    assert.equal(parent.parent_frame, null);
    assert.equal(frame.model, parent.model);
  }
  assert.equal(
    commonNmi.g.edges.filter(
      (e) =>
        e.kind === "return" &&
        e.frame_index !== null &&
        commonNmi.g.call_frames[e.frame_index].parent_frame === null &&
        e.target_address === commonNmiContinuation &&
        e.admission === "followed",
    ).length,
    2,
  );

  for (const hdma of [false, true])
    for (const alias of [false, true]) {
      const name = `${hdma ? "hdma" : "dma"}-${alias ? "alias" : "code"}`;
      const destination = alias ? 0x1ed : 0x0a00;
      const handler = [
        ...(hdma ? [] : store(0x420b, 1)),
        ...(alias ? [] : [0x20, 0, 0x0a]),
        0x6b,
      ];
      const prefix = [
        ...copy(0x7e0900, handler),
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
        ...nativePartial(1, 0x1ee),
        0xcf,
        0x40,
        0x21,
        0,
        0xfb,
      ];
      const continuation = 0x808000 + prefix.length + 4;
      const result = await run(
        name,
        [
          [0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]],
          [0x809400, hdma ? [1, 0x60, 0] : [0x60]],
        ],
        {
          hdma_events: hdma
            ? ["frame-start", "scanline"].map((kind) => ({
                before_address: 0x7e0900,
                kind,
              }))
            : [],
        },
      );
      const { g } = result,
        transfer = g.states.find((s) =>
          hdma
            ? s.status === "hdma-step" && s.hdma_step.kind === "transfer"
            : s.status === "dma-transfer",
        );
      assert.deepEqual(
        g.call_frames.slice(0, 2).map((f) => [f.model, f.parent_frame]),
        [
          ["opaque-native", null],
          ["opaque-emulation", null],
        ],
      );
      const transfers = g.states.filter((s) =>
        hdma
          ? s.status === "hdma-step" && s.hdma_step.kind === "transfer"
          : s.status === "dma-transfer",
      );
      assert.deepEqual(
        transfers.map((s) => s.context.e),
        [false, true],
      );
      for (const s of transfers) {
        assert.equal(
          s.facts_after.frame_index,
          alias ? null : s.facts.frame_index,
        );
        assert.equal(s.facts_after.stack_height, alias ? 0 : 3);
      }
      if (alias) {
        const edges = g.edges.filter((e) => e.kind === "return");
        assert.equal(edges.length, 2);
        for (const edge of edges) {
          assert.equal(edge.frame_index, null);
          assert.equal(edge.target_address, null);
        }
        assert.equal(decoded(g, continuation).length, 0);
      } else {
        const children = decoded(g, 0x7e0a00);
        assert.equal(children.length, 2);
        for (const child of children) {
          const writer =
            g.ram_writes[child.instruction.source_bytes[0].write_index];
          assert.deepEqual(writer.source, { kind: "data", read_index: 0 });
          assert.equal(
            writer.state_index,
            transfers.find((s) => s.context.e === child.context.e).index,
          );
        }
        for (const frame of g.call_frames.slice(2)) {
          assert.notEqual(frame.parent_frame, null);
          assert.equal(frame.model, g.call_frames[frame.parent_frame].model);
        }
        const edges = g.edges.filter(
          (e) =>
            e.kind === "return" &&
            e.frame_index !== null &&
            g.call_frames[e.frame_index].parent_frame === null,
        );
        assert.equal(edges.length, 2);
        for (const edge of edges) {
          assert.equal(edge.target_address, continuation);
          assert.equal(edge.admission, "followed");
        }
        if (hdma)
          cutoffs.push({
            ...result,
            boundary: transfer,
            child: 0x7e0a00,
            name: "hdma-code",
          });
      }
    }

  const pivotPrefix = [
    ...copy(0x7e0900, [...nativePartial(0x10, 0x1e0), 0x6b]),
    ...nativePartial(0x10, 0x1e3),
  ];
  const pivot = await run("independent-pivot", [
    [0x808000, [...pivotPrefix, 0x22, 0, 9, 0x7e, 0xdb]],
  ]);
  const setter = pivot.g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.instruction.mnemonic === "TCS" &&
      s.address >= 0x7e0900 &&
      s.address < 0x7e0a00,
  );
  assert.equal(setter.facts_after.stack_height, 0);
  assert.equal(
    pivot.g.edges.find((e) => e.kind === "return").frame_index,
    null,
  );
  const highPrefix = copy(0x7e0900, [0x38, 0xfb, 0x6b]);
  const high = await run(
    "different-page",
    [[0x808000, [...highPrefix, 0x22, 0, 9, 0x7e, 0xdb]]],
    { initial_stack_pointer: 0x1ff0 },
  );
  const highChange = decoded(high.g, 0x7e0901)[0];
  assert.equal(highChange.facts_after.stack_height, 3);
  assert.equal(highChange.facts_after.frame_index, 0);
  assert.deepEqual(
    high.g.call_frames[0].stack_indices.map(
      (index) => high.g.stack_bytes[index].physical_address,
    ),
    [0x1ff0, 0x1fef, 0x1fee],
  );
  assert.equal(high.g.edges.find((e) => e.kind === "return").frame_index, null);
  assert.equal(
    high.g.edges.find((e) => e.kind === "return").target_address,
    null,
  );
  for (const { input, g: full, boundary, child, name } of cutoffs)
    for (const limit of [boundary.index, boundary.index + 1]) {
      const evidence = await invoke("discover-snes-code", {
        ...input,
        max_work_items: limit,
      });
      workflows++;
      assert.equal(evidence.parameters.max_work_items, limit);
      const g = evidence.normalized_result.discovery;
      assert.equal(g.termination, "work-limit", name);
      assert.equal(g.coverage.examined_states, limit);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(decoded(g, child).length, 0);
      if (limit > boundary.index)
        assert.deepEqual(
          g.states[boundary.index].facts_after,
          full.states[boundary.index].facts_after,
        );
    }
  return { ok: true, workflows, original_unchanged: true };
}
