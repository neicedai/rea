import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { readPinnedReferenceArtifact } from "./pinned-reference-artifact.mjs";

const commit = "78d4cb3de379c5b2c06318bbdb3f0056fb5bd0b5";
const romDigest =
  "196a9ba7885073c9ce7210bc3de35fc82c824554c94742ff6c66816e5ff9ee2b";
const sources = [
  [
    "LICENSE",
    1105,
    "26db784e630e1690dbdc8bb43709064697b15ec5f842893631b24448d0c9ddaa",
  ],
  [
    "src/common.inc",
    484,
    "1fef547d7e3d6ac1578e30a96c93ba9efd70f8705668754f2b771391629cd8f0",
  ],
  [
    "src/nmi_handler.inc",
    1127,
    "a24cc3e5ec682a0cd69780668073a162a93f6a354e6c1976a12209647910f66c",
  ],
  [
    "src/hdmaen_latch_test/hdmaen_latch_test.asm",
    5340,
    "fd68ece9f31b6af3cbf5dc4b5d9c21010fa858cd1315d880091c4da2df41a6f6",
  ],
  [
    "src/_common/snes_header.inc",
    4139,
    "cc36a8994a6719b85fad3c1aa6618d38b69fea40a019da05b921bbc71cf1123f",
  ],
  [
    "src/_common/registers.inc",
    33011,
    "bddbac5c41612cec716070fdd5b01fabd1c2d4ce1d1d48246c0d2c96d3b5bc55",
  ],
];
const nmi = { before_address: 0x808069, kind: "nmi" };
const irq = { before_address: 0x8080b5, kind: "irq" };

const decoded = (graph, address) => {
  const state = graph.states.find(
    (s) => s.status === "decoded" && s.address === address,
  );
  assert.ok(state, `Missing reference instruction $${address.toString(16)}`);
  return state;
};
const bytes = (state) => state.instruction.source_bytes.map((b) => b.value);

function checkBoot(graph) {
  const root = graph.states[graph.roots[0].state_index];
  assert.equal(root.address, 0x801f); // original bank-zero reset vector
  assert.deepEqual(root.context, { e: true, m: true, x: true, c: null });
  assert.equal(root.facts.sp_value, null);
  const wait = decoded(graph, 0x808068);
  assert.equal(wait.instruction.mnemonic, "WAI");
  assert.deepEqual(wait.context, { e: false, m: true, x: true, c: false });
  for (const [key, value] of Object.entries({
    sp_value: 0x1fff,
    d_value: 0,
    dbr_value: 0x80,
    interrupt_disable: false,
    decimal_mode: false,
    hdma_enable: 0,
    frame_index: null,
    stack_height: 0,
  }))
    assert.equal(wait.facts[key], value, key);
  assert.equal(wait.facts.interrupt_event_index, 0);
  const initialized = new Map(
    graph.dma_register_writes
      .filter((w) => w.state_index < wait.index)
      .map((w) => [w.register_offset, w.value]),
  );
  // 8 channels x 12 defined slots; F aliases B, C/D/E own no storage.
  assert.equal(initialized.size, 96);
  for (let channel = 0; channel < 8; channel++)
    for (let slot = 0; slot < 12; slot++)
      assert.equal(initialized.get(channel * 16 + slot), 0);
  // Match the compiled direct-page instruction, preserving the actual RAM writer.
  const store = decoded(graph, 0x808042);
  assert.deepEqual(bytes(store), [0x85, 0]);
  assert.equal(store.ram_writes.length, 1);
  const writer = graph.ram_writes[store.ram_writes[0]];
  assert.equal(writer.ram_offset, 0);
  assert.equal(writer.value, 0x80);
  assert.ok(
    graph.states.every(
      (s) => s.status !== "decoded" || s.ram_invalidations.length === 0,
    ),
  );
}

