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
const copy = (at, bytes) => bytes.flatMap((v, i) => store(at + i, v));
const partial = [
  0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x29, 255, 0, 0x09, 0, 0x1f, 0x1b, 0xe2,
  0x30,
];
const unknownStatus = [0xaf, 0x40, 0x21, 0, 0x48, 0x28];
const decoded = (g, at) =>
  g.states.filter((s) => s.status === "decoded" && s.address === at);

/** Literal width alternatives, never importing the production opcode or stack planners. */
export async function verifyPackageSnesStackWidth(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, pieces, extra = {}) => {
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of pieces)
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-stack-width-${name}.smc`);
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
    const input = { path, roots, max_work_items: 256 };
    const e = await invoke("discover-snes-code", input);
    workflows++;
    assert.deepEqual(e.parameters.roots, roots);
    assert.equal(e.parameters.path, path);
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
  for (const model of ["relative", "physical", "unknown-e"])
    for (const [operation, push, pull, flag] of [
      ["pha", 0x48, 0x68, "m"],
      ["phx", 0xda, 0xfa, "x"],
      ["phy", 0x5a, 0x7a, "x"],
    ]) {
      const name = `${model}-${operation}`;
      const prefix = [
        ...copy(0x7e0900, [push, pull, 0x6b]),
        ...(model === "relative" ? partial : []),
        ...unknownStatus,
      ];
      const continuation = 0x808000 + prefix.length + 4;
      const result = await run(
        name,
        [[0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]]],
        model === "relative"
          ? {}
          : {
              initial_stack_pointer: model === "physical" ? 0x1ff0 : 0x1f0,
              initial_cpu: {
                e: model === "physical" ? false : null,
                m: true,
                x: true,
                c: false,
              },
            },
      );
      const { g } = result;
      const checkpoint = g.states.find(
        (s) => s.status === "mode-condition" && s.address === 0x7e0900,
      );
      assert.equal(checkpoint.cause, "stack-width");
      assert.equal(checkpoint.flag, flag);
      assert.deepEqual(
        checkpoint.source_bytes.map((b) => b.value),
        [push],
      );
      assert.deepEqual(checkpoint.facts_after, checkpoint.facts);
      assert.equal(checkpoint.data_reads.length, 0);
      assert.equal(checkpoint.effects.length, 0);
      const operations = decoded(g, 0x7e0900);
      assert.deepEqual(
        operations.map((s) => [s.context.e, s.context[flag]]).sort(),
        model === "unknown-e"
          ? [
              [false, false],
              [false, true],
              [true, true],
            ]
          : [
              [false, false],
              [false, true],
            ],
      );
      assert.deepEqual(
        operations
          .map((s) => s.facts_after.stack_height - s.facts.stack_height)
          .sort(),
        model === "unknown-e" ? [1, 1, 2] : [1, 2],
      );
      const edges = g.edges.filter((e) => e.kind === "return");
      assert.equal(edges.length, model === "unknown-e" ? 3 : 2);
      assert.ok(
        edges.every(
          (e) =>
            e.target_address === continuation &&
            e.frame_index === (g.states[e.from_state].context.e ? 1 : 0) &&
            e.admission === "followed",
        ),
      );
      assert.equal(
        decoded(g, continuation).length,
        model === "unknown-e" ? 3 : 2,
      );
      assert.equal(
        g.call_frames[0].model,
        model === "relative" ? "opaque-native" : "physical-wram",
      );
      if (name === "relative-pha")
        cutoffs.push({ ...result, checkpoint, child: 0x7e0901, name });
    }

  for (const [name, opcode, flag] of [
    ["pla", 0x68, "m"],
    ["plx", 0xfa, "x"],
    ["ply", 0x7a, "x"],
  ]) {
    const prefix = [
      ...copy(0x7e0900, [0xf4, 0, 0x80, opcode, 0x6b]),
      ...partial,
      ...unknownStatus,
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const result = await run(name, [
      [0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]],
    ]);
    const { g } = result,
      checkpoint = g.states.find(
        (s) => s.status === "mode-condition" && s.address === 0x7e0903,
      );
    assert.equal(checkpoint.flag, flag);
    assert.equal(checkpoint.cause, "stack-width");
    const pulls = decoded(g, 0x7e0903);
    assert.deepEqual(
      pulls
        .map((s) => s.facts.stack_height - s.facts_after.stack_height)
        .sort(),
      [1, 2],
    );
    const edges = g.edges.filter((e) => e.kind === "return");
    assert.equal(edges.length, 2);
    assert.equal(
      edges.filter(
        (e) =>
          e.frame_index === 0 &&
          e.target_address === continuation &&
          e.admission === "followed",
      ).length,
      1,
    );
    assert.equal(
      edges.filter(
        (e) => e.frame_index === null && e.target_address !== continuation,
      ).length,
      1,
    );
    if (name === "pla")
      cutoffs.push({ ...result, checkpoint, child: 0x7e0904, name });
  }

  for (const name of ["nmi", "irq", "brk", "cop", "nmi-mixed"]) {
    const kind = name === "nmi-mixed" ? "nmi" : name;
    const mixed = name === "nmi-mixed";
    const prefix = [
      ...copy(
        0x7e0700,
        mixed
          ? [0x48, 0xda, 0x5a, 0x7a, 0xfa, 0x68, 0x20, 0, 9, 0x40]
          : [0x48, 0x68, 0x20, 0, 9, 0x40],
      ),
      ...copy(0x7e0900, [0x60]),
      ...partial,
      0xaf,
      0x40,
      0x21,
      0,
      0x29,
      0xfb,
      0x48,
      0x28,
    ];
    const checkpointAddress = 0x808000 + prefix.length,
      software = kind === "brk" || kind === "cop",
      continuation = checkpointAddress + (software ? 2 : 0);
    const result = await run(
      name,
      [
        [
          0x808000,
          [
            ...prefix,
            ...(software ? [kind === "brk" ? 0 : 2, 0x55] : []),
            0xdb,
          ],
        ],
        [0xa000, [0x5c, 0, 7, 0x7e]],
        ...[0xffea, 0xffee, 0xffe6, 0xffe4].map((at) => [at, [0, 0xa0]]),
      ],
      {
        interrupt_events: software
          ? []
          : [{ before_address: checkpointAddress, kind }],
      },
    );
    const { g } = result;
    const checkpoint = g.states.find(
      (s) =>
        s.status === "mode-condition" &&
        s.cause === "stack-width" &&
        s.address === 0x7e0700,
    );
    assert.ok(checkpoint, kind);
    const returns = g.edges.filter(
      (e) => e.kind === "return" && e.target_address === continuation,
    );
    assert.equal(returns.length, mixed ? 4 : 2, name);
    assert.ok(
      returns.every((e) => e.frame_index === 0 && e.admission === "followed"),
    );
    const childReturns = g.edges.filter(
      (e) =>
        e.kind === "return" &&
        e.target_address === (mixed ? 0x7e0709 : 0x7e0705),
    );
    assert.equal(childReturns.length, mixed ? 4 : 2);
    assert.ok(
      childReturns.every(
        (e) =>
          e.frame_index !== null &&
          e.frame_index !== 0 &&
          e.admission === "followed",
      ),
    );
    for (const state of decoded(g, continuation)) {
      assert.equal(state.facts.interrupt_disable, false);
      assert.equal(state.context.e, false);
      assert.equal(state.context.m, null);
    }
    if (name === "nmi")
      cutoffs.push({ ...result, checkpoint, child: 0x7e0701, name: kind });
  }

  for (const hdma of [false, true]) {
    const name = hdma ? "hdma" : "dma";
    const handler = [
      0x48,
      0x68,
      ...(hdma ? [] : [0xe2, 0x20, ...store(0x420b, 1)]),
      0x20,
      0,
      0x0a,
      0x6b,
    ];
    const prefix = [
      ...copy(0x7e0900, handler),
      ...store(0x2181, 0),
      ...store(0x2182, 0x0a),
      ...store(0x2183, 0),
      ...store(0x4300, 0),
      ...store(0x4301, 0x80),
      ...store(0x4302, 0),
      ...store(0x4303, 0x94),
      ...store(0x4304, 0x80),
      ...store(0x4305, 1),
      ...store(0x4306, 0),
      ...(hdma ? store(0x420c, 1) : []),
      ...partial,
      ...unknownStatus,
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
    const { g } = result;
    const children = decoded(g, 0x7e0a00);
    assert.equal(children.length, hdma ? 2 : 1);
    // Byte PLA preserves A.high; word PLA restores it from its owned saved byte.
    // MDMA's SEP unifies M, so equivalent high-copy histories can converge again.
    const highCopies = children.flatMap((s) =>
      s.facts.stack_pointer_copies?.a_high
        ? [s.facts.stack_pointer_copies.a_high]
        : [],
    );
    assert.equal(highCopies.length, children.length);
    for (const high of highCopies) {
      assert.equal(high.width, 16);
      assert.equal(high.offset, 5);
    }
    for (const child of children) {
      const byte = child.instruction.source_bytes[0],
        writer = g.ram_writes[byte.write_index];
      assert.equal(byte.source, "ram");
      assert.deepEqual(writer.source, { kind: "data", read_index: 0 });
      assert.equal(
        g.states[writer.state_index].status,
        hdma ? "hdma-step" : "dma-transfer",
      );
    }
    const returns = g.edges.filter(
      (e) => e.kind === "return" && e.target_address === continuation,
    );
    assert.equal(returns.length, hdma ? 2 : 1);
    assert.ok(
      returns.every((e) => e.frame_index === 0 && e.admission === "followed"),
    );
    if (hdma)
      cutoffs.push({
        ...result,
        checkpoint: g.states.find(
          (s) => s.status === "mode-condition" && s.address === 0x7e0900,
        ),
        child: 0x7e0a00,
        name,
      });
  }

  for (const byte of [false, true]) {
    const prefix = [
      ...copy(0x7e0900, [0x48, 0x68, 0x6b]),
      ...partial,
      ...(byte ? [0xe2, 0x20] : [0xc2, 0x20]),
    ];
    const { g } = await run(byte ? "known-byte" : "known-word", [
      [0x808000, [...prefix, 0x22, 0, 9, 0x7e, 0xdb]],
    ]);
    assert.equal(
      g.states.some(
        (s) => s.status === "mode-condition" && s.cause === "stack-width",
      ),
      false,
    );
    assert.equal(g.edges.find((e) => e.kind === "return").frame_index, 0);
  }

  for (const [name, sp] of [
    ["unqualified-sp", null],
    ["possible-io", 0x2100],
  ]) {
    const { g } = await run(name, [[0x808000, [0x48, 0x68, 0xdb]]], {
      initial_cpu: { e: false, m: null, x: true, c: false },
      ...(sp === null ? {} : { initial_stack_pointer: sp }),
    });
    assert.equal(
      g.states.filter(
        (s) => s.status === "mode-condition" && s.cause === "stack-width",
      ).length,
      1,
    );
    assert.equal(g.stack_bytes.length, 0);
    assert.equal(g.call_frames.length, 0);
    assert.ok(decoded(g, 0x808000).every((s) => s.ram_writes.length === 0));
  }

  const portPrefix = [
    ...copy(0x7e0600, [0x6b]),
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
    ...unknownStatus,
    0x7b,
    0x1b,
  ];
  const portAddress = 0x808000 + portPrefix.length;
  const port = await run(
    "port-read",
    [
      [
        0x808000,
        [
          ...portPrefix,
          0x68,
          0xc2,
          0x20,
          0xa9,
          0xf0,
          0x1f,
          0x1b,
          0xe2,
          0x20,
          0xaf,
          0x80,
          0x21,
          0,
          0x8f,
          0,
          7,
          0x7e,
          0x22,
          0,
          7,
          0x7e,
          0xdb,
        ],
      ],
    ],
    { initial_stack_pointer: 0x1ff0, initial_direct_page: 0x217e },
  );
  const pulls = decoded(port.g, portAddress);
  assert.equal(pulls.length, 2);
  for (const state of pulls) {
    assert.deepEqual(
      state.data_reads.map((b) => b.cpu_address),
      state.context.m ? [0x217f] : [0x217f, 0x2180],
    );
    assert.equal(state.facts_after.wram_address_low, state.context.m ? 0 : 1);
  }
  assert.equal(decoded(port.g, 0x7e0700).length, 1);
  assert.equal(
    port.g.edges.filter(
      (e) =>
        e.kind === "return" &&
        e.admission === "followed" &&
        e.frame_index !== null,
    ).length,
    1,
  );
  cutoffs.push({
    ...port,
    checkpoint: port.g.states.find(
      (s) => s.status === "mode-condition" && s.address === portAddress,
    ),
    child: 0x7e0700,
    name: "port-read",
  });
  cutoffs.push({
    ...port,
    checkpoint: pulls.find((s) => s.context.m === false),
    child: 0x7e0700,
    name: "port-word-effect",
  });

  const heldPrefix = [
    ...copy(0x7e0700, [0x8e, 0x0b, 0x42, 0x48, 0x68, 0x6b]),
    ...store(0x2181, 3),
    ...store(0x2182, 7),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0x94),
    ...store(0x4304, 0x80),
    ...store(0x4305, 1),
    ...store(0x4306, 0),
    ...partial,
    0xaf,
    0x40,
    0x21,
    0,
    0x29,
    0xef,
    0x09,
    0x10,
    0x48,
    0x28,
    0xa2,
    1,
  ];
  const heldContinuation = 0x808000 + heldPrefix.length + 4;
  const held = await run("prefetch", [
    [0x808000, [...heldPrefix, 0x22, 0, 7, 0x7e, 0xdb]],
    [0x809400, [0xea]],
  ]);
  assert.equal(held.g.prefetches.length, 1);
  assert.equal(held.g.prefetches[0].byte.value, 0x48);
  const heldCheckpoint = held.g.states.find(
    (s) => s.status === "mode-condition" && s.address === 0x7e0703,
  );
  assert.equal(heldCheckpoint.cause, "stack-width");
  assert.equal(heldCheckpoint.facts.prefetch_index, 0);
  assert.equal(heldCheckpoint.facts_after.prefetch_index, 0);
  assert.deepEqual(heldCheckpoint.source_bytes, [held.g.prefetches[0].byte]);
  const overwrite = held.g.ram_writes.find(
    (w) => w.ram_offset === 0x703 && w.value === 0xea,
  );
  assert.equal(held.g.states[overwrite.state_index].status, "dma-transfer");
  const heldOperations = decoded(held.g, 0x7e0703);
  assert.equal(heldOperations.length, 2);
  assert.ok(
    heldOperations.every(
      (s) =>
        s.instruction.mnemonic === "PHA" &&
        s.facts.prefetch_index === 0 &&
        s.facts_after.prefetch_index === null,
    ),
  );
  assert.equal(
    held.g.edges.filter(
      (e) =>
        e.kind === "return" &&
        e.frame_index === 0 &&
        e.target_address === heldContinuation &&
        e.admission === "followed",
    ).length,
    2,
  );
  cutoffs.push({
    ...held,
    checkpoint: heldCheckpoint,
    child: 0x7e0704,
    name: "prefetch",
  });

  for (const { input, g: full, checkpoint, child, name } of cutoffs)
    for (const limit of [checkpoint.index, checkpoint.index + 1]) {
      const evidence = await invoke("discover-snes-code", {
        ...input,
        max_work_items: limit,
      });
      workflows++;
      assert.equal(evidence.parameters.max_work_items, limit);
      const g = evidence.normalized_result.discovery;
      assert.equal(g.termination, "work-limit", name);
      assert.equal(g.coverage.examined_states, limit);
      assert.equal(decoded(g, child).length, 0);
      assert.ok(g.states.some((s) => s.status === "pending"));
      if (limit > checkpoint.index) {
        assert.deepEqual(
          g.states[checkpoint.index].facts_after,
          full.states[checkpoint.index].facts_after,
        );
        assert.deepEqual(
          g.states[checkpoint.index].data_reads,
          full.states[checkpoint.index].data_reads,
        );
      }
    }
  return { ok: true, workflows, original_unchanged: true };
}
