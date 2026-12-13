import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal instructions and CPU/file coordinates, independent of the production decoder. */
export async function verifyPackageSnesDiscovery(invoke, workspace) {
  const bytes = snesCartridgeFixture("headered");
  const put = (offset, code) => bytes.set(code, 512 + offset);
  put(
    0,
    [
      0x18, 0xfb, 0xc2, 0x30, 0xd0, 5, 0xe2, 0x20, 0x4c, 0x10, 0x80, 0xc2, 0x20,
      0x80, 1, 0xea, 0xa9, 0x34, 0xdb, 0xdb,
    ],
  );
  put(0x20, [0x22, 0, 0x80, 1, 0xa9, 0x77]);
  put(0x30, [0x5c, 0x20, 0x80, 1]);
  put(0x40, [0x18, 0x90, 2, 0xdb, 0xdb, 0xdb]);
  put(0x50, [0x90, 3, 0xfb, 0xdb, 0xea, 0xfb, 0xdb]);
  put(0x60, [0x6c, 0, 0x20]); // RAM/device pointer remains unauthenticated.
  put(0x70, [0xfc, 0, 0x90]);
  put(0x80, [0x28, 0xa9, 0x34, 0xea, 0xdb]);
  put(0x90, [0xcb]);
  put(0xa0, [0, 0xaa]);
  put(0xb0, [0x5c, 0, 0, 0x7e]);
  put(0x8000, [0x20, 0x10, 0x80, 0xa9, 0x88]);
  put(0x8010, [0xe2, 0x20, 0xa9, 0x56, 0x60]);
  put(0x8020, [0x80, 0xfe]);
  const path = join(workspace, "literal-snes-discovery.smc");
  await writeFile(path, bytes);
  let workflows = 0;
  const sources = new Map([[path, bytes]]);
  const run = async (query = {}, selectedPath = path) => {
    const source = sources.get(selectedPath);
    assert.ok(source);
    const evidence = await invoke("discover-snes-code", {
      path: selectedPath,
      ...query,
    });
    workflows++;
    const digest = createHash("sha256").update(source).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.deepEqual(evidence.normalized_result.cartridge.artifact, {
      path: selectedPath,
      bytes: source.length,
      sha256: digest,
    });
    const graph = evidence.normalized_result.discovery;
    if (graph.status === "derived") {
      for (const state of graph.states) {
        if (state.status !== "decoded") continue;
        assert.equal(state.instruction.address, state.address);
        assert.deepEqual(state.instruction.context_before, state.context);
        for (const byte of state.instruction.source_bytes)
          assert.equal(source[byte.file_offset], byte.value);
      }
      for (const edge of graph.edges) {
        if (edge.admission === "followed")
          assert.equal(
            graph.states[edge.to_state].address,
            edge.target_address,
          );
      }
    }
    return graph;
  };
  const root = (address, context = { e: false, m: true, x: true }) => ({
    roots: [{ address, initial_cpu: context }],
  });
  const main = await run();
  assert.equal(main.status, "derived");
  assert.equal(main.termination, "queue-exhausted");
  assert.deepEqual(
    main.states.map((state) => state.address),
    [
      0x8000, 0x8001, 0x8002, 0x8004, 0x800b, 0x8006, 0x800d, 0x8008, 0x8010,
      0x8010, 0x8013, 0x8012,
    ],
  );
  assert.deepEqual(main.coverage, {
    examined_states: 12,
    decoded_states: 12,
    dma_states: 0,
    hdma_states: 0,
    interrupt_states: 0,
    mode_states: 0,
    stack_states: 0,
    prefetch_states: 0,
    pending_states: 0,
    frontier_states: 0,
    unresolved_edges: 0,
    excluded_edges: 0,
  });
  assert.deepEqual(main.frontiers, []);
  const joined = main.states.filter((state) => state.address === 0x8010);
  assert.deepEqual(
    joined.map((state) => [
      state.context.m,
      state.instruction.length,
      state.instruction.operand_text,
    ]),
    [
      [false, 3, "#$DB34"],
      [true, 2, "#$34"],
    ],
  );
  assert.deepEqual(
    joined.map((state) =>
      state.instruction.source_bytes.map((byte) => byte.file_offset),
    ),
    [
      [528, 529, 530],
      [528, 529],
    ],
  );

  const limited = await run({ max_work_items: 4 });
  assert.equal(limited.termination, "work-limit");
  assert.deepEqual(limited.coverage, {
    examined_states: 4,
    decoded_states: 4,
    dma_states: 0,
    hdma_states: 0,
    interrupt_states: 0,
    mode_states: 0,
    stack_states: 0,
    prefetch_states: 0,
    pending_states: 2,
    frontier_states: 0,
    unresolved_edges: 0,
    excluded_edges: 0,
  });
  assert.deepEqual(
    limited.states
      .filter((state) => state.status === "pending")
      .map((state) => state.address),
    [0x800b, 0x8006],
  );

  const calls = await run(root(0x8020));
  assert.deepEqual(
    calls.states.map((state) => state.address),
    [0x8020, 0x018000, 0x018010, 0x018012, 0x018014],
  );
  assert.deepEqual(
    calls.edges
      .filter((edge) => edge.kind === "call")
      .map((edge) => edge.target_address),
    [0x018000, 0x018010],
  );
  assert.deepEqual(
    calls.edges
      .filter((edge) => edge.kind === "call-continuation")
      .map((edge) => [edge.target_address, edge.admission, edge.to_state]),
    [
      [0x8024, "unresolved", null],
      [0x018003, "unresolved", null],
    ],
  );
  assert.equal(calls.frontiers.at(-1).reason, "return-target");
  assert.deepEqual(
    calls.states[1].instruction.source_bytes.map((byte) => byte.file_offset),
    [33280, 33281, 33282],
  );

  const aliases = await run({
    roots: [
      root(0x8020).roots[0],
      root(0x808020).roots[0],
      root(0x8020).roots[0],
    ],
  });
  assert.deepEqual(
    aliases.roots.map((item) => item.state_index),
    [0, 1, 0],
  );
  assert.deepEqual(
    aliases.states
      .slice(0, 2)
      .map((state) =>
        state.instruction.source_bytes.map((byte) => byte.file_offset),
      ),
    [
      [544, 545, 546, 547],
      [544, 545, 546, 547],
    ],
  );
  assert.equal(
    aliases.states.filter((state) => state.address === 0x018000).length,
    1,
  );

  const loop = await run(root(0x8030));
  assert.equal(loop.termination, "queue-exhausted");
  assert.equal(loop.states.length, 2);
  assert.deepEqual(
    loop.edges.map((edge) => [edge.kind, edge.to_state]),
    [
      ["jump", 1],
      ["branch-taken", 1],
    ],
  );

  const knownCarry = await run(root(0x8040));
  assert.deepEqual(
    knownCarry.states.map((state) => state.address),
    [0x8040, 0x8041, 0x8045],
  );
  assert.deepEqual(
    knownCarry.edges
      .filter((edge) => edge.admission === "excluded")
      .map((edge) => [edge.kind, edge.target_address]),
    [["branch-not-taken", 0x8043]],
  );
  const unknownCarry = await run(root(0x8050));
  assert.deepEqual(
    unknownCarry.states
      .filter((state) => state.instruction.mnemonic === "XCE")
      .map((state) => [
        state.address,
        state.context.c,
        state.instruction.context_after.e,
      ]),
    [
      [0x8055, false, false],
      [0x8052, true, true],
    ],
  );

  const frontiers = await run({
    roots: [0x8060, 0x8070, 0x8080, 0x8090, 0x80a0, 0x80b0].map(
      (address) => root(address).roots[0],
    ),
  });
  assert.deepEqual(
    frontiers.frontiers
      .filter((frontier) => frontier.reason !== "call-return-context")
      .map((frontier) => frontier.reason)
      .sort(),
    [
      "indirect-target",
      "wait-resume",
      "return-target",
      "unmapped-source",
    ].sort(),
  );
  assert.equal(frontiers.termination, "work-limit");
  assert.equal(frontiers.coverage.examined_states, 4096);
  assert.equal(frontiers.coverage.index_states, 255);
  assert.equal(frontiers.coverage.pending_states, 256);
  const indexed = frontiers.indirect_pointers.filter(
    (pointer) => pointer.mode === "absolute-indexed-indirect",
  );
  assert.deepEqual(
    indexed.map((pointer) => pointer.x_value).sort((a, b) => a - b),
    Array.from({ length: 256 }, (_, index) => index),
  );
  for (const pointer of indexed) {
    assert.equal(pointer.base_address, 0x9000 + pointer.x_value);
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.cpu_address),
      [pointer.base_address, pointer.base_address + 1],
    );
    assert.deepEqual(
      pointer.source_bytes.map((byte) => byte.value),
      [0xea, 0xea],
    );
    assert.equal(pointer.target_address, 0xeaea);
  }
  const unprovenCalls = frontiers.frontiers.filter(
    (frontier) => frontier.reason === "call-return-context",
  );
  assert.equal(unprovenCalls.length, 256);
  assert.ok(unprovenCalls.every((frontier) => frontier.address === 0x8073));
  const software = frontiers.states.find((state) => state.address === 0x80a0);
  assert.equal(software.instruction.mnemonic, "BRK");
  assert.equal(software.instruction.source_bytes[1].value, 0xaa);
  assert.equal(software.software_interrupt.vector_address, 0xffe6);
  assert.equal(software.software_interrupt.handler_address, 0x8000);
  assert.equal(software.software_interrupt.interrupt_frame, null);
  assert.equal(
    frontiers.states.find((state) => state.address === 0x8081).flag,
    "m",
  );
  assert.deepEqual(
    frontiers.states.find((state) => state.address === 0x7e0000).source_bytes,
    [],
  );

  const unspecified = await run({ roots: [{ address: 0x8010 }] });
  assert.equal(unspecified.states[0].status, "mode-condition");
  assert.equal(unspecified.states[0].flag, "m");
  assert.deepEqual(unspecified.states[0].context, {
    e: null,
    m: null,
    x: null,
    c: null,
  });

  const capacity = await run(root(0x9000, { e: true }));
  assert.equal(capacity.termination, "work-limit");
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
    unresolved_edges: 0,
    excluded_edges: 0,
  });
  assert.equal(capacity.states.length, 4097);
  assert.equal(capacity.states.at(-1).status, "pending");
  assert.equal(capacity.states.at(-1).address, 0xa000);
  for (const state of capacity.states.slice(0, -1)) {
    assert.equal(state.instruction.mnemonic, "NOP");
    assert.equal(
      state.instruction.source_bytes[0].file_offset,
      512 + state.address - 0x8000,
    );
  }

  const hi = snesCartridgeFixture("hirom"),
    hiPath = join(workspace, "literal-discovery-hirom.sfc");
  hi[0xffff] = 0x4c;
  hi.set([0x10, 0], 0);
  hi[0x10] = 0xdb;
  sources.set(hiPath, hi);
  await writeFile(hiPath, hi);
  const wrapped = await run(root(0xc0ffff), hiPath);
  assert.deepEqual(
    wrapped.states.map((state) => state.address),
    [0xc0ffff, 0xc00010],
  );
  assert.deepEqual(
    wrapped.states[0].instruction.source_bytes.map((byte) => [
      byte.cpu_address,
      byte.file_offset,
    ]),
    [
      [0xc0ffff, 65535],
      [0xc00000, 0],
      [0xc00001, 1],
    ],
  );

  const ex = snesCartridgeFixture("exhirom"),
    exPath = join(workspace, "literal-discovery-exhirom.sfc");
  ex.set([0x5c, 0x10, 0x80, 0xc0], 0x408000);
  ex[0x8010] = 0xdb;
  sources.set(exPath, ex);
  await writeFile(exPath, ex);
  const extended = await run({}, exPath);
  assert.deepEqual(
    extended.states.map((state) => [
      state.address,
      state.instruction.source_bytes[0].file_offset,
    ]),
    [
      [0x8000, 0x408000],
      [0xc08010, 0x8010],
    ],
  );

  const dense = snesCartridgeFixture("hirom"),
    densePath = join(workspace, "literal-discovery-dense-calls.sfc");
  for (let offset = 0; offset < 4096 * 3; offset += 3)
    dense.set([0x20, (offset + 3) & 255, (offset + 3) >> 8], offset);
  sources.set(densePath, dense);
  await writeFile(densePath, dense);
  const callCapacity = await run(root(0xc00000), densePath);
  assert.equal(callCapacity.termination, "work-limit");
  assert.deepEqual(callCapacity.coverage, {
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
  assert.equal(callCapacity.states.length, 4097);
  assert.equal(callCapacity.frontiers.length, 4096);
  assert.equal(callCapacity.states.at(-1).address, 0xc03000);
  for (const [index, state] of callCapacity.states.slice(0, -1).entries()) {
    assert.equal(state.instruction.mnemonic, "JSR");
    assert.equal(state.address, 0xc00000 + index * 3);
    assert.deepEqual(state.instruction.flow.targets, [state.address + 3]);
    assert.deepEqual(
      state.instruction.source_bytes.map((byte) => byte.file_offset),
      [index * 3, index * 3 + 1, index * 3 + 2],
    );
  }

  for (const kind of ["ambiguous", "special"]) {
    const unavailablePath = join(workspace, `literal-discovery-${kind}.sfc`),
      source = snesCartridgeFixture(kind);
    sources.set(unavailablePath, source);
    await writeFile(unavailablePath, source);
    assert.equal((await run({}, unavailablePath)).status, "unavailable");
  }
  for (const [sourcePath, source] of sources)
    assert.deepEqual(await readFile(sourcePath), source);
  assert.equal(workflows, 15);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Authored rooted static control-flow/call-target discovery and explicit boundaries; no observed execution, matched return, whole-game or external engine claim.",
  };
}
