import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored byte sequences and expected coordinates; no production decoder/stack/pointer helpers. */
export async function verifyPackageSnesControlFlow(invoke, workspace) {
  const bytes = snesCartridgeFixture("headered");
  const put = (offset, code) => bytes.set(code, 512 + offset);
  put(0, [0x20, 0, 0x81, 0xa0, 0x34, 0xa9, 0x56, 0xdb]);
  put(
    0x100,
    [
      0x08, 0xe2, 0x30, 0x20, 0x20, 0x81, 0x28, 0xa2, 0x78, 0x56, 0xe2, 0x30,
      0x60,
    ],
  );
  put(0x120, [0x22, 0, 0x81, 1, 0x60]);
  put(0x8100, [0xc2, 0x30, 0xa9, 0x34, 0x12, 0xe2, 0x30, 0x6b]);
  for (const offset of [0x30, 0x40]) put(offset, [0x22, 0, 0x82, 1, 0xdb]);
  put(0x8200, [0x6b]);
  put(0x50, [0x20, 0x40, 0x81, 0xdb]);
  put(0x140, [0x5c, 0x40, 0x81, 1]);
  put(0x8140, [0x60]);
  put(0x8053, [0xdb]);
  put(0x60, [0x20, 0x50, 0x81, 0xa2, 0x34, 0xdb]);
  put(0x150, [0x08, 0x18, 0x28, 0x60]);
  put(
    0x290,
    [0x18, 0xfb, 0xc2, 0x10, 0xa2, 0xff, 0x1f, 0x9a, 0x20, 0x60, 0x83, 0xdb],
  );
  put(0x360, [0x60]);
  put(0x68, [0x22, 0x60, 0x81, 1, 0xdb]);
  put(0x8160, [0x6b]);
  const call = (offset, target, long = false) =>
    put(offset, [
      ...(long
        ? [0x22, target & 255, target >>> 8, 1]
        : [0x20, target & 255, target >>> 8]),
      0xdb,
    ]);
  call(0x70, 0x8160);
  put(0x160, [0x48, 0x60]);
  call(0x80, 0x8170);
  put(0x170, [0x8f, 0xf0, 0x1f, 0x7e, 0x60]); // Actual alias of the protected return high byte.
  call(0x90, 0x8180);
  put(0x180, [0x6b]);
  call(0xa0, 0x8180, true);
  put(0x8180, [0x60]);
  put(0x80a4, [0xdb]); // RTS consumes the low/high bytes of this JSL frame in its current bank.
  call(0xb0, 0x8190);
  put(0x190, [0xa2, 0, 0x9a, 0x60]);
  call(0xc0, 0x81a0);
  put(0x1a0, [0x38, 0xfb, 0x60]);
  call(0xd0, 0x81b0, true);
  put(0x81b0, [0x6b]);
  call(0xe0, 0x81b0);
  put(0x1b0, [0x8f, 0xff, 0x1f, 0, 0x60]); // A word crosses the WRAM mirror into I/O.
  call(0xf0, 0x81c0);
  put(0x1c0, [0x8f, 0, 0x20, 0x7e, 0x60]);
  put(0x200, [0x6c, 0, 0x90]);
  put(0x1000, [0, 0x83]);
  put(0x300, [0xdb]);
  put(0x210, [0xdc, 0x10, 0x90]);
  put(0x1010, [0x10, 0x83, 1]);
  put(0x8310, [0xdb]);
  put(0x220, [0xa2, 2, 0xfc, 0x20, 0x90, 0xa9, 0x34, 0xdb]);
  put(0x1022, [0x20, 0x83]);
  put(0x320, [0xe2, 0x20, 0x60]);
  put(0x230, [0xa2, 4, 0xda, 0xa2, 6, 0xfa, 0x7c, 0x30, 0x90]);
  put(0x1034, [0x30, 0x83]);
  put(0x330, [0xdb]);
  put(0x240, [0x7c, 0x40, 0x90]);
  put(0x250, [0xdc, 0xff, 0xff]);
  put(0x7fff, [0x34]);
  put(0x260, [0x6c, 0x10, 0]);
  put(0x2a0, [0xfc, 0x20, 0x90]);
  put(0x8240, [0xa2, 2, 0x7c, 0x50, 0x90]);
  put(0x9052, [0x40, 0x83]);
  put(0x1052, [0xff, 0xff]);
  put(0x8340, [0xdb]);
  put(0x8270, [0x6c, 0x60, 0x90]);
  put(0x1060, [0x50, 0x83]);
  put(0x8350, [0xdb]);
  // Indexed JSR uses native-style pushes even in emulation.
  put(0x280, [0xa2, 0, 0xfc, 0x20, 0x90]);
  put(0x1020, [0x50, 0x83]);
  put(0x350, [0x60]);
  const path = join(workspace, "literal-snes-control-flow.smc");
  await writeFile(path, bytes);
  const sources = new Map([[path, bytes]]);
  let workflows = 0;
  const run = async (query, selectedPath = path) => {
    const source = sources.get(selectedPath);
    const evidence = await invoke("discover-snes-code", {
      path: selectedPath,
      ...query,
    });
    workflows++;
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(source).digest("hex"),
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const state of graph.states)
      if (state.status === "decoded")
        for (const byte of state.instruction.source_bytes)
          assert.equal(source[byte.file_offset], byte.value);
    for (const pointer of graph.indirect_pointers)
      for (const byte of pointer.source_bytes)
        if (byte.source === "rom")
          assert.equal(source[byte.file_offset], byte.value);
    for (const edge of graph.edges)
      if (edge.admission === "followed")
        assert.equal(graph.states[edge.to_state].address, edge.target_address);
    return graph;
  };
  const root = (address, options = {}) =>
    Object.fromEntries(
      Object.entries({
        address,
        initial_cpu: { e: false, m: true, x: true },
        initial_stack_pointer: 0x1ff0,
        ...options,
      }).filter(([, value]) => value !== undefined),
    );
  const followedReturns = (graph) =>
    graph.edges.filter(
      (edge) => edge.kind === "return" && edge.admission === "followed",
    );
  const decodedAt = (graph, address) => {
    const state = graph.states.find(
      (state) => state.address === address && state.status === "decoded",
    );
    assert.ok(state, `Missing decoded CPU ${address.toString(16)}`);
    return state;
  };
  const nested = await run({
    roots: [
      root(0x8000, { initial_cpu: { e: false, m: false, x: false, c: true } }),
    ],
  });
  assert.deepEqual(
    followedReturns(nested).map((edge) => edge.target_address),
    [0x8124, 0x8106, 0x8003],
  );
  assert.equal(nested.call_frames.length, 3);
  assert.deepEqual(
    nested.call_frames.map((frame) => [
      frame.kind,
      frame.parent_frame,
      frame.return_address,
    ]),
    [
      ["rts", null, 0x8003],
      ["rts", 0, 0x8106],
      ["rtl", 1, 0x8124],
    ],
  );
  assert.deepEqual(nested.frontiers, []);
  assert.deepEqual(
    [
      decodedAt(nested, 0x8107).instruction.length,
      decodedAt(nested, 0x8107).context,
    ],
    [3, { e: false, m: false, x: false, c: true }],
  );
  assert.equal(decodedAt(nested, 0x8003).instruction.length, 2);
  assert.equal(decodedAt(nested, 0x8005).instruction.length, 2);
  assert.equal(decodedAt(nested, 0x8003).facts.x_value, 0x78);
  assert.equal(decodedAt(nested, 0x8003).facts.sp_value, 0x1ff0);
  for (const edge of followedReturns(nested))
    assert.deepEqual(
      edge.stack_reads,
      nested.call_frames[edge.frame_index].stack_indices.toReversed(),
    );
  const callers = await run({ roots: [root(0x8030), root(0x8040)] });
  const sharedCallee = callers.states.filter(
    (state) => state.address === 0x018200,
  );
  assert.equal(sharedCallee.length, 2);
  assert.notEqual(
    sharedCallee[0].facts.frame_index,
    sharedCallee[1].facts.frame_index,
  );
  assert.deepEqual(
    followedReturns(callers)
      .map((edge) => edge.target_address)
      .sort(),
    [0x8034, 0x8044],
  );
  assert.deepEqual(callers.frontiers, []);
  const bank = await run({ roots: [root(0x8050)] });
  assert.equal(bank.call_frames[0].return_address, 0x8053);
  assert.deepEqual(
    followedReturns(bank).map((edge) => edge.target_address),
    [0x018053],
  );
  assert.equal(
    bank.states.some((state) => state.address === 0x8053),
    false,
  );
  const opaque = await run({
    roots: [
      root(0x8060, {
        initial_cpu: { e: true, c: true },
        initial_stack_pointer: undefined,
      }),
      root(0x8290, {
        initial_cpu: { e: true },
        initial_stack_pointer: undefined,
      }),
    ],
  });
  assert.equal(opaque.call_frames[0].model, "opaque-emulation");
  assert.equal(
    opaque.call_frames[0].stack_indices.every(
      (index) => opaque.stack_bytes[index].physical_address === null,
    ),
    true,
  );
  assert.deepEqual(
    followedReturns(opaque).map((edge) => edge.target_address),
    [0x8063, 0x829b],
  );
  assert.equal(decodedAt(opaque, 0x8063).context.c, true);
  assert.equal(decodedAt(opaque, 0x8298).facts.sp_value, 0x1fff);
  assert.equal(opaque.call_frames[1].model, "physical-wram");
  const failures = await run({
    roots: [
      0x8070, 0x8080, 0x8090, 0x80a0, 0x80b0, 0x80c0, 0x80d0, 0x80e0, 0x80f0,
    ].map((address) =>
      root(address, {
        ...(address === 0x80d0 ? { initial_stack_pointer: undefined } : {}),
        ...(address === 0x80e0
          ? { initial_cpu: { e: false, m: false, x: true } }
          : {}),
      }),
    ),
  });
  assert.deepEqual(
    followedReturns(failures).map((edge) => edge.target_address),
    [0x0180a4, 0x80f3],
  );
  assert.equal(
    failures.frontiers.filter((frontier) => frontier.reason === "return-target")
      .length,
    7,
  );
  assert.equal(
    failures.frontiers.filter(
      (frontier) => frontier.reason === "call-return-context",
    ).length,
    8,
  );
  assert.equal(decodedAt(failures, 0x0180a4).facts.frame_index, null);
  assert.equal(decodedAt(failures, 0x0180a4).facts.stack_height, 1);
  for (const address of [
    0x8073, 0x8083, 0x8093, 0x80a4, 0x80b3, 0x80c3, 0x80d4, 0x80e3,
  ])
    assert.equal(
      failures.states.some((state) => state.address === address),
      false,
    );
  const quirks = await run({
    roots: [0x8068, 0x8280].map((address) =>
      root(address, { initial_cpu: { e: true }, initial_stack_pointer: 0x100 }),
    ),
  });
  assert.equal(quirks.call_frames.length, 2);
  assert.deepEqual(
    quirks.call_frames.map((frame) =>
      frame.stack_indices.map(
        (index) => quirks.stack_bytes[index].physical_address,
      ),
    ),
    [
      [0x100, 0xff, 0xfe],
      [0x100, 0xff],
    ],
  );
  assert.deepEqual(followedReturns(quirks), []);
  assert.equal(
    quirks.frontiers.filter((frontier) => frontier.reason === "return-target")
      .length,
    2,
  );
  const pointers = await run({
    roots: [
      0x8200, 0x8210, 0x8220, 0x8230, 0x8240, 0x8250, 0x8260, 0x018240,
      0x018270, 0x82a0,
    ].map((address) =>
      root(
        address,
        address === 0x8220
          ? { initial_cpu: { e: false, m: false, x: true } }
          : {},
      ),
    ),
  });
  const pointerAt = (address) =>
    pointers.indirect_pointers.find(
      (pointer) => pointers.states[pointer.state_index].address === address,
    );
  assert.deepEqual(
    pointerAt(0x8200).source_bytes.map((byte) => [
      byte.cpu_address,
      byte.file_offset,
      byte.value,
    ]),
    [
      [0x9000, 0x1200, 0],
      [0x9001, 0x1201, 0x83],
    ],
  );
  assert.equal(pointerAt(0x8210).target_address, 0x018310);
  assert.equal(pointerAt(0x8222).x_value, 2);
  assert.equal(pointerAt(0x8222).base_address, 0x9022);
  assert.deepEqual(
    followedReturns(pointers)
      .filter(
        (edge) =>
          pointers.states[pointers.call_frames[edge.frame_index].call_state]
            .address === 0x8222,
      )
      .map((edge) => edge.target_address),
    [0x8225],
  );
  assert.equal(decodedAt(pointers, 0x8225).instruction.length, 2);
  assert.equal(pointerAt(0x8236).x_value, 4);
  assert.equal(pointerAt(0x8236).target_address, 0x8330);
  assert.equal(pointers.termination, "work-limit");
  assert.equal(pointers.coverage.examined_states, 4096);
  assert.ok(pointers.coverage.pending_states > 0);
  assert.equal(pointers.coverage.index_states, 510);
  for (const address of [0x8240, 0x82a0]) {
    const selected = pointers.indirect_pointers.filter(
      (pointer) => pointers.states[pointer.state_index].address === address,
    );
    assert.equal(selected.length, 256);
    assert.equal(new Set(selected.map((pointer) => pointer.x_value)).size, 256);
    for (const pointer of selected) {
      assert.equal(
        pointer.base_address,
        (address === 0x8240 ? 0x9040 : 0x9020) + pointer.x_value,
      );
      assert.equal(pointer.source_bytes.length, 2);
      assert.deepEqual(
        pointer.source_bytes.map((byte) => byte.cpu_address),
        [pointer.base_address, pointer.base_address + 1],
      );
      assert.equal(
        pointer.target_address,
        pointer.source_bytes[0].value | (pointer.source_bytes[1].value << 8),
      );
    }
  }
  const numericCalls = pointers.call_frames.filter(
    (frame) => pointers.states[frame.call_state].address === 0x82a0,
  );
  assert.equal(numericCalls.length, 256);
  for (const frame of numericCalls) {
    assert.equal(frame.return_address, 0x82a3);
    assert.equal(frame.parent_frame, null);
    assert.deepEqual(
      frame.stack_indices.map((index) => pointers.stack_bytes[index].value),
      [0x82, 0xa2],
    );
  }
  const numericReturns = followedReturns(pointers).filter(
    (edge) =>
      pointers.states[pointers.call_frames[edge.frame_index].call_state]
        .address === 0x82a0,
  );
  assert.deepEqual(
    numericReturns
      .map(
        (edge) =>
          pointers.states[pointers.call_frames[edge.frame_index].call_state]
            .facts.x_value,
      )
      .sort((a, b) => a - b),
    [0, 2, 64],
  );
  for (const edge of numericReturns) {
    assert.equal(edge.target_address, 0x82a3);
    assert.deepEqual(
      edge.stack_reads,
      pointers.call_frames[edge.frame_index].stack_indices.toReversed(),
    );
  }
  assert.ok(
    pointers.edges.some(
      (edge) =>
        edge.kind === "call-continuation" &&
        edge.admission === "unresolved" &&
        numericCalls.some((frame) => frame.index === edge.frame_index),
    ),
  );
  assert.deepEqual(
    pointerAt(0x8250)
      .source_bytes.filter((byte) => byte.source === "rom")
      .map((byte) => [byte.cpu_address, byte.file_offset, byte.value]),
    [[0xffff, 0x81ff, 0x34]],
  );
  assert.equal(pointerAt(0x8250).target_address, null);
  assert.deepEqual(pointerAt(0x8250).source_bytes.slice(1), [
    {
      source: "ram",
      cpu_address: 0,
      ram_offset: 0,
      value: null,
      write_index: null,
    },
    {
      source: "ram",
      cpu_address: 1,
      ram_offset: 1,
      value: null,
      write_index: null,
    },
  ]);
  assert.deepEqual(pointerAt(0x8260).source_bytes, [
    {
      source: "ram",
      cpu_address: 0x10,
      ram_offset: 0x10,
      value: null,
      write_index: null,
    },
    {
      source: "ram",
      cpu_address: 0x11,
      ram_offset: 0x11,
      value: null,
      write_index: null,
    },
  ]);
  assert.equal(pointerAt(0x018242).base_address, 0x019052);
  assert.deepEqual(
    pointerAt(0x018242).source_bytes.map((byte) => byte.file_offset),
    [0x9252, 0x9253],
  );
  assert.equal(pointerAt(0x018242).target_address, 0x018340);
  assert.equal(pointerAt(0x018270).base_address, 0x9060);
  assert.equal(pointerAt(0x018270).target_address, 0x018350);
  assert.deepEqual(
    pointerAt(0x018270).source_bytes.map((byte) => byte.file_offset),
    [0x1260, 0x1261],
  );
  assert.equal(
    pointers.frontiers.filter(
      (frontier) => frontier.reason === "indirect-target",
    ).length,
    2,
  );
  const hi = snesCartridgeFixture("hirom"),
    hiPath = join(workspace, "literal-snes-pointer-wrap.sfc");
  hi.set([0xa2, 2, 0, 0x7c, 0xfe, 0xff], 0x8000);
  hi.set([0x10, 0x80], 0);
  hi[0x8010] = 0xdb;
  hi.set([0xa2, 0, 0, 0x7c, 0xff, 0xff], 0x18020);
  hi[0x1ffff] = 0x30;
  hi[0x10000] = 0x80;
  hi[0x18030] = 0xdb;
  await writeFile(hiPath, hi);
  sources.set(hiPath, hi);
  const wrap = await run(
    {
      roots: [0xc08000, 0xc18020].map((address) =>
        root(address, { initial_cpu: { e: false, m: false, x: false } }),
      ),
    },
    hiPath,
  );
  assert.deepEqual(
    wrap.indirect_pointers.map((pointer) => [
      pointer.base_address,
      pointer.target_address,
    ]),
    [
      [0xc00000, 0xc08010],
      [0xc1ffff, 0xc18030],
    ],
  );
  assert.deepEqual(
    wrap.indirect_pointers[1].source_bytes.map((byte) => [
      byte.cpu_address,
      byte.file_offset,
    ]),
    [
      [0xc1ffff, 0x1ffff],
      [0xc10000, 0x10000],
    ],
  );
  const limited = await run({ roots: [root(0x8000)], max_work_items: 4 });
  assert.equal(limited.termination, "work-limit");
  assert.equal(limited.call_frames.length, 2);
  assert.equal(limited.stack_bytes.length, 5);
  assert.equal(limited.states.at(-1).status, "pending");
  assert.equal(limited.states.at(-1).address, 0x8120);
  assert.equal(
    limited.frontiers.filter(
      (frontier) => frontier.reason === "call-return-context",
    ).length,
    2,
  );
  const dense = snesCartridgeFixture("hirom"),
    densePath = join(workspace, "literal-snes-qualified-call-capacity.sfc");
  for (let offset = 0; offset < 4096 * 3; offset += 3)
    dense.set([0x20, (offset + 3) & 255, (offset + 3) >>> 8], offset);
  await writeFile(densePath, dense);
  sources.set(densePath, dense);
  const capacity = await run(
    { roots: [root(0xc00000, { initial_stack_pointer: 0x1fff })] },
    densePath,
  );
  assert.deepEqual(capacity.coverage, {
    examined_states: 4096,
    decoded_states: 4096,
    dma_states: 0,
    hdma_states: 0,
    interrupt_states: 0,
    mode_states: 0,
    stack_states: 0,
    prefetch_states: 0,
    pending_states: 1,
    frontier_states: 0,
    unresolved_edges: 4096,
    excluded_edges: 0,
  });
  assert.equal(capacity.call_frames.length, 4096);
  assert.equal(capacity.stack_bytes.length, 8192);
  assert.equal(capacity.states.at(-1).address, 0xc03000);
  assert.equal(capacity.states.at(-1).facts.stack_height, 8192);
  assert.equal(capacity.states.at(-1).facts.sp_value, 0xffff);
  assert.equal(capacity.stack_bytes.at(-1).physical_address, 0);
  for (const [index, frame] of capacity.call_frames.entries()) {
    assert.equal(frame.call_state, index);
    assert.equal(frame.parent_frame, index === 0 ? null : index - 1);
    assert.deepEqual(frame.stack_indices, [index * 2, index * 2 + 1]);
  }
  for (const [sourcePath, source] of sources)
    assert.deepEqual(await readFile(sourcePath), source);
  assert.equal(workflows, 10);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Authored conditional 65C816 calls, byte-proven returns and authenticated ROM indirect tables. No runtime, RAM-pointer, interrupt-frame, external-engine or whole-game claim.",
  };
}
