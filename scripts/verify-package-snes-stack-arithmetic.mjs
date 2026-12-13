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
        mask & 255,
        mask >>> 8,
        0x09,
        base & 255,
        base >>> 8,
        0x1b,
        0xe2,
        0x30,
      ];
const decoded = (g, at) =>
  g.states.filter((s) => s.status === "decoded" && s.address === at);
const named = (g, mnemonic) =>
  g.states.find(
    (s) =>
      s.status === "decoded" &&
      s.address >= 0x7f0900 &&
      s.address < 0x7f0a00 &&
      s.instruction.mnemonic === mnemonic,
  );

/** Literal arithmetic differences and returns; no production ALU or stack planner imports. */
export async function verifyPackageSnesStackArithmetic(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, body, options = {}) => {
    const e = options.e ?? false;
    const prefix = [
      ...copy(0x7f0900, body),
      ...copy(0x7e0a00, options.child ?? [0x6b]),
      ...(options.code ?? []).flatMap(([at, bytes]) => copy(at, bytes)),
      ...(options.setup ?? []),
      ...(options.sp === undefined
        ? partial(e, options.mask ?? 15, options.base ?? 0x1e0)
        : []),
      ...(options.unknown ? [0xcf, 0x40, 0x21, 0, 0xfb] : []),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of [
      [0x808000, [...prefix, 0x22, 0, 9, 0x7f, 0xdb]],
      ...(options.pieces ?? []),
    ])
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-stack-arithmetic-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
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
    const edges = g.edges.filter(
      (edge) =>
        edge.kind === "return" &&
        g.states[edge.from_state].address === 0x7f0900 + body.length - 1,
    );
    if (options.noReturn) assert.equal(decoded(g, continuation).length, 0);
    else {
      assert.ok(edges.length > 0, `${name}: ${JSON.stringify(g.frontiers)}`);
      if (options.decimalSplit) {
        assert.equal(edges.length, 2);
        for (const edge of edges) {
          const decimal = g.states[edge.from_state].facts.decimal_mode;
          assert.notEqual(decimal, null);
          assert.equal(edge.frame_index, decimal ? null : 0);
          assert.equal(edge.target_address, decimal ? null : continuation);
          assert.equal(edge.admission, decimal ? "unresolved" : "followed");
        }
        assert.ok(
          decoded(g, continuation).every((s) => s.facts.decimal_mode === false),
        );
      } else if (options.carrySplit) {
        assert.equal(edges.length, 2);
        for (const edge of edges) {
          const state = g.states[edge.from_state];
          const origin =
            g.states[state.facts.stack_pointer_copies.a.origin_state];
          assert.equal(origin.instruction.mnemonic, "ADC");
          assert.notEqual(origin.context.c, null);
          assert.equal(edge.frame_index, origin.context.c ? null : 0);
          assert.equal(
            edge.target_address,
            origin.context.c ? null : continuation,
          );
          assert.equal(
            edge.admission,
            origin.context.c ? "unresolved" : "followed",
          );
        }
        const resumed = decoded(g, continuation);
        assert.equal(resumed.length, 1);
        assert.equal(
          g.states[resumed[0].facts.stack_pointer_copies.a.origin_state].context
            .c,
          false,
        );
      } else if (options.widthSplit) {
        assert.equal(edges.length, 2);
        for (const edge of edges) {
          const state = g.states[edge.from_state];
          assert.notEqual(state.context.m, null);
          assert.equal(edge.frame_index, state.context.m ? null : 0);
          assert.equal(
            edge.target_address,
            state.context.m ? null : continuation,
          );
          assert.equal(
            edge.admission,
            state.context.m ? "unresolved" : "followed",
          );
        }
        assert.ok(decoded(g, continuation).length > 0);
        assert.ok(decoded(g, continuation).every((s) => s.context.m === false));
      } else if (options.lost)
        assert.ok(
          edges.every(
            (edge) => edge.frame_index === null && edge.target_address === null,
          ),
          name,
        );
      else if (options.unknown) {
        assert.equal(edges.length, 2, name);
        assert.equal(new Set(edges.map((e) => e.frame_index)).size, 2);
        for (const edge of edges) {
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
          edges.every(
            (edge) =>
              edge.frame_index === 0 &&
              edge.target_address === continuation &&
              edge.admission === "followed",
          ),
          name,
        );
        assert.ok(decoded(g, continuation).length > 0, name);
      }
    }
    return { name, g, input, continuation };
  };
  const byte = await run("native-byte", [0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0x6b], {
    root: {
      initial_condition_flags: { negative: null, zero: null, overflow: true },
    },
  });
  assert.equal(named(byte.g, "DEC").instruction.context_after.c, false);
  assert.equal(named(byte.g, "INC").instruction.context_after.c, false);
  assert.equal(named(byte.g, "INC").facts_after.condition_flags.overflow, true);
  assert.equal(
    named(byte.g, "DEC").facts_after.stack_pointer_copies.a.offset,
    0,
  );
  assert.equal(
    named(byte.g, "INC").facts_after.stack_pointer_copies.a.offset,
    1,
  );
  assert.equal(
    named(byte.g, "INC").facts_after.stack_pointer_copies.a.width,
    8,
  );
  cutoffs.push({ ...byte, boundary: named(byte.g, "INC"), child: 0x7f0904 });
  await run(
    "native-word",
    [0xc2, 0x20, 0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0xe2, 0x20, 0x6b],
  );
  await run("emulation-byte", [0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0x6b], {
    e: true,
  });
  await run("unknown-e", [0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0x6b], {
    unknown: true,
  });
  await run("x-word", [0xc2, 0x10, 0xba, 0x08, 0xca, 0xe8, 0x9a, 0x6b]);
  await run("x-byte", [0xba, 0x08, 0xca, 0xe8, 0x9a, 0x6b], { e: true });
  await run(
    "y-word",
    [0xc2, 0x10, 0xba, 0x9b, 0x08, 0x88, 0xc8, 0xbb, 0x9a, 0x6b],
  );
  const wrap = await run(
    "native-byte-wrap",
    [0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0x6b],
    { sp: 0x103 },
  );
  assert.equal(
    named(wrap.g, "DEC").facts_after.stack_pointer_copies.a.offset,
    256,
  );
  assert.equal(
    named(wrap.g, "DEC").facts_after.stack_pointer_copies.a.width,
    16,
  );
  await run("emulation-wrap", [0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0x6b], {
    e: true,
    sp: 0x103,
  });
  const carry = await run(
    "carry-borrow",
    [
      0xc2, 0x20, 0x3b, 0x08, 0x38, 0x69, 0, 0, 0x18, 0xe9, 0, 0, 0x1b, 0xe2,
      0x20, 0x6b,
    ],
  );
  assert.equal(
    named(carry.g, "ADC").facts_after.stack_pointer_copies.a.offset,
    2,
  );
  assert.equal(
    named(carry.g, "SBC").facts_after.stack_pointer_copies.a.offset,
    1,
  );
  cutoffs.push({ ...carry, boundary: named(carry.g, "ADC"), child: 0x7f0908 });
  const memory = await run(
    "ram-constant",
    [
      0xc2, 0x20, 0x3b, 0x08, 0x18, 0x6f, 0, 0x0b, 0x7e, 0x38, 0xef, 0, 0x0b,
      0x7e, 0x1b, 0xe2, 0x20, 0x6b,
    ],
    { code: [[0x7e0b00, [0x34, 0x12]]] },
  );
  assert.equal(
    named(memory.g, "ADC").facts_after.stack_pointer_copies.a.offset,
    0x1235,
  );
  assert.ok(
    named(memory.g, "ADC").data_reads.every(
      (read) => read.source === "ram" && read.write_index !== null,
    ),
  );
  const uncertainCarry = await run(
    "unknown-carry",
    [
      0xc2, 0x20, 0x3b, 0x08, 0xcf, 0x40, 0x21, 0, 0x69, 0, 0, 0x1b, 0xe2, 0x20,
      0x6b,
    ],
    { carrySplit: true },
  );
  assert.equal(
    named(uncertainCarry.g, "ADC").facts.stack_pointer_copies.a.offset,
    1,
  );
  const carryOps = uncertainCarry.g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "ADC",
  );
  assert.deepEqual(
    carryOps.map((s) => [
      s.context.c,
      s.facts_after.stack_pointer_copies.a.offset,
    ]),
    [
      [false, 1],
      [true, 2],
    ],
  );
  for (const s of carryOps)
    assert.equal(s.facts_after.stack_pointer_copies.a.origin_state, s.index);
  for (const decimal of [true, null]) {
    const result = await run(
      decimal ? "decimal-partial" : "unknown-decimal",
      [0x3b, 0x08, 0x18, 0x69, 0, 0x1b, 0x6b],
      {
        lost: decimal === true,
        decimalSplit: decimal === null,
        root: { initial_decimal_mode: decimal },
      },
    );
    const ops = result.g.states.filter(
      (s) => s.status === "decoded" && s.instruction.mnemonic === "ADC",
    );
    assert.equal(ops.length, decimal === null ? 2 : 1);
    for (const s of ops) {
      if (s.facts.decimal_mode)
        assert.equal(s.facts_after.stack_pointer_copies?.a ?? null, null);
      else
        assert.deepEqual(s.facts_after.stack_pointer_copies, {
          ...s.facts.stack_pointer_copies,
          a: { ...s.facts.stack_pointer_copies.a, origin_state: s.index },
        });
    }
  }
  const decimal = await run(
    "decimal-known-low",
    [0x3b, 0x08, 0x18, 0x69, 1, 0x38, 0xe9, 1, 0x1b, 0x6b],
    { mask: 0x0f00, base: 0x0c, root: { initial_decimal_mode: true } },
  );
  assert.equal(
    named(decimal.g, "ADC").facts_after.stack_pointer_copies.a.offset,
    8,
  );
  assert.equal(
    named(decimal.g, "ADC").facts_after.stack_pointer_copies.a.width,
    16,
  );
  assert.equal(
    named(decimal.g, "SBC").facts_after.stack_pointer_copies.a.offset,
    1,
  );
  const sharedDecimal = await run(
    "decimal-shared",
    [0x3b, 0x08, 0x18, 0x69, 0, 0x1b, 0x6b],
    { mask: 0x0f00, base: 0x15, root: { initial_decimal_mode: null } },
  );
  assert.equal(
    named(sharedDecimal.g, "ADC").facts_after.stack_pointer_copies.a.width,
    16,
  );
  const sharedOps = sharedDecimal.g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "ADC",
  );
  assert.deepEqual(
    sharedOps.map((s) => s.facts.decimal_mode),
    [false, true],
  );
  for (const s of sharedOps)
    assert.deepEqual(s.facts_after.stack_pointer_copies, {
      ...s.facts.stack_pointer_copies,
      a: { ...s.facts.stack_pointer_copies.a, origin_state: s.index },
    });
  assert.equal(
    sharedDecimal.g.stack_bytes.find((b) => b.role === "status")
      .status_decimal_mode,
    null,
  );
  const wideDecimal = await run(
    "decimal-word",
    [
      0xc2, 0x20, 0x3b, 0x08, 0x18, 0x69, 1, 0, 0x38, 0xe9, 1, 0, 0x1b, 0xe2,
      0x20, 0x6b,
    ],
    { sp: 0x109c, root: { initial_decimal_mode: true } },
  );
  assert.equal(
    named(wideDecimal.g, "ADC").facts_after.stack_pointer_copies.a.offset,
    0x68,
  );
  await run(
    "neutral-bits",
    [
      0xc2, 0x20, 0x3b, 0x08, 0x29, 0xff, 0xff, 0x09, 0, 0, 0x49, 0, 0, 0x1b,
      0xe2, 0x20, 0x6b,
    ],
  );
  const neutralByte = await run(
    "neutral-byte",
    [0x3b, 0x08, 0x29, 255, 0x09, 0, 0x49, 0, 0x1b, 0x6b],
    { mask: 0x1f0f, base: 0xe3 },
  );
  assert.equal(
    named(neutralByte.g, "AND").facts_after.stack_pointer_copies.a.width,
    16,
  );
  const partialOperandBody = [
    0xc2, 0x20, 0x3b, 0x08, 0x18, 0x6f, 0, 0x0b, 0x7e, 0x38, 0xfb, 0x1b, 0x6b,
  ];
  const low = await run("operand-low", partialOperandBody, {
    code: [[0x7e0b00, [0]]],
  });
  assert.equal(named(low.g, "ADC").facts_after.stack_pointer_copies.a.width, 8);
  await run("operand-unknown", partialOperandBody, {
    code: [[0x7e0b01, [0]]],
    lost: true,
  });
  await run("destructive-mask", [0x3b, 0x08, 0x29, 0xf0, 0x1b, 0x6b], {
    lost: true,
  });
  const neutralLow = await run(
    "neutral-low",
    [0xc2, 0x20, 0x3b, 0x08, 0x2f, 0, 0x0b, 0x7e, 0x38, 0xfb, 0x1b, 0x6b],
    { code: [[0x7e0b00, [0xff]]] },
  );
  assert.equal(
    named(neutralLow.g, "AND").facts_after.stack_pointer_copies.a.width,
    8,
  );
  const moved = await run(
    "mvn-counter",
    [
      0xc2, 0x30, 0xa2, 0, 0x94, 0xa0, 0, 0x0b, 0x3b, 0x54, 0x7e, 0x80, 0x1a,
      0x1b, 0xe2, 0x30, 0x6b,
    ],
    { sp: 3, pieces: [[0x809400, [0xea]]] },
  );
  assert.equal(
    named(moved.g, "MVN").facts_after.stack_pointer_copies.a.offset,
    65535,
  );
  assert.equal(named(moved.g, "MVN").facts_after.a_low, 255);
  assert.equal(named(moved.g, "MVN").facts_after.a_high, 255);
  const backward = await run(
    "mvp-indices",
    [
      0xc2, 0x30, 0xba, 0x9b, 0xa9, 0, 0, 0x44, 0x7e, 0x80, 0xe8, 0x9a, 0xe2,
      0x30, 0x6b,
    ],
    { sp: 0x1f0 },
  );
  assert.equal(
    named(backward.g, "MVP").facts_after.stack_pointer_copies.x.offset,
    65535,
  );
  assert.equal(
    named(backward.g, "MVP").facts_after.stack_pointer_copies.y.offset,
    65535,
  );
  assert.equal(
    named(backward.g, "MVP").facts_after.stack_pointer_copies.a,
    null,
  );
  const loop = await run("balanced-loop", [0x3b, 0x3a, 0x1a, 0x80, 0xfc], {
    noReturn: true,
  });
  assert.ok(loop.g.coverage.examined_states < 100);
  assert.equal(loop.g.call_frames.length, 1);
  const point = await run(
    "known-target",
    [0x3b, 0xf0, 1, 0xdb, 0x08, 0x3a, 0x1a, 0x1b, 0x6b],
    { mask: 15, base: 3 },
  );
  assert.equal(named(point.g, "TCS").facts_after.sp_value, 0);
  assert.equal(named(point.g, "TCS").facts_after.sp_domain, null);
  assert.ok(
    point.g.stack_bytes
      .slice(0, 3)
      .every((byte) => byte.physical_address === null),
  );
  const locatedStatus = point.g.stack_bytes.find(
    (byte) => byte.role === "status",
  );
  assert.equal(locatedStatus.physical_address, 0);
  assert.equal(named(point.g, "PHP").facts.sp_value, 0);
  assert.ok(
    point.g.ram_writes.some(
      (write) =>
        write.source.kind === "stack" &&
        write.source.stack_index === locatedStatus.index &&
        write.cpu_address === 0,
    ),
  );
  const unknownWidthBody = [0x8b, 0x3b, 0x28, 0x1a, 0x1b, 0x6b];
  const commonWidth = await run("unknown-width-common", unknownWidthBody, {
    mask: 0x0f00,
    base: 0xf3,
    root: { initial_data_bank: null },
  });
  const commonOps = commonWidth.g.states.filter(
    (s) => s.status === "decoded" && s.address === 0x7f0903,
  );
  assert.deepEqual(commonOps.map((s) => s.context.m).sort(), [false, true]);
  for (const s of commonOps) {
    assert.equal(s.facts_after.stack_pointer_copies.a.width, 16);
    assert.equal(s.facts_after.stack_pointer_copies.a.offset, 0);
  }
  cutoffs.push({
    ...commonWidth,
    boundary: named(commonWidth.g, "INC"),
    child: 0x7f0904,
  });
  const splitWidth = await run("unknown-width-wrap", unknownWidthBody, {
    mask: 0x0f00,
    base: 3,
    root: { initial_data_bank: null },
    widthSplit: true,
  });
  const wrapOps = splitWidth.g.states.filter(
    (s) => s.status === "decoded" && s.address === 0x7f0903,
  );
  assert.deepEqual(wrapOps.map((s) => s.context.m).sort(), [false, true]);
  for (const s of wrapOps) {
    assert.equal(s.facts_after.stack_pointer_copies.a.width, 16);
    assert.equal(
      s.facts_after.stack_pointer_copies.a.offset,
      s.context.m ? 0xff00 : 0,
    );
  }
  cutoffs.push({
    ...decimal,
    boundary: named(decimal.g, "ADC"),
    child: 0x7f0905,
  });
  for (const hdma of [false, true])
    for (const alias of [false, true]) {
      const destination = alias ? (hdma ? 0x1ec : 0x1ed) : 0x0a00;
      const body = [
        0x3b,
        0x5b,
        0x08,
        ...(hdma ? [] : store(0x420b, 1)),
        ...(alias ? [] : [0x20, 0, 0x0a]),
        0x7b,
        0x3a,
        0x1a,
        0x1b,
        0x6b,
      ];
      const result = await run(
        `${hdma ? "hdma" : "dma"}-${alias ? "alias" : "code"}`,
        body,
        {
          lost: alias,
          setup: [
            ...store(0x2181, destination & 255),
            ...store(0x2182, destination >>> 8),
            ...store(0x2183, alias ? 0 : 1),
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
                  before_address: 0x7f0903,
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
      assert.deepEqual(
        transfer.facts_after.stack_pointer_copies,
        transfer.facts.stack_pointer_copies,
      );
      if (alias) {
        assert.equal(transfer.facts_after.frame_index, null);
        assert.equal(transfer.facts_after.stack_height, hdma ? 0 : 1);
      } else {
        const child = decoded(result.g, 0x7f0a00)[0],
          writer =
            result.g.ram_writes[child.instruction.source_bytes[0].write_index];
        assert.equal(writer.state_index, transfer.index);
        assert.deepEqual(writer.source, { kind: "data", read_index: 0 });
        if (hdma)
          cutoffs.push({ ...result, boundary: transfer, child: 0x7f0a00 });
      }
    }
  for (const { name, e, kind, word } of [
    { name: "native-nmi", e: false, kind: "nmi", word: false },
    { name: "native-irq", e: false, kind: "irq", word: true },
    { name: "emulation-nmi", e: true, kind: "nmi", word: false },
    { name: "native-cop", e: false, kind: "cop", word: false },
  ]) {
    const software = kind === "cop";
    const handler = word
      ? [
          0xc2, 0x20, 0x3b, 0x08, 0x38, 0x69, 0, 0, 0x18, 0xe9, 0, 0, 0x1b,
          0xe2, 0x20, 0x22, 0, 0x0a, 0x7e, 0x40,
        ]
      : [0x3b, 0x08, 0x3a, 0x1a, 0x1b, 0x22, 0, 0x0a, 0x7e, 0x40];
    const result = await run(name, software ? [2, 0xea, 0x6b] : [0xea, 0x6b], {
      e,
      code: [[0x7f0700, handler]],
      pieces: [
        [0xa000, [0x5c, 0, 7, 0x7f]],
        [
          software ? 0xffe4 : e ? 0xfffa : kind === "irq" ? 0xffee : 0xffea,
          [0, 0xa0],
        ],
      ],
      root: {
        initial_decimal_mode: true,
        interrupt_events: software ? [] : [{ before_address: 0x7f0900, kind }],
      },
    });
    const rti = decoded(result.g, 0x7f0700 + handler.length - 1)[0];
    const edge = result.g.edges.find(
      (edge) => edge.kind === "return" && edge.from_state === rti.index,
    );
    assert.equal(edge.frame_index, 1);
    assert.equal(edge.target_address, software ? 0x7f0902 : 0x7f0900);
    assert.equal(rti.facts_after.interrupt_disable, false);
    assert.equal(rti.facts_after.decimal_mode, true);
    assert.equal(rti.instruction.context_after.c, false);
    const restored = decoded(result.g, word ? 0x7f070c : 0x7f0704)[0];
    assert.equal(restored.facts_after.frame_index, 1);
    assert.equal(restored.facts_after.stack_height, e ? 6 : 7);
    assert.deepEqual(
      result.g.call_frames.map((frame) => frame.parent_frame),
      [null, 0, 1],
    );
    if (name === "native-nmi")
      cutoffs.push({ ...result, boundary: rti, child: 0x7f0900 });
  }
  for (const { g, input, name, boundary, child } of cutoffs)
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
  assert.equal(workflows, 49);
  return { ok: true, workflows, original_unchanged: true };
}
