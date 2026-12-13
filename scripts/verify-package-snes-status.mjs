import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Literal saved-P values; no production status, CPU or mapping helpers. */
export async function verifyPackageSnesStatus(invoke, workspace) {
  let workflows = 0;
  const root = (extra = {}) =>
    Object.fromEntries(
      Object.entries({
        address: 0x808000,
        initial_cpu: { e: false, m: true, x: false, c: true },
        initial_stack_pointer: 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: true,
        initial_condition_flags: {
          negative: false,
          zero: true,
          overflow: true,
        },
        interrupt_events: [],
        hdma_events: [],
        ...extra,
      }).filter(([, value]) => value !== undefined),
    );
  const run = async (name, pieces, roots = [root()], budget = 4096) => {
    const bytes = snesCartridgeFixture("headered");
    for (const [address, code] of pieces)
      bytes.set(code, 512 + (address & 0x7fff));
    const path = join(workspace, `literal-status-${name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: budget,
    });
    workflows++;
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, budget);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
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
  const decoded = (graph, address) =>
    graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
  const named = (graph, mnemonic) =>
    graph.states.filter(
      (state) =>
        state.status === "decoded" && state.instruction.mnemonic === mnemonic,
    );
  const status = (graph, role = "status") =>
    graph.stack_bytes.filter((byte) => byte.role === role);
  const call = (address) => [
    0x22,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const sta = (address) => [
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const store = (address, value) => [0xa9, value, ...sta(address)];
  const codeProgram = [0x08, 0x68, ...sta(0x7e3000), ...call(0x7e3000), 0xdb];
  const php = await run("php-code", [[0x8000, codeProgram]]);
  const saved = status(php)[0];
  assert.equal(saved.value, 0x6b);
  assert.deepEqual(saved.status_condition_flags, {
    negative: false,
    zero: true,
    overflow: true,
  });
  assert.equal(named(php, "PLA")[0].facts_after.a_low, 0x6b);
  assert.equal(decoded(php, 0x7e3000).instruction.mnemonic, "RTL");
  assert(decoded(php, 0x80800a));
  const codeByte = decoded(php, 0x7e3000).instruction.source_bytes[0];
  assert.equal(codeByte.source, "ram");
  const codeWrite = php.ram_writes[codeByte.write_index];
  assert.equal(codeWrite.state_index, named(php, "STA")[0].index);
  assert.equal(codeWrite.value, 0x6b);
  assert.deepEqual(
    php.ram_writes.find((write) => write.ram_offset === 0x1ff0)?.source,
    { kind: "stack", stack_index: saved.index },
  );

  const stackCode = await run("execute-saved-php", [
    [0x8000, [0x08, ...call(0x7e1ff0), 0x28, 0xdb]],
  ]);
  const stackInstruction = decoded(stackCode, 0x7e1ff0).instruction;
  assert.equal(stackInstruction.mnemonic, "RTL");
  assert.equal(stackInstruction.source_bytes[0].source, "ram");
  assert.deepEqual(
    stackCode.ram_writes[stackInstruction.source_bytes[0].write_index].source,
    { kind: "stack", stack_index: status(stackCode)[0].index },
  );
  assert.equal(named(stackCode, "PLP")[0].facts_after.stack_height, 0);
  assert(decoded(stackCode, 0x808006));

  const extremes = await run(
    "native-extremes",
    [
      [0x8000, [0x08, 0x28, 0xdb]],
      [0x8100, [0x08, 0x28, 0xdb]],
    ],
    [
      root({
        initial_cpu: { e: false, m: false, x: false, c: false },
        initial_decimal_mode: false,
        initial_condition_flags: {
          negative: false,
          zero: false,
          overflow: false,
        },
      }),
      root({
        address: 0x808100,
        initial_cpu: { e: false, m: true, x: true, c: true },
        initial_interrupt_disable: true,
        initial_condition_flags: { negative: true, zero: true, overflow: true },
      }),
    ],
  );
  assert.deepEqual(
    status(extremes).map((byte) => byte.value),
    [0, 255],
  );
  for (const [index, restored] of named(extremes, "PLP").entries()) {
    assert.equal(restored.instruction.context_after.m, index !== 0);
    assert.equal(restored.instruction.context_after.x, index !== 0);
    assert.equal(restored.instruction.context_after.c, index !== 0);
  }

  const modes = [
    [false, false, 0x8b],
    [false, true, 0x9b],
    [true, false, 0xab],
    [true, true, 0xbb],
  ];
  const widths = await run(
    "native-width-bits",
    modes.map((_, index) => [0x8000 + index * 32, [0x08, 0x28, 0xdb]]),
    modes.map(([m, x], index) =>
      root({
        address: 0x808000 + index * 32,
        initial_cpu: { e: false, m, x, c: true },
        initial_condition_flags: {
          negative: true,
          zero: true,
          overflow: false,
        },
      }),
    ),
  );
  assert.deepEqual(
    status(widths).map((byte) => byte.value),
    modes.map((row) => row[2]),
  );

  for (const opaque of [false, true]) {
    const emulation = await run(
      opaque ? "opaque-php" : "emulation-php",
      [[0x8000, [0x08, 0x68, ...sta(0x7e3000), 0xdb]]],
      [
        root({
          address: 0x8000,
          initial_cpu: { e: true, m: true, x: true, c: true },
          initial_stack_pointer: opaque ? undefined : 0x1f0,
        }),
      ],
    );
    assert.equal(status(emulation)[0].value, 0x7b);
    assert.equal(status(emulation)[0].physical_address, opaque ? null : 0x1f0);
    assert.equal(named(emulation, "PLA")[0].facts_after.a_low, 0x7b);
    assert.equal(emulation.ram_writes.at(-1).value, 0x7b);
    if (opaque) assert.equal(emulation.ram_writes.length, 1);
  }

  const incomplete = [
    { initial_cpu: { e: false, m: null, x: false, c: true } },
    { initial_cpu: { e: false, m: true, x: null, c: true } },
    { initial_cpu: { e: false, m: true, x: false, c: null } },
    { initial_interrupt_disable: null },
    { initial_decimal_mode: null },
    { initial_condition_flags: { negative: null, zero: true, overflow: true } },
    {
      initial_condition_flags: { negative: false, zero: null, overflow: true },
    },
    {
      initial_condition_flags: { negative: false, zero: true, overflow: null },
    },
  ];
  const partial = await run(
    "partial-php",
    incomplete.map((_, index) => [0x8000 + index * 32, [0x08, 0x28, 0xdb]]),
    incomplete.map((extra, index) =>
      root({ address: 0x808000 + index * 32, ...extra }),
    ),
  );
  assert.equal(status(partial).length, 8);
  assert(status(partial).every((byte) => byte.value === null));
  assert(partial.ram_writes.every((write) => write.value === null));
  for (let index = 0; index < incomplete.length; index++) {
    const restored = decoded(partial, 0x808001 + index * 32);
    assert.deepEqual(
      restored.instruction.context_after,
      restored.instruction.context_before,
    );
    assert.deepEqual(
      restored.facts_after.condition_flags,
      restored.facts.condition_flags,
    );
    assert.equal(
      restored.facts_after.interrupt_disable,
      restored.facts.interrupt_disable,
    );
    assert.equal(
      restored.facts_after.decimal_mode,
      restored.facts.decimal_mode,
    );
  }
  const unknown = await run(
    "unknown-php-code",
    [[0x8000, codeProgram]],
    [root({ initial_cpu: { e: false, m: true, x: false, c: null } })],
  );
  assert.equal(named(unknown, "PLA")[0].facts_after.a_low, null);
  assert.equal(decoded(unknown, 0x7e3000), undefined);
  assert(unknown.frontiers.some((frontier) => frontier.address === 0x7e3000));

  const copied = await run("raw-copied-php", [
    [
      0x8000,
      [0x08, 0x68, 0x09, 4, 0x48, 0xd8, 0x18, 0xb8, 0xc2, 0x82, 0x28, 0xdb],
    ],
  ]);
  const raw = copied.stack_bytes.find((byte) => byte.role === "data");
  assert.equal(raw.value, 0x6f);
  assert.equal(raw.status_context, null);
  assert.equal(named(copied, "PLP")[0].facts_after.interrupt_disable, true);
  assert.equal(named(copied, "PLP")[0].facts_after.decimal_mode, true);
  assert.deepEqual(named(copied, "PLP")[0].facts_after.condition_flags, {
    negative: false,
    zero: true,
    overflow: true,
  });
  assert.equal(named(copied, "PLP")[0].instruction.context_after.c, true);

  const pointer = await run("php-pointer", [
    [
      0x8000,
      [
        0x08,
        0x68,
        ...sta(0x7e0010),
        ...store(0x7e0011, 0x80),
        ...store(0x7e0012, 0),
        0xdc,
        0x10,
        0,
      ],
    ],
    [0x806b, [0xdb]],
  ]);
  assert.equal(decoded(pointer, 0x806b).instruction.mnemonic, "STP");
  const indirect = pointer.indirect_pointers[0];
  assert.equal(indirect.target_address, 0x806b);
  assert.deepEqual(
    indirect.source_bytes.map((byte) => byte.value),
    [0x6b, 0x80, 0],
  );
  assert.equal(
    pointer.ram_writes[indirect.source_bytes[0].write_index].state_index,
    named(pointer, "STA")[0].index,
  );

  for (const emulation of [false, true]) {
    for (const kind of ["nmi", "irq", "brk", "cop"]) {
      const software = kind === "brk" || kind === "cop";
      const main = emulation ? 0x8000 : 0x808000;
      const vector = emulation
        ? kind === "nmi"
          ? 0xfffa
          : kind === "cop"
            ? 0xfff4
            : 0xfffe
        : kind === "nmi"
          ? 0xffea
          : kind === "irq"
            ? 0xffee
            : kind === "brk"
              ? 0xffe6
              : 0xffe4;
      const graph = await run(
        `${emulation ? "emulation" : "native"}-${kind}`,
        [
          [
            0x8000,
            [
              ...(software ? [kind === "brk" ? 0 : 2, 0xa5] : []),
              ...call(0x7e3000),
              0xdb,
            ],
          ],
          [vector, [0, 0x90]],
          [
            0x9000,
            [
              0xa3,
              1,
              ...sta(0x7e3000),
              ...store(0x7e3001, 0x6b),
              0xd8,
              0x18,
              0xb8,
              0xc2,
              0x82,
              0x40,
            ],
          ],
        ],
        [
          root({
            address: main,
            initial_cpu: { e: emulation, m: true, x: emulation, c: true },
            initial_stack_pointer: emulation ? 0x1f0 : 0x1ff0,
            interrupt_events: software ? [] : [{ before_address: main, kind }],
          }),
        ],
      );
      const byte = status(graph, "interrupt-status")[0];
      const expected = emulation && software ? 0x7b : 0x6b;
      assert.equal(byte.value, expected);
      assert.equal(byte.status_context.x, emulation);
      assert.equal(byte.status_interrupt_disable, false);
      assert.equal(byte.status_decimal_mode, true);
      const read = named(graph, "LDA")[0].data_reads[0];
      assert.equal(read.value, expected);
      assert.equal(read.source, "ram");
      assert.deepEqual(graph.ram_writes[read.write_index].source, {
        kind: "stack",
        stack_index: byte.index,
      });
      assert.equal(
        decoded(graph, 0x7e3000).instruction.mnemonic,
        emulation && software ? "TDC" : "RTL",
      );
      const rti = named(graph, "RTI")[0];
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, true);
      assert.deepEqual(rti.facts_after.condition_flags, {
        negative: false,
        zero: true,
        overflow: true,
      });
      assert.equal(rti.instruction.context_after.x, emulation);
      assert.equal(rti.instruction.context_after.c, true);
      assert(decoded(graph, main + (software ? 6 : 4)));
      assert.equal(
        graph.edges.filter(
          (edge) => edge.kind === "return" && edge.admission === "followed",
        ).length,
        2,
      );
    }
  }

  const nested = await run(
    "nested-emulation",
    [
      [0x8000, [0, 0xa5, 0xdb]],
      [0xfffe, [0, 0x90]],
      [0xfffa, [0, 0xa0]],
      [0x9000, [0xa3, 1, ...sta(0x7e3000), 0x40]],
      [0xa000, [0xa3, 1, ...sta(0x7e3100), 0x40]],
    ],
    [
      root({
        address: 0x8000,
        initial_cpu: { e: true, m: true, x: true, c: true },
        initial_stack_pointer: 0x1f0,
        interrupt_events: [{ before_address: 0x9000, kind: "nmi" }],
      }),
    ],
  );
  assert.deepEqual(
    status(nested, "interrupt-status").map((byte) => byte.value),
    [0x7b, 0x67],
  );
  assert.equal(
    nested.ram_writes.find((write) => write.ram_offset === 0x3100).value,
    0x67,
  );
  assert.equal(
    nested.ram_writes.find((write) => write.ram_offset === 0x3000).value,
    0x7b,
  );
  assert(decoded(nested, 0x8002));

  const clobbered = await run(
    "same-value-overwrite",
    [
      [0x8000, [0xdb]],
      [0xffea, [0, 0x90]],
      [0x9000, [...store(0x7e1fed, 0x6b), 0x40]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808000, kind: "nmi" }] })],
  );
  assert.equal(status(clobbered, "interrupt-status")[0].value, 0x6b);
  assert(decoded(clobbered, 0x808000));
  assert(
    clobbered.frontiers.some((frontier) => frontier.reason === "return-target"),
  );
  assert.equal(
    clobbered.edges.filter(
      (edge) =>
        edge.kind === "return" &&
        edge.admission === "followed" &&
        edge.frame_index !== null,
    ).length,
    0,
  );

  const pending = await run(
    "pending-php",
    [[0x8000, codeProgram]],
    [root()],
    1,
  );
  assert.equal(status(pending)[0].value, 0x6b);
  assert.equal(pending.ram_writes.length, 1);
  assert.equal(pending.states.at(-1).status, "pending");
  assert.equal(pending.states.at(-1).address, 0x808001);
  assert.equal(pending.states.at(-1).facts.a_low, null);
  const pendingInterrupt = await run(
    "pending-interrupt",
    [
      [0x8000, [0xdb]],
      [0xffea, [0, 0x90]],
      [0x9000, [0x40]],
    ],
    [root({ interrupt_events: [{ before_address: 0x808000, kind: "nmi" }] })],
    1,
  );
  assert.equal(status(pendingInterrupt, "interrupt-status")[0].value, 0x6b);
  assert.equal(pendingInterrupt.states.at(-1).status, "pending");
  assert.equal(pendingInterrupt.states.at(-1).address, 0x9000);
  assert.equal(pendingInterrupt.states.at(-1).facts.interrupt_disable, true);
  assert.equal(pendingInterrupt.states.at(-1).facts.decimal_mode, false);
  return { ok: true, workflows, original_unchanged: true };
}
