import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored E alternatives, physical stack bytes and RAM programs; no production interpreter. */
export async function verifyPackageSnesECondition(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [
    ...store(0x7e0400, 0x6b),
    ...store(0x7e0401, 0x6b),
    ...store(0x7e0500, 0x6b),
  ];
  const call = [0x22, 0, 4, 0x7e];
  const fresh = [0x7b, 0x1b, ...call, 0xdb]; // TDC/TCS establishes a fresh physical call position.
  const modes = (graph) =>
    graph.states.filter((state) => state.status === "mode-condition");
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const decoded = (graph, address) =>
    graph.states.filter(
      (state) => state.status === "decoded" && state.address === address,
    );
  const returning = (graph, state) =>
    graph.edges.find(
      (edge) => edge.from_state === state.index && edge.kind === "return",
    );
  const cursor = (state) => [
    state.facts_after.wram_address_low,
    state.facts_after.wram_address_mid,
    state.facts_after.wram_address_high,
  ];
  const vectors = [
    [0xffea, 0x9000],
    [0xfffa, 0x9100],
    [0xffee, 0x9000],
    [0xfffe, 0x9100],
    [0xffe6, 0x9000],
    [0xffe4, 0x9000],
    [0xfff4, 0x9100],
  ];
  const run = async (name, option = {}, budget = 256) => {
    const kind = option.kind ?? "nmi";
    const software = kind === "brk" || kind === "cop";
    const transfer = option.transfer;
    const setup = transfer
      ? [
          ...store(0x2181, 0),
          ...store(0x2182, 4),
          ...store(0x2183, 0),
          ...store(0x4300, 0),
          ...store(0x4301, 0x80),
          ...store(0x4302, 0),
          ...store(0x4303, 0x92),
          ...store(0x4304, 0x80),
          ...(transfer === "hdma"
            ? [...store(0x4307, 0), ...store(0x420c, 1)]
            : [
                ...store(0x4305, 1),
                ...store(0x4306, 0),
                ...store(0x420c, 0),
                ...store(0x420b, 1),
              ]),
        ]
      : [];
    const pre = [
      ...prefix,
      ...setup,
      ...(option.pulled ? [0xaf, 0, 9, 0x7e, 0x48, 0x28] : []),
    ];
    const main = option.main ?? [
      ...pre,
      ...(option.nosp || option.handlerMode ? fresh : [0x20, 0, 0x81, 0xdb]),
    ];
    const boundary =
      option.boundary ??
      (option.nosp || option.handlerMode ? 0x808000 + pre.length : 0x808100);
    const roots = [
      Object.fromEntries(
        Object.entries({
          address: 0x808000,
          initial_cpu: {
            e: option.e === undefined ? null : option.e,
            m: true,
            x: true,
            c: option.handlerMode ? null : false,
          },
          initial_stack_pointer: option.nosp ? undefined : (option.sp ?? 0x1f0),
          initial_direct_page: option.dp ?? 0x1f0,
          initial_data_bank: 0,
          initial_interrupt_disable: option.i === undefined ? false : option.i,
          initial_decimal_mode: false,
          initial_condition_flags: {
            negative: false,
            zero: false,
            overflow: false,
          },
          interrupt_events:
            option.events ??
            (software || option.noevent
              ? []
              : [{ before_address: boundary, kind }]),
          hdma_events:
            transfer === "hdma"
              ? ["frame-start", "scanline"].map((kind) => ({
                  before_address: boundary,
                  kind,
                }))
              : [],
        }).filter(([, value]) => value !== undefined),
      ),
    ];
    const original = snesCartridgeFixture("headered");
    for (const [address, bytes] of [
      [0x808000, main],
      [
        0x808100,
        [...(software ? [kind === "brk" ? 0 : 2, 0xa5] : []), ...call, 0x60],
      ],
      [0x9000, [0xe2, 0x30, ...store(0x7e0400, 0x6b), 0x40]],
      [0x9100, [0xe2, 0x30, ...store(0x7e0400, 0xea), 0x40]],
      ...vectors.map(([address, target]) => [
        address,
        [target & 255, target >>> 8],
      ]),
      [0x9200, transfer === "hdma" ? [0x81, 0xea, 0] : [0xea]],
      ...(option.pieces ?? []),
    ])
      original.set(
        bytes,
        512 + ((address >>> 16) & 127) * 0x8000 + (address & 0x7fff),
      );
    const path = join(workspace, `literal-e-condition-${name}.smc`);
    await writeFile(path, original);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const checkSource = (value) => {
      if (value === null || typeof value !== "object") return;
      if ("file_offset" in value && "value" in value) {
        assert.equal(original[value.file_offset], value.value);
        assert.equal(
          value.file_offset,
          512 +
            ((value.cpu_address >>> 16) & 127) * 0x8000 +
            (value.cpu_address & 0x7fff),
        );
      }
      for (const child of Object.values(value)) checkSource(child);
    };
    checkSource(graph);
    assert.deepEqual(await readFile(path), original);
    assert.equal(graph.coverage.mode_states, modes(graph).length);
    for (const state of modes(graph)) {
      assert.equal(state.flag, state.cause === "xce" ? "c" : "e");
      assert.equal(state.context[state.flag], null);
      assert.deepEqual(state.facts_after, state.facts);
      assert.deepEqual(state.effects, []);
      assert.deepEqual(state.data_reads, []);
      assert.equal(state.data_pointer, null);
      for (const key of [
        "ram_writes",
        "io_writes",
        "other_writes",
        "ram_invalidations",
        "dma_register_writes",
        "dma_triggers",
        "hdma_writes",
      ])
        assert.deepEqual(state[key], []);
      assert.equal(state.dma_invalidation, null);
      const hardware = state.cause === "nmi" || state.cause === "irq";
      assert.deepEqual(
        state.source_bytes.map((byte) => byte.value),
        hardware
          ? []
          : state.cause === "stack-mode"
            ? [option.pulled ? 0x28 : name === "partial-sp" ? 0x9a : 0x1b]
            : state.cause === "xce"
              ? [0xfb]
              : state.cause === "rti"
                ? [0x40]
                : [state.cause === "brk" ? 0 : 2, 0xa5],
      );
      const edges = graph.edges.filter(
        (edge) => edge.from_state === state.index,
      );
      assert.deepEqual(
        edges.map((edge) => [
          edge.kind,
          edge.admission,
          edge.target_address,
          edge.frame_index,
          edge.pointer_index,
          edge.stack_reads,
        ]),
        [
          [
            state.flag === "c" ? "carry-clear" : "mode-native",
            "followed",
            state.address,
            null,
            null,
            [],
          ],
          [
            state.flag === "c" ? "carry-set" : "mode-emulation",
            "followed",
            state.address,
            null,
            null,
            [],
          ],
        ],
      );
      for (const [index, edge] of edges.entries()) {
        const child = graph.states[edge.to_state];
        assert.equal(child.context[state.flag], index === 1);
        if (state.flag === "e" && index === 1) {
          assert.equal(child.context.m, true);
          assert.equal(child.context.x, true);
        }
        assert.equal(
          child.facts.interrupt_event_index,
          state.facts.interrupt_event_index,
        );
        assert.equal(
          child.facts.hdma_event_index,
          state.facts.hdma_event_index,
        );
        assert.equal(child.facts.ram_version, state.facts.ram_version);
        assert.equal(child.facts.stack_index, state.facts.stack_index);
        assert.equal(child.facts.frame_index, state.facts.frame_index);
        assert.equal(
          child.facts.interrupt_disable,
          state.facts.interrupt_disable,
        );
        assert.equal(child.facts.decimal_mode, state.facts.decimal_mode);
        assert.equal(
          child.context.c,
          state.flag === "c" ? index === 1 : state.context.c,
        );
      }
    }
    return { graph, boundary, stop: 0x808000 + pre.length + 3 };
  };
  const ramCalls = (graph) =>
    decoded(graph, 0x7e0400)
      .map((state) => [state.context.e, state.instruction.mnemonic])
      .sort();
  const full = (
    result,
    expected = [
      [false, "RTL"],
      [true, "NOP"],
    ],
  ) => {
    const { graph, stop } = result;
    assert.deepEqual(ramCalls(graph), [...expected].sort());
    for (const state of named(graph, "RTS")) {
      const edge = returning(graph, state);
      assert.equal(edge.admission, "followed");
      assert.notEqual(edge.frame_index, null);
      const frame = graph.call_frames[edge.frame_index];
      assert.equal(frame.parent_frame, null);
      assert.equal(frame.kind, "rts");
      assert.equal(edge.target_address, state.context.e ? stop & 65535 : stop);
      assert.equal(frame.return_address, stop);
    }
    for (const state of named(graph, "RTL")) {
      assert.equal(returning(graph, state).admission, "followed");
      assert.notEqual(returning(graph, state).frame_index, null);
    }
    assert.equal(named(graph, "STP").length, expected.length);
  };
  for (const kind of ["nmi", "irq", "brk", "cop"]) {
    const result = await run(kind, { kind });
    full(result);
    const { graph } = result;
    assert.equal(modes(graph).length, 1);
    assert.equal(modes(graph)[0].cause, kind);
    assert.equal(modes(graph)[0].facts.frame_index, 0);
    const entries = graph.states.filter(
      (state) =>
        state.status === "interrupt-entry" ||
        (state.status === "decoded" && state.software_interrupt !== null),
    );
    const nativeVector =
      kind === "nmi"
        ? 0xffea
        : kind === "irq"
          ? 0xffee
          : kind === "brk"
            ? 0xffe6
            : 0xffe4;
    const emuVector =
      kind === "nmi" ? 0xfffa : kind === "cop" ? 0xfff4 : 0xfffe;
    assert.deepEqual(
      entries.map(
        (state) => (state.software_interrupt ?? state).vector_address,
      ),
      [nativeVector, emuVector],
    );
    assert.deepEqual(
      entries.map((state) => state.facts_after.interrupt_event_index),
      kind === "brk" || kind === "cop" ? [0, 0] : [1, 1],
    );
    assert.deepEqual(
      graph.call_frames
        .filter((frame) => frame.kind === "rti")
        .map((frame) => frame.stack_indices.length),
      [4, 3],
    );
    assert.deepEqual(
      named(graph, "RTI").map(
        (state) => returning(graph, state).target_address,
      ),
      [
        0x808100 + (kind === "brk" || kind === "cop" ? 2 : 0),
        0x8100 + (kind === "brk" || kind === "cop" ? 2 : 0),
      ],
    );
  }
  const unknownI = await run("irq-i-first", { kind: "irq", i: null });
  full(unknownI, [
    [false, "RTL"],
    [null, "RTL"],
    [true, "NOP"],
  ]);
  const iCheck = unknownI.graph.states.find(
    (state) =>
      state.status === "interrupt-entry" &&
      state.interrupt_outcome === "conditional",
  );
  assert.ok(iCheck.index < modes(unknownI.graph)[0].index);
  assert.equal(modes(unknownI.graph)[0].facts.interrupt_disable, false);
  assert.equal(
    unknownI.graph.states.filter(
      (state) =>
        state.status === "interrupt-entry" &&
        state.interrupt_outcome === "masked",
    ).length,
    1,
  );
  const equal = await run("equal-vectors", { pieces: [[0xfffa, [0, 0x90]]] });
  full(equal, [
    [false, "RTL"],
    [true, "RTL"],
  ]);
  assert.deepEqual(
    named(equal.graph, "RTI").map((state) => state.data_reads.length),
    [4, 3],
  );
  for (const native of [true, false]) {
    const result = await run(`unavailable-${native ? "native" : "emulation"}`, {
      pieces: [[native ? 0xffea : 0xfffa, [0x34, 0x12]]],
    });
    assert.equal(modes(result.graph).length, 1);
    assert.deepEqual(ramCalls(result.graph), [
      [native, native ? "NOP" : "RTL"],
    ]);
    assert.ok(
      result.graph.frontiers.some((frontier) => frontier.address === 0x1234),
    );
  }
  for (const [name, option, e] of [
    ["known-native", { e: false }, false],
    ["known-emulation", { e: true }, true],
    ["native-sp", { sp: 0x1ff0 }, false],
  ]) {
    const result = await run(name, option);
    full(result, [[e, e ? "NOP" : "RTL"]]);
    assert.equal(modes(result.graph).length, 0);
  }
  const masked = await run("masked-with-unknown-e", { kind: "irq", i: true });
  full(masked, [[null, "RTL"]]);
  assert.equal(modes(masked.graph).length, 0);
  const noStack = await run("opaque-emulation", { nosp: true });
  assert.deepEqual(ramCalls(noStack.graph), [[true, "NOP"]]);
  assert.equal(named(noStack.graph, "STP")[0].address >>> 16, 0);
  assert.equal(
    noStack.graph.call_frames.filter((frame) => frame.kind === "rti").length,
    1,
  );
  assert.equal(
    returning(
      noStack.graph,
      named(noStack.graph, "RTI").find((state) => state.context.e === false),
    ).admission,
    "unresolved",
  );
  const pulled = await run("unknown-saved-flags", { pulled: true });
  full(pulled);
  assert.equal(modes(pulled.graph)[0].cause, "stack-mode");
  assert.deepEqual(
    named(pulled.graph, "PLP").map((s) => [
      s.context.e,
      s.instruction.context_after.m,
      s.instruction.context_after.x,
    ]),
    [
      [false, null, null],
      [true, true, true],
    ],
  );
  for (const aliased of [false, true]) {
    const result = await run(`handler-rti-${aliased ? "aliased" : "intact"}`, {
      e: false,
      handlerMode: true,
      pieces: [[0x9000, [...(aliased ? store(0x1ed, 0x30) : []), 0xfb, 0x40]]],
    });
    const checkpoint = modes(result.graph)[0];
    assert.equal(checkpoint.cause, "xce");
    assert.equal(checkpoint.flag, "c");
    assert.equal(checkpoint.facts.frame_index, aliased ? null : 0);
    const returns = named(result.graph, "RTI").map((state) =>
      returning(result.graph, state),
    );
    assert.deepEqual(
      returns.map((edge) => edge.frame_index),
      aliased ? [null, null] : [0, null],
    );
    assert.deepEqual(
      returns.map((edge) => edge.target_address),
      [result.boundary, result.boundary & 65535],
    );
    assert.deepEqual(ramCalls(result.graph), [
      [false, "RTL"],
      [true, "RTL"],
    ]);
  }
  const manualFrame = (sp, status = 0x30, bank = 0x80) =>
    [status, 0, 0x81, bank].flatMap((value, index) =>
      store(sp + index + 1, value),
    );
  for (const bank of [0x80, 0]) {
    const { graph } = await run(`constructed-bank-${bank}`, {
      noevent: true,
      main: [...prefix, ...manualFrame(0x1f0, 0x30, bank), 0x40],
      pieces: [[0x808100, fresh]],
    });
    assert.deepEqual(
      named(graph, "RTI").map((state) => [
        state.context.e,
        returning(graph, state).target_address,
        returning(graph, state).frame_index,
      ]),
      [
        [false, (bank << 16) | 0x8100, null],
        [true, 0x808100, null],
      ],
    );
    assert.deepEqual(ramCalls(graph), [
      [false, "RTL"],
      [true, "RTL"],
    ]);
  }
  for (const sp of [0x1fe, 0x1ff]) {
    const emulation =
      sp === 0x1fe
        ? [...store(0x100, 0), ...store(0x101, 0x82)]
        : [...store(0x100, 0x34), ...store(0x101, 0), ...store(0x102, 0x82)];
    const { graph } = await run(`rti-wrap-${sp}`, {
      noevent: true,
      sp,
      main: [...prefix, ...manualFrame(sp), ...emulation, 0x40],
      pieces: [
        [0x808100, fresh],
        [0x808200, [0x7b, 0x1b, 0x22, 0, 5, 0x7e, 0xdb]],
      ],
    });
    const returns = named(graph, "RTI");
    assert.deepEqual(
      returns.map((state) => state.data_reads.map((byte) => byte.cpu_address)),
      [
        [sp + 1, sp + 2, sp + 3, sp + 4],
        sp === 0x1fe ? [0x1ff, 0x100, 0x101] : [0x100, 0x101, 0x102],
      ],
    );
    assert.deepEqual(
      returns.map((state) => returning(graph, state).target_address),
      [0x808100, 0x808200],
    );
    assert.deepEqual(
      returns.map((state) => state.facts_after.interrupt_disable),
      [false, sp === 0x1ff],
    );
    assert.equal(decoded(graph, 0x7e0500).length, 1);
    assert.equal(named(graph, "STP").length, 2);
  }
  const partial = await run("partial-sp", {
    noevent: true,
    main: [...prefix, ...manualFrame(0x17f), 0xa2, 0x7f, 0x9a, 0x40],
    pieces: [[0x808100, fresh]],
  });
  assert.equal(modes(partial.graph)[0].cause, "stack-mode");
  assert.equal(modes(partial.graph)[0].facts.sp_value, 0x1f0);
  assert.deepEqual(
    named(partial.graph, "TXS").map((s) => [
      s.context.e,
      s.facts_after.sp_value,
      s.facts_after.frame_index,
    ]),
    [
      [false, 0x7f, null],
      [true, 0x17f, null],
    ],
  );
  assert.deepEqual(
    named(partial.graph, "RTI").map(
      (state) => returning(partial.graph, state).admission,
    ),
    ["unresolved", "followed"],
  );
  assert.deepEqual(ramCalls(partial.graph), [[true, "RTL"]]);
  const portSetup = [
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
    ...store(0x7e0600, 0x6b),
  ];
  const port = await run("partial-sp-port", {
    noevent: true,
    dp: 0x217f,
    main: [...prefix, ...portSetup, ...manualFrame(0x17f), 0x7b, 0x1b, 0x40],
    pieces: [[0x808100, [0xaf, 0x80, 0x21, 0, 0x8f, 0, 4, 0x7e, ...fresh]]],
  });
  assert.deepEqual(cursor(modes(port.graph)[0]), [0, 6, 0]);
  assert.deepEqual(named(port.graph, "RTI").map(cursor), [
    [1, 6, 0],
    [0, 6, 0],
  ]);
  assert.deepEqual(
    named(port.graph, "RTI")[0].data_reads.map((b) => [b.cpu_address, b.value]),
    [
      [0x2180, 0x6b],
      [0x2181, null],
      [0x2182, null],
      [0x2183, null],
    ],
  );
  assert.equal(named(port.graph, "RTI")[0].data_reads[0].source, "wram-port");
  assert.deepEqual(ramCalls(port.graph), [[true, "RTL"]]);
  assert.deepEqual(
    cursor(
      named(port.graph, "LDA").find((state) => state.address === 0x808100),
    ),
    [1, 6, 0],
  );
  const partialP = await run("partial-saved-p", {
    noevent: true,
    main: [
      ...prefix,
      ...manualFrame(0x1f0),
      0xaf,
      0,
      9,
      0x7e,
      0x29,
      0xcf,
      0x8f,
      0xf1,
      1,
      0,
      0x40,
    ],
    pieces: [[0x808100, fresh]],
  });
  assert.deepEqual(
    named(partialP.graph, "RTI").map((state) => [
      state.instruction.context_after.m,
      state.instruction.context_after.x,
      state.facts_after.interrupt_disable,
    ]),
    [
      [false, false, null],
      [true, true, null],
    ],
  );
  assert.deepEqual(ramCalls(partialP.graph), [
    [false, "RTL"],
    [true, "RTL"],
  ]);
  for (const budget of [7, 8, 9, 10]) {
    const { graph } = await run(`hardware-budget-${budget}`, {}, budget);
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(modes(graph).length, budget === 7 ? 0 : 1);
    const entries = graph.states.filter(
      (state) => state.status === "interrupt-entry",
    );
    assert.equal(entries.length, Math.max(0, budget - 8));
    assert.equal(
      graph.states.filter((state) => state.status === "pending").length,
      budget === 7 ? 1 : 2,
    );
    assert.equal(named(graph, "RTI").length, 0);
    assert.equal(decoded(graph, 0x7e0400).length, 0);
    assert.equal(
      graph.stack_bytes.length,
      budget < 9 ? 2 : budget === 9 ? 6 : 9,
    );
  }
  for (const budget of [8, 9, 10]) {
    const { graph } = await run(
      `software-budget-${budget}`,
      { kind: "brk" },
      budget,
    );
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(modes(graph).length, 1);
    assert.equal(named(graph, "BRK").length, budget - 8);
    assert.equal(graph.coverage.interrupt_states, 0);
    assert.ok(
      graph.states.every((state) => state.facts.interrupt_event_index === 0),
    );
    assert.equal(
      graph.states.filter((state) => state.status === "pending").length,
      2,
    );
    assert.equal(named(graph, "RTI").length, 0);
  }
  for (const [kind, opcode] of [
    ["brk", 0],
    ["cop", 2],
  ]) {
    const { graph } = await run(`ram-signature-${kind}`, {
      kind,
      sp: 0x1ff,
      main: [
        ...prefix,
        ...store(0x1fe, opcode),
        ...store(0x1ff, 0xa5),
        ...[...call, 0xdb].flatMap((value, index) =>
          store(0x200 + index, value),
        ),
        0x5c,
        0xfe,
        1,
        0x7e,
      ],
    });
    const checkpoint = modes(graph)[0];
    assert.equal(checkpoint.address, 0x7e01fe);
    assert.ok(checkpoint.source_bytes.every((byte) => byte.source === "ram"));
    const entries = named(graph, kind.toUpperCase());
    assert.deepEqual(
      entries.map((state) => state.instruction.source_bytes[1].value),
      [0xa5, 0xa5],
    );
    assert.deepEqual(
      entries.map((state) => state.ram_writes.length),
      [4, 3],
    );
    assert.deepEqual(
      named(graph, "RTI").map(
        (state) => returning(graph, state).target_address,
      ),
      [0x7e0200, 0x200],
    );
    assert.deepEqual(ramCalls(graph), [
      [false, "RTL"],
      [true, "NOP"],
    ]);
    assert.equal(named(graph, "STP").length, 2);
  }
  const dummy = await run("suspended-port-read", {
    boundary: 0x802180,
    main: [...prefix, ...portSetup, 0x5c, 0x80, 0x21, 0x80],
  });
  assert.deepEqual(cursor(modes(dummy.graph)[0]), [0, 6, 0]);
  const entries = dummy.graph.states.filter(
    (state) => state.status === "interrupt-entry",
  );
  assert.deepEqual(entries.map(cursor), [
    [1, 6, 0],
    [1, 6, 0],
  ]);
  assert.ok(
    entries.every(
      (state) =>
        state.data_reads[0].source === "wram-port" &&
        state.data_reads[0].value === 0x6b,
    ),
  );
  assert.ok(
    dummy.graph.frontiers.some((frontier) => frontier.address === 0x802180),
  );
  for (const transfer of ["dma", "hdma"]) {
    const result = await run(`${transfer}-before-mode`, { transfer });
    full(result);
    const writes = result.graph.ram_writes.filter(
      (write) =>
        write.ram_offset === 0x400 &&
        result.graph.states[write.state_index].status ===
          (transfer === "dma" ? "dma-transfer" : "hdma-step"),
    );
    assert.equal(writes.length, 1);
    assert.equal(writes[0].value, 0xea);
    const emulation = decoded(result.graph, 0x7e0400).find(
      (state) => state.context.e === true,
    );
    assert.equal(
      emulation.instruction.source_bytes[0].write_index,
      writes[0].index,
    );
    if (transfer === "hdma")
      assert.equal(modes(result.graph)[0].facts.hdma_event_index, 2);
  }
  return { ok: true, workflows, original_unchanged: true };
}
