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
const seeds = (values) =>
  values.flatMap(([at, value]) => store(0x7e0000 + at, value));
const at = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
const returned = (g, s) =>
  g.edges.find(
    (e) =>
      e.from_state === s.index &&
      e.kind === "return" &&
      e.admission === "followed",
  );
const read = {
  code: [0xb5, 0xff],
  index: 1,
  d: 0x1200,
  n: 0x1300,
  e: 0x1200,
  values: [
    [0x1300, 0x6b],
    [0x1200, 0xdb],
  ],
};
const pointer = {
  code: [0xb2, 0xff],
  index: 0,
  d: 0x1200,
  n: 0x700,
  e: 0x800,
  pn: [0x12ff, 0x1300],
  pe: [0x12ff, 0x1200],
  values: [
    [0x12ff, 0],
    [0x1300, 7],
    [0x1200, 8],
  ],
};
const profiles = [
  { ...read, name: "read-x" },
  { ...read, name: "read-y", code: [0xb6, 0xff], y: true, loadX: true },
  {
    ...read,
    name: "store",
    code: [0x95, 0xff],
    write: true,
    values: [
      [0x1300, 0xdb],
      [0x1200, 0xdb],
    ],
    child: 0x7e1300,
  },
  {
    ...read,
    name: "rmw",
    code: [0xf6, 0xff],
    write: true,
    rmw: true,
    values: [
      [0x1300, 0x6a],
      [0x1301, 0xdb],
      [0x1200, 0xdb],
    ],
    child: 0x7e1300,
  },
  { ...pointer, name: "pointer" },
  {
    ...pointer,
    name: "pointer-y",
    code: [0xb1, 0xff],
    y: true,
    index: 1,
    n: 0x701,
    e: 0x801,
  },
  { ...pointer, name: "indexed-pointer", code: [0xa1, 0xfe], d: 0x1201 },
  {
    ...pointer,
    name: "indexed-aligned",
    code: [0xa1, 0xfe],
    index: 2,
    pn: [0x1300, 0x1301],
    pe: [0x1200, 0x1201],
    values: [
      [0x1300, 0],
      [0x1301, 7],
      [0x1200, 0],
      [0x1201, 8],
    ],
  },
  {
    ...read,
    name: "port-read",
    index: 0x81,
    d: 0x2100,
    n: 0x2280,
    e: 0x2180,
    port: true,
    preferred: true,
    values: [[0x1400, 0x6b]],
  },
  {
    ...read,
    name: "port-write",
    code: [0x95, 0xff],
    index: 0x81,
    d: 0x2100,
    n: 0x2280,
    e: 0x2180,
    port: true,
    write: true,
    preferred: true,
    values: [],
  },
  {
    ...read,
    name: "bounded-index",
    code: [0x95, 0xff],
    unknownIndex: true,
    write: true,
    bounded: true,
    child: 0x7e1400,
    preferred: "both",
    values: [],
  },
  {
    ...read,
    name: "partial-direct",
    code: [0x95, 0xff],
    partialD: true,
    write: true,
    bounded: true,
    child: 0x7e1400,
    preferred: "both",
    values: [],
  },
  {
    ...read,
    name: "partial-nonaligned",
    code: [0x95, 0xff],
    partialD: true,
    nonaligned: true,
    write: true,
    bounded: true,
    split: false,
    child: 0x7e1400,
    preferred: "both",
    values: [],
  },
  {
    ...read,
    name: "common-index",
    code: [0xb5, 0xfe],
    n: 0x12ff,
    e: 0x12ff,
    split: false,
    preferred: "both",
    values: [[0x12ff, 0x6b]],
  },
  {
    ...read,
    name: "common-nonaligned",
    d: 0x1201,
    n: 0x1301,
    e: 0x1301,
    split: false,
    preferred: "both",
    values: [[0x1301, 0x6b]],
  },
  {
    ...pointer,
    name: "common-pointer",
    code: [0xb2, 0xfe],
    split: false,
    preferred: "both",
    e: 0x700,
    pn: [0x12fe, 0x12ff],
    pe: [0x12fe, 0x12ff],
    values: [
      [0x12fe, 0],
      [0x12ff, 7],
    ],
  },
  {
    ...pointer,
    name: "long-pointer",
    code: [0xa7, 0xff],
    split: false,
    preferred: "both",
    n: 0x7e0700,
    e: 0x7e0700,
    pn: [0x12ff, 0x1300, 0x1301],
    pe: [0x12ff, 0x1300, 0x1301],
    values: [
      [0x12ff, 0],
      [0x1300, 7],
      [0x1301, 0x7e],
    ],
  },
  {
    ...pointer,
    name: "pei",
    code: [0xd4, 0xff],
    split: false,
    preferred: "both",
    pei: true,
    pn: [0x12ff, 0x1300],
    pe: [0x12ff, 0x1300],
    values: [
      [0x12ff, 0x6b],
      [0x1300, 0],
    ],
  },
  {
    ...read,
    name: "common-byte",
    code: [0xa5, 0xff],
    index: 0,
    split: false,
    preferred: "both",
    n: 0x12ff,
    e: 0x12ff,
    values: [[0x12ff, 0x6b]],
  },
  ...[false, true].map((known) => ({
    ...read,
    name: known ? "known-emulation" : "known-native",
    known,
  })),
  ...[false, true].flatMap((entryE) =>
    ["nmi", "irq"].map((hardware) => ({
      ...read,
      name: `${hardware}-${entryE ? "emulation" : "native"}`,
      hardware,
      entryE,
      preferred: entryE,
      values: [
        [0x1300, entryE ? 0xdb : 0x6b],
        [0x1200, entryE ? 0x6b : 0xdb],
      ],
    })),
  ),
  ...[false, true].map((hdma) => ({
    ...read,
    name: hdma ? "hdma" : "dma",
    code: [0x95, 0xff],
    d: 0x4200,
    index: hdma ? 13 : 12,
    n: hdma ? 0x430c : 0x430b,
    e: hdma ? 0x420c : 0x420b,
    device: true,
    write: true,
    hdma,
    preferred: true,
    values: [],
  })),
];

