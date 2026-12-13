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
const copy = (at, bytes) =>
  bytes.flatMap((value, offset) => store(at + offset, value));
const pea = (word) => [0xf4, word & 255, word >>> 8];
const partial = [0xad, 0x40, 0x21, 0x29, 0xf0, 0x09, 0x0e, 0x1b];
const decoded = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const opaque = (g) => {
  assert.ok(g.stack_bytes.every((b) => b.physical_address === null));
  assert.ok(
    g.call_frames.every(
      (f) =>
        f.model === "opaque-emulation" &&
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
const returned = (g, target, frame = null) => {
  const edge = g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.target_address === target &&
      e.admission === "followed",
  );
  assert.ok(edge, `Missing return to ${target.toString(16)}`);
  assert.equal(edge.frame_index, frame);
  assert.ok(decoded(g, target));
  return edge;
};

/** Literal partial-SP programs; no production decoder, planner, footprint or mapper imports. */
export async function verifyPackageSnesRelativeStack(invoke, workspace) {
  let workflows = 0,
    base,
    interruptBase,
    interruptDomainBase,
    dmaBase,
    hdmaBase;
  const run = async (name, pieces, extra = {}) => {
    const original = snesCartridgeFixture("headered");
    for (const [at, bytes] of pieces)
      original.set(bytes, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    const path = join(workspace, `literal-relative-stack-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: true, m: true, x: true, c: false },
        initial_direct_page: 0,
        initial_data_bank: 0,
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
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    assert.equal(evidence.parameters.path, path);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted", name);
    opaque(graph);
    return { graph, input };
  };

  for (const [name, before, body, values, target] of [
    ["pea", [], [...pea(0x80ff), 0x60], [0xff, 0x80], 0x808100],
    ["per", [], [0x62, 0xf4, 0, 0x60], [0xff, 0x80], 0x808100],
    [
      "pei",
      [...store(0x7e0020, 0xff), ...store(0x7e0021, 0x80)],
      [0xd4, 0x20, 0x60],
      [0xff, 0x80],
      0x808100,
    ],
    ["rtl", [], [0x4b, ...pea(0x80ff), 0x6b], [0xff, 0x80, 0x80], 0x808100],
    [
      "raw-rti",
      [],
      [...pea(0x8100), 0xa9, 0x31, 0x48, 0x40],
      [0x31, 0, 0x81],
      0x808100,
    ],
  ]) {
    const result = await run(name, [
      [0x808000, [...before, ...partial, ...body]],
      [target, [0xdb]],
    ]);
    const edge = returned(result.graph, target);
    assert.deepEqual(
      edge.stack_reads.map((i) => result.graph.stack_bytes[i].value),
      values,
      name,
    );
    assert.equal(decoded(result.graph, target).facts.sp_value, null);
    if (name === "pea") base = result;
  }
  for (const [name, body, extra, field, value] of [
    [
      "d",
      [0x0b, 0xa9, 0x99, 0x5b, 0x2b, 0xdb],
      { initial_direct_page: 0x3120 },
      "d_value",
      0x3120,
    ],
    [
      "bank",
      [0x8b, 0xa9, 0x7e, 0x48, 0xab, 0xab, 0xdb],
      { initial_data_bank: 0x80 },
      "dbr_value",
      0x80,
    ],
    ["program-bank", [0x4b, 0xab, 0xdb], {}, "dbr_value", 0x80],
  ]) {
    const { graph } = await run(
      name,
      [[0x808000, [...partial, ...body]]],
      extra,
    );
    const end = decoded(graph, 0x808000 + partial.length + body.length - 1);
    assert.ok(end, name);
    assert.equal(end.facts[field], value, name);
    assert.equal(end.facts.stack_height, 0);
    assert.equal(end.facts.sp_value, null);
  }
  const long = await run("jsl", [
    [0x808000, [...partial, 0x22, 0, 0x81, 0x81, 0xdb]],
    [0x818100, [0x6b]],
  ]);
  returned(long.graph, 0x80800c, 0);
  assert.equal(long.graph.call_frames[0].kind, "rtl");
  const repeated = await run("repeated", [
    [
      0x808000,
      [
        ...copy(0x7e0900, [0x6b]),
        0xad,
        0x40,
        0x21,
        0x29,
        1,
        0x09,
        0xee,
        0x1b,
        0x22,
        0,
        9,
        0x7e,
        0x22,
        0,
        9,
        0x7e,
        0x22,
        0,
        9,
        0x7e,
        0xdb,
      ],
    ],
  ]);
  for (const [index, target] of [0x808012, 0x808016, 0x80801a].entries())
    returned(repeated.graph, target, index);
  for (const call of repeated.graph.states.filter(
    (s) => s.status === "decoded" && s.instruction.mnemonic === "JSL",
  )) {
    assert.deepEqual(call.facts_after.sp_domain, {
      width: 8,
      known_mask: 0xfe,
      offset: 0xeb,
      span: 0,
      origin_state: call.index,
    });
    assert.equal(call.facts.sp_domain, null);
    assert.equal(call.facts.sp_bits.known_mask, 0xfe);
    assert.equal(call.facts.sp_bits.value, 0xee);
  }
  const branchPrefix = [
    ...copy(0x7e0900, [0x6b]),
    0xc2,
    0x20,
    0xad,
    0x40,
    0x21,
    0x29,
    3,
    0,
    0x09,
    0xec,
    1,
    0x5b,
    0xe2,
    0x20,
    0xad,
    0x40,
    0x21,
    0x29,
    0xcf,
    0x09,
    0x30,
    0x8f,
    0xf1,
    0x1f,
    0x7e,
    0x28,
    0x7b,
    0x1b,
  ];
  const branch = await run(
    "domain-join",
    [
      [
        0x808000,
        [
          ...branchPrefix,
          0x90,
          3,
          0x48,
          0x80,
          3,
          0x48,
          0x48,
          0x48,
          0x38,
          0xfb,
          0x22,
          0,
          9,
          0x7e,
          0xdb,
        ],
      ],
    ],
    {
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 0x1ff0,
    },
  );
  const joinedCalls = branch.graph.states.filter(
    (s) =>
      s.status === "decoded" &&
      s.address === 0x808000 + branchPrefix.length + 10,
  );
  assert.equal(joinedCalls.length, 2);
  assert.equal(branch.graph.call_frames.length, 2);
  assert.deepEqual(
    joinedCalls.map((s) => [s.facts.sp_bits.known_mask, s.facts.sp_bits.value]),
    [
      [0xf8, 0xe8],
      [0xf8, 0xe8],
    ],
  );
  assert.notDeepEqual(
    joinedCalls[0].facts.sp_domain,
    joinedCalls[1].facts.sp_domain,
  );
  assert.equal(
    branch.graph.edges.filter(
      (e) =>
        e.kind === "return" &&
        e.admission === "followed" &&
        e.target_address === 0x808000 + branchPrefix.length + 14,
    ).length,
    2,
  );
  for (const stale of [false, true]) {
    const spreadPrefix = [
      ...copy(0x7e0900, [0x6c, 6, 1]),
      ...copy(0x7e0a00, [0x60]),
      ...(stale ? copy(0x7e0106, [0, 0x0a]) : []),
      0xc2,
      0x20,
      0xad,
      0x40,
      0x21,
      0x29,
      0xf0,
      0,
      0x09,
      0,
      1,
      0x1b,
      0x28,
      ...Array(12).fill(0x48),
      0x38,
      0xfb,
      ...(!stale ? copy(0x7e0106, [0, 0x0a]) : []),
    ];
    const spread = await run(
      stale ? "spread-stale" : "spread",
      [[0x808000, [...spreadPrefix, 0x20, 0, 9, 0xdb]]],
      {
        initial_cpu: { e: false, m: true, x: true, c: false },
      },
    );
    if (stale) {
      assert.equal(spread.graph.indirect_pointers[0].target_address, null);
      assert.ok(
        spread.graph.indirect_pointers[0].source_bytes.every(
          (b) => b.source === "ram" && b.write_index === null,
        ),
      );
    } else {
      const transitions = spread.graph.states.filter(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "XCE",
      );
      assert.equal(transitions.length, 2);
      assert.deepEqual(
        transitions
          .map((s) => s.facts_after.sp_bits.value)
          .sort((a, b) => a - b),
        [5, 9],
      );
      for (const xce of transitions) {
        assert.equal(xce.facts_after.sp_domain, null);
        assert.deepEqual(xce.facts_after.sp_bits, {
          known_mask: 15,
          value: xce.facts_after.sp_bits.value,
          origin_state: xce.index,
        });
      }
      assert.ok(
        spread.graph.states.some(
          (s) =>
            s.status === "decoded" && s.facts_after.sp_domain?.width === 16,
        ),
      );
      returned(spread.graph, 0x808000 + spreadPrefix.length + 3, 0);
      const calls = spread.graph.states.filter(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "JSR",
      );
      assert.equal(calls.length, 2);
      assert.deepEqual(
        calls
          .map((s) => s.ram_invalidations.map((f) => [f.known_mask, f.value]))
          .sort(),
        [[[0x1ff0e, 0x104]], [[0x1ff0e, 0x108]]],
      );
      assert.ok(
        spread.graph.indirect_pointers[0].source_bytes.every(
          (b) => b.source === "ram" && b.write_index !== null,
        ),
      );
    }
  }
  const callCross = await run("call-cross", [
    [
      0x808000,
      [0xad, 0x40, 0x21, 0x29, 0xfd, 0x09, 2, 0x1b, 0x22, 0, 0x81, 0x81, 0xdb],
    ],
    [0x818100, [0x6b]],
  ]);
  assert.equal(callCross.graph.call_frames.length, 1);
  assert.equal(callCross.graph.stack_bytes.length, 3);
  assert.equal(decoded(callCross.graph, 0x80800c), undefined);
  assert.equal(
    callCross.graph.edges.find((e) => e.kind === "return").admission,
    "unresolved",
  );
  const trampoline = await run("caller", [
    [0x808000, [...partial, 0x20, 0, 0x82, 0xdb]],
    [0x808200, [...pea(0x82ff), 0x60]],
    [0x808300, [0x60]],
  ]);
  returned(trampoline.graph, 0x808300);
  returned(trampoline.graph, 0x80800b, 0);
  const retired = await run("retired", [
    [0x808000, [...partial, 0x20, 0, 0x82, 0xdb]],
    [
      0x808200,
      [0xad, 0x40, 0x21, 0x29, 0xf0, 0x09, 0x0c, 0x1b, ...pea(0x800a), 0x60],
    ],
  ]);
  returned(retired.graph, 0x80800b);
  assert.ok(
    retired.graph.edges.some(
      (e) =>
        e.kind === "call-continuation" &&
        e.frame_index === 0 &&
        e.admission === "unresolved",
    ),
  );
  const unknown = await run(
    "unknown-data",
    [[0x808000, [...partial, 0x0b, 0x60]]],
    { initial_direct_page: null },
  );
  const unresolved = unknown.graph.edges.find((e) => e.kind === "return");
  assert.equal(unresolved.admission, "unresolved");
  assert.deepEqual(unresolved.stack_reads, [1, 0]);
  assert.ok(unknown.graph.stack_bytes.every((b) => b.value === null));
  for (const [name, prefix, context] of [
    [
      "unknown-sp",
      [0xad, 0x40, 0x21, 0x1b],
      { e: true, m: true, x: true, c: false },
    ],
    ["unknown-e", partial, { e: null, m: true, x: true, c: false }],
    [
      "native",
      [0xad, 0x40, 0x21, 0x29, 0xf0, 1, 0x09, 0x0e, 1, 0x1b],
      { e: false, m: false, x: true, c: false },
    ],
  ]) {
    const { graph } = await run(
      name,
      [
        [0x808000, [...prefix, ...pea(0x80ff), 0x60]],
        [0x808100, [0xdb]],
      ],
      { initial_cpu: context },
    );
    if (name === "unknown-e") {
      assert.equal(graph.stack_bytes.length, 2);
      assert.equal(graph.call_frames.length, 0);
      assert.deepEqual(
        graph.edges
          .filter((e) => e.kind === "return")
          .map((e) => [
            graph.states[e.from_state].context.e,
            e.frame_index,
            e.target_address,
            e.admission,
          ]),
        [
          [false, null, null, "unresolved"],
          [true, null, 0x808100, "followed"],
        ],
      );
      continue;
    }
    assert.equal(graph.stack_bytes.length, name === "native" ? 2 : 0, name);
    if (name === "native") {
      returned(graph, 0x808100);
      continue;
    }
    assert.equal(decoded(graph, 0x808100), undefined, name);
    assert.equal(
      graph.edges.find((e) => e.kind === "return").admission,
      "unresolved",
      name,
    );
  }

  for (const correlated of [false, true])
    for (const kind of ["nmi", "irq", "brk", "cop"]) {
      const handler = [0x0b, 0x8b, 0x4b, 0xab, 0x20, 0, 9, 0xab, 0x2b, 0x40];
      const prefix = [
        ...copy(0x7e0700, handler),
        ...copy(0x7e0900, [0xa9, 0, 0x38, 0xb8, 0x60]),
        ...(correlated
          ? [0xad, 0x40, 0x21, 0x29, 1, 0x09, 0xee, 0x1b]
          : partial),
      ];
      const checkpoint = 0x8000 + prefix.length;
      const software = kind === "brk" || kind === "cop";
      const target = checkpoint + (software ? 2 : 0);
      const result = await run(
        correlated ? `${kind}-domain` : kind,
        [
          [
            0x8000,
            [
              ...prefix,
              ...(software ? [kind === "brk" ? 0 : 2, 0x55] : []),
              0xdb,
            ],
          ],
          [0xa000, [0x5c, 0, 7, 0]],
          [0xfffa, [0, 0xa0]],
          [0xfffe, [0, 0xa0]],
          [0xfff4, [0, 0xa0]],
        ],
        {
          address: 0x8000,
          initial_direct_page: 0x3120,
          initial_data_bank: 0x80,
          interrupt_events: software
            ? []
            : [{ before_address: checkpoint, kind }],
        },
      );
      returned(result.graph, 0x707, 1);
      returned(result.graph, target, 0);
      const resumed = decoded(result.graph, target);
      assert.equal(resumed.facts.d_value, 0x3120);
      assert.equal(resumed.facts.dbr_value, 0x80);
      assert.equal(resumed.facts.interrupt_disable, false);
      assert.equal(resumed.facts.decimal_mode, true);
      assert.equal(resumed.context.c, false);
      assert.deepEqual(resumed.facts.condition_flags, {
        negative: correlated ? true : null,
        zero: false,
        overflow: true,
      });
      const status =
        result.graph.stack_bytes[
          result.graph.call_frames[0].stack_indices.at(-1)
        ];
      assert.equal(status.value, correlated ? (software ? 0xf8 : 0xe8) : null);
      assert.equal(status.status_emulation_break, software);
      assert.deepEqual(status.status_condition_flags, {
        negative: correlated ? true : null,
        zero: false,
        overflow: true,
      });
      assert.equal(resumed.facts.sp_value, null);
      if (kind === "nmi" && !correlated) interruptBase = result;
      if (kind === "nmi" && correlated) interruptDomainBase = result;
    }

  for (const hdma of [false, true]) {
    const child = [...(hdma ? [] : store(0x420b, 1)), 0x20, 0, 0x0a, 0x6b];
    const prefix = [
      ...copy(0x7e0900, child),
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
      0xad,
      0x40,
      0x21,
      0x29,
      1,
      0x09,
      0xee,
      0x1b,
    ];
    const result = await run(
      hdma ? "hdma-domain" : "dma-domain",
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
    const { graph } = result;
    if (hdma) hdmaBase = result;
    else dmaBase = result;
    returned(graph, 0x808000 + prefix.length + 4, 0);
    assert.ok(decoded(graph, 0x7e0a00));
    assert.ok(
      graph.states.some(
        (s) =>
          s.status === (hdma ? "hdma-step" : "dma-transfer") &&
          s.facts.sp_domain !== null,
      ),
    );
  }

  for (const indexed of [false, true])
    for (const alias of [false, true]) {
      const at = indexed ? (alias ? 0x11c : 0x11d) : alias ? 0x11b : 0x11c;
      const payload = [
        ...(indexed ? [0xfc, 0x20, 0] : [0x22, 0, 9, 0x7e]),
        0xdb,
      ];
      const prefix = [
        ...copy(0x7e0000 + at, payload),
        ...copy(0x7e0900, [indexed ? 0x60 : 0x6b]),
        ...copy(0x7e0020, [0, 9]),
        ...partial,
        0xa2,
        0,
        0x5c,
        at & 255,
        at >>> 8,
        0,
      ];
      const { graph } = await run(
        `${indexed ? "indexed" : "long"}-${alias ? "alias" : "late"}`,
        [[0x808000, prefix]],
      );
      if (alias) {
        assert.equal(decoded(graph, at), undefined);
        assert.equal(graph.call_frames.length, 0);
        assert.ok(
          graph.states.some(
            (s) =>
              s.status === "frontier" &&
              s.address === at &&
              s.reason === "instruction-write-alias",
          ),
        );
      } else {
        assert.ok(decoded(graph, at));
        returned(graph, 0x120, 0);
        assert.equal(graph.call_frames.length, 1);
        assert.ok(decoded(graph, indexed ? 0x900 : 0x7e0900));
      }
    }
  const table = await run("table-alias", [
    [
      0x808000,
      [
        ...copy(0x7e0900, [0x60]),
        ...copy(0x7e012d, [0, 9]),
        ...partial,
        0xa2,
        0,
        0xfc,
        0x2d,
        1,
        0xdb,
      ],
    ],
  ]);
  assert.equal(table.graph.call_frames.length, 1);
  assert.equal(table.graph.indirect_pointers[0].target_address, null);
  assert.ok(
    table.graph.indirect_pointers[0].source_bytes.every(
      (b) => b.source === "ram" && b.value === null && b.write_index === null,
    ),
  );
  assert.equal(decoded(table.graph, 0x800900), undefined);
  for (const [name, mask, value, body, retained] of [
    ["last-write", 0xfe, 1, [...pea(0x80ff), 0x60], 2],
    ["push-cross", 0xfe, 0, [...pea(0x80ff), 0x60], 0],
    ["pull-cross", 0xfe, 1, [0x0b, 0x2b, 0xdb], 2],
    ["bank-cross", 0xf0, 0, [0x8b, 0xab, 0xdb], 1],
  ]) {
    const prefix = [0xad, 0x40, 0x21, 0x29, mask, 0x09, value, 0x1b];
    const { graph } = await run(
      name,
      [
        [0x808000, [...prefix, ...body]],
        [0x808100, [0xdb]],
      ],
      { initial_direct_page: 0x3120 },
    );
    assert.equal(graph.stack_bytes.length, retained, name);
    if (name === "last-write") returned(graph, 0x808100);
    else {
      assert.equal(
        graph.edges.some(
          (e) => e.kind === "return" && e.admission === "followed",
        ),
        false,
      );
      const last = graph.states.findLast((s) => s.status === "decoded");
      assert.equal(last.facts_after.stack_height, 0, name);
      if (name === "pull-cross") assert.equal(last.facts.d_value, null);
      if (name === "bank-cross") assert.equal(last.facts.dbr_value, null);
    }
  }
  for (const [selected, mnemonic, explicitTarget] of [
    [base, "PEA", 0x808100],
    [long, "JSL", 0x80800c],
    [long, "RTL", 0x80800c],
    [interruptBase, "RTI", null],
    [repeated, "JSL", 0x808012],
    [repeated, "RTL", 0x808012],
    [interruptDomainBase, "RTI", null],
    [dmaBase, "dma-transfer", 0x7e0a00],
    [hdmaBase, "hdma-step", 0x7e0a00],
  ]) {
    const boundary = selected.graph.states.find(
      (s) =>
        (s.status === "decoded" && s.instruction.mnemonic === mnemonic) ||
        s.status === mnemonic,
    );
    const target =
      explicitTarget !== null
        ? explicitTarget
        : selected.graph.edges.find(
            (e) => e.from_state === boundary.index && e.kind === "return",
          ).target_address;
    for (const limit of [boundary.index, boundary.index + 1]) {
      const evidence = await invoke("discover-snes-code", {
        ...selected.input,
        max_work_items: limit,
      });
      workflows++;
      const graph = evidence.normalized_result.discovery;
      assert.equal(evidence.parameters.max_work_items, limit);
      assert.equal(graph.termination, "work-limit");
      assert.equal(graph.coverage.examined_states, limit);
      assert.ok(graph.states.some((s) => s.status === "pending"));
      assert.equal(decoded(graph, target), undefined);
      if (limit > boundary.index)
        assert.deepEqual(
          graph.states[boundary.index].facts_after,
          boundary.facts_after,
        );
    }
  }
  return { ok: true, workflows, original_unchanged: true };
}