function checkEntryReturn(graph, kind) {
  const source = graph.states.filter(
    (s) => s.status === "interrupt-entry" && s.interrupt_kind === kind,
  );
  assert.equal(source.length, 1);
  const entry = source[0],
    isNmi = kind === "nmi";
  const target = isNmi ? nmi.before_address : irq.before_address;
  const vector = isNmi ? 0xffea : 0xffee,
    handler = isNmi ? 0x8000 : 0x801b;
  assert.equal(entry.address, target);
  assert.equal(entry.vector_address, vector);
  assert.equal(entry.handler_address, handler);
  assert.equal(entry.interrupt_outcome, "entered");
  assert.deepEqual(
    entry.data_reads.map((b) => [
      b.source,
      b.cpu_address,
      b.file_offset,
      b.value,
    ]),
    [
      ["rom", target, target & 0x7fff, isNmi ? 0xad : 0xa9],
      ["rom", vector, vector - 0x8000, handler & 255],
      ["rom", vector + 1, vector + 1 - 0x8000, 0x80],
    ],
  );
  const frame = graph.call_frames[entry.interrupt_frame];
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, null);
  assert.equal(frame.call_state, entry.index);
  assert.equal(frame.return_address, target);
  assert.equal(frame.sp_before, 0x1fff);
  assert.equal(frame.sp_after, 0x1ffb);
  const values = [0x80, 0x80, isNmi ? 0x69 : 0xb5, isNmi ? 0xb0 : 0x30];
  assert.deepEqual(
    entry.ram_writes.map((i) => [
      graph.ram_writes[i].cpu_address,
      graph.ram_writes[i].value,
    ]),
    values.map((v, i) => [0x1fff - i, v]),
  );
  assert.equal(entry.facts_after.interrupt_disable, true);
  assert.equal(entry.facts_after.decimal_mode, false);
  const returned = graph.edges.filter(
    (e) => e.kind === "return" && e.frame_index === frame.index,
  );
  assert.equal(returned.length, 1);
  const edge = returned[0];
  assert.equal(edge.admission, "followed");
  assert.equal(edge.target_address, target); // retain PBR=$80, exact interrupted PC
  assert.deepEqual(edge.stack_reads, [...frame.stack_indices].reverse());
  const rti = graph.states[edge.from_state];
  assert.equal(rti.address, isNmi ? 0x808013 : 0x801e);
  assert.deepEqual(bytes(rti), [0x40]);
  assert.deepEqual(
    rti.data_reads.map((b) => [b.cpu_address, b.value]),
    [...values].reverse().map((v, i) => [0x1ffc + i, v]),
  );
  for (const byte of rti.data_reads) {
    assert.equal(byte.source, "ram");
    const writer = graph.ram_writes[byte.write_index];
    assert.equal(writer.ram_offset, byte.ram_offset);
    assert.equal(writer.value, byte.value);
  }
  assert.equal(rti.facts_after.sp_value, 0x1fff);
  assert.equal(rti.facts_after.frame_index, null);
  assert.equal(rti.facts_after.interrupt_disable, false);
  assert.equal(rti.facts_after.a_low, isNmi ? 0x80 : 0x20);
  assert.deepEqual(rti.instruction.context_after, entry.context);
  assert.deepEqual(
    rti.facts_after.condition_flags,
    entry.facts.condition_flags,
  );
  for (const key of [
    "decimal_mode",
    "d_value",
    "dbr_value",
    "x_value",
    "y_value",
    "a_high",
  ])
    assert.equal(rti.facts_after[key], entry.facts[key], key);
  const entered = graph.edges.find(
    (e) => e.from_state === entry.index && e.kind === "interrupt",
  );
  assert.equal(entered.admission, "followed");
  assert.equal(entered.target_address, handler);
  assert.equal(entered.frame_index, frame.index);
  // The matched RTI edge is the actual continuation; only unproven continuations
  // retain a separate interrupt-continuation edge and matching frontier.
  assert.equal(
    graph.edges.some(
      (e) =>
        e.from_state === entry.index && e.kind === "interrupt-continuation",
    ),
    false,
  );
  assert.equal(
    graph.frontiers.some((f) => f.state_index === entry.index),
    false,
  );
  return {
    kind,
    entry_state: entry.index,
    frame_index: frame.index,
    vector_address: vector,
    handler_address: handler,
    return_address: target,
    saved_bytes: values,
    stack_restored: true,
  };
}

function checkNmiBranches(graph) {
  assert.deepEqual(bytes(decoded(graph, 0x8000)), [0x5c, 4, 0x80, 0x80]);
  const branch = decoded(graph, 0x80800a);
  for (const kind of ["branch-taken", "branch-not-taken"])
    assert.ok(
      graph.edges.some(
        (e) =>
          e.from_state === branch.index &&
          e.kind === kind &&
          e.admission === "followed",
      ),
    );
  const read = decoded(graph, 0x808010);
  assert.deepEqual(bytes(read), [0xa5, 0]);
  assert.equal(read.data_reads.length, 1);
  const byte = read.data_reads[0];
  assert.equal(byte.source, "ram");
  assert.equal(byte.cpu_address, 0);
  assert.equal(byte.value, 0x80);
  assert.equal(
    graph.states[graph.ram_writes[byte.write_index].state_index].address,
    0x808042,
  );
  // The author's no-interlace NOP path and direct-read path meet at saved-A PLA.
  for (const address of [0x80800c, 0x80800d, 0x80800e, 0x808012])
    decoded(graph, address);
}

