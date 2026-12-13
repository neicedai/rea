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
const pea = (word) => [0xf4, word & 255, word >>> 8];
// TSC sets word N/Z even with M=1; CMP #0 constrains its low byte while preserving the SP copy.
const bind = [0x3b, 0xc9, 0, 0xf0, 1, 0xdb, 0x1b];
const partial = (e, base) =>
  e
    ? [0xaf, 0x40, 0x21, 0, 0x29, 15, 0x09, base & 255, 0x1b]
    : [
        0xc2,
        0x20,
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        15,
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
const edgeAt = (g, at) =>
  g.edges.find(
    (edge) =>
      edge.kind === "return" && g.states[edge.from_state].address === at,
  );
const followed = (g, at, target, frame) => {
  const edge = edgeAt(g, at);
  assert.ok(edge, `Missing return at ${at.toString(16)}`);
  assert.equal(
    edge.admission,
    "followed",
    JSON.stringify({ at, edge, reads: g.states[edge.from_state].data_reads }),
  );
  assert.equal(edge.target_address, target);
  assert.equal(edge.frame_index, frame);
  assert.ok(decoded(g, target));
  return g.states[edge.from_state];
};
const located = (bytes, addresses) => {
  assert.deepEqual(
    bytes.map((b) => b.cpu_address),
    addresses,
  );
  assert.ok(bytes.every((b) => b.source === "stack" && b.access === "ram"));
};

/** Authored cartridges and literal bus/return expectations; no production stack or memory helpers. */
export async function verifyPackageSnesStackBinding(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, body, options = {}) => {
    const e = options.e ?? false;
    const prefix = [
      ...copy(0x7f0900, body),
      ...copy(0x7f0a00, [0x6b]),
      ...(options.code ?? []).flatMap(([at, bytes]) => copy(at, bytes)),
      ...(options.setup ?? []),
      ...partial(e, options.base ?? 0x103),
      ...(options.unknown ? [0xcf, 0x40, 0x21, 0, 0xfb] : []),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of [
      [
        0x808000,
        [
          ...prefix,
          ...(options.entryJump ? jump(0x7f0900) : call(0x7f0900)),
          0xdb,
        ],
      ],
      ...(options.pieces ?? []),
    ])
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-stack-binding-${name}.smc`);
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
        assert.equal(byte.physical_address, null);
    return { name, g, input, continuation };
  };
  for (const e of [false, true]) {
    const result = await run(
      e ? "emulation-rtl" : "native-rtl",
      [...bind, 0x6b],
      { e },
    );
    const returned = followed(result.g, 0x7f0907, result.continuation, 0);
    located(returned.data_reads, [0x101, 0x102, 0x103]);
    assert.equal(returned.facts.sp_value, 0x100);
    assert.equal(returned.facts_after.sp_value, 0x103);
    assert.equal(
      result.g.stack_bytes.every((byte) => byte.physical_address === null),
      true,
    );
    assert.equal(
      result.g.ram_writes.some((write) =>
        ["stack", "unowned-stack"].includes(write.source.kind),
      ),
      false,
    );
    cutoffs.push({ ...result, boundary: returned, child: result.continuation });
  }
  const common = await run("unknown-e-rtl", [...bind, 0x6b], { unknown: true });
  located(
    followed(common.g, 0x7f0907, common.continuation, 0).data_reads,
    [0x101, 0x102, 0x103],
  );
  const rts = await run("native-rts", [0x20, 0, 0x0a, 0xdb], {
    entryJump: true,
    base: 0x102,
    code: [[0x7f0a00, [...bind, 0x60]]],
  });
  located(followed(rts.g, 0x7f0a07, 0x7f0903, 0).data_reads, [0x101, 0x102]);

  for (const [name, e, kind] of [
    ["native-nmi", false, "nmi"],
    ["native-irq", false, "irq"],
    ["emulation-nmi", true, "nmi"],
    ["emulation-irq", true, "irq"],
  ]) {
    const handler = [...bind, ...(e ? [0x20, 0, 0x0a] : call(0x7f0a00)), 0x40];
    const rtiAddress = e ? 0x7f070a : 0x7f070b;
    const result = await run(name, [0xea, 0x6b], {
      e,
      base: e ? 0x106 : 0x107,
      code: [[0x7f0700, handler], ...(e ? [[0x7f0a00, [0x60]]] : [])],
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
    });
    followed(result.g, 0x7f0a00, rtiAddress, 2);
    const returned = followed(result.g, rtiAddress, 0x7f0900, 1);
    located(
      returned.data_reads,
      e ? [0x101, 0x102, 0x103] : [0x101, 0x102, 0x103, 0x104],
    );
    assert.equal(returned.facts_after.interrupt_disable, false);
    assert.equal(returned.facts_after.decimal_mode, true);
    assert.equal(returned.facts_after.frame_index, 0);
    assert.equal(returned.facts_after.stack_height, 3);
    assert.deepEqual(
      result.g.call_frames.map((frame) => frame.model),
      [
        e ? "opaque-emulation" : "opaque-native",
        e ? "opaque-emulation" : "opaque-native",
        "physical-wram",
      ],
    );
    followed(result.g, 0x7f0901, result.continuation, 0);
    if (name === "native-nmi")
      cutoffs.push({ ...result, boundary: returned, child: 0x7f0900 });
  }

  for (const route of ["absolute", "relative", "port", "indirect"]) {
    const op =
      route === "absolute"
        ? [0xaf, 1, 1, 0x7e]
        : route === "relative"
          ? [0xa3, 1]
          : route === "port"
            ? [0xaf, 0x80, 0x21, 0]
            : [0xa7, 1];
    const result = await run(
      `read-${route}`,
      [...pea(0xdbea), ...bind, ...op, 0xdb],
      {
        base: 0x105,
        setup:
          route === "port"
            ? [...store(0x2181, 1), ...store(0x2182, 1), ...store(0x2183, 0)]
            : [],
        root: route === "indirect" ? { initial_direct_page: 0x100 } : {},
      },
    );
    const state = decoded(result.g, 0x7f090a);
    assert.ok(state);
    if (route === "indirect") {
      assert.deepEqual(
        state.data_pointer.source_bytes.slice(0, 2).map((byte) => byte.value),
        [0xea, 0xdb],
      );
      located(state.data_pointer.source_bytes.slice(0, 2), [0x101, 0x102]);
    } else {
      assert.equal(state.facts_after.a_low, 0xea);
      const byte = state.data_reads[0];
      assert.equal(byte.source, "stack");
      assert.equal(byte.ram_offset, 0x101);
      assert.equal(byte.access, route === "port" ? "wram-port" : "ram");
      if (route === "port") assert.equal(state.facts_after.wram_address_low, 2);
    }
  }
  const sibling = await run(
    "sibling-positions",
    [
      0x3b, 0xc9, 0, 0xf0, 8, 0xc9, 4, 0xf0, 11, 0xdb, 0xea, 0xea, 0xea, 0x1b,
      0xaf, 1, 1, 0x7e, 0xdb, 0xea, 0x1b, 0xaf, 1, 1, 0x7e, 0xdb,
    ],
  );
  const left = decoded(sibling.g, 0x7f090e),
    right = decoded(sibling.g, 0x7f0915);
  assert.equal(left.facts.stack_index, right.facts.stack_index);
  assert.equal(left.facts.sp_value, 0x100);
  assert.equal(right.facts.sp_value, 0x104);
  located(left.data_reads, [0x7e0101]);
  assert.deepEqual(right.data_reads[0], {
    source: "ram",
    cpu_address: 0x7e0101,
    ram_offset: 0x101,
    write_index: null,
    value: null,
  });

  const status = await run("partial-status", [0x08, ...bind, 0x28, 0x6b], {
    base: 0x104,
    root: { initial_decimal_mode: true, initial_interrupt_disable: true },
  });
  const plp = decoded(status.g, 0x7f0908);
  located(plp.data_reads, [0x101]);
  assert.equal(plp.data_reads[0].value, null);
  assert.equal(plp.facts_after.interrupt_disable, true);
  assert.equal(plp.facts_after.decimal_mode, true);
  assert.deepEqual(plp.facts_after.condition_flags, {
    negative: false,
    zero: false,
    overflow: null,
  });
  followed(status.g, 0x7f0909, status.continuation, 0);

  const retired = await run("retired-byte", [
    ...bind,
    0x68,
    0x68,
    0x68,
    0xc2,
    0x20,
    0xa9,
    0,
    1,
    0x1b,
    0xe2,
    0x20,
    0xaf,
    1,
    1,
    0x7e,
    0xdb,
  ]);
  const oldRead = decoded(retired.g, 0x7f0912);
  assert.equal(oldRead.facts.stack_height, 0);
  assert.equal(oldRead.data_reads[0].source, "ram");
  assert.equal(oldRead.data_reads[0].value, null);
  const executable = await run(
    "execute-stack",
    [...pea(0xdbea), ...bind, ...jump(0x101)],
    { base: 0x105 },
  );
  for (const [at, mnemonic] of [
    [0x101, "NOP"],
    [0x102, "STP"],
  ]) {
    const state = decoded(executable.g, at);
    assert.equal(state.instruction.mnemonic, mnemonic);
    assert.equal(state.instruction.source_bytes[0].source, "stack");
  }
  cutoffs.push({
    ...executable,
    boundary: decoded(executable.g, 0x101),
    child: 0x102,
  });

  const moved = await run(
    "block-copy-code",
    [
      ...pea(0xdbea),
      ...bind,
      0xc2,
      0x30,
      0xa2,
      1,
      1,
      0xa0,
      0,
      0x0b,
      0xa9,
      1,
      0,
      0x54,
      0x7f,
      0,
      ...jump(0x7f0b00),
    ],
    { base: 0x105 },
  );
  const moves = moved.g.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "MVN",
  );
  assert.equal(moves.length, 2);
  for (const [i, state] of moves.entries()) {
    located(state.data_reads, [0x101 + i]);
    const write = moved.g.ram_writes[state.ram_writes[0]];
    assert.deepEqual(write.source, { kind: "data", read_index: 0 });
    assert.equal(write.value, i === 0 ? 0xea : 0xdb);
  }
  assert.equal(decoded(moved.g, 0x7f0b01).instruction.mnemonic, "STP");

  const staged = await run(
    "staged-pointer",
    [...pea(0x0a00), ...bind, 0xc2, 0x10, 0xa2, 1, 2, ...jump(0xfd)],
    {
      base: 0x105,
      code: [
        [0xfd, [0xfc, 0, 0]],
        [0x0a00, [0xdb]],
      ],
    },
  );
  const pointer = staged.g.indirect_pointers.find(
    (pointer) => pointer.base_address === 0x101,
  );
  assert.ok(pointer);
  const start = staged.g.states.find(
      (s) =>
        s.status === "stack-step" && s.stack_action === "start-instruction",
    ),
    push = staged.g.states.find(
      (s) => s.status === "stack-step" && s.stack_action === "push",
    );
  assert.ok(start && push);
  assert.equal(start.facts.sp_value, 0x100);
  assert.equal(start.facts_after.stack_anchor, null);
  assert.deepEqual(push.facts_after.stack_anchor, {
    sp_value: 0x100,
    e: false,
    stack_index: 4,
    stack_height: 5,
    origin_state: start.index,
    created_state: push.index,
  });
  located(pointer.source_bytes, [0x101, 0x102]);
  assert.deepEqual(
    pointer.source_bytes.map((byte) => byte.value),
    [0, 0x0a],
  );
  assert.equal(pointer.target_address, 0x0a00);
  assert.equal(staged.g.states[pointer.state_index].facts.sp_value, 0xfe);
  assert.ok(decoded(staged.g, 0x0a00));

  for (const alias of [false, true]) {
    const at = alias ? 0x101 : 0x100;
    const result = await run(alias ? "store-alias" : "store-disjoint", [
      ...bind,
      ...store(0x7e0000 + at, 0),
      0x6b,
    ]);
    if (alias) {
      const edge = edgeAt(result.g, 0x7f090d);
      assert.equal(edge.frame_index, null);
      assert.equal(edge.target_address, null);
      assert.equal(decoded(result.g, 0x7f090d).facts.stack_height, 0);
    } else followed(result.g, 0x7f090d, result.continuation, 0);
    if (alias) {
      const same = await run("store-same-value", [
        ...bind,
        ...store(0x7e0101, (result.continuation - 1) & 255),
        0x6b,
      ]);
      assert.equal(same.continuation, result.continuation);
      assert.equal(edgeAt(same.g, 0x7f090d).frame_index, null);
      assert.equal(decoded(same.g, 0x7f090d).facts.stack_height, 0);
    }
  }
  const wrapped = await run(
    "emulation-long-wrap",
    [...bind, ...call(0x7f0a00), 0x6b],
    { e: true },
  );
  const wrapReturn = decoded(wrapped.g, 0x7f0a00);
  assert.equal(edgeAt(wrapped.g, 0x7f0a00).target_address, null);
  assert.deepEqual(
    wrapReturn.data_reads.map((byte) => byte.cpu_address),
    [0x1fe, 0x1ff, 0x200],
  );

  const dma = await run(
    "dma-stack-data",
    [...pea(0xdbea), ...bind, ...store(0x420b, 1), 0x68, 0x68, 0x6b],
    {
      base: 0x105,
      setup: [
        ...store(0x4300, 0),
        ...store(0x4301, 0),
        ...store(0x4302, 1),
        ...store(0x4303, 1),
        ...store(0x4304, 0),
        ...store(0x4305, 2),
        ...store(0x4306, 0),
      ],
    },
  );
  const transfers = dma.g.states.filter((s) => s.status === "dma-transfer");
  assert.equal(transfers.length, 2);
  transfers.forEach((state, i) => located(state.data_reads, [0x101 + i]));
  followed(dma.g, 0x7f0912, dma.continuation, 0);

  const hdmaAt = 0x7f090d;
  const hdma = await run(
    "hdma-stack-table",
    [
      ...pea(0x0094),
      ...pea(1),
      ...bind,
      ...call(0x7f0b00),
      0x68,
      0x68,
      0x68,
      0x68,
      0x6b,
    ],
    {
      base: 0x107,
      setup: [
        ...store(0x2181, 0),
        ...store(0x2182, 0x0b),
        ...store(0x2183, 1),
        ...store(0x4300, 0x40),
        ...store(0x4301, 0x80),
        ...store(0x4302, 1),
        ...store(0x4303, 1),
        ...store(0x4304, 0),
        ...store(0x4307, 0x80),
        ...store(0x420c, 1),
      ],
      pieces: [[0x809400, [0x6b]]],
      root: {
        hdma_events: ["frame-start", "scanline"].map((kind) => ({
          before_address: hdmaAt,
          kind,
        })),
      },
    },
  );
  const tableReads = hdma.g.states
    .filter((s) => s.status === "hdma-step")
    .flatMap((s) => s.data_reads)
    .filter((b) => b.source === "stack");
  assert.deepEqual(
    tableReads.slice(0, 3).map((b) => [b.cpu_address, b.value]),
    [
      [0x101, 1],
      [0x102, 0],
      [0x103, 0x94],
    ],
  );
  followed(hdma.g, 0x7f0b00, 0x7f0911, 1);
  followed(hdma.g, 0x7f0915, hdma.continuation, 0);

  const prefetched = await run(
    "prefetch-overwrite",
    [
      ...pea(0xeadb),
      ...pea(0xea42),
      ...pea(0x0b8d),
      ...pea(0x01a9),
      ...bind,
      ...jump(0x101),
    ],
    {
      base: 0x10b,
      setup: [
        ...store(0x2181, 6),
        ...store(0x2182, 1),
        ...store(0x2183, 0),
        ...store(0x4300, 0),
        ...store(0x4301, 0x80),
        ...store(0x4302, 0),
        ...store(0x4303, 0x94),
        ...store(0x4304, 0x80),
        ...store(0x4305, 2),
        ...store(0x4306, 0),
      ],
      pieces: [[0x809400, [0xdb, 0xdb]]],
    },
  );
  const nop = decoded(prefetched.g, 0x106);
  assert.equal(nop.instruction.mnemonic, "NOP");
  assert.equal(nop.instruction.source_bytes[0].source, "stack");
  assert.equal(
    prefetched.g.prefetches[nop.facts.prefetch_index].byte.value,
    0xea,
  );
  assert.equal(decoded(prefetched.g, 0x107).instruction.mnemonic, "STP");
  assert.equal(
    decoded(prefetched.g, 0x107).instruction.source_bytes[0].source,
    "ram",
  );
  assert.equal(nop.facts.frame_index, null);
  cutoffs.push({
    ...prefetched,
    boundary: prefetched.g.states.find((s) => s.status === "dma-prefetch"),
    child: 0x106,
  });

  const unresolved = await run("unlocated", [0xaf, 1, 1, 0x7e, 0x6b]);
  assert.equal(decoded(unresolved.g, 0x7f0900).data_reads[0].source, "ram");
  assert.equal(decoded(unresolved.g, 0x7f0900).data_reads[0].value, null);
  for (const { name, g, input, boundary, child } of cutoffs)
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
  assert.equal(workflows, 36);
  return { ok: true, workflows, original_unchanged: true };
}