const plan = (p) => {
  const child = p.child ?? 0x7e0600;
  const prefix = seeds([
    [0x600, 0xdb],
    [0x700, p.device ? 0xdb : 0x6b],
    [0x701, 0x6b],
    [0x800, 0xdb],
    [0x801, 0xdb],
    [0x1400, 0x6b],
    ...p.values,
  ]);
  if (p.device) prefix.push(...store(0x7e0600, 0x6b));
  if (p.port)
    prefix.push(
      ...store(0x2181, 0),
      ...store(0x2182, p.write ? 6 : 0x14),
      ...store(0x2183, 0),
    );
  if (p.device) {
    prefix.push(
      ...[
        [0x420c, 0],
        [0x2181, p.hdma ? 4 : 3],
        [0x2182, 0x0b],
        [0x2183, 0],
        [0x4300, p.hdma ? 2 : 0],
        [0x4301, 0x80],
        [0x4302, 0],
        [0x4303, p.hdma ? 0x93 : 0x92],
        [0x4304, 0x80],
        [0x4305, 3],
        [0x4306, 0],
      ].flatMap(([at, value]) => store(at, value)),
    );
  }
  const tail = p.hardware
    ? p.entryE
      ? [0x5c, 0, 0xb1, 0x80]
      : [0x40]
    : p.device
      ? [0x6b]
      : [0xdb];
  const body = p.device
    ? [...p.code, 0x22, 0, 7, 0x7e, ...tail]
    : p.pei
      ? [...p.code, 0x68, 0x8f, 0, 6, 0x7e, 0x68, 0x22, 0, 6, 0x7e, ...tail]
      : [
          ...p.code,
          ...(p.loadX ? [0x8a] : []),
          ...(p.write ? [] : [0x8f, 0, 6, 0x7e]),
          0x22,
          child & 255,
          (child >>> 8) & 255,
          0x7e,
          ...tail,
        ];
  const hardwarePreparation = [
    0xaf,
    0x40,
    0x21,
    0,
    0x48,
    0x28,
    0xe2,
    0x30,
    0xfb,
    p.y ? 0xa0 : 0xa2,
    p.index,
  ];
  const code = p.hardware ? [...hardwarePreparation, ...body] : body;
  if (p.hardware || p.device)
    prefix.push(...code.flatMap((value, i) => store(0x7e0b00 + i, value)));
  if (!p.hardware) {
    if (p.partialD)
      prefix.push(
        0x7b,
        0xaf,
        0x40,
        0x21,
        0,
        0x29,
        p.nonaligned ? 2 : 1,
        ...(p.nonaligned ? [0x09, 1] : []),
        0x5b,
      );
    prefix.push(
      ...(p.unknownIndex ? [0xae, 0x40, 0x21] : [p.y ? 0xa0 : 0xa2, p.index]),
    );
    if (p.write && !p.rmw) prefix.push(0xa9, p.device ? 1 : 0x6b);
  }
  const point = p.hardware
    ? 0x7e0b00 + hardwarePreparation.length
    : p.device
      ? 0x7e0b00
      : 0x808000 + prefix.length;
  const main = p.hardware
    ? [...prefix, 0x58, 0xd8, 0xb8, 0x22, 0, 0x81, 0x80, 0xdb]
    : p.device
      ? [...prefix, 0x22, 0, 0x0b, 0x7e, 0xdb]
      : [...prefix, ...body];
  const vector =
    p.hardware === "nmi"
      ? p.entryE
        ? 0xfffa
        : 0xffea
      : p.entryE
        ? 0xfffe
        : 0xffee;
  const pieces = [
    [0x808000, main],
    ...(p.hardware
      ? [
          [0x808100, [0x6b]],
          [0xb000, [0x5c, 0, 0x0b, 0x7e]],
          [vector, [0, 0xb0]],
          ...(p.entryE ? [[0x80b100, [0x40]]] : []),
        ]
      : []),
    ...(p.device
      ? [
          [
            p.hdma ? 0x809300 : 0x809200,
            p.hdma ? [1, 6, 0x7e, 0] : [0, 6, 0x7e],
          ],
        ]
      : []),
  ];
  return {
    point,
    child,
    pieces,
    roots: [
      {
        address: 0x808000,
        initial_cpu: {
          e: p.known ?? (p.hardware ? p.entryE : null),
          m: true,
          x: true,
          c: false,
        },
        initial_stack_pointer: 0x1f0,
        initial_direct_page: p.d,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: p.hdma
          ? ["frame-start", "scanline"].map((kind) => ({
              before_address: 0x7e0b02,
              kind,
            }))
          : [],
        interrupt_events: p.hardware
          ? [{ before_address: 0x808100, kind: p.hardware }]
          : [],
      },
    ],
  };
};

