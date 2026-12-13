import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal interrupt programs, hardware stack layouts and expected PCs; no production helpers. */
export async function verifyPackageSnesInterrupts(invoke, workspace) {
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
  const native = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: true, c: true },
        initial_stack_pointer: 0x1ff0,
        initial_interrupt_disable: false,
        initial_direct_page: 0,
        initial_data_bank: 0,
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const event = (before_address, kind = "nmi") => ({ before_address, kind });
  const find = (graph, address, mnemonic) =>
    graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === address &&
        (!mnemonic || state.instruction.mnemonic === mnemonic),
    );
  const entries = (graph) =>
    graph.states.filter((state) => state.status === "interrupt-entry");
  const returns = (graph) =>
    graph.edges.filter(
      (edge) => edge.kind === "return" && edge.admission === "followed",
    );
  const statesFor = (graph, input) => {
    const selected = new Set([graph.roots[input].state_index]);
    for (const state of graph.states)
      if (selected.has(state.index))
        for (const edge of graph.edges)
          if (edge.from_state === state.index && edge.to_state !== null)
            selected.add(edge.to_state);
    return {
      ...graph,
      states: graph.states.filter((state) => selected.has(state.index)),
      edges: graph.edges.filter((edge) => selected.has(edge.from_state)),
    };
  };
  const run = async (
    name,
    {
      main = [0xdb],
      handler = [0x40],
      irqHandler,
      pieces = [],
      roots = [native({ interrupt_events: [event(0x808000)] })],
      max_work_items = 4096,
    } = {},
  ) => {
    const bytes = snesCartridgeFixture("headered");
    const put = (address, code) => bytes.set(code, 512 + (address & 0x7fff));
    put(0x8000, main);
    put(0x9000, handler);
    if (irqHandler) put(0x9a00, irqHandler);
    for (const [address, code] of pieces) put(address, code);
    for (const address of [0xffea, 0xfffa]) put(address, [0, 0x90]);
    for (const address of [0xffee, 0xfffe])
      put(address, [0, irqHandler ? 0x9a : 0x90]);
    const path = join(workspace, `literal-interrupt-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    assert.deepEqual(evidence.parameters.roots, roots);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    for (const [input, root] of roots.entries()) {
      const state = graph.states[graph.roots[input].state_index];
      assert.equal(
        state.address,
        root.address === "reset" ? 0x8000 : root.address,
      );
      assert.equal(
        state.facts.interrupt_disable,
        root.initial_interrupt_disable === undefined
          ? root.address === "reset" && root.initial_cpu === undefined
            ? true
            : null
          : root.initial_interrupt_disable,
      );
      const schedule =
        state.facts.interrupt_schedule === null
          ? undefined
          : graph.interrupt_schedules[state.facts.interrupt_schedule];
      assert.deepEqual(schedule?.events, root.interrupt_events);
      if (schedule) assert.equal(schedule.root_input_index, input);
    }
    for (const state of graph.states) {
      const sources =
        state.status === "decoded" ? state.instruction.source_bytes : [];
      for (const byte of [...sources, ...(state.data_reads ?? [])]) {
        if (byte.source === "rom" || byte.file_offset !== undefined)
          assert.equal(bytes[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      }
    }
    assert.deepEqual(await readFile(path), bytes);
    return graph;
  };

  const nestedCall = await run("native", {
    main: [0x20, 0, 0x81, 0xdb],
    pieces: [
      [0x8100, [0x60]],
      [0xa000, [0x6b]],
    ],
    handler: [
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
    roots: [native({ interrupt_events: [event(0x808100)] })],
  });
  const entry = entries(nestedCall)[0];
  assert.equal(entry.vector_address, 0xffea);
  assert.equal(entry.handler_address, 0x9000);
  assert.deepEqual(
    entry.data_reads.map((byte) => byte.cpu_address),
    [0x808100, 0xffea, 0xffeb],
  );
  assert.deepEqual(
    nestedCall.call_frames.map((frame) => [frame.kind, frame.parent_frame]),
    [
      ["rts", null],
      ["rti", 0],
      ["rtl", 1],
    ],
  );
  const frame = nestedCall.call_frames[1];
  assert.deepEqual(
    frame.stack_indices.map((index) => [
      nestedCall.stack_bytes[index].physical_address,
      nestedCall.stack_bytes[index].value,
    ]),
    [
      [0x1fee, 0x80],
      [0x1fed, 0x81],
      [0x1fec, 0],
      [0x1feb, null],
    ],
  );
  assert.equal(
    nestedCall.stack_bytes[frame.stack_indices[3]].status_interrupt_disable,
    false,
  );
  const resumed = find(nestedCall, 0x808100);
  assert.deepEqual(resumed.context, { e: false, m: true, x: true, c: true });
  assert.equal(resumed.facts.interrupt_disable, false);
  assert.equal(resumed.facts.x_value, 0x34);
  assert.equal(resumed.facts.a_low, 0x78);
  assert.equal(resumed.facts.a_high, 0x56);
  assert.deepEqual(
    returns(nestedCall).map((edge) => edge.target_address),
    [0x900d, 0x808100, 0x808003],
  );
  assert(find(nestedCall, 0x808003, "STP"));

  const emulation = await run("emulation", {
    main: [0x20, 0, 0x81, 0xdb],
    pieces: [[0x8100, [0x60]]],
    roots: [0x1ff, undefined].map((sp) =>
      native({
        initial_cpu: { e: true, c: false },
        initial_stack_pointer: sp,
        interrupt_events: [event(0x808100)],
      }),
    ),
  });
  for (let input = 0; input < 2; input++) {
    const g = statesFor(emulation, input),
      e = entries(g)[0];
    assert.equal(e.vector_address, 0xfffa);
    assert.equal(e.facts_after.sp_value, input ? null : 0x1fa);
    assert.equal(g.call_frames[e.interrupt_frame].stack_indices.length, 3);
    assert.deepEqual(
      returns(g).map((edge) => edge.target_address),
      [0x8100, 0x8003],
    );
    assert(find(g, 0x8003, "STP"));
    assert.equal(find(g, 0x808100), undefined);
  }

  const flags = await run("flags", {
    main: [0xdb],
    pieces: [
      [0x8100, [0x08, 0x78, 0x28, 0xea, 0xdb]],
      [0x8200, [0xe2, 4, 0xea, 0xc2, 4, 0xea, 0xdb]],
      [0x8300, [0x58, 0xea, 0x78, 0xea, 0xdb]],
    ],
    roots: [
      native({ interrupt_events: [event(0x808000, "irq")] }),
      native({
        initial_interrupt_disable: true,
        interrupt_events: [event(0x808000, "irq")],
      }),
      native({
        initial_interrupt_disable: true,
        interrupt_events: [event(0x808000)],
      }),
      native({ address: 0x808100, interrupt_events: [event(0x808103, "irq")] }),
      native({
        address: 0x808200,
        interrupt_events: [event(0x808202, "irq"), event(0x808205, "irq")],
      }),
      native({
        address: 0x808300,
        initial_interrupt_disable: null,
        interrupt_events: [event(0x808301, "irq"), event(0x808303, "irq")],
      }),
      native({
        initial_interrupt_disable: null,
        interrupt_events: [event(0x808000, "irq")],
      }),
      native({
        initial_cpu: {},
        initial_stack_pointer: undefined,
        interrupt_events: [event(0x808000)],
      }),
      { address: "reset", interrupt_events: [event(0x8000, "irq")] },
      {
        address: "reset",
        initial_interrupt_disable: null,
        interrupt_events: [event(0x8000, "irq")],
      },
      native({ interrupt_events: [] }),
      native(),
    ],
  });
  const outcomes = [
    ["entered"],
    ["masked"],
    ["entered"],
    ["entered"],
    ["masked", "entered"],
    ["entered", "masked"],
    ["conditional", "entered", "masked"],
    ["entered", "entered"],
    ["masked"],
    ["conditional", "entered", "masked"],
    [],
    [],
  ];
  for (const [input, expected] of outcomes.entries())
    assert.deepEqual(
      entries(statesFor(flags, input)).map((state) => state.interrupt_outcome),
      expected,
    );
  assert.equal(entries(statesFor(flags, 0))[0].vector_address, 0xffee);
  assert.equal(
    entries(statesFor(flags, 2))[0].facts_after.interrupt_disable,
    true,
  );
  assert.equal(
    find(statesFor(flags, 2), 0x808000).facts.interrupt_disable,
    true,
  );
  for (const input of [6, 7, 9]) {
    const subset = statesFor(flags, input);
    const resumed = subset.states.filter(
      (state) =>
        state.status === "decoded" &&
        state.address === (input === 9 ? 0x8000 : 0x808000),
    );
    if (input === 7) {
      assert.deepEqual(resumed, []);
      assert.equal(find(subset, 0x8000, "STP").facts.interrupt_disable, false);
      assert.deepEqual(
        entries(subset).map((state) => state.vector_address),
        [0xffea, 0xfffa],
      );
      assert.equal(
        subset.states.filter((state) => state.status === "mode-condition")
          .length,
        1,
      );
    } else {
      assert.deepEqual(
        resumed.map((state) => state.facts.interrupt_disable).sort(),
        [false, true],
      );
      assert.equal(entries(subset)[0].vector_address, null);
    }
  }

  const rewritten = await run("ram-code", {
    main: [
      ...store(0x7e3000, 0xea),
      ...store(0x7e3001, 0xea),
      ...call(0x7e3000),
      0xdb,
    ],
    handler: [...store(0x7e3001, 0x6b), 0x40],
    roots: [native({ interrupt_events: [event(0x7e3001)] })],
  });
  const first = find(rewritten, 0x7e3000),
    changed = find(rewritten, 0x7e3001, "RTL");
  assert(first && changed);
  assert.notEqual(first.facts.ram_version, changed.facts.ram_version);
  assert.equal(changed.instruction.source_bytes[0].source, "ram");
  assert.equal(
    rewritten.ram_writes[changed.instruction.source_bytes[0].write_index]
      .state_index,
    find(rewritten, 0x9002, "STA").index,
  );
  assert.deepEqual(
    returns(rewritten).map((edge) => edge.target_address),
    [0x7e3001, 0x808010],
  );
  assert(find(rewritten, 0x808010, "STP"));

  const ramHandler = await run("ram-handler", {
    main: [
      ...[...call(0xa000), 0x40].flatMap((byte, offset) =>
        store(0x7e0800 + offset, byte),
      ),
      0xdb,
    ],
    handler: [0x5c, 0, 8, 0x7e],
    pieces: [[0xa000, [0x6b]]],
    roots: [native({ interrupt_events: [event(0x80801e)] })],
  });
  assert(find(ramHandler, 0x7e0800, "JSL"));
  assert(find(ramHandler, 0x7e0804, "RTI"));
  assert.deepEqual(
    returns(ramHandler).map((edge) => edge.target_address),
    [0x7e0804, 0x80801e],
  );
  assert(find(ramHandler, 0x80801e, "STP"));

  const pointer = await run("ram-pointer", {
    main: [0xdc, 0x10, 0],
    handler: [...store(0x10, 0), ...store(0x11, 0xa0), ...store(0x12, 0), 0x40],
    pieces: [[0xa000, [0xdb]]],
  });
  assert(find(pointer, 0xa000, "STP"));
  assert.equal(pointer.indirect_pointers[0].target_address, 0xa000);
  assert(
    pointer.indirect_pointers[0].source_bytes.every(
      (byte) => byte.source === "ram" && byte.write_index !== null,
    ),
  );

  for (const [name, address, intact] of [
    ["stack-saved", 0x7e1feb, false],
    ["stack-parent", 0x7e1ff0, false],
    ["stack-disjoint", 0x7e1f00, true],
  ]) {
    const g = await run(name, {
      main: [0x20, 0, 0x81, 0xdb],
      handler: [...store(address, 0), 0x40],
      pieces: [[0x8100, [0x60]]],
      roots: [native({ interrupt_events: [event(0x808100)] })],
    });
    assert.equal(Boolean(find(g, 0x808003)), name !== "stack-parent");
    assert.equal(returns(g).length, 2);
    assert.deepEqual(
      returns(g).map((edge) => edge.frame_index),
      intact ? [1, 0] : name === "stack-parent" ? [1, null] : [null, null],
    );
    assert.equal(
      g.frontiers.some((frontier) => frontier.reason === "return-target"),
      name === "stack-saved",
    );
    assert.equal(
      g.frontiers.some((frontier) => frontier.reason === "call-return-context"),
      !intact,
    );
  }

  const dmaPrefix = [
    ...store(0x2181, 0),
    ...store(0x2182, 0x30),
    ...store(0x2183, 0),
    ...store(0x4300, 0),
    ...store(0x4301, 0x80),
    ...store(0x4302, 0),
    ...store(0x4303, 0xc0),
    ...store(0x4304, 0),
  ];
  const dma = await run("handler-dma", {
    main: [...call(0x7e3000), 0xdb],
    handler: [
      ...dmaPrefix,
      ...store(0x4305, 1),
      ...store(0x4306, 0),
      ...store(0x420b, 1),
      0x40,
    ],
    pieces: [[0xc000, [0x6b]]],
  });
  assert(find(dma, 0x7e3000, "RTL"));
  assert.equal(dma.coverage.dma_states, 1);
  assert.deepEqual(
    returns(dma).map((edge) => edge.target_address),
    [0x808000, 0x808004],
  );
  const dmaWrite =
    dma.ram_writes[find(dma, 0x7e3000).instruction.source_bytes[0].write_index];
  assert.equal(dma.states[dmaWrite.state_index].status, "dma-transfer");

  const hdmaPrefix = [...dmaPrefix, ...store(0x420c, 1)];
  const checkpoint = 0x808000 + hdmaPrefix.length;
  const hdma = await run("hdma-order", {
    main: [...hdmaPrefix, ...call(0x7e3000), 0xdb],
    pieces: [[0xc000, [0x81, 0x6b, 0]]],
    roots: [
      native({
        hdma_events: [
          { before_address: checkpoint, kind: "frame-start" },
          { before_address: checkpoint, kind: "scanline" },
        ],
        interrupt_events: [event(checkpoint)],
      }),
    ],
  });
  const hdmaEntry = entries(hdma)[0];
  assert(
    hdma.states
      .filter((state) => state.status === "hdma-step")
      .every((state) => state.index < hdmaEntry.index),
  );
  assert(find(hdma, 0x7e3000, "RTL"));
  assert.equal(hdmaEntry.facts.hdma_event_index, 2);

  const hdmaStackPrefix = [...dmaPrefix.map((byte) => byte)];
  // Replace the WRAM destination with the native interrupt's saved status at 1FED.
  hdmaStackPrefix[1] = 0xed;
  hdmaStackPrefix[7] = 0x1f;
  hdmaStackPrefix.push(...store(0x420c, 1));
  const hdmaClobber = await run("hdma-stack", {
    main: [...hdmaStackPrefix, 0xdb],
    pieces: [[0xc000, [0x81, 0, 0]]],
    roots: [
      native({
        hdma_events: [
          {
            before_address: 0x808000 + hdmaStackPrefix.length,
            kind: "frame-start",
          },
          { before_address: 0x9000, kind: "scanline" },
        ],
        interrupt_events: [event(0x808000 + hdmaStackPrefix.length)],
      }),
    ],
  });
  assert.equal(returns(hdmaClobber).length, 1);
  assert.equal(returns(hdmaClobber)[0].frame_index, null);
  assert(
    hdmaClobber.states.some(
      (state) =>
        state.status === "hdma-step" &&
        state.facts.frame_index !== null &&
        state.facts_after.frame_index === null,
    ),
  );

  const nesting = await run("nested-inputs", {
    irqHandler: [0x40],
    roots: [
      native({
        interrupt_events: [
          event(0x808000, "irq"),
          event(0x9a00, "irq"),
          event(0x9a00),
        ],
      }),
    ],
  });
  assert.deepEqual(
    entries(nesting).map((state) => [
      state.interrupt_kind,
      state.interrupt_outcome,
    ]),
    [
      ["irq", "entered"],
      ["irq", "masked"],
      ["nmi", "entered"],
    ],
  );
  assert.deepEqual(
    returns(nesting).map((edge) => edge.target_address),
    [0x9a00, 0x808000],
  );
  assert.deepEqual(
    nesting.call_frames.map((frame) => frame.parent_frame),
    [null, 0],
  );

  const wait = await run("wait", {
    main: [0xcb, 0xdb],
    roots: [
      native({ interrupt_events: [event(0x808001)] }),
      native({
        initial_interrupt_disable: true,
        interrupt_events: [event(0x808001, "irq")],
      }),
      native({ interrupt_events: [] }),
    ],
  });
  assert(find(statesFor(wait, 0), 0x808001, "STP"));
  assert(find(statesFor(wait, 1), 0x808001, "STP"));
  assert.equal(find(statesFor(wait, 2), 0x808001), undefined);
  assert(wait.frontiers.some((frontier) => frontier.reason === "wait-resume"));

  const unmatched = await run("unproven-return", {
    main: [0x40],
    roots: [native({ interrupt_events: [] })],
  });
  assert.equal(returns(unmatched).length, 0);
  assert.equal(unmatched.frontiers[0].reason, "return-target");
  const irqRamCode = [
    ...store(0x804200, 0x80),
    ...store(0x4207, 0x34),
    ...call(0xa000),
    0x8f,
    1,
    0x42,
    0x80,
    0xcb,
    0x6b,
  ];
  const irqRamPrefix = [
    ...store(0x2181, 0),
    ...store(0x2182, 0x40),
    ...store(0x2183, 0),
    ...irqRamCode.flatMap((byte, offset) => store(0x7e3000 + offset, byte)),
  ];
  const ioEnable = await run("cpu-io-enable", {
    main: [...irqRamPrefix, ...call(0x7e3000), 0xdb],
    handler: [...store(0x4200, 0x81), ...store(0x804209, 0x56), 0x40],
    pieces: [[0xa000, [0xad, 0x10, 0x42, 0x6b]]],
    roots: [native({ interrupt_events: [event(0x7e3015)] })],
  });
  assert(
    find(ioEnable, 0x7e3015, "RTL"),
    "NMITIMEN and timer writes must preserve copied RAM and the interrupted frame",
  );
  assert(find(ioEnable, 0x808000 + irqRamPrefix.length + 4, "STP"));
  assert.deepEqual(
    returns(ioEnable).map((edge) => edge.target_address),
    [0x7e3010, 0x7e3015, 0x808000 + irqRamPrefix.length + 4],
  );
  const ioWriteStates = ioEnable.states.filter(
    (state) => state.other_writes?.length,
  );
  assert.equal(ioWriteStates.length, 5);
  for (const state of ioWriteStates) {
    assert.equal(state.other_writes[0].admission, "cpu-register");
    assert.deepEqual(state.ram_invalidations, []);
    for (const field of [
      "ram_version",
      "dma_version",
      "frame_index",
      "stack_index",
      "sp_value",
      "wram_address_low",
      "wram_address_mid",
      "wram_address_high",
    ])
      assert.equal(state.facts_after[field], state.facts[field]);
  }
  assert.equal(find(ioEnable, 0x7e3010).other_writes[0].value, null);
  assert.equal(find(ioEnable, 0x7e3015).facts.wram_address_mid, 0x40);

  const cpuAddresses = [0, 0x3f0000, 0x800000, 0xbf0000].flatMap((bank) =>
    [...Array.from({ length: 11 }, (_, offset) => 0x4200 + offset), 0x420d].map(
      (offset) => bank + offset,
    ),
  );
  const ioRegisters = await run("cpu-io-registers", {
    main: [
      ...store(0x7e3500, 0x6b),
      ...store(0x2181, 0),
      ...store(0x2182, 0x60),
      ...store(0x2183, 0),
      ...store(0x4300, 0x77),
      ...call(0xa000),
      0xdb,
    ],
    pieces: [
      [
        0xa000,
        [
          0xa9,
          0xf1,
          ...cpuAddresses.flatMap((address) => [
            0x8f,
            address & 255,
            (address >>> 8) & 255,
            address >>> 16,
          ]),
          0xad,
          0x14,
          0x42,
          0x8f,
          0x0d,
          0x42,
          0x80,
          ...call(0x7e3500),
          0x6b,
        ],
      ],
    ],
    roots: [native({ interrupt_events: [] })],
  });
  const registerStates = ioRegisters.states.filter(
    (state) => state.other_writes?.length,
  );
  assert.deepEqual(
    registerStates.map((state) => state.other_writes[0].cpu_address),
    [...cpuAddresses, 0x80420d],
  );
  assert.equal(registerStates.at(-1).other_writes[0].value, null);
  assert(find(ioRegisters, 0x7e3500, "RTL"));
  assert.deepEqual(
    returns(ioRegisters).map((edge) => edge.target_address),
    [0xa0cd, 0x808022],
  );
  for (const state of registerStates) {
    assert.equal(state.other_writes[0].admission, "cpu-register");
    assert.deepEqual(state.ram_invalidations, []);
    assert.notEqual(state.facts.frame_index, null);
    assert.equal(state.facts_after.frame_index, state.facts.frame_index);
    assert.equal(state.facts_after.wram_address_mid, 0x60);
    assert.equal(state.facts_after.dma_version, state.facts.dma_version);
    assert.notEqual(state.facts.dma_version, null);
  }

  const ioBoundaries = await run("cpu-io-boundaries", {
    main: [
      ...store(0x7e4200, 0x6b),
      ...store(0x7f420d, 0x6b),
      ...store(0x404200, 0x99),
      ...call(0x7e4200),
      ...call(0x7f420d),
      0xdb,
    ],
    pieces: [
      [
        0x8100,
        [
          ...store(0x7e3500, 0x6b),
          ...store(0x420e, 0x99),
          ...call(0x7e3500),
          0xdb,
        ],
      ],
      [
        0x8200,
        [
          ...store(0x7e3500, 0x6b),
          ...store(0x704200, 0x99),
          ...call(0x7e3500),
          0xdb,
        ],
      ],
    ],
    roots: [0x808000, 0x808100, 0x808200].map((address) =>
      native({ address, interrupt_events: [] }),
    ),
  });
  assert(find(statesFor(ioBoundaries, 0), 0x7e4200, "RTL"));
  assert(find(statesFor(ioBoundaries, 0), 0x7f420d, "RTL"));
  assert.equal(
    statesFor(ioBoundaries, 0).states.flatMap(
      (state) => state.other_writes ?? [],
    )[0].admission,
    "rom-ignored",
  );
  for (const input of [1, 2]) {
    const g = statesFor(ioBoundaries, input);
    assert.equal(find(g, 0x7e3500), undefined);
    assert.equal(
      g.states.flatMap((state) => state.other_writes ?? [])[0].admission,
      "unmodeled",
    );
    assert(
      g.states.some((state) =>
        state.ram_invalidations?.some(
          (range) => range.start === 0 && range.end === 0x20000,
        ),
      ),
    );
  }

  const wordDmaPrefix = [
    ...dmaPrefix,
    ...store(0x4305, 1),
    ...store(0x4306, 0),
    ...store(0x420c, 0),
  ];
  const reverseDma = [
    ...store(0x7e3500, 0x6b),
    ...store(0x4300, 0x80),
    ...store(0x4301, 0),
    ...store(0x4302, 0),
    ...store(0x4303, 0x42),
    ...store(0x4304, 0),
    ...store(0x4305, 1),
    ...store(0x4306, 0),
    ...store(0x420b, 1),
    ...call(0x7e3500),
    0xdb,
  ];
  const ioDma = await run("cpu-io-dma-boundary", {
    main: [
      ...wordDmaPrefix,
      0xc2,
      0x20,
      0xa9,
      0,
      1,
      0x8f,
      0x0a,
      0x42,
      0,
      0xe2,
      0x20,
      ...call(0x7e3000),
      0xdb,
    ],
    pieces: [
      [0xc000, [0x6b]],
      [0x8200, reverseDma],
    ],
    roots: [0x808000, 0x808200].map((address) =>
      native({ address, interrupt_events: [] }),
    ),
  });
  const wordDma = statesFor(ioDma, 0),
    blockedDma = statesFor(ioDma, 1);
  assert(find(wordDma, 0x7e3000, "RTL"));
  const enableWord = wordDma.states.find((state) => state.dma_triggers?.length);
  assert.equal(enableWord.other_writes[0].cpu_address, 0x420a);
  assert.equal(enableWord.other_writes[0].admission, "cpu-register");
  assert.equal(
    ioDma.dma_triggers[enableWord.dma_triggers[0]].write.cpu_address,
    0x420b,
  );
  const blockedTransfer = blockedDma.states.find(
    (state) => state.status === "dma-transfer",
  );
  assert.equal(blockedTransfer.transfer.a_address, 0x4200);
  assert.equal(blockedTransfer.transfer.a_valid, false);
  assert.deepEqual(blockedTransfer.other_writes, []);
  assert(find(blockedDma, 0x7e3500, "RTL"));
  const dummyPort = await run("dummy-wram-port", {
    main: [
      ...store(0x7e3000, 0xea),
      ...store(0x7e3001, 0xdb),
      ...store(0x2181, 0),
      ...store(0x2182, 0x30),
      ...store(0x2183, 0),
      0x5c,
      0x80,
      0x21,
      0,
    ],
    handler: [0xad, 0x80, 0x21, 0x8f, 0, 0x31, 0x7e, 0x5c, 0, 0x31, 0x7e],
    roots: [native({ interrupt_events: [event(0x2180)] })],
  });
  const portEntry = entries(dummyPort)[0];
  assert.equal(portEntry.data_reads[0].source, "wram-port");
  assert.equal(portEntry.data_reads[0].ram_offset, 0x3000);
  assert.equal(portEntry.data_reads[0].value, 0xea);
  assert.equal(portEntry.facts_after.wram_address_low, 1);
  assert.equal(find(dummyPort, 0x9000).data_reads[0].ram_offset, 0x3001);
  assert.equal(find(dummyPort, 0x9000).data_reads[0].value, 0xdb);
  assert(find(dummyPort, 0x7e3100, "STP"));
  const registers = await run("handler-registers", {
    handler: [
      0x08, 0x78, 0x28, 0xa9, 0x7e, 0x48, 0xab, 0xc2, 0x20, 0xa9, 0x34, 0x12,
      0x5b, 0xe2, 0x20, 0x40,
    ],
  });
  const registerResume = find(registers, 0x808000);
  assert.equal(registerResume.facts.dbr_value, 0x7e);
  assert.equal(registerResume.facts.d_value, 0x1234);
  assert.equal(registerResume.facts.a_low, 0x34);
  assert.equal(registerResume.facts.a_high, 0x12);
  assert.equal(registerResume.facts.interrupt_disable, false);
  const unqualified = await run("unqualified-frames", {
    roots: [undefined, 0x8000].map((sp) =>
      native({
        initial_stack_pointer: sp,
        interrupt_events: [event(0x808000)],
      }),
    ),
  });
  for (let input = 0; input < 2; input++) {
    const g = statesFor(unqualified, input);
    assert(find(g, 0x9000, "RTI"));
    assert.equal(entries(g)[0].interrupt_frame, null);
    assert.equal(find(g, 0x808000), undefined);
    assert.equal(returns(g).length, 0);
    assert(g.frontiers.some((frontier) => frontier.reason === "return-target"));
  }
  const modeChange = await run("mode-change", { handler: [0x38, 0xfb, 0x40] });
  assert.equal(returns(modeChange).length, 0);
  assert.equal(find(modeChange, 0x808000), undefined);
  assert.equal(find(modeChange, 0x9002).facts.frame_index, 0);
  assert.equal(find(modeChange, 0x9002).facts.stack_height, 4);
  assert.deepEqual(
    modeChange.call_frames[0].stack_indices.map(
      (index) => modeChange.stack_bytes[index].physical_address,
    ),
    [0x1ff0, 0x1fef, 0x1fee, 0x1fed],
  );
  assert.ok(
    modeChange.edges
      .filter((edge) => edge.kind === "return")
      .every((edge) => edge.frame_index === null),
  );
  const wrongReturn = await run("wrong-return", { handler: [0x60] });
  assert.equal(returns(wrongReturn).length, 0);
  assert.equal(find(wrongReturn, 0x808000), undefined);
  const pending = await run("pending", { max_work_items: 1 });
  assert.equal(pending.termination, "work-limit");
  assert.equal(pending.coverage.interrupt_states, 1);
  assert.equal(pending.states.at(-1).status, "pending");
  assert.equal(pending.states.at(-1).address, 0x9000);
  assert.equal(find(pending, 0x9000), undefined);
  const capacity = await run("capacity", {
    roots: [
      native({
        interrupt_events: Array.from({ length: 2050 }, () => event(0x808000)),
      }),
    ],
  });
  assert.equal(capacity.termination, "work-limit");
  assert.equal(capacity.coverage.examined_states, 4096);
  assert.equal(capacity.coverage.interrupt_states, 2048);
  assert.equal(capacity.coverage.decoded_states, 2048);
  assert.equal(capacity.states.at(-1).facts.interrupt_event_index, 2048);
  assert.equal(capacity.states.at(-1).status, "pending");
  assert.equal(find(capacity, 0x808000), undefined);
  return {
    ok: true,
    workflows,
    original_unchanged: true,
    scope:
      "Caller-qualified static NMI/IRQ/RTI, WRAM and transfer interactions; no emulator, measured scheduling or whole-game execution claim.",
  };
}
