import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored BRK/COP, signatures, vectors and exact saved PCs; no production analysis helpers. */
export async function verifyPackageSnesSoftwareInterrupts(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: true },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: true,
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const decoded = (graph, address, mnemonic) =>
    graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === address &&
        (!mnemonic || state.instruction.mnemonic === mnemonic),
    );
  const returned = (graph) =>
    graph.edges.filter(
      (edge) => edge.kind === "return" && edge.admission === "followed",
    );
  const software = (graph) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.software_interrupt !== null,
    );
  const select = (graph, input) => {
    const seen = new Set([graph.roots[input].state_index]);
    for (const state of graph.states)
      if (seen.has(state.index))
        for (const edge of graph.edges)
          if (edge.from_state === state.index && edge.to_state !== null)
            seen.add(edge.to_state);
    return {
      ...graph,
      states: graph.states.filter((state) => seen.has(state.index)),
      edges: graph.edges.filter((edge) => seen.has(edge.from_state)),
    };
  };
  const run = async (
    name,
    {
      main = [0, 0xaa, 0xdb],
      brk = [0x40],
      cop = [0x40],
      pieces = [],
      roots = [root()],
      max_work_items = 4096,
    } = {},
  ) => {
    const bytes = snesCartridgeFixture("headered");
    const put = (address, code) => bytes.set(code, 512 + (address & 0x7fff));
    put(0x8000, main);
    put(0x9000, brk);
    put(0x9100, cop);
    put(0x9200, [0x40]);
    for (const [address, value] of [
      [0xffe6, 0x9000],
      [0xfffe, 0x9000],
      [0xffe4, 0x9100],
      [0xfff4, 0x9100],
      [0xffea, 0x9200],
      [0xfffa, 0x9200],
      [0xffee, 0x9300],
    ])
      put(address, [value & 255, value >>> 8]);
    for (const [address, code] of pieces) put(address, code);
    const path = join(workspace, `literal-software-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const [input, entry] of roots.entries())
      assert.equal(
        graph.states[graph.roots[input].state_index].address,
        entry.address,
      );
    for (const state of graph.states) {
      const code =
        state.status === "decoded" ? state.instruction.source_bytes : [];
      for (const byte of [...code, ...(state.data_reads ?? [])]) {
        if (byte.file_offset !== undefined)
          assert.equal(bytes[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      }
      if (state.status === "decoded" && state.software_interrupt !== null) {
        assert(["BRK", "COP"].includes(state.instruction.mnemonic));
        assert.equal(state.instruction.source_bytes.length, 2);
        assert.equal(
          state.facts_after.interrupt_event_index,
          state.facts.interrupt_event_index,
        );
      }
    }
    assert.deepEqual(await readFile(path), bytes);
    return graph;
  };

  const native = await run("native", {
    main: [0x20, 0, 0x82, 0xdb],
    pieces: [
      [0x8100, [0x20, 0, 0x83, 0xdb]],
      [0x8200, [0, 0xaa, 0x60]],
      [0x8300, [2, 0xbb, 0x60]],
      [0xa000, [0x6b]],
    ],
    brk: [
      0xc2,
      0x30,
      0xa2,
      0x34,
      0x12,
      0xa9,
      0x78,
      0x56,
      0x18,
      ...call(0xa000),
      0x40,
    ],
    cop: [0x08, 0x78, 0x28, 0x38, 0x40],
    roots: [
      root(),
      root({
        address: 0x808100,
        initial_interrupt_disable: false,
        initial_cpu: { e: false, m: true, x: true, c: false },
      }),
    ],
  });
  for (const [input, vector, handler, continuation, last] of [
    [0, 0xffe6, 0x9000, 0x808202, 0x808003],
    [1, 0xffe4, 0x9100, 0x808302, 0x808103],
  ]) {
    const g = select(native, input),
      state = software(g)[0],
      info = state.software_interrupt;
    assert.equal(info.vector_address, vector);
    assert.equal(info.handler_address, handler);
    assert.deepEqual(
      state.data_reads.map((byte) => byte.cpu_address),
      [vector, vector + 1],
    );
    assert.equal(state.facts_after.interrupt_disable, true);
    const frame = g.call_frames[info.interrupt_frame];
    assert.equal(frame.kind, "rti");
    assert.equal(g.call_frames[frame.parent_frame].kind, "rts");
    assert.equal(frame.return_address, continuation);
    assert.deepEqual(
      frame.stack_indices.map((index) => [
        g.stack_bytes[index].physical_address,
        g.stack_bytes[index].value,
      ]),
      [
        [0x1fee, 0x80],
        [0x1fed, input ? 0x83 : 0x82],
        [0x1fec, 2],
        [0x1feb, null],
      ],
    );
    assert.equal(decoded(g, continuation).facts.interrupt_disable, input === 0);
    assert.equal(decoded(g, continuation).context.c, input === 0);
    assert(decoded(g, last, "STP"));
  }
  assert.equal(decoded(select(native, 0), 0x808202).facts.x_value, 0x34);
  assert.equal(decoded(select(native, 0), 0x808202).facts.a_high, 0x56);
  assert.deepEqual(
    returned(select(native, 0)).map((edge) => edge.target_address),
    [0x900d, 0x808202, 0x808003],
  );
  assert.deepEqual(
    returned(select(native, 1)).map((edge) => edge.target_address),
    [0x808302, 0x808103],
  );

  const emulation = await run("emulation", {
    pieces: [[0x8100, [2, 0x22, 0xdb]]],
    roots: [0x808000, 0x808100].flatMap((address) =>
      [0x1ff, undefined].map((sp) =>
        root({
          address,
          initial_cpu: { e: true, c: false },
          initial_stack_pointer: sp,
          initial_interrupt_disable: null,
        }),
      ),
    ),
  });
  for (let input = 0; input < 4; input++) {
    const g = select(emulation, input),
      state = software(g)[0],
      continuation = input < 2 ? 0x8002 : 0x8102;
    assert.equal(
      state.software_interrupt.vector_address,
      input < 2 ? 0xfffe : 0xfff4,
    );
    assert.equal(
      g.call_frames[state.software_interrupt.interrupt_frame].stack_indices
        .length,
      3,
    );
    assert.equal(state.facts_after.sp_value, input % 2 ? null : 0x1fc);
    assert.deepEqual(
      returned(g).map((edge) => edge.target_address),
      [continuation],
    );
    assert.equal(decoded(g, continuation).facts.interrupt_disable, null);
    assert(decoded(g, continuation, "STP"));
  }

  const ram = await run("ram-code", {
    main: [
      ...[0, 0x7f, 0xea].flatMap((byte, offset) =>
        store(0x7e3000 + offset, byte),
      ),
      ...call(0x7e3000),
      0xdb,
    ],
    brk: [...store(0x7e3002, 0x6b), 0x40],
  });
  assert(
    software(ram)[0].instruction.source_bytes.every(
      (byte) => byte.source === "ram",
    ),
  );
  assert.equal(software(ram)[0].instruction.source_bytes[1].value, 0x7f);
  assert(decoded(ram, 0x7e3002, "RTL"));
  assert.deepEqual(
    returned(ram).map((edge) => edge.target_address),
    [0x7e3002, 0x808016],
  );
  assert.equal(
    ram.ram_writes[
      decoded(ram, 0x7e3002).instruction.source_bytes[0].write_index
    ].state_index,
    decoded(ram, 0x9002).index,
  );

  const handlerBytes = [
    ...call(0xa100),
    ...store(0x10, 0),
    ...store(0x11, 0xa0),
    ...store(0x12, 0),
    0x40,
  ];
  const pointerPrefix = handlerBytes.flatMap((byte, offset) =>
    store(0x7e0800 + offset, byte),
  );
  const ramHandler = await run("ram-handler-pointer", {
    main: [...pointerPrefix, 2, 0x35, 0xdc, 0x10, 0],
    cop: [0x5c, 0, 8, 0x7e],
    pieces: [
      [0xa000, [0xdb]],
      [0xa100, [0x6b]],
    ],
  });
  assert(decoded(ramHandler, 0x7e0800, "JSL"));
  assert(decoded(ramHandler, 0xa000, "STP"));
  assert.equal(ramHandler.indirect_pointers[0].target_address, 0xa000);
  assert(
    ramHandler.indirect_pointers[0].source_bytes.every(
      (byte) => byte.source === "ram",
    ),
  );

  const nested = await run("nested", {
    brk: [2, 0x42, 0x40],
    cop: [...call(0xa000), 0x40],
    pieces: [[0xa000, [0x6b]]],
    roots: [
      root({
        interrupt_events: [
          { before_address: 0x9000, kind: "irq" },
          { before_address: 0x9100, kind: "nmi" },
        ],
      }),
    ],
  });
  assert.deepEqual(
    nested.states
      .filter((state) => state.status === "interrupt-entry")
      .map((state) => [state.interrupt_kind, state.interrupt_outcome]),
    [
      ["irq", "masked"],
      ["nmi", "entered"],
    ],
  );
  assert.deepEqual(
    returned(nested).map((edge) => edge.target_address),
    [0x9100, 0x9104, 0x9002, 0x808002],
  );
  assert.equal(decoded(nested, 0x808002).facts.interrupt_event_index, 2);
  assert.equal(software(nested).length, 2);

  for (const [name, address, intact] of [
    ["saved-status", 0x7e1feb, false],
    ["parent-return", 0x7e1ff0, false],
    ["disjoint", 0x7e1f00, true],
  ]) {
    const g = await run(name, {
      main: [0x20, 0, 0x82, 0xdb],
      pieces: [[0x8200, [0, 0x71, 0x60]]],
      brk: [...store(address, 0), 0x40],
    });
    assert.equal(Boolean(decoded(g, 0x808003)), name !== "parent-return");
    assert.equal(returned(g).length, 2);
    assert.deepEqual(
      returned(g).map((edge) => edge.frame_index),
      intact ? [1, 0] : name === "parent-return" ? [1, null] : [null, null],
    );
    assert.equal(
      g.frontiers.some((frontier) => frontier.reason === "return-target"),
      name === "saved-status",
    );
    assert.equal(
      g.frontiers.some((frontier) => frontier.reason === "call-return-context"),
      !intact,
    );
  }

  const setup = [
    ...store(0x2181, 0),
    ...store(0x2182, 0x30),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0xc0),
    ...store(0x4304, 0),
  ];
  const dma = await run("dma", {
    main: [2, 0x77, ...call(0x7e3000), 0xdb],
    cop: [
      ...setup,
      ...store(0x4305, 5),
      ...store(0x4306, 0),
      ...store(0x420b, 1),
      0x40,
    ],
    pieces: [
      [0xc000, [...call(0xa000), 0x6b]],
      [0xa000, [0x6b]],
    ],
  });
  assert.equal(dma.coverage.dma_states, 5);
  assert(decoded(dma, 0x7e3000, "JSL"));
  assert.deepEqual(
    returned(dma).map((edge) => edge.target_address),
    [0x808002, 0x7e3004, 0x808006],
  );
  for (const stackAlias of [false, true]) {
    const prefix = [...setup, ...store(0x420c, 1)];
    if (stackAlias) {
      prefix[1] = 0xed;
      prefix[7] = 0x1f;
    }
    const boundary = 0x9000 + prefix.length;
    const g = await run(stackAlias ? "hdma-stack" : "hdma-code", {
      main: [0, 0x44, ...call(0x7e3000), 0xdb],
      brk: [...prefix, 0x40],
      pieces: [[0xc000, [0x81, 0x6b, 0]]],
      roots: [
        root({
          hdma_events: [
            { before_address: boundary, kind: "frame-start" },
            { before_address: boundary, kind: "scanline" },
          ],
        }),
      ],
    });
    assert.equal(Boolean(decoded(g, 0x7e3000, "RTL")), !stackAlias);
    assert.equal(returned(g).length, stackAlias ? 1 : 2);
    if (stackAlias) assert.equal(returned(g)[0].frame_index, null);
    assert(g.states.some((state) => state.status === "hdma-step"));
  }

  const alias = await run("signature-alias", {
    main: [
      ...[0, 0xaa, 0x6b].flatMap((byte, offset) => store(0x1fc + offset, byte)),
      ...call(0x1fc),
      0xdb,
    ],
    roots: [root({ initial_stack_pointer: 0x202 })],
  });
  const aliasEntry = software(alias)[0],
    replaced = decoded(alias, 0x1fe, "ORA");
  assert.equal(aliasEntry.instruction.source_bytes[1].value, 0xaa);
  assert(replaced);
  assert.equal(replaced.instruction.source_bytes[0].value, 1);
  assert.equal(
    alias.ram_writes[replaced.instruction.source_bytes[0].write_index].source
      .kind,
    "stack",
  );
  assert.deepEqual(
    returned(alias).map((edge) => edge.target_address),
    [0x1fe],
  );

  const wrap = await run("bank-wrap", {
    main: [
      ...store(0x7e0000, 0xaa),
      ...store(0x7e0001, 0xdb),
      0x5c,
      0xff,
      0xff,
      0x80,
    ],
    pieces: [[0x80ffff, [2]]],
  });
  const wrapped = software(wrap)[0];
  assert.equal(wrapped.address, 0x80ffff);
  assert.equal(wrapped.instruction.source_bytes[1].cpu_address, 0x800000);
  assert.equal(wrapped.instruction.source_bytes[1].source, "ram");
  assert.deepEqual(
    returned(wrap).map((edge) => edge.target_address),
    [0x800001],
  );
  assert(decoded(wrap, 0x800001, "STP"));

  const missing = await run("unknown", {
    main: [2, 0x66, 0xdb],
    pieces: [[0x8100, [...store(0x7e3000, 2), 0x5c, 0, 0x30, 0x7e]]],
    roots: [
      root({ initial_cpu: {}, initial_stack_pointer: undefined }),
      root({ initial_stack_pointer: undefined }),
      root({ initial_stack_pointer: 0x8000 }),
      root({ address: 0x808100 }),
    ],
  });
  assert.deepEqual(
    software(select(missing, 0)).map(
      (state) => state.software_interrupt.vector_address,
    ),
    [0xffe4, 0xfff4],
  );
  assert.deepEqual(
    returned(select(missing, 0)).map((edge) => edge.target_address),
    [0x8002],
  );
  assert(decoded(select(missing, 0), 0x8002, "STP"));
  for (const input of [1, 2]) {
    const g = select(missing, input);
    assert(decoded(g, 0x9100, "RTI"));
    assert.equal(software(g)[0].software_interrupt.interrupt_frame, null);
    assert.equal(decoded(g, 0x808002), undefined);
    assert.equal(returned(g).length, 0);
  }
  const partial = select(missing, 3).states.find(
    (state) => state.address === 0x7e3000,
  );
  assert.equal(partial.status, "frontier");
  assert.equal(partial.source_bytes.length, 1);
  assert.equal(partial.source_bytes[0].value, 2);

  for (const limit of [1, 2]) {
    const pending = await run(`pending-${limit}`, { max_work_items: limit });
    assert.equal(pending.termination, "work-limit");
    assert.equal(pending.coverage.decoded_states, limit);
    assert.equal(pending.coverage.interrupt_states, 0);
    assert.equal(pending.states.at(-1).status, "pending");
    assert.equal(
      pending.states.at(-1).address,
      limit === 1 ? 0x9000 : 0x808002,
    );
    assert.equal(pending.frontiers.length, limit === 1 ? 1 : 0);
  }
  const stable = await run("stable-loop", { main: [0, 0x55, 0x80, 0xfc] });
  assert.equal(stable.termination, "queue-exhausted");
  assert.ok(stable.coverage.examined_states < 32);
  assert.ok(software(stable).length >= 2);
  assert.equal(
    new Set(returned(stable).map((e) => e.frame_index)).size,
    software(stable).length,
  );
  assert.ok(
    returned(stable).every(
      (e) => e.frame_index !== null && e.target_address === 0x808002,
    ),
  );
  const capacity = await run("capacity", {
    main: [0xc2, 0x10, 0xa2, 0, 0, 0, 0x55, 0x80, 0xfc],
    brk: [0xe8, 0x40],
  });
  assert.equal(capacity.termination, "work-limit");
  assert.equal(capacity.coverage.decoded_states, 4096);
  assert.equal(capacity.coverage.interrupt_states, 0);
  assert.equal(capacity.call_frames.length, 1024);
  assert.equal(capacity.ram_writes.length, 4096);
  assert.equal(capacity.states.at(-1).address, 0x9001);
  assert.equal(capacity.states.at(-1).facts.x_value, 1024);
  assert.equal(capacity.states.at(-1).status, "pending");
  assert.equal(capacity.frontiers.length, 1);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Literal static BRK/COP/RTI and ROM/WRAM/call/transfer effects; no measured scheduling, complete P register or real-game execution claim.",
  };
}
