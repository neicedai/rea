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
const call = (at) => [0x22, at & 255, (at >>> 8) & 255, at >>> 16];
const pea = (word) => [0xf4, word & 255, word >>> 8];
const partial = (mask = 255, base = 0x1f00) => [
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
  g.states.find((s) => s.status === "decoded" && s.address === at);
const returned = (g, target, frame = null) => {
  const edge = g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.target_address === target &&
      e.admission === "followed",
  );
  assert.ok(edge, `Missing native return to ${target.toString(16)}`);
  assert.equal(edge.frame_index, frame);
  assert.ok(decoded(g, target));
  return edge;
};
const opaque = (g) => {
  assert.ok(g.stack_bytes.every((b) => b.physical_address === null));
  assert.ok(
    g.call_frames.every(
      (f) =>
        f.model ===
          (g.states[f.call_state].context.e
            ? "opaque-emulation"
            : "opaque-native") &&
        f.sp_before === null &&
        f.sp_after === null,
    ),
  );
  assert.equal(
    g.ram_writes.some(
      (w) => w.source.kind === "stack" || w.source.kind === "unowned-stack",
    ),
    false,
  );
};

/** Literal native word-stack programs and independent bus destinations; no production planner imports. */
export async function verifyPackageSnesNativeStack(invoke, workspace) {
  let workflows = 0;
  const cutoffs = [];
  const run = async (name, pieces, extra = {}) => {
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of pieces)
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-native-stack-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: false },
        initial_direct_page: 0x3120,
        initial_data_bank: 0x80,
        initial_interrupt_disable: false,
        initial_decimal_mode: true,
        initial_condition_flags: {
          negative: true,
          zero: false,
          overflow: true,
        },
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
    opaque(g);
    return { g, input };
  };

  for (const nested of [false, true]) {
    const child = nested
      ? [0x0b, 0x8b, 0x4b, 0xab, 0x20, 0, 0x0a, 0xab, 0x2b, 0x6b]
      : [0x6b];
    const prefix = [
      ...copy(0x7e0900, child),
      ...copy(0x7e0a00, [0x60]),
      ...partial(),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const result = await run(nested ? "nested" : "jsl", [
      [0x808000, [...prefix, ...call(0x7e0900), 0xdb]],
    ]);
    returned(result.g, continuation, 0);
    const resumed = decoded(result.g, continuation);
    assert.equal(resumed.facts.sp_value, null);
    const incoming = decoded(result.g, continuation - 4).facts.sp_bits;
    assert.deepEqual(
      [resumed.facts.sp_bits.known_mask, resumed.facts.sp_bits.value],
      [incoming.known_mask, incoming.value],
    );
    assert.equal(resumed.facts.d_value, 0x3120);
    assert.equal(resumed.facts.dbr_value, 0x80);
    if (nested) returned(result.g, 0x7e0907, 1);
    else
      cutoffs.push({
        ...result,
        boundary: decoded(result.g, continuation - 4),
        child: 0x7e0900,
        name: "jsl",
      });
  }

  for (const [name, before, body, target, values] of [
    ["pea", [], [...pea(0x80ff), 0x60], 0x808100, [0xff, 0x80]],
    ["per", [], [0x62, 0xed, 0, 0x60], 0x808100, [0xff, 0x80]],
    [
      "pei",
      [...store(0x7e0020, 0xff), ...store(0x7e0021, 0x80)],
      [0xd4, 0x20, 0x60],
      0x808100,
      [0xff, 0x80],
    ],
    ["raw-rtl", [], [0x4b, ...pea(0x80ff), 0x6b], 0x808100, [0xff, 0x80, 0x80]],
    [
      "raw-rti",
      [],
      [0x4b, ...pea(0x8100), 0xa9, 0x31, 0x48, 0x40],
      0x808100,
      [0x31, 0, 0x81, 0x80],
    ],
  ]) {
    const { g } = await run(
      name,
      [
        [0x808000, [...before, ...partial(), ...body]],
        [target, [0xdb]],
      ],
      { initial_direct_page: 0 },
    );
    const edge = returned(g, target);
    assert.deepEqual(
      edge.stack_reads.map((i) => g.stack_bytes[i].value),
      values,
      name,
    );
    assert.equal(g.call_frames.length, 0);
  }

  for (const { name, kind, hdma, alias } of [
    ...["nmi", "irq", "brk", "cop"].map((kind) => ({ name: kind, kind })),
    { name: "nmi-hdma", kind: "nmi", hdma: true },
    { name: "nmi-hdma-alias", kind: "nmi", hdma: true, alias: true },
  ]) {
    const handler = [0x0b, 0x8b, 0x4b, 0xab, 0x20, 0, 9, 0xab, 0x2b, 0x40];
    const prefix = [
      ...copy(0x7e0700, handler),
      ...(!hdma || alias
        ? copy(0x7e0900, hdma ? [0x60] : [0xa9, 0, 0x38, 0xb8, 0x60])
        : []),
      ...(hdma
        ? [
            ...store(0x2181, alias ? 0xec : 0),
            ...store(0x2182, alias ? 0x1f : 9),
            ...store(0x2183, 0),
            ...store(0x4300, 0),
            ...store(0x4301, 0x80),
            ...store(0x4302, 0),
            ...store(0x4303, 0x94),
            ...store(0x4304, 0x80),
            ...store(0x420c, 1),
          ]
        : []),
      ...partial(hdma ? 1 : 255, hdma ? 0x1fee : 0x1f00),
    ];
    const checkpoint = 0x808000 + prefix.length;
    const software = kind === "brk" || kind === "cop";
    const continuation = checkpoint + (software ? 2 : 0);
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
        [0xffea, [0, 0xa0]],
        [0xffee, [0, 0xa0]],
        [0xffe6, [0, 0xa0]],
        [0xffe4, [0, 0xa0]],
        [0x809400, [1, 0x60, 0]],
      ],
      {
        interrupt_events: software
          ? []
          : [{ before_address: checkpoint, kind }],
        hdma_events: hdma
          ? ["frame-start", "scanline"].map((kind) => ({
              before_address: 0x7e0700,
              kind,
            }))
          : [],
      },
    );
    returned(result.g, 0x7e0707, 1);
    if (alias) {
      const rti = result.g.edges.find(
        (e) =>
          e.from_state === decoded(result.g, 0x7e0709).index &&
          e.kind === "return",
      );
      assert.equal(rti.target_address, null);
      assert.equal(rti.frame_index, null);
      assert.equal(decoded(result.g, continuation), undefined);
      continue;
    }
    const edge = returned(result.g, continuation, 0);
    assert.equal(edge.stack_reads.length, 4);
    const resumed = decoded(result.g, continuation);
    assert.equal(resumed.facts.d_value, 0x3120);
    assert.equal(resumed.facts.dbr_value, 0x80);
    assert.equal(resumed.facts.interrupt_disable, false);
    assert.equal(resumed.facts.decimal_mode, true);
    assert.equal(resumed.context.e, false);
    assert.equal(resumed.context.c, false);
    assert.equal(resumed.facts.sp_value, null);
    assert.equal(
      result.g.stack_bytes[result.g.call_frames[0].stack_indices.at(-1)]
        .status_emulation_break,
      null,
    );
    if (name === "nmi")
      cutoffs.push({
        ...result,
        boundary: result.g.states.find((s) => s.status === "interrupt-entry"),
        child: 0x7e0700,
        name: kind,
      });
    if (name === "nmi-hdma") {
      const child = decoded(result.g, 0x7e0900);
      const writer =
        result.g.ram_writes[child.instruction.source_bytes[0].write_index];
      assert.deepEqual(writer.source, { kind: "data", read_index: 0 });
      const transfer = result.g.states[writer.state_index];
      assert.equal(transfer.status, "hdma-step");
      assert.deepEqual(
        transfer.data_reads.map((b) => [b.source, b.cpu_address, b.value]),
        [["rom", 0x809401, 0x60]],
      );
      cutoffs.push({
        ...result,
        boundary: result.g.states.find(
          (s) => s.status === "hdma-step" && s.hdma_step.kind === "transfer",
        ),
        child: 0x7e0900,
        name,
      });
    }
  }

  // SP is 1FEE/1FEF. The saved high byte is at 1FED/1FEE, never at 1FEF.
  // A same-value bank overwrite retires the old frame while preserving both PC bytes.
  for (const [name, destination, retain, opcode] of [
    ["bank-alias", 0x1fef, 2, 0x60],
    ["high-alias", 0x1fee, 1, 0x60],
    ["disjoint", 0x1ff0, 3, 0x6b],
  ]) {
    const prefix = partial(1, 0x1fee),
      continuation = 0x808000 + prefix.length + 4;
    const result = await run(name, [
      [0x808000, [...prefix, ...call(0x808200), 0xdb]],
      [0x808200, [...store(destination, 0x80), opcode]],
    ]);
    const write = decoded(result.g, 0x808202);
    assert.equal(write.facts_after.stack_height, retain, name);
    assert.equal(write.facts_after.frame_index, name === "disjoint" ? 0 : null);
    if (retain >= 2)
      returned(result.g, continuation, name === "disjoint" ? 0 : null);
    else
      assert.equal(
        result.g.edges.find((e) => e.kind === "return").target_address,
        null,
      );
    if (name === "bank-alias")
      cutoffs.push({ ...result, boundary: write, child: continuation, name });
  }

  for (const [name, mask, low, reads, retain] of [
    ["port-bank-alias", 2, 0xed, 2, 2],
    ["port-high-alias", 1, 0xee, 0, 1],
    ["port-disjoint", 2, 0xf0, 1, 3],
  ]) {
    const prefix = [
      ...store(0x2182, 0x1f),
      ...store(0x2183, 0),
      0xaf,
      0x40,
      0x21,
      0,
      0x29,
      mask,
      0x09,
      low,
      0x8f,
      0x81,
      0x21,
      0,
      ...partial(1, 0x1fee),
    ];
    const continuation = 0x808000 + prefix.length + 4;
    const result = await run(name, [
      [0x808000, [...prefix, ...call(0x808200), 0xdb]],
      [
        0x808200,
        [
          ...Array.from({ length: reads }, () => [0xaf, 0x80, 0x21, 0]).flat(),
          ...store(0x2180, 0x80),
          retain === 3 ? 0x6b : 0x60,
        ],
      ],
    ]);
    const write = decoded(result.g, 0x808202 + reads * 4);
    assert.equal(write.facts_after.stack_height, retain, name);
    assert.equal(write.facts_after.frame_index, retain === 3 ? 0 : null);
    if (retain >= 2) returned(result.g, continuation, retain === 3 ? 0 : null);
    else
      assert.equal(
        result.g.edges.find((e) => e.kind === "return").target_address,
        null,
      );
    assert.equal(write.ram_writes.length, 0);
    if (name === "port-bank-alias")
      assert.deepEqual(write.ram_invalidations[0].domain, {
        known_mask: 0x1fffd,
        offset: 0x1fef,
        span: 0,
      });
  }

  for (const hdma of [false, true])
    for (const alias of [false, true]) {
      const destination = alias ? 0x1fed : 0x0a00;
      const prefix = [
        ...copy(0x7e0900, [...(hdma ? [] : store(0x420b, 1)), 0x6b]),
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
        ...partial(1, 0x1fee),
      ];
      const continuation = 0x808000 + prefix.length + 4;
      const name = `${hdma ? "hdma" : "dma"}-${alias ? "alias" : "code"}`;
      const result = await run(
        name,
        [
          [
            0x808000,
            [
              ...prefix,
              ...call(0x7e0900),
              ...(alias ? [0xdb] : [...call(0x7e0a00), 0xdb]),
            ],
          ],
          [0x809400, hdma ? [1, 0x6b, 0] : [0x6b]],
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
      const transfer = result.g.states.find((s) =>
        hdma
          ? s.status === "hdma-step" && s.hdma_step.kind === "transfer"
          : s.status === "dma-transfer",
      );
      assert.ok(transfer, name);
      assert.equal(transfer.facts_after.frame_index, alias ? null : 0);
      if (alias) {
        assert.equal(transfer.facts_after.stack_height, 0);
        assert.equal(
          result.g.edges.find((e) => e.kind === "return").target_address,
          null,
        );
        assert.equal(decoded(result.g, continuation), undefined);
      } else {
        returned(result.g, continuation, 0);
        returned(result.g, continuation + 4, 1);
        assert.ok(
          decoded(result.g, 0x7e0a00).instruction.source_bytes.every(
            (b) => b.source === "ram" && b.write_index !== null,
          ),
        );
        if (hdma)
          cutoffs.push({
            ...result,
            boundary: transfer,
            child: 0x7e0a00,
            name,
          });
      }
    }

  for (const [name, prefix, extra] of [
    ["unknown-sp", [0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x1b, 0xe2, 0x30], {}],
    ["possible-io", partial(255, 0x2100), {}],
    ["underflow", partial(255, 0), {}],
    [
      "unknown-e",
      [0xaf, 0x40, 0x21, 0, 0x29, 0xf0, 0x09, 0x0e, 0x1b],
      { initial_cpu: { e: null, m: true, x: true, c: false } },
    ],
  ]) {
    const { g } = await run(
      name,
      [
        [0x808000, [...prefix, ...call(0x808200), 0xdb]],
        [0x808200, [0x6b]],
      ],
      extra,
    );
    if (name === "unknown-e") {
      assert.equal(g.stack_bytes.length, 3);
      assert.equal(g.call_frames.length, 1);
      assert.equal(g.call_frames[0].model, "opaque-emulation");
      assert.deepEqual(
        g.edges
          .filter((e) => e.kind === "return")
          .map((e) => [
            g.states[e.from_state].context.e,
            e.frame_index,
            e.target_address,
            e.admission,
          ]),
        [
          [false, null, null, "unresolved"],
          [true, 0, 0x80800d, "followed"],
        ],
      );
      continue;
    }
    assert.equal(g.stack_bytes.length, 0, name);
    assert.equal(g.call_frames.length, 0, name);
    assert.equal(
      g.edges.find((e) => e.kind === "return").target_address,
      null,
      name,
    );
  }
  for (const [name, body] of [
    ["pivot", [...partial(1, 0x1fee), 0x6b]],
    ["mode", [0x38, 0xfb, 0x6b]],
  ]) {
    const prefix = partial(1, 0x1fee),
      continuation = 0x808000 + prefix.length + 4;
    const { g } = await run(name, [
      [0x808000, [...prefix, ...call(0x808200), 0xdb]],
      [0x808200, body],
    ]);
    assert.equal(decoded(g, continuation), undefined, name);
    assert.equal(
      g.edges.find((e) => e.kind === "return").frame_index,
      null,
      name,
    );
  }

  for (const alias of [false, true]) {
    const address = alias ? 0x1f05 : 0x1f09;
    const prefix = [
      ...copy(0x7e0000 + address, call(0x808200)),
      ...partial(0xf0, 0x1f08),
    ];
    const { g } = await run(alias ? "late-alias" : "late-disjoint", [
      [0x808000, [...prefix, 0x5c, address & 255, address >>> 8, 0]],
      [0x808200, [0xdb]],
    ]);
    if (alias) {
      assert.equal(decoded(g, 0x808200), undefined);
      assert.ok(
        g.frontiers.some((f) => f.reason === "instruction-write-alias"),
      );
      assert.equal(g.call_frames.length, 0);
    } else {
      assert.ok(decoded(g, 0x808200));
      assert.equal(g.call_frames.length, 1);
    }
  }

  const bottom = await run("bottom-byte", [
    [0x808000, [...partial(0x100, 0), 0xa9, 0x42, 0x48, 0xa9, 0, 0x68, 0xdb]],
  ]);
  const popped = bottom.g.states.find(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "PLA",
  );
  assert.equal(popped.facts_after.a_low, 0x42);
  assert.equal(popped.data_reads.length, 0);
  assert.equal(popped.facts.sp_value, null);
  assert.equal(popped.facts_after.sp_value, null);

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
      assert.equal(decoded(g, child), undefined, name);
      if (limit > boundary.index)
        assert.deepEqual(
          g.states[boundary.index].facts_after,
          full.states[boundary.index].facts_after,
        );
    }
  return { ok: true, workflows, original_unchanged: true };
}
