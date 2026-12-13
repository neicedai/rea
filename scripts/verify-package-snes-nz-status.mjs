import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";
const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const copy = (address, bytes) =>
  bytes.flatMap((value, index) => store(address + index, value));
const profiles = [
  { name: "nmi-zero-negative", order: "zn" },
  { name: "nmi-negative-zero", order: "nz" },
  { name: "irq-zero-negative", order: "zn", kind: "irq" },
  { name: "irq-negative-zero", order: "nz", kind: "irq" },
  { name: "emulation-zero-negative", order: "zn", emu: true },
  { name: "php-zero-negative", order: "zn", php: true },
  { name: "nested-php-negative-zero", order: "nz", php: true, nested: true },
  { name: "resaved-zero-negative", order: "zn", php: true, resave: true },
  { name: "sign-positive-nonzero", order: "pn", signOnly: true },
  { name: "sign-nonzero-positive", order: "np", signOnly: true },
  { name: "compare-zero-negative", order: "zn", producerKind: "compare" },
  { name: "decimal-negative-zero", order: "nz", producerKind: "adc" },
  { name: "memory-zero-negative", order: "zn", producerKind: "inc" },
  {
    name: "live-memory-zero-negative",
    order: "zn",
    producerKind: "inc",
    live: true,
  },
  { name: "compatible-positive-nonzero", order: "pn", control: true },
  { name: "compatible-negative-nonzero", order: "mn", control: true },
  {
    name: "overwrite-n-after-zero",
    order: "zn",
    betweenSet: 0x80,
    control: true,
  },
  {
    name: "overwrite-z-after-negative",
    order: "nz",
    betweenSet: 2,
    control: true,
  },
  {
    name: "independent-bit-zero-negative",
    order: "zn",
    independent: true,
    control: true,
  },
  {
    name: "overwritten-interrupt-status",
    order: "zn",
    overwrite: true,
    control: true,
  },
  {
    name: "constructed-plain-status",
    order: "zn",
    rawKnown: true,
    live: true,
    control: true,
  },
  {
    name: "emulation-plain-status-unknown",
    order: "zn",
    rawUnknown: true,
    live: true,
    emu: true,
    control: true,
  },
];
const branchOpcodes = {
  zn: [0xf0, 0x30],
  nz: [0x30, 0xf0],
  pn: [0x10, 0xd0],
  np: [0xd0, 0x10],
  mn: [0x30, 0xd0],
};
function program(p) {
  const bank = p.emu ? 0 : 0x80,
    hbank = p.emu ? 0 : 0x7f,
    fun = (bank << 16) | 0x8a80,
    handlerAt = (hbank << 16) | 0xe00;
  const body = p.emu
    ? [0xaf, 0x40, 0x21, 0, 0x29, 0x80, 0xeb, 0xaf, 0x41, 0x21, 0, 0x29, 0x80]
    : [
        0xc2,
        0x20,
        0xaf,
        0x40,
        0x21,
        0,
        ...(p.producerKind === "inc"
          ? []
          : [0x29, p.signOnly ? 0 : 0x80, 0x80]),
      ];
  let producer,
    nProducer,
    inputStore = null;
  if (p.independent) {
    body.splice(
      0,
      body.length,
      0xc2,
      0x20,
      0xaf,
      0x42,
      0x21,
      0,
      0x29,
      0x80,
      0x80,
      0x5b,
      8,
      0xaf,
      0x40,
      0x21,
      0,
      0x29,
      0x80,
      0x80,
      0x28,
    );
    nProducer = fun + 9;
    producer = fun + body.length;
    body.push(0x89, 0x80, 0x80);
  } else {
    if (p.producerKind === "inc") {
      inputStore = fun + body.length;
      body.push(0x8f, 0, 9, 0x7e);
    }
    producer = fun + body.length;
    nProducer = producer;
    body.push(0x5b);
    if (p.producerKind === "compare") {
      producer = fun + body.length;
      nProducer = producer;
      body.push(0xc9, 0, 0);
    }
    if (p.producerKind === "adc") {
      producer = fun + body.length;
      nProducer = producer;
      body.push(0x69, 0, 0);
    }
    if (p.producerKind === "inc") {
      producer = fun + body.length;
      nProducer = producer;
      body.push(0xee, 0, 9);
    }
  }
  if (!p.emu) body.push(0xe2, 0x20);
  const handler = [
    0xf4,
    0x40,
    0,
    0x2b, // Replace the complete D input copy.
    0xaa,
    0xeb,
    0x48,
    0xab, // Move original A low/high through X.low and DBR.
    0xa9,
    0,
    0xeb,
    0xa9,
    0x40, // Replace both original A bytes.
    0xaf,
    0x40,
    0x21,
    0,
    0x29,
    0x80,
    0x09,
    1,
    0xaa, // Replace original low at X.low.
    0xaf,
    0x41,
    0x21,
    0,
    0x29,
    0x80,
    0x48,
    0xab, // Replace original high at DBR.
  ];
  if (p.overwrite) handler.push(...store(0x1fea, 0xb2));
  const phps = [],
    plps = [];
  let rtiAt = null;
  if (p.live) {
    // INC's result is memory-only: keep its live N/Z untouched until the branches.
    if (p.producerKind !== "inc") body.push(...handler);
  } else if (p.php) {
    phps.push(fun + body.length);
    body.push(8);
    if (p.nested) {
      phps.push(fun + body.length);
      body.push(8);
    }
    body.push(...handler);
    plps.push(fun + body.length);
    body.push(0x28);
    if (p.nested) {
      plps.push(fun + body.length);
      body.push(0x28);
    }
  } else {
    handler.push(0x40);
    rtiAt = handlerAt + handler.length - 1;
  }
  // For interrupts, this first checkpoint is where the copied handler runs before fetch.
  const checkpoint = fun + body.length;
  let resavePhp = null,
    resavePlp = null,
    rawPush = null,
    rawPull = null;
  if (p.resave) {
    resavePhp = fun + body.length;
    phps.push(resavePhp);
    body.push(8, 0xc2, 0x82);
    resavePlp = fun + body.length;
    plps.push(resavePlp);
    body.push(0x28);
  }
  if (p.rawKnown) {
    body.push(0xa9, 0xb2, 0x48, 0x68); // A plain register save/pull never becomes a PHP owner.
    rawPush = fun + body.length;
    body.push(0x48);
    rawPull = fun + body.length;
    body.push(0x28);
  }
  if (p.rawUnknown) {
    body.push(0xaf, 0x42, 0x21, 0);
    rawPush = fun + body.length;
    body.push(0x48);
    rawPull = fun + body.length;
    body.push(0x28);
  }
  const branch = fun + body.length,
    [first, second] = branchOpcodes[p.order];
  body.push(first, 1, 0xdb);
  let between = null;
  if (p.betweenSet) {
    between = fun + body.length;
    body.push(0xe2, p.betweenSet);
  }
  const secondBranch = fun + body.length;
  body.push(second, 1, 0xdb);
  const query = fun + body.length;
  body.push(0xa2, 0x20);
  const indirect = fun + body.length;
  body.push(0xfc, 0, 0x12, 0x6b);
  const prefix = [
    ...copy(0x7e1220, [0, 0x0c]),
    ...copy(0x7e12a0, [0, 0x0d]),
    ...copy(0x7e0c00, [0x60]),
    ...copy(0x7e0d00, [0x60]),
    ...(!p.live && !p.php
      ? copy(((hbank || 0x7e) << 16) | 0xe00, handler)
      : []),
  ];
  const bytes = snesCartridgeFixture("headered");
  bytes.set([...prefix, 0x22, 0x80, 0x8a, bank, 0xdb], 512);
  bytes.set(body, 512 + 0xa80);
  bytes.set([0x5c, 0, 0x0e, hbank], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    bytes.set([0, 0xb0], 512 + (vector & 0x7fff));
  const hasInterrupt = !p.live && !p.php,
    beforeFrames = hasInterrupt ? (p.overwrite ? [2] : [1, 2, 0]) : [1, 0],
    afterFrames = p.control ? beforeFrames : hasInterrupt ? [1] : [],
    expectedSupport =
      p.rawKnown || p.overwrite
        ? [[true, true]]
        : p.rawUnknown || p.independent
          ? [
              [false, false],
              [false, true],
              [true, false],
              [true, true],
            ]
          : p.signOnly
            ? [
                [false, true],
                [true, false],
              ]
            : [
                [false, false],
                [false, true],
                [true, false],
              ];
  return {
    bytes,
    producer,
    nProducer,
    inputStore,
    fun,
    checkpoint,
    branch,
    secondBranch,
    between,
    query,
    indirect,
    handlerAt,
    rtiAt,
    phps,
    plps,
    resavePhp,
    resavePlp,
    rawPush,
    rawPull,
    code: (bank << 16) | 0xc00,
    alternate: (bank << 16) | 0xd00,
    continuation: (bank << 16) + 0x8000 + prefix.length + 4,
    expected: {
      baseline_ram_call: true,
      final_ram_call: !!p.control,
      before_proved_frames: beforeFrames,
      after_proved_frames: afterFrames,
      original_interrupt_credit: hasInterrupt && !p.overwrite,
      nz_support_before_first_branch: expectedSupport,
    },
    root: {
      address: (bank << 16) | 0x8000,
      initial_cpu: { e: !!p.emu, m: true, x: true, c: false },
      initial_stack_pointer: p.emu ? 0x1f0 : 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: true,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: hasInterrupt
        ? [{ before_address: checkpoint, kind: p.kind ?? "nmi" }]
        : [],
    },
  };
}
const at = (g, address) =>
  g.states.find((s) => s.status === "decoded" && s.address === address);
const proved = (g) =>
  g.edges.filter((edge) => edge.kind === "return" && edge.frame_index !== null);
const noValue = (facts, name) => {
  assert.equal(facts.condition_value, null, name);
  assert.equal(facts.condition_compare, null, name);
};
function verify(g, p, c) {
  assert.equal(g.termination, "queue-exhausted", p.name);
  assert.equal(at(g, c.code) !== undefined, !!p.control, p.name);
  assert.equal(at(g, c.alternate), undefined, p.name);
  assert.equal(at(g, c.continuation) !== undefined, !!p.control, p.name);
  const first = at(g, c.branch),
    second = at(g, c.secondBranch);
  assert.ok(first, p.name);
  assert.ok(second, p.name);
  noValue(first.facts, p.name);
  const pair =
    p.independent || p.overwrite || p.rawKnown || p.rawUnknown
      ? undefined
      : {
          origin_state: at(g, c.producer).index,
          allowed_mask: p.signOnly
            ? 0x14
            : p.producerKind === "compare"
              ? 0x2a
              : 0x15,
        };
  assert.deepEqual(first.facts.condition_support, pair, p.name);
  assert.equal(second.facts.condition_support, undefined, p.name);
  if (!p.control) {
    const excluded = g.edges.find(
      (edge) =>
        edge.from_state === second.index && edge.kind === "branch-taken",
    );
    assert.ok(excluded, p.name);
    assert.equal(excluded.admission, "excluded", p.name);
    assert.equal(excluded.to_state, null, p.name);
    assert.equal(excluded.target_address, c.query, p.name);
    assert.equal(at(g, c.query), undefined, p.name);
    assert.equal(at(g, c.indirect), undefined, p.name);
    assert.equal(g.indirect_pointers.length, 0, p.name);
  } else {
    assert.equal(at(g, c.query).instruction.mnemonic, "LDX", p.name);
    assert.equal(at(g, c.indirect).facts.x_value, 0x20, p.name);
    assert.equal(g.indirect_pointers[0].target_address, c.code, p.name);
    const byte = at(g, c.code).instruction.source_bytes[0];
    assert.equal(byte.source, "ram");
    assert.equal(byte.value, 0x60);
    assert.equal(g.ram_writes[byte.write_index].cpu_address, 0x7e0c00);
  }
  assert.deepEqual(
    proved(g).map((edge) => edge.frame_index),
    c.expected.after_proved_frames,
    p.name,
  );
  for (const edge of proved(g)) {
    assert.equal(edge.admission, "followed");
    assert.equal(
      edge.target_address,
      g.call_frames[edge.frame_index].return_address,
    );
  }
  if (c.rtiAt !== null || c.plps.length) {
    const restore = at(g, c.plps.at(-1) ?? c.rtiAt);
    assert.ok(restore, p.name);
    noValue(restore.facts_after, p.name);
    assert.deepEqual(restore.facts_after.condition_support, pair, p.name);
    if (!p.overwrite) {
      const source = restore.data_reads[0];
      assert.equal(source.value, null, p.name);
      const saved = g.ram_writes[source.write_index];
      assert.equal(saved.value, null, p.name);
      assert.equal(saved.byte_facts.known_mask & 0x82, 0, p.name);
    }
  }
  if (p.resave) {
    const saved = at(g, c.resavePhp),
      changed = at(g, c.resavePhp + 1),
      restored = at(g, c.resavePlp);
    assert.deepEqual(saved.facts.condition_support, pair, p.name);
    assert.equal(saved.facts.condition_value, null, p.name);
    assert.equal(changed.instruction.mnemonic, "REP");
    assert.equal(changed.facts_after.condition_support, undefined, p.name);
    assert.deepEqual(restored.facts_after.condition_support, pair, p.name);
    const statuses = g.stack_bytes.filter((byte) => byte.role === "status");
    assert.equal(statuses.length, 2, p.name);
    assert.notEqual(statuses[0].index, statuses[1].index);
  }
  if (p.betweenSet) {
    const changed = at(g, c.between);
    assert.equal(changed.instruction.mnemonic, "SEP");
    assert.equal(changed.facts_after.condition_support, undefined, p.name);
    assert.equal(second.facts.condition_flags.negative, true, p.name);
    assert.equal(second.facts.condition_flags.zero, true, p.name);
  }
  if (p.overwrite) {
    assert.equal(
      g.edges.some(
        (edge) =>
          edge.kind === "return" &&
          edge.frame_index === null &&
          edge.target_address === c.checkpoint,
      ),
      true,
      p.name,
    );
    assert.equal(
      g.edges.some(
        (edge) =>
          edge.kind === "return" &&
          edge.frame_index === null &&
          edge.target_address === c.continuation,
      ),
      true,
      p.name,
    );
    assert.equal(
      g.edges.find(
        (edge) => edge.kind === "call-continuation" && edge.frame_index === 0,
      ).admission,
      "unresolved",
      p.name,
    );
  }
  if (p.rawKnown || p.rawUnknown) {
    const pull = at(g, c.rawPull);
    assert.equal(pull.facts_after.condition_support, undefined, p.name);
    noValue(pull.facts_after, p.name);
    const raw = g.stack_bytes.filter(
      (byte) => byte.origin_state === at(g, c.rawPush).index,
    );
    assert.equal(raw.length, 1);
    assert.equal(raw[0].role, "data");
    assert.equal(pull.data_reads[0].value, p.rawKnown ? 0xb2 : null, p.name);
  }
  if (p.producerKind === "inc") {
    const result = at(g, c.producer);
    assert.equal(result.instruction.mnemonic, "INC");
    assert.deepEqual(
      result.data_reads.map((read) => [read.cpu_address, read.value]),
      [
        [0x900, null],
        [0x901, null],
      ],
      p.name,
    );
    for (const write of g.ram_writes.filter(
      (write) => write.ram_offset === 0x900 || write.ram_offset === 0x901,
    )) {
      assert.equal(write.value, null, p.name);
      assert.equal(write.byte_facts, null, p.name);
    }
  }
  // No support fact chooses original bus bytes or writes old witnesses after qualification.
  const inputs = g.states
    .flatMap((state) =>
      state.status === "decoded" &&
      state.address >= c.fun &&
      state.address <= c.producer
        ? state.data_reads
        : [],
    )
    .filter(
      (read) => read.cpu_address === 0x2140 || read.cpu_address === 0x2141,
    );
  assert.equal(inputs.length, 2, p.name);
  for (const read of inputs) {
    assert.equal(read.source, "unavailable");
    assert.equal(read.value, null);
  }
  if (!(p.producerKind === "inc" && p.live)) {
    assert.equal(first.facts.d_value, 0x40, p.name);
    assert.equal(first.facts.a_high, 0, p.name);
    assert.equal(
      first.facts.a_low,
      p.overwrite || p.rawKnown ? 0xb2 : null,
      p.name,
    );
    assert.equal(first.facts.x_value, null, p.name);
    assert.equal(first.facts.dbr_value, null, p.name);
  }
}
/** Literal programs retain N/Z support without inventing value, stack or call-frame identity. */
export async function verifyPackageSnesNzStatus(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-nz-status-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const sha = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, sha);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, sha);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    for (const state of g.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...("data_reads" in state ? state.data_reads : []),
      ])
        if (byte.file_offset !== undefined)
          assert.equal(c.bytes[byte.file_offset], byte.value);
    return g;
  };
  for (const p of profiles) {
    const c = program(p),
      g = await run(p, c);
    verify(g, p, c);
    if (
      [
        "nmi-zero-negative",
        "php-zero-negative",
        "resaved-zero-negative",
        "live-memory-zero-negative",
        "emulation-zero-negative",
      ].includes(p.name)
    ) {
      const address = p.live ? c.producer : (c.plps.at(-1) ?? c.rtiAt);
      cuts.push({ p, c, address, index: at(g, address).index });
    }
  }
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows++}`);
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      if (!after)
        assert.ok(
          g.states.some(
            (state) => state.status === "pending" && state.address === address,
          ),
        );
      assert.equal(at(g, c.code), undefined);
      assert.equal(
        proved(g).some((edge) => edge.frame_index === 0),
        false,
      );
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
