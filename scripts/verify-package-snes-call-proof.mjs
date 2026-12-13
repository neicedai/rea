import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal call admissions and provenance: no production stack or pointer interpreter. */
export async function verifyPackageSnesCallProof(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const run = async (
    name,
    main,
    { e = false, sp, pieces = [], budget = 256 } = {},
  ) => {
    const original = snesCartridgeFixture("headered");
    for (const [address, code] of [
      [0x808000, main],
      [0x808100, [0xdb]],
      [0x808200, [0, 0x81]],
      ...pieces,
    ])
      original.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-call-proof-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      Object.fromEntries(
        Object.entries({
          address: 0x808000,
          initial_cpu: { e, m: true, x: true, c: true },
          initial_stack_pointer: sp,
          initial_direct_page: 0,
          initial_data_bank: 0,
          initial_decimal_mode: false,
          initial_interrupt_disable: false,
          initial_condition_flags: {
            negative: false,
            zero: false,
            overflow: false,
          },
          hdma_events: [],
          interrupt_events: [],
        }).filter(([, value]) => value !== undefined),
      ),
    ];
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
    for (const state of graph.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...(state.data_reads ?? []),
        ...(state.data_pointer?.source_bytes ?? []),
      ]) {
        if (byte.file_offset !== undefined)
          assert.equal(original[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      }
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  const callAt = (graph, address) =>
    graph.states.find(
      (state) =>
        state.status === "decoded" &&
        state.address === address &&
        state.instruction.flow.kind === "call",
    );
  const check = (
    graph,
    address,
    nominal,
    target,
    frame,
    resumed = false,
    pointer = null,
  ) => {
    const state = graph.states.find(
      (s) =>
        s.status === "decoded" &&
        s.address === address &&
        s.instruction.flow.kind === "call" &&
        s.facts_after.frame_index === frame,
    );
    assert.ok(state, `Missing call at ${address.toString(16)}`);
    assert.equal(state.instruction.next_address, nominal);
    const outcomes = graph.edges.filter(
      (edge) => edge.from_state === state.index && edge.kind === "call",
    );
    assert.equal(outcomes.length, 1);
    assert.equal(outcomes[0].target_address, target);
    assert.equal(
      outcomes[0].admission,
      target === null ? "unresolved" : "followed",
    );
    assert.equal(outcomes[0].frame_index, frame);
    assert.equal(outcomes[0].pointer_index, pointer);
    assert.deepEqual(outcomes[0].stack_reads, []);
    assert.equal(state.facts_after.frame_index, frame);
    const ownedFrames = graph.call_frames.filter(
      (item) => item.call_state === state.index,
    );
    assert.equal(ownedFrames.length, frame === null ? 0 : 1);
    const pending = graph.edges.filter(
      (edge) =>
        edge.from_state === state.index && edge.kind === "call-continuation",
    );
    assert.equal(pending.length, resumed ? 0 : 1);
    if (!resumed) {
      assert.equal(pending[0].admission, "unresolved");
      assert.equal(pending[0].to_state, null);
      assert.equal(pending[0].target_address, nominal);
      assert.equal(pending[0].frame_index, frame);
      assert.equal(pending[0].pointer_index, pointer);
      assert.deepEqual(pending[0].stack_reads, []);
      const frontier = graph.frontiers.filter(
        (item) =>
          item.state_index === state.index &&
          item.reason === "call-return-context",
      );
      assert.equal(frontier.length, 1);
      assert.equal(frontier[0].address, nominal);
      assert.equal(frontier[0].message, pending[0].reason);
    }
    return state;
  };
  const direct = [
    { name: "native-no-sp", frame: null },
    { name: "native-non-wram-sp", sp: 0x2000, frame: null },
    { name: "native-qualified-stopped", sp: 0x1ff0, frame: 0 },
    { name: "native-qualified-return", sp: 0x1ff0, frame: 0, returns: true },
    { name: "emulation-opaque-jsr", e: true, frame: 0, returns: true },
    { name: "emulation-concrete-jsr", e: true, sp: 0x1f0, frame: 0 },
    {
      name: "emulation-opaque-jsl",
      e: true,
      long: true,
      frame: null,
      returns: true,
    },
    {
      name: "emulation-concrete-jsl",
      e: true,
      long: true,
      sp: 0x1f0,
      frame: 0,
      returns: true,
    },
    { name: "native-no-sp-jsl", long: true, frame: null },
    { name: "unknown-e-agree", e: null, sp: 0x1f0, frame: 0 },
    { name: "unknown-e-split", e: null, sp: 0x100, frame: 0, multiple: true },
  ];
  for (const item of direct) {
    const graph = await run(
      item.name,
      [...(item.long ? [0x22, 0, 0x81, 0x80] : [0x20, 0, 0x81]), 0xdb],
      {
        ...item,
        pieces: [[0x808100, [item.returns ? (item.long ? 0x6b : 0x60) : 0xdb]]],
      },
    );
    const frames = item.multiple ? [0, 1] : [item.frame];
    for (const frame of frames)
      check(
        graph,
        0x808000,
        item.long ? 0x808004 : 0x808003,
        0x808100,
        frame,
        item.returns && frame !== null,
      );
    assert.equal(
      graph.call_frames.length,
      frames.filter((f) => f !== null).length,
    );
    if (item.multiple)
      assert.deepEqual(
        graph.call_frames.map((f) => [
          graph.states[f.call_state].context.e,
          f.sp_after,
          f.return_address,
          f.parent_frame,
        ]),
        [
          [false, 0xfe, 0x808003, null],
          [true, 0x1fe, 0x808003, null],
        ],
      );
    assert.equal(graph.termination, "queue-exhausted");
  }
  for (const item of [
    { name: "native-rom-no-sp", frame: null },
    { name: "native-rom-qualified", sp: 0x1ff0, frame: 0 },
    { name: "native-unknown-x-no-sp", unknownX: true, frame: null },
    {
      name: "native-unknown-x-qualified",
      unknownX: true,
      sp: 0x1ff0,
      frame: 0,
    },
    { name: "emulation-indexed-no-sp", e: true, frame: null },
    { name: "emulation-indexed-qualified", e: true, sp: 0x1f0, frame: 0 },
    { name: "native-unknown-ram-pointer", ram: true, sp: 0x1ff0, frame: 0 },
    {
      name: "native-pointer-invalidated-by-unknown-push",
      ram: true,
      preset: true,
      frame: null,
    },
    { name: "native-pointer-word-wrap", wrap: true, sp: 0x1ff0, frame: 0 },
  ]) {
    const prefix = [
      ...(item.preset ? [...store(0x20, 0), ...store(0x21, 0x81)] : []),
      ...(item.wrap ? [...store(0, 0), ...store(1, 0x81)] : []),
      ...(item.unknownX ? [] : [0xa2, item.wrap ? 1 : 0]),
    ];
    const address = 0x808000 + prefix.length;
    const target = item.ram || item.unknownX ? null : 0x808100;
    const graph = await run(
      item.name,
      [
        ...prefix,
        0xfc,
        item.ram ? 0x20 : item.wrap ? 0xff : 0,
        item.ram ? 0 : item.wrap ? 0xff : 0x82,
        0xdb,
      ],
      item,
    );
    if (item.unknownX) {
      assert.equal(graph.termination, "work-limit");
      assert.equal(graph.coverage.examined_states, 256);
      assert.equal(graph.coverage.index_states, 255);
      assert.equal(graph.coverage.pending_states, 256);
      const conditions = graph.states.filter(
        (state) => state.status === "index-value-condition",
      );
      assert.equal(conditions.length, 255);
      for (const state of conditions) {
        assert.equal(state.address, address);
        assert.equal(state.register, "x");
        assert.ok(state.bit_index < 8);
        assert.deepEqual(
          state.source_bytes.map((byte) => byte.value),
          [0xfc],
        );
        assert.deepEqual(state.facts_after, state.facts);
        assert.deepEqual(state.ram_writes, []);
      }
      const admitted = check(
        graph,
        address,
        address + 3,
        0x808100,
        item.frame,
        false,
        0,
      );
      assert.equal(admitted.facts.x_value, 0);
      assert.equal(graph.indirect_pointers.length, 1);
      assert.deepEqual(
        graph.indirect_pointers[0].source_bytes.map((byte) => [
          byte.cpu_address,
          byte.value,
        ]),
        [
          [0x808200, 0],
          [0x808201, 0x81],
        ],
      );
      assert.equal(graph.call_frames.length, item.frame === null ? 0 : 1);
      assert.equal(
        graph.states.some(
          (state) => state.status === "decoded" && state.address === 0x808100,
        ),
        false,
      );
      assert.equal(
        graph.edges.some(
          (edge) => edge.kind === "return" && edge.admission === "followed",
        ),
        false,
      );
      continue;
    }
    check(graph, address, address + 3, target, item.frame, false, 0);
    const pointer = graph.indirect_pointers[0];
    assert.equal(pointer.source_bytes.length, item.unknownX ? 0 : 2);
    if (item.ram)
      assert.ok(
        pointer.source_bytes.every(
          (byte) => byte.source === "ram" && byte.value === null,
        ),
      );
    if (item.wrap)
      assert.deepEqual(
        pointer.source_bytes.map((byte) => byte.cpu_address),
        [0x800000, 0x800001],
      );
    if (target === null) assert.ok(pointer.reason.length);
  }
  const constructed = await run(
    "constructed-return-without-original-frame",
    [0x20, 0, 0x81, 0xdb],
    {
      pieces: [
        [0x808100, [0xc2, 0x10, 0xa2, 0xf0, 1, 0x9a, 0xf4, 2, 0x80, 0x60]],
      ],
    },
  );
  check(constructed, 0x808000, 0x808003, 0x808100, null);
  const rawReturn = constructed.edges.find((edge) => edge.kind === "return");
  assert.equal(rawReturn.frame_index, null);
  assert.equal(rawReturn.target_address, 0x808003);
  assert.equal(rawReturn.admission, "followed");

  const nested = await run(
    "historical-frame-cannot-own-unframed-inner-call",
    [0x20, 0, 0x81, 0xdb],
    {
      sp: 0x1ff0,
      pieces: [
        [
          0x808100,
          [0xc2, 0x20, 0xaf, 0x40, 0x21, 0, 0x1b, 0x20, 0, 0x82, 0xdb],
        ],
        [0x808200, [0xdb]],
      ],
    },
  );
  check(nested, 0x808000, 0x808003, 0x808100, 0);
  check(nested, 0x808107, 0x80810a, 0x808200, null);
  assert.equal(nested.call_frames.length, 1);

  for (const [name, sp, frame] of [
    ["pending-unframed-callee", undefined, null],
    ["pending-framed-callee", 0x1ff0, 0],
  ]) {
    const graph = await run(name, [0x20, 0, 0x81, 0xdb], { sp, budget: 1 });
    check(graph, 0x808000, 0x808003, 0x808100, frame);
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, 1);
    const pending = graph.states.find((state) => state.status === "pending");
    assert.equal(pending.address, 0x808100);
    assert.equal("instruction" in pending, false);
  }
  const before = await run("pending-before-call", [0xea, 0x20, 0, 0x81, 0xdb], {
    budget: 1,
  });
  assert.equal(
    before.states.find((state) => state.status === "pending").address,
    0x808001,
  );
  assert.equal(
    before.edges.some((edge) =>
      ["call", "call-continuation"].includes(edge.kind),
    ),
    false,
  );
  for (const [name, main, pieces] of [
    ["ordinary-nop", [0xea, 0xdb], []],
    ["ordinary-jump", [0x4c, 0, 0x81], []],
    ["root-return-without-call", [0x60], []],
  ]) {
    const graph = await run(name, main, { pieces, sp: 0x1ff0 });
    assert.equal(
      graph.edges.some((edge) =>
        ["call", "call-continuation"].includes(edge.kind),
      ),
      false,
    );
    assert.equal(
      graph.frontiers.some(
        (frontier) => frontier.reason === "call-return-context",
      ),
      false,
    );
  }
  return { ok: true, workflows, original_unchanged: true };
}