/** Source-qualified reset and hardware-input effects; no timing or observed interrupt claim. */
export function assertSnesHardwareReferenceGraph(graph, profile) {
  checkBoot(graph);
  const entryCount = profile === "nmi-irq" ? 2 : profile === "nmi-only" ? 1 : 0;
  assert.equal(
    graph.states.filter((s) => s.status === "interrupt-entry").length,
    entryCount,
  );
  if (profile === "before-entry") {
    // Source count: 19 setup + 3*8 + 1+3*17 + 1+3*128 + 1 JML + 4 Main.
    assert.equal(graph.coverage.examined_states, 485);
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.pending_states, 1);
    assert.equal(graph.call_frames.length, 0);
    assert.equal(graph.ram_writes.length, 3);
    const pending = graph.states.at(-1);
    assert.equal(pending.status, "pending");
    assert.equal(pending.address, nmi.before_address);
    assert.equal(pending.facts.interrupt_event_index, 0);
    assert.equal(pending.facts.frame_index, null);
    assert.equal(pending.facts.sp_value, 0x1fff);
    assert.equal(graph.frontiers.length, 0);
    return [];
  }
  assert.ok(["unqualified", "absent", "nmi-only", "nmi-irq"].includes(profile));
  assert.equal(graph.termination, "queue-exhausted");
  assert.equal(graph.coverage.pending_states, 0);
  const waits = [
    0x808068,
    ...(profile === "nmi-only"
      ? [0x8080b4]
      : profile === "nmi-irq"
        ? [0x8080d7]
        : []),
  ];
  assert.deepEqual(
    graph.frontiers.map((f) => [f.address, f.reason]).sort(),
    waits.map((a) => [a, "wait-resume"]).sort(),
  );
  const checks = [];
  if (entryCount > 0) {
    checkNmiBranches(graph);
    checks.push(checkEntryReturn(graph, "nmi"));
  }
  if (entryCount === 2) {
    checks.push(checkEntryReturn(graph, "irq"));
    const write = decoded(graph, 0x8080b7);
    assert.equal(write.ram_writes.length, 1);
    const ram = graph.ram_writes[write.ram_writes[0]];
    assert.equal(ram.cpu_address, 0x800100);
    assert.equal(ram.ram_offset, 0x100);
    assert.equal(ram.value, 1);
  } else
    assert.equal(
      graph.ram_writes.some((w) => w.ram_offset === 0x100),
      false,
    );
  return checks;
}

/** Caller supplies the original release ROM and pinned source tree; never downloads or builds. */
export async function verifySnesHardwareReference({
  romPath,
  sourceDirectory,
  invoke,
}) {
  const path = resolve(romPath),
    sourceRoot = resolve(sourceDirectory);
  const read = async () => {
    const files = new Map([
      [path, await readPinnedReferenceArtifact(path, 131072, romDigest)],
    ]);
    for (const [relative, size, digest] of sources) {
      const sourcePath = join(sourceRoot, relative);
      files.set(
        sourcePath,
        await readPinnedReferenceArtifact(sourcePath, size, digest),
      );
    }
    return files;
  };
  const originals = await read();
  const runs = [];
  for (const [profile, events, limit] of [
    ["unqualified", undefined, 1024],
    ["absent", [], 1024],
    ["nmi-only", [nmi], 1024],
    ["nmi-irq", [nmi, irq], 1024],
    ["before-entry", [nmi], 485],
  ]) {
    const root = {
      address: "reset",
      hdma_events: [],
      ...(events === undefined ? {} : { interrupt_events: events }),
    };
    const input = { path, roots: [root], max_work_items: limit };
    const evidence = await invoke("discover-snes-code", input);
    assert.equal(evidence.parameters.path, path);
    assert.deepEqual(evidence.parameters.roots, [root]);
    assert.equal(evidence.parameters.max_work_items, limit);
    assert.equal(evidence.subject.digest.sha256, romDigest);
    assert.equal(
      evidence.normalized_result.cartridge.artifact.sha256,
      romDigest,
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.deepEqual(
      graph.interrupt_schedules,
      events === undefined ? [] : [{ index: 0, root_input_index: 0, events }],
    );
    const interrupts = assertSnesHardwareReferenceGraph(graph, profile);
    runs.push({
      profile,
      input,
      evidence_id: evidence.evidence_id,
      coverage: graph.coverage,
      termination: graph.termination,
      interrupts,
      frontiers: graph.frontiers.map(({ address, reason }) => ({
        address,
        reason,
      })),
    });
  }
  const after = await read();
  for (const [path, bytes] of originals)
    assert.deepEqual(after.get(path), bytes);
  return {
    ok: true,
    profile: "undisbeliever-hdmaen-latch-v20210217",
    commit,
    license: "MIT",
    source: `https://github.com/undisbeliever/snes-test-roms/tree/${commit}`,
    release:
      "https://github.com/undisbeliever/snes-test-roms/releases/tag/v20210217",
    requested_rom_path: romPath,
    resolved_rom_path: path,
    requested_source_directory: sourceDirectory,
    resolved_source_directory: sourceRoot,
    artifacts: [
      { path, size: 131072, sha256: romDigest },
      ...sources.map(([relative, size, sha256]) => ({
        path: join(sourceRoot, relative),
        size,
        sha256,
      })),
    ],
    workflows: runs.length,
    runs,
    original_unchanged: true,
    observed_execution: false,
    device_timing_verified: false,
    full_rom_pass: false,
  };
}
