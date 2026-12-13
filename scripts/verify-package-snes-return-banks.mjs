import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored raw CPU targets and saved-frame identities, independent of the interpreter. */
export async function verifyPackageSnesReturnBanks(invoke, workspace) {
  let workflows = 0;
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const jump = (address) => [
    0x5c,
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
  const run = async (
    name,
    main,
    { e = false, address = 0x808000, pieces = [], interrupt_events = [] } = {},
  ) => {
    const original = snesCartridgeFixture("headered");
    const put = (at, code) =>
      original.set(code, 512 + ((at >>> 16) & 127) * 0x8000 + (at & 0x7fff));
    put(address, main);
    put(0x9000, [0x40]);
    for (const [at, code] of pieces) put(at, code);
    for (const vector of [
      0xffe4, 0xffe6, 0xffea, 0xffee, 0xfff4, 0xfffa, 0xfffe,
    ])
      put(vector, [0, 0x90]);
    const path = join(workspace, `literal-return-bank-${name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address,
        initial_cpu: { e, m: true, x: true, c: true },
        initial_stack_pointer: e ? 0x1f0 : 0x1ff0,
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
        interrupt_events,
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 256,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 256);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    for (const state of graph.states)
      for (const byte of [
        ...(state.status === "decoded" ? state.instruction.source_bytes : []),
        ...(state.data_reads ?? []),
      ]) {
        if (byte.file_offset !== undefined)
          assert.equal(original[byte.file_offset], byte.value);
        if (byte.source === "ram" && byte.write_index !== null) {
          const write = graph.ram_writes[byte.write_index];
          assert.equal(write.value, byte.value);
          assert.equal(write.ram_offset, byte.ram_offset);
        }
      }
    assert.deepEqual(await readFile(path), original);
    return graph;
  };
  const decoded = (graph, address) =>
    graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
  const returned = (graph) =>
    graph.edges.filter((edge) => edge.kind === "return");
  const continuation = (graph, frameIndex, unresolved) => {
    const frame = graph.call_frames[frameIndex];
    const kind =
      frame.kind === "rti" ? "interrupt-continuation" : "call-continuation";
    const edges = graph.edges.filter(
      (edge) => edge.kind === kind && edge.from_state === frame.call_state,
    );
    assert.equal(edges.length, unresolved ? 1 : 0);
    if (unresolved) {
      assert.equal(edges[0].frame_index, frameIndex);
      assert.equal(edges[0].target_address, frame.return_address);
      assert.equal(edges[0].admission, "unresolved");
      assert.equal(edges[0].to_state, null);
      assert.deepEqual(edges[0].stack_reads, []);
    }
  };
  const one = (graph, actual, nominal, matched = true) => {
    assert.equal(graph.call_frames[0].return_address, nominal);
    assert.equal(returned(graph).length, 1);
    const edge = returned(graph)[0];
    assert.equal(edge.admission, "followed");
    assert.equal(edge.target_address, actual);
    assert.equal(edge.frame_index, matched ? 0 : null);
    assert.ok(decoded(graph, actual));
    continuation(graph, 0, !matched || actual !== nominal);
    if (matched)
      assert.deepEqual(
        edge.stack_reads,
        [...graph.call_frames[0].stack_indices].reverse(),
      );
  };

  // First control: same physical ROM byte, different raw program-bank address.
  for (const [e, route] of [
    [false, "alias"],
    [false, "same"],
    [false, "ram"],
    [false, "restored"],
    [true, "alias"],
    [true, "restored"],
  ]) {
    const prefix =
      route === "ram"
        ? [...store(0x7e8200, 0x60), ...store(0x7e800f, 0xdb)]
        : [];
    const nominal = 0x808003 + prefix.length;
    const actual =
      route === "alias" ? 0x8003 : route === "ram" ? 0x7e800f : nominal;
    const graph = await run(
      `jsr-${route}-${e}`,
      [...prefix, 0x20, 0, 0x81, 0xdb],
      {
        e,
        pieces: [
          [
            0x808100,
            route === "same"
              ? [0x60]
              : jump(route === "ram" ? 0x7e8200 : 0x8200),
          ],
          [0x8200, route === "restored" ? jump(0x808300) : [0x60]],
          [0x808300, [0x60]],
        ],
      },
    );
    one(graph, actual, nominal);
    if (route === "alias") {
      assert.equal(decoded(graph, nominal), undefined);
      assert.equal(
        decoded(graph, actual).instruction.source_bytes[0].file_offset,
        515,
      );
    }
    if (route === "ram")
      assert.equal(
        decoded(graph, actual).instruction.source_bytes[0].source,
        "ram",
      );
  }
  for (const e of [false, true]) {
    const graph = await run(
      `rtl-pulls-bank-${e}`,
      [...store(0x7e8200, 0x6b), ...call(0x8100), 0xdb],
      {
        e,
        pieces: [[0x8100, jump(0x7e8200)]],
      },
    );
    one(graph, 0x80800a, 0x80800a);
    const wrongKind = await run(
      `rts-matches-address-without-frame-${e}`,
      [...call(0x808100), 0xdb],
      {
        e,
        pieces: [[0x808100, [0x60]]],
      },
    );
    one(wrongKind, 0x808004, 0x808004, false);
  }
  const mixed = await run(
    "one-original-and-one-redirected-path",
    [0x20, 0, 0x81, 0xdb],
    {
      pieces: [
        [0x808100, [0xaf, 0x40, 0x21, 0, 0xd0, 4, ...jump(0x8200), 0x60]],
        [0x8200, [0x60]],
      ],
    },
  );
  assert.deepEqual(
    returned(mixed)
      .map((edge) => edge.target_address)
      .sort(),
    [0x8003, 0x808003].sort(),
  );
  assert.ok(returned(mixed).every((edge) => edge.frame_index === 0));
  continuation(mixed, 0, false);

  for (const [kind, e, route] of [
    ["nmi", false, "plain"],
    ["nmi", true, "plain"],
    ["nmi", true, "restored"],
    ["nmi", true, "ram"],
    ["nmi", false, "ram"],
    ["irq", true, "plain"],
    ["irq", false, "ram"],
  ]) {
    const prefix =
      route === "ram"
        ? [...store(0x7e0600, 0x40), ...store(0x7e800c, 0xdb)]
        : [];
    const nominal = 0x808000 + prefix.length;
    const actual = !e
      ? nominal
      : route === "restored"
        ? nominal
        : route === "ram"
          ? 0x7e800c
          : 0x8000;
    const handler =
      route === "plain"
        ? [0x40]
        : jump(route === "restored" ? 0x808300 : 0x7e0600);
    const graph = await run(`${kind}-${e}-${route}`, [...prefix, 0xdb], {
      e,
      pieces: [
        [0x9000, handler],
        [0x808300, [0x40]],
      ],
      interrupt_events: [{ before_address: nominal, kind }],
    });
    one(graph, actual, nominal);
  }
  for (const [opcode, e, route] of [
    [0, false, "plain"],
    [0, true, "plain"],
    [0, true, "restored"],
    [0, true, "ram"],
    [2, false, "plain"],
    [2, true, "plain"],
  ]) {
    const prefix =
      route === "ram"
        ? [...store(0x7e0600, 0x40), ...store(0x7e800e, 0xdb)]
        : [];
    const nominal = 0x808002 + prefix.length;
    const actual =
      !e || route === "restored"
        ? nominal
        : route === "ram"
          ? 0x7e800e
          : 0x8002;
    const graph = await run(
      `software-${opcode}-${e}-${route}`,
      [...prefix, opcode, 0x71, 0xdb],
      {
        e,
        pieces: [
          [
            0x9000,
            route === "plain"
              ? [0x40]
              : jump(route === "restored" ? 0x808300 : 0x7e0600),
          ],
          [0x808300, [0x40]],
        ],
      },
    );
    one(graph, actual, nominal);
  }
  for (const [address, restore] of [
    [0x808000, false],
    [0x8000, false],
    [0x808000, true],
  ]) {
    const graph = await run(
      `outer-jsr-and-emulation-nmi-${address}-${restore}`,
      [0x20, 0, 0x81, 0xdb],
      {
        e: true,
        address,
        pieces: [
          [0x8100, [0x60]],
          [0x9000, restore ? jump(0x808300) : [0x40]],
          [0x808300, [0x40]],
        ],
        interrupt_events: [
          { before_address: (address & 0xff0000) | 0x8100, kind: "nmi" },
        ],
      },
    );
    const original = address + 3;
    const actual = restore ? 0x808003 : 0x8003;
    assert.deepEqual(
      returned(graph).map((edge) => edge.target_address),
      [restore ? 0x808100 : 0x8100, actual],
    );
    assert.deepEqual(
      returned(graph).map((edge) => edge.frame_index),
      [1, 0],
    );
    continuation(graph, 0, actual !== original);
    continuation(
      graph,
      1,
      (restore ? 0x808100 : 0x8100) !== ((address & 0xff0000) | 0x8100),
    );
  }
  for (const address of [0, 0x800000]) {
    const graph = await run(
      `zero-pc-${address}`,
      [...store(0x7e0000, 0xdb), ...jump(address)],
      {
        e: true,
        interrupt_events: [{ before_address: address, kind: "nmi" }],
      },
    );
    one(graph, 0, address);
    assert.equal(decoded(graph, 0).instruction.source_bytes[0].source, "ram");
  }
  const wrap = await run("word-pc-wrap-in-ram", [
    ...store(0x7efffd, 0x20),
    ...store(0x7efffe, 0),
    ...store(0x7effff, 0x81),
    ...store(0x7e8100, 0x60),
    ...store(0x7e0000, 0xdb),
    ...jump(0x7efffd),
  ]);
  one(wrap, 0x7e0000, 0x7e0000);
  const stopped = await run("no-examined-return", [0x20, 0, 0x81, 0xdb], {
    pieces: [[0x808100, [0xdb]]],
  });
  assert.deepEqual(returned(stopped), []);
  continuation(stopped, 0, true);
  return { ok: true, workflows, original_unchanged: true };
}