/** Literal native/emulation DP bytes, pointers and device effects, without production address/planner imports. */
export async function verifyPackageSnesDirectPage(invoke, workspace) {
  let workflows = 0,
    programs = 0,
    cutoff_workflows = 0,
    cutoff;
  const run = async (name, p, budget = 512) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of p.pieces)
      original.set(bytes, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-direct-page-${name}.smc`);
    await writeFile(path, original);
    const e = await invoke("discover-snes-code", {
      path,
      roots: p.roots,
      max_work_items: budget,
    });
    workflows++;
    if (budget === 512) programs++;
    else cutoff_workflows++;
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, p.roots);
    assert.equal(e.parameters.max_work_items, budget);
    assert.deepEqual(await readFile(path), original);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    if (budget === 512) assert.equal(g.termination, "queue-exhausted", name);
    for (const s of g.states)
      for (const b of [
        ...("source_bytes" in s ? s.source_bytes : []),
        ...(s.status === "decoded" ? s.instruction.source_bytes : []),
        ...("data_reads" in s ? s.data_reads : []),
      ])
        if (b.file_offset !== undefined)
          assert.equal(original[b.file_offset], b.value);
    return g;
  };
  for (const p of profiles) {
    const program = plan(p),
      g = await run(p.name, program);
    const check = g.states.find(
      (s) => s.status === "mode-condition" && s.address === program.point,
    );
    const split = p.split !== false && p.known === undefined;
    if (split && !p.hardware) {
      assert.ok(check, p.name);
      assert.equal(check.cause, "direct-page");
      assert.equal(check.flag, "e");
      assert.equal(check.context.e, null);
      assert.deepEqual(
        check.source_bytes.map((b) => b.value),
        p.code,
      );
      assert.deepEqual(check.facts_after, check.facts);
      for (const field of [
        "data_reads",
        "ram_writes",
        "ram_invalidations",
        "io_writes",
        "other_writes",
        "effects",
      ])
        assert.deepEqual(check[field], []);
      assert.equal(check.data_pointer, null);
      assert.deepEqual(
        g.edges
          .filter((e) => e.from_state === check.index)
          .map((e) => [e.kind, e.admission]),
        [
          ["mode-native", "followed"],
          ["mode-emulation", "followed"],
        ],
      );
    } else {
      assert.equal(check, undefined, p.name);
      if (p.hardware) {
        const exchange = g.states.find(
          (s) => s.status === "mode-condition" && s.cause === "xce",
        );
        assert.ok(exchange);
        assert.equal(exchange.address, program.point - 3);
        assert.equal(exchange.flag, "c");
        assert.deepEqual(
          exchange.source_bytes.map((b) => b.value),
          [0xfb],
        );
      }
    }
    const ops = at(g, program.point);
    assert.equal(ops.length, split ? 2 : 1, p.name);
    for (const s of ops) {
      const e = s.context.e;
      if (split) assert.notEqual(e, null);
      if (p.bounded) {
        assert.equal(s.facts[p.partialD ? "d_value" : "x_value"], null);
        const ranges = s.ram_invalidations.map(({ start, end }) => [
          start,
          end,
        ]);
        assert.deepEqual(
          ranges,
          p.nonaligned
            ? [[0x1301, 0x1304]]
            : p.partialD
              ? e
                ? [
                    [0x1200, 0x1201],
                    [0x1300, 0x1302],
                  ]
                : [[0x1300, 0x1302]]
              : e
                ? [[0x1200, 0x1300]]
                : [[0x12ff, 0x13ff]],
          p.name,
        );
        assert.deepEqual(s.ram_writes, []);
      } else if (p.device) {
        assert.deepEqual(s.io_writes, []);
        assert.deepEqual(s.other_writes, []);
        if (!p.hdma) {
          assert.equal(s.dma_triggers.length, e ? 1 : 0);
          if (e)
            assert.deepEqual(
              s.dma_triggers.map((i) => [
                g.dma_triggers[i].write.cpu_address,
                g.dma_triggers[i].write.value,
              ]),
              [[0x420b, 1]],
            );
          else
            assert.deepEqual(
              s.dma_register_writes.map((i) => [
                g.dma_register_writes[i].register_offset,
                g.dma_register_writes[i].value,
              ]),
              [[11, 1]],
            );
        } else {
          assert.equal(s.facts_after.hdma_enable, e ? 1 : 0);
          assert.deepEqual(
            s.hdma_writes.map((w) => [w.cpu_address, w.value]),
            e ? [[0x420c, 1]] : [],
          );
          assert.deepEqual(s.dma_register_writes, []);
        }
      } else if (p.write && !p.port) {
        assert.deepEqual(
          s.ram_writes.map((i) => [
            g.ram_writes[i].cpu_address,
            g.ram_writes[i].value,
          ]),
          [[e ? p.e : p.n, p.rmw && e ? 0xdc : 0x6b]],
        );
      } else if (p.write && p.port) {
        if (e) {
          assert.equal(s.io_writes[0].cpu_address, 0x2180);
          assert.deepEqual(
            s.ram_writes.map((i) => [
              g.ram_writes[i].ram_offset,
              g.ram_writes[i].value,
            ]),
            [[0x600, 0x6b]],
          );
          assert.deepEqual(
            [
              s.facts_after.wram_address_low,
              s.facts_after.wram_address_mid,
              s.facts_after.wram_address_high,
            ],
            [1, 6, 0],
          );
        } else {
          assert.deepEqual(s.io_writes, []);
          assert.equal(s.other_writes[0].cpu_address, 0x2280);
          assert.equal(s.other_writes[0].admission, "unmodeled");
        }
      } else if (!p.pei) {
        const address = e ? p.e : p.n;
        assert.deepEqual(
          s.data_reads.map((b) => b.cpu_address),
          [address],
        );
        const value =
          p.port && !e
            ? null
            : p.preferred === "both" || e === (p.preferred ?? false)
              ? 0x6b
              : 0xdb;
        assert.equal(s.data_reads[0].value, value, p.name);
        if (p.port && e) {
          assert.equal(s.data_reads[0].source, "wram-port");
          assert.deepEqual(
            [
              s.facts_after.wram_address_low,
              s.facts_after.wram_address_mid,
              s.facts_after.wram_address_high,
            ],
            [1, 0x14, 0],
          );
        }
      }
      if (p.pn) {
        assert.ok(s.data_pointer);
        assert.deepEqual(
          s.data_pointer.source_bytes.map((b) => b.cpu_address),
          e ? p.pe : p.pn,
        );
        if (!p.pei) assert.equal(s.data_pointer.data_address, e ? p.e : p.n);
        else assert.equal(s.data_pointer.data_address, null);
      }
    }
    const preferred = p.preferred ?? false;
    const children = at(g, program.child).filter(
      (s) => s.instruction.mnemonic === "RTL" && returned(g, s),
    );
    const expectedChildren =
      p.known !== undefined && p.known !== preferred && preferred !== "both"
        ? 0
        : preferred === "both" && split
          ? 2
          : 1;
    assert.equal(children.length, expectedChildren, p.name);
    for (const child of children) {
      if (preferred !== "both") assert.equal(child.context.e, preferred);
      const byte = child.instruction.source_bytes[0];
      assert.equal(byte.source, "ram");
      assert.equal(g.ram_writes[byte.write_index].value, 0x6b);
    }
    if (p.hardware) {
      const rti = g.states.find(
        (s) =>
          s.status === "decoded" &&
          s.instruction.mnemonic === "RTI" &&
          returned(g, s),
      );
      assert.ok(rti, p.name);
      assert.equal(rti.context.e, p.entryE);
      assert.equal(rti.instruction.context_after.e, p.entryE);
      assert.equal(
        g.call_frames[children[0].facts.frame_index].parent_frame,
        rti.facts.frame_index,
      );
      assert.equal(returned(g, rti).target_address, 0x808100);
      const resumed = at(g, 0x808100)[0];
      assert.equal(resumed.context.e, p.entryE);
      assert.equal(resumed.context.c, false);
      assert.equal(returned(g, resumed).frame_index, 0);
      assert.equal(
        g.call_frames[rti.facts.frame_index].stack_indices.length,
        p.entryE ? 3 : 4,
      );
    }
    if (p.device) {
      const transfers = g.states.filter(
        (s) =>
          s.status === (p.hdma ? "hdma-step" : "dma-transfer") &&
          (p.hdma ? s.ram_writes.length > 0 : true),
      );
      assert.ok(transfers.length > 0);
      assert.ok(transfers.every((s) => s.context.e === true));
      const changed = g.ram_writes.filter(
        (w) =>
          w.cpu_address >= 0x7e0b03 &&
          w.cpu_address <= 0x7e0b05 &&
          g.states[w.state_index].status ===
            (p.hdma ? "hdma-step" : "dma-transfer"),
      );
      assert.deepEqual(
        changed.map((w) => w.value),
        p.hdma ? [6, 0x7e] : [0, 6, 0x7e],
      );
      assert.equal(
        g.edges.filter((e) => e.kind === "return" && e.admission === "followed")
          .length,
        2,
      );
    }
    if (p.name === "read-x")
      cutoff = {
        program,
        check,
        native: ops.find((s) => s.context.e === false),
      };
  }
  for (const boundary of [cutoff.check.index, cutoff.native.index])
    for (const after of [false, true]) {
      const budget = boundary + Number(after),
        g = await run("cutoff", cutoff.program, budget);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.ok(g.states.some((s) => s.status === "pending"));
      assert.equal(
        g.ram_writes.some(
          (w) => w.cpu_address === 0x7e0600 && w.value === 0x6b,
        ),
        false,
      );
      if (boundary === cutoff.check.index && after)
        assert.ok(
          g.edges
            .filter((e) => e.from_state === boundary)
            .every((e) => g.states[e.to_state].status === "pending"),
        );
    }
  return {
    ok: true,
    workflows,
    programs,
    cutoff_workflows,
    original_unchanged: true,
  };
}
