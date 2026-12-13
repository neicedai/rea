import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal stack programs and destinations; no production decoder, mapper or stack helpers. */
export async function verifyPackageSnesStackReturns(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces) {
      const offset =
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff);
      assert(offset + code.length <= bytes.length);
      bytes.set(code, offset);
    }
    const path = join(workspace, `literal-stack-return-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const state of graph.states) {
      const check = (byte) => {
        if (byte.file_offset !== undefined)
          assert.equal(bytes[byte.file_offset], byte.value);
      };
      if (state.status === "decoded")
        state.instruction.source_bytes.forEach(check);
      state.data_reads?.forEach(check);
      state.data_pointer?.source_bytes.forEach(check);
    }
    assert.deepEqual(await readFile(path), bytes);
    return graph;
  };
  const at = (graph, address) => {
    const state = graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
    assert(state, `Missing decoded ${address.toString(16)}`);
    return state;
  };
  const returns = (graph) =>
    graph.edges.filter((edge) => edge.kind === "return");
  const resolved = (graph) =>
    returns(graph).filter((edge) => edge.admission === "followed");
  const one = (graph, target, values) => {
    const edge = returns(graph)[0];
    assert.equal(edge.admission, "followed");
    assert.equal(edge.target_address, target);
    assert.equal(edge.frame_index, null);
    assert.deepEqual(
      edge.stack_reads.map((index) => graph.stack_bytes[index].value),
      values,
    );
    assert.equal(graph.states[edge.to_state].address, target);
    for (const index of edge.stack_reads) {
      const byte = graph.stack_bytes[index];
      if (byte.physical_address !== null)
        assert(
          graph.ram_writes.some(
            (write) =>
              write.source.kind === "stack" &&
              write.source.stack_index === index &&
              write.value === byte.value,
          ),
        );
    }
    return edge;
  };
  const pea = (word) => [0xf4, word & 255, word >>> 8];
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];

  const immediate = await run("pea-rts", [
    [0x808000, [...pea(0x80ff), 0x60]],
    [0x808100, [0xdb]],
  ]);
  one(immediate, 0x808100, [0xff, 0x80]);
  assert.equal(at(immediate, 0x808100).facts.sp_value, 0x1ff0);
  assert.equal(immediate.call_frames.length, 0);

  for (const [name, address, operand, target] of [
    ["positive", 0x808000, [0xfc, 0], 0x808100],
    ["negative", 0x808100, [0x9c, 0xff], 0x8080a0],
  ]) {
    const graph = await run(
      `per-${name}`,
      [
        [address, [0x62, ...operand, 0x60]],
        [target, [0xdb]],
      ],
      [root({ address })],
    );
    one(graph, target, name === "positive" ? [0xff, 0x80] : [0x9f, 0x80]);
  }

  const phk = await run("phk-rtl", [
    [0x808000, [0x4b, ...pea(0x80ff), 0x6b]],
    [0x808100, [0xdb]],
  ]);
  one(phk, 0x808100, [0xff, 0x80, 0x80]);
  const phb = await run(
    "phb-rtl",
    [
      [0x808000, [0x8b, ...pea(0x80ff), 0x6b]],
      [0x818100, [0xdb]],
    ],
    [root({ initial_data_bank: 0x81 })],
  );
  one(phb, 0x818100, [0xff, 0x80, 0x81]);

  const word = await run(
    "pha-word",
    [
      [0x808000, [0xa9, 0xff, 0x80, 0x48, 0x60]],
      [0x808100, [0xdb]],
    ],
    [root({ initial_cpu: { e: false, m: false, x: true } })],
  );
  one(word, 0x808100, [0xff, 0x80]);
  for (const [name, assumption] of [
    ["native", {}],
    [
      "emulation-wrap",
      {
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: 0x100,
      },
    ],
    [
      "opaque",
      {
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: undefined,
      },
    ],
  ]) {
    const graph = await run(
      `pha-bytes-${name}`,
      [
        [0x808000, [0xa9, 0x80, 0x48, 0xa9, 0xff, 0x48, 0x60]],
        [0x808100, [0xdb]],
      ],
      [root(assumption)],
    );
    const edge = one(graph, 0x808100, [0xff, 0x80]);
    if (name === "emulation-wrap")
      assert.deepEqual(
        edge.stack_reads.map(
          (index) => graph.stack_bytes[index].physical_address,
        ),
        [0x1ff, 0x100],
      );
    if (name === "opaque")
      assert(
        edge.stack_reads.every(
          (index) => graph.stack_bytes[index].physical_address === null,
        ),
      );
  }

  const rom = await run(
    "pei-rom",
    [
      [0x808000, [0xd4, 0x20, 0x60]],
      [0x009020, [0xff, 0x80]],
      [0x808100, [0xdb]],
    ],
    [root({ initial_direct_page: 0x9000 })],
  );
  one(rom, 0x808100, [0xff, 0x80]);
  assert(
    at(rom, 0x808000).data_pointer.source_bytes.every(
      (byte) => byte.source === "rom",
    ),
  );
  const ram = await run("pei-ram", [
    [
      0x808000,
      [...store(0x7e0020, 0xff), ...store(0x7e0021, 0x80), 0xd4, 0x20, 0x60],
    ],
    [0x808100, [0xdb]],
  ]);
  one(ram, 0x808100, [0xff, 0x80]);
  assert(
    at(ram, 0x80800c).data_pointer.source_bytes.every(
      (byte) => byte.source === "ram" && byte.write_index !== null,
    ),
  );

  const rawRti = await run(
    "raw-rti",
    [
      [
        0x808000,
        [0xa2, 0xef, 0xbe, 0x8b, ...pea(0x81a0), 0xa9, 0x31, 0x48, 0x40],
      ],
      [0x8181a0, [0xdb]],
    ],
    [
      root({
        initial_cpu: { e: false, m: true, x: false },
        initial_data_bank: 0x81,
      }),
    ],
  );
  one(rawRti, 0x8181a0, [0x31, 0xa0, 0x81, 0x81]);
  const restored = at(rawRti, 0x8181a0);
  assert.deepEqual(restored.context, { e: false, m: true, x: true, c: true });
  assert.equal(restored.facts.x_value, 0xef);
  assert.equal(restored.facts.a_low, 0x31);
  assert.equal(restored.facts.interrupt_disable, false);
  assert.equal(restored.facts.decimal_mode, false);
  assert.deepEqual(restored.facts.condition_flags, {
    negative: false,
    zero: false,
    overflow: false,
  });
  const partialRti = await run("partial-php-rti", [
    [0x808000, [0x4b, ...pea(0x81a0), 0x08, 0x40]],
    [0x8081a0, [0xdb]],
  ]);
  one(partialRti, 0x8081a0, [null, 0xa0, 0x81, 0x80]);
  assert.equal(at(partialRti, 0x8081a0).context.c, null);
  assert.equal(at(partialRti, 0x8081a0).facts.interrupt_disable, null);
  assert.equal(at(partialRti, 0x8081a0).facts.decimal_mode, null);
  const emulationRti = await run(
    "emulation-rti",
    [
      [0x808000, [...pea(0x81a0), 0xa9, 0, 0x48, 0x40]],
      [0x8081a0, [0xdb]],
    ],
    [
      root({
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: 0x1f0,
      }),
    ],
  );
  one(emulationRti, 0x8081a0, [0, 0xa0, 0x81]);
  assert.deepEqual(at(emulationRti, 0x8081a0).context, {
    e: true,
    m: true,
    x: true,
    c: false,
  });

  const code = [...call(0x808200), 0xdb];
  const ramRti = await run("rti-ram-code", [
    [
      0x808000,
      [
        ...code.flatMap((byte, offset) => store(0x7e3000 + offset, byte)),
        0xa9,
        0x7e,
        0x48,
        ...pea(0x3000),
        0xa9,
        0x31,
        0x48,
        0x40,
      ],
    ],
    [0x808200, [0x6b]],
  ]);
  one(ramRti, 0x7e3000, [0x31, 0, 0x30, 0x7e]);
  assert.equal(at(ramRti, 0x7e3000).instruction.mnemonic, "JSL");
  assert(
    at(ramRti, 0x7e3000).instruction.source_bytes.every(
      (byte) => byte.source === "ram",
    ),
  );
  assert(at(ramRti, 0x7e3004));
  assert.equal(resolved(ramRti)[1].frame_index, 0);
  assert.equal(ramRti.call_frames[0].parent_frame, null);

  for (const stopped of [false, true]) {
    const graph = await run(stopped ? "caller-unreturned" : "caller-retained", [
      [0x808000, [0x20, 0, 0x81, 0xdb]],
      [0x808100, [...pea(0x81ff), 0x60]],
      [0x808200, [stopped ? 0xdb : 0x60]],
    ]);
    const edge = one(graph, 0x808200, [0xff, 0x81]);
    assert.equal(graph.states[edge.to_state].facts.frame_index, 0);
    if (stopped) {
      assert(
        graph.edges.some(
          (edge) =>
            edge.kind === "call-continuation" &&
            edge.frame_index === 0 &&
            edge.admission === "unresolved",
        ),
      );
    } else {
      assert.deepEqual(
        resolved(graph).map((edge) => [edge.target_address, edge.frame_index]),
        [
          [0x808200, null],
          [0x808003, 0],
        ],
      );
      assert(at(graph, 0x808003));
    }
  }

  const repushed = await run("retired-repush", [
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [0x68, 0x48, 0x60]],
  ]);
  one(repushed, 0x808003, [2, 0x80]);
  assert.equal(at(repushed, 0x808100).facts_after.frame_index, null);
  assert(
    repushed.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  );

  const shortLong = await run("rts-on-long-frame", [
    [0x808000, [...call(0x818100), 0xdb]],
    [0x818100, [0x60]],
    [0x818004, [0xdb]],
  ]);
  one(shortLong, 0x818004, [3, 0x80]);
  assert.equal(at(shortLong, 0x818004).facts.stack_height, 1);
  assert.equal(at(shortLong, 0x818004).facts.frame_index, null);
  assert(
    shortLong.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  );
  const longShort = await run("rtl-on-short-frame", [
    [0x808000, [0xa9, 0x81, 0x48, 0x20, 0, 0x81, 0xdb]],
    [0x808100, [0x6b]],
    [0x818006, [0xdb]],
  ]);
  one(longShort, 0x818006, [5, 0x80, 0x81]);
  assert.equal(at(longShort, 0x818006).facts.stack_height, 0);
  assert(
    longShort.edges.some(
      (edge) =>
        edge.kind === "call-continuation" && edge.admission === "unresolved",
    ),
  );

  const hardware = await run(
    "nmi-trampoline",
    [
      [0x808000, [...call(0x7e3000), 0xdb]],
      [0x00ffea, [0, 0x90]],
      [0x009000, [...pea(0x90ff), 0x60]],
      [0x009100, [...store(0x7e3000, 0x6b), 0x40]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808000, kind: "nmi" }] })],
  );
  one(hardware, 0x009100, [0xff, 0x90]);
  assert.equal(at(hardware, 0x009100).facts.frame_index, 0);
  assert.deepEqual(
    resolved(hardware).map((edge) => [edge.target_address, edge.frame_index]),
    [
      [0x009100, null],
      [0x808000, 0],
      [0x808004, 1],
    ],
  );
  assert(at(hardware, 0x7e3000));
  assert(
    !hardware.edges.some((edge) => edge.kind === "interrupt-continuation"),
  );
  const software = await run("cop-long-trampoline", [
    [0x808000, [2, 0xa5, ...call(0x7e3000), 0xdb]],
    [0x00ffe4, [0, 0x90]],
    [0x009000, [0x4b, ...pea(0x91ff), 0x6b]],
    [0x009200, [...store(0x7e3000, 0x6b), 0x40]],
  ]);
  one(software, 0x009200, [0xff, 0x91, 0]);
  assert.deepEqual(
    resolved(software).map((edge) => [edge.target_address, edge.frame_index]),
    [
      [0x009200, null],
      [0x808002, 0],
      [0x808006, 1],
    ],
  );
  assert(at(software, 0x7e3000));

  const unknown = await run("unknown-above-caller", [
    [0x808000, [0x20, 0, 0x81, 0xdb]],
    [0x808100, [0x48, 0x48, 0x60]],
  ]);
  assert.equal(returns(unknown)[0].admission, "unresolved");
  assert.deepEqual(
    returns(unknown)[0].stack_reads.map(
      (index) => unknown.stack_bytes[index].value,
    ),
    [null, null],
  );
  assert.equal(returns(unknown)[0].frame_index, null);
  assert.equal(at(unknown, 0x808102).facts_after.frame_index, 0);
  assert.equal(at(unknown, 0x808102).facts_after.stack_height, 2);
  const unknownBank = await run("unknown-bank", [
    [0x808000, [0x48, ...pea(0x80ff), 0x6b]],
  ]);
  assert.equal(returns(unknownBank)[0].admission, "unresolved");
  assert.deepEqual(
    returns(unknownBank)[0].stack_reads.map(
      (index) => unknownBank.stack_bytes[index].value,
    ),
    [0xff, 0x80, null],
  );

  for (const [name, assumption] of [
    ["no-native-sp", { initial_stack_pointer: undefined }],
    [
      "opaque-pea",
      {
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: undefined,
      },
    ],
    [
      "emulation-pea-wrap",
      {
        initial_cpu: { e: true, m: true, x: true },
        initial_stack_pointer: 0x100,
      },
    ],
  ]) {
    const graph = await run(
      name,
      [
        [0x808000, [...pea(0x80ff), 0x60]],
        [0x808100, [0xdb]],
      ],
      [root(assumption)],
    );
    assert.equal(returns(graph)[0].admission, "unresolved");
    assert(
      graph.frontiers.some((frontier) => frontier.reason === "return-target"),
    );
    assert(!graph.states.some((state) => state.address === 0x808100));
  }
  const clobbered = await run("same-value-alias", [
    [0x808000, [...pea(0x80ff), ...store(0x7e1fef, 0xff), 0x60]],
    [0x808100, [0xdb]],
  ]);
  assert.equal(returns(clobbered)[0].admission, "followed");
  assert.equal(returns(clobbered)[0].target_address, 0x808100);
  assert.equal(returns(clobbered)[0].frame_index, null);
  assert.deepEqual(returns(clobbered)[0].stack_reads, []);

  for (const long of [false, true]) {
    const graph = await run(long ? "rtl-wrap" : "rts-wrap", [
      [
        0x808000,
        [
          ...store(0x7e0000, 0xdb),
          ...(long ? [0xa9, 0x81, 0x48] : []),
          ...pea(0xffff),
          long ? 0x6b : 0x60,
        ],
      ],
    ]);
    one(
      graph,
      long ? 0x810000 : 0x800000,
      long ? [255, 255, 0x81] : [255, 255],
    );
    assert.equal(
      at(graph, long ? 0x810000 : 0x800000).instruction.source_bytes[0].source,
      "ram",
    );
  }
  const pending = await run(
    "pending-target",
    [
      [0x808000, [...pea(0x80ff), 0x60]],
      [0x808100, [0xdb]],
    ],
    [root()],
    2,
  );
  one(pending, 0x808100, [0xff, 0x80]);
  assert.equal(pending.states.at(-1).status, "pending");
  assert.equal(pending.states.at(-1).facts.stack_height, 0);
  assert.equal(pending.states.at(-1).facts.sp_value, 0x1ff0);
  return { ok: true, workflows, original_unchanged: true };
}
