import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const profiles = [
  {
    name: "owned-nmi-opcode-rts",
    mode: "opcode",
    kind: "nmi",
    preserve: true,
    expected_discovery: true,
  },
  {
    name: "owned-irq-lda-immediate-operand",
    mode: "operand",
    kind: "irq",
    preserve: true,
    expected_discovery: true,
  },
  {
    name: "independent-same-mask-overwrite",
    mode: "overwrite",
    kind: "nmi",
    preserve: true,
    expected_discovery: false,
  },
  {
    name: "handler-loses-only-carrier",
    mode: "lost",
    kind: "nmi",
    preserve: false,
    expected_discovery: false,
  },
];
const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const copy = (address, values) =>
  values.flatMap((value, position) => store(address + position, value));
function fixture(profile) {
  const fun = 0x808a80,
    handlerAt = 0x7f0e00,
    callee = 0x800c00;
  const handler = profile.preserve
    ? [0x48, 0xa9, 0x55, 0x68, 0x40]
    : [0xa9, 0x55, 0x40];
  const setup = [...copy(0x7e1200, [0, 12]), ...copy(handlerAt, handler)];
  if (profile.mode === "operand")
    setup.push(...store(0x7e0c00, 0xa9), ...store(0x7e0c02, 0x60));
  const body = [],
    marks = {},
    emit = (...values) => body.push(...values),
    mark = (key) => (marks[key] = fun + body.length);
  mark("initialLoad");
  emit(0xaf, 0x40, 0x21, 0);
  mark("unknownWrite");
  emit(0x8f, profile.mode === "operand" ? 1 : 0, 12, 0x7e);
  if (profile.mode === "overwrite") {
    mark("originalCopy");
    emit(0xaa);
    mark("independentLoad");
    emit(0xaf, 0x41, 0x21, 0);
    mark("overwrite");
    emit(0x8f, 0, 12, 0x7e);
    mark("restoreOriginal");
    emit(0x8a);
  }
  mark("compare");
  emit(0xc9, 0x60);
  mark("equalBranch");
  emit(0xf0, 1, 0xdb);
  mark("interruptAt");
  emit(0xa2, 0);
  mark("childCall");
  emit(0xfc, 0, 0x12);
  mark("childReturn");
  emit(0x6b, 0xdb);
  const roots = [
    {
      address: 0x808000,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      interrupt_events: [
        { before_address: marks.interruptAt, kind: profile.kind },
      ],
      hdma_events: [],
    },
  ];
  const rom = snesCartridgeFixture("headered");
  rom.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  rom.set(body, 512 + 0xa80);
  rom.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
    rom.set([0, 0xb0], 512 + (vector & 0x7fff));
  const meta = {
    fun,
    ...marks,
    callee,
    handlerAt,
    rtiAt: handlerAt + handler.length - 1,
    outerCall: 0x808000 + setup.length,
    continuation: 0x808000 + setup.length + 4,
    body,
    handler,
    selected_ram_offset: profile.mode === "operand" ? 0xc01 : 0xc00,
  };
  const expected = {
    current_A_at_callee: profile.preserve ? 0x60 : 0x55,
    current_X_at_callee: 0,
    selected_original_values: [0x60],
    raw_unknown_writer_value: null,
    selected_byte_bits: profile.expected_discovery
      ? { known_mask: 255, value: 0x60 }
      : { known_mask: 0, value: 0 },
    original_RTI: true,
    child_RTS: profile.expected_discovery,
    outer_RTL: profile.expected_discovery,
    qualified_instruction: profile.mode === "operand" ? [0xa9, 0x60] : [0x60],
    hardware_note:
      profile.mode === "overwrite"
        ? "Independent V is stored after U; U=60 does not constrain V, although both stores have identical unknown masks."
        : profile.mode === "lost"
          ? "Hardware U remains60, but destroying the only current carrier intentionally retires this derivation; original RAM writer bits remain unknown."
          : "CMP60/BEQ selects U=60; the original owned PHA/PLA preserves its actual current carrier across the interrupt.",
    analysis_unknown_reason:
      profile.mode === "overwrite"
        ? "independent-overwrite"
        : profile.mode === "lost"
          ? "all-current-carriers-lost"
          : null,
    expected_before_discovery: false,
  };
  return {
    rom,
    roots,
    max_work_items: profile.mode === "opcode" ? 192 : 256,
    meta,
    expected,
  };
}

const prefetchProfile = {
  name: "owned-irq-pre-mdma-qualified-old-opcode",
  mode: "prefetch",
  kind: "irq",
  preserve: true,
  expected_discovery: true,
};
function prefetchFixture() {
  const fun = 0x808a80,
    handlerAt = 0x7f0e00,
    callee = 0x800c00,
    handler = [0xda, 0xa2, 0x55, 0xfa, 0x40],
    ram_code = [0xa9, 1, 0x8d, 0x0b, 0x42],
    setup = [...copy(callee, ram_code), ...copy(handlerAt, handler)];
  for (const [address, value] of [
    [0x420c, 0],
    [0x2181, 5],
    [0x2182, 0x0c],
    [0x2183, 0],
    [0x4300, 0],
    [0x4301, 0x80],
    [0x4302, 0],
    [0x4303, 0x92],
    [0x4304, 0x80],
    [0x4305, 1],
    [0x4306, 0],
  ])
    setup.push(...store(address, value));
  const body = [],
    marks = {},
    mark = (k) => (marks[k] = fun + body.length),
    emit = (...v) => body.push(...v);
  mark("initialLoad");
  emit(0xaf, 0x40, 0x21, 0);
  mark("unknownWrite");
  emit(0x8f, 5, 12, 0x7e);
  mark("compare");
  emit(0xc9, 0x60);
  mark("equalBranch");
  emit(0xf0, 1, 0xdb);
  mark("originalCopy");
  emit(0xaa);
  mark("interruptAt");
  emit(0xa9, 1);
  mark("childCall");
  emit(0x20, 0, 12);
  mark("childReturn");
  emit(0x6b, 0xdb);
  const roots = [
    {
      address: 0x808000,
      initial_cpu: { e: false, m: true, x: true, c: false },
      initial_stack_pointer: 0x1ff0,
      initial_direct_page: 0,
      initial_data_bank: 0,
      initial_interrupt_disable: false,
      initial_decimal_mode: false,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      initial_hdma_enable: 0,
      interrupt_events: [{ before_address: marks.interruptAt, kind: "irq" }],
      hdma_events: [],
    },
  ];
  const rom = snesCartridgeFixture("headered");
  rom.set([...setup, 0x22, 0x80, 0x8a, 0x80, 0xdb], 512);
  rom.set(body, 512 + 0xa80);
  rom.set([0x5c, 0, 0x0e, 0x7f], 512 + 0x3000);
  rom[512 + 0x1200] = 0xea;
  for (const v of [0xffea, 0xffee, 0xfffa, 0xfffe])
    rom.set([0, 0xb0], 512 + (v & 0x7fff));
  const meta = {
    fun,
    ...marks,
    callee,
    handlerAt,
    rtiAt: handlerAt + 4,
    outerCall: 0x808000 + setup.length,
    continuation: 0x808000 + setup.length + 4,
    body,
    handler,
    ram_code,
    selected_ram_offset: 0xc05,
    prefetchAddress: 0x800c05,
    dmaEnableAt: 0x800c02,
    dmaSourceAddress: 0x809200,
    dmaSourceValue: 0xea,
  };
  const expected = {
    current_X_before_DMA: 0x60,
    raw_unknown_writer_value: null,
    raw_prefetch_value: null,
    captured_qualified_opcode: 0x60,
    actual_DMA_overwrite_value: 0xea,
    prefetch_original_write_index_preserved: true,
    opcode_after_DMA_is_captured_RTS: true,
    original_RTI: true,
    child_RTS: true,
    outer_RTL: true,
    expected_before_frontier: "prefetch-source",
    literal_method:
      "U in0..255 is stored atC05; CMP60/BEQ selectsU60; TAX and originalPHX/PLX preserveactualXcopy; RAM LDA01/STA420B enables one-byteMDMA; CPU boundary read atC05 precedes DMA and reads60. DMA then writesEA toC05 and detachescurrentXclass; CPU must execute already-capturedRTS60, never laterEA.",
  };
  return { rom, roots, max_work_items: 256, meta, expected };
}

profiles.push(prefetchProfile);

const digests = [
  "d15db3f0d385623dd68080dc8bfa34c9a4e6e586f0a57817394d4288043ff17c",
  "70b986d0a172a84921f613121c972003f1eb8eda4fbdfc5cf1133b5468c4b47e",
  "ba134845a10ee45345b9a5914a388a0fd577faff9ab864c7ecf5108d1724053d",
  "591db20db7738f57e0c395e7a09b827d6296ede5e16c8f1d6645af566dc4980b",
  "d50d9e68572f764297654a1f5e0d8e3d618a8296339e6e085b25ab8d9654a514",
];
// Derived from the closed full graphs, before the first capacity invocation.
const cutBudgets = [28, 32, 32, 22, 60];
const decoded = (g, address) =>
  g.states.filter((s) => s.status === "decoded" && s.address === address);
function state(g, address) {
  const found = decoded(g, address)[0];
  assert.ok(found, "Missing decoded CPU address " + address.toString(16));
  return found;
}
function returned(g, frame, address) {
  return g.edges.find(
    (e) =>
      e.kind === "return" &&
      e.admission === "followed" &&
      e.frame_index === frame.index &&
      e.target_address === address,
  );
}
function verifyStatus(g, profile, m) {
  const rti = state(g, m.rtiAt),
    outer = g.call_frames.find(
      (f) => g.states[f.call_state].address === m.outerCall,
    );
  assert.ok(outer);
  assert.equal(outer.kind, "rtl");
  const edge = g.edges.find(
    (e) =>
      e.from_state === rti.index &&
      e.kind === "return" &&
      e.admission === "followed",
  );
  assert.ok(edge);
  assert.notEqual(edge.frame_index, null);
  const frame = g.call_frames[edge.frame_index],
    status = g.stack_bytes[edge.stack_reads[0]],
    entry = g.states[frame.call_state];
  assert.equal(frame.kind, "rti");
  assert.equal(frame.parent_frame, outer.index);
  assert.equal(frame.return_address, m.interruptAt);
  assert.equal(edge.target_address, m.interruptAt);
  assert.deepEqual(edge.stack_reads, frame.stack_indices.toReversed());
  assert.equal(entry.status, "interrupt-entry");
  assert.equal(entry.interrupt_kind, profile.kind);
  assert.equal(status.role, "interrupt-status");
  assert.equal(status.origin_state, entry.index);
  assert.equal(status.physical_address, 0x1fea);
  assert.deepEqual(status.status_context, entry.context);
  assert.deepEqual(status.status_condition_flags, entry.facts.condition_flags);
  assert.equal(rti.data_reads.length, 4);
  for (const [position, index] of edge.stack_reads.entries()) {
    const saved = g.stack_bytes[index],
      read = rti.data_reads[position];
    assert.equal(read.source, "ram");
    assert.equal(read.cpu_address, saved.physical_address);
    assert.equal(read.ram_offset, saved.physical_address);
    assert.equal(read.value, saved.value);
    assert.deepEqual(g.ram_writes[read.write_index].source, {
      kind: "stack",
      stack_index: index,
    });
  }
  assert.equal(rti.instruction.context_after.c, entry.context.c);
  assert.deepEqual(
    rti.facts_after.condition_flags,
    entry.facts.condition_flags,
  );
  assert.equal(rti.facts_after.interrupt_disable, false);
  assert.equal(rti.facts_after.decimal_mode, false);
  const push = decoded(g, m.handlerAt)[0];
  if (profile.preserve) {
    const x = profile.mode === "prefetch",
      pull = state(g, m.handlerAt + 3),
      saved = g.stack_bytes.find(
        (b) => b.origin_state === push.index && b.role === "data",
      );
    assert.equal(push.instruction.mnemonic, x ? "PHX" : "PHA");
    assert.equal(pull.instruction.mnemonic, x ? "PLX" : "PLA");
    assert.ok(saved);
    assert.equal(saved.register_source, x ? "x_low" : "a_low");
    assert.equal(saved.value, 0x60);
    assert.equal(saved.physical_address, 0x1fe9);
    assert.equal(saved.frame_index, null);
    assert.deepEqual(g.ram_writes[pull.data_reads[0].write_index].source, {
      kind: "stack",
      stack_index: saved.index,
    });
    assert.equal(pull.data_reads[0].value, 0x60);
    assert.deepEqual(
      pull.facts_after.register_continuity?.[x ? "x_low" : "a_low"],
      saved.register_identity,
    );
    assert.equal(x ? rti.facts_after.x_value : rti.facts_after.a_low, 0x60);
  } else {
    assert.equal(push.instruction.mnemonic, "LDA");
    assert.equal(rti.facts_after.a_low, 0x55);
    assert.equal(
      g.stack_bytes.some((b) => b.role === "data"),
      false,
    );
  }
  return outer;
}
function verifyOriginalWriter(g, profile, m) {
  const initial = state(g, m.initialLoad),
    store = state(g, m.unknownWrite),
    writer = g.ram_writes[store.ram_writes[0]];
  assert.equal(initial.data_reads.length, 1);
  assert.equal(initial.data_reads[0].cpu_address, 0x2140);
  assert.equal(initial.data_reads[0].value, null);
  assert.equal(store.instruction.mnemonic, "STA");
  assert.equal(writer.state_index, store.index);
  assert.equal(writer.cpu_address, 0x7e0000 + m.selected_ram_offset);
  assert.equal(writer.ram_offset, m.selected_ram_offset);
  assert.equal(writer.definite, true);
  assert.equal(writer.value, null);
  assert.equal(writer.byte_facts, null);
  assert.deepEqual(writer.source, {
    kind: "register",
    register: "a",
    part: "low",
  });
  const compare = state(g, m.compare);
  assert.equal(compare.instruction.mnemonic, "CMP");
  assert.equal(compare.instruction.source_bytes[1].value, 0x60);
  const branch = state(g, m.equalBranch),
    taken = g.edges.find(
      (e) => e.from_state === branch.index && e.kind === "branch-taken",
    );
  assert.ok(taken);
  assert.equal(taken.admission, "followed");
  if (profile.mode === "overwrite") {
    const load = state(g, m.independentLoad),
      overwrite = state(g, m.overwrite),
      actual = g.ram_writes[overwrite.ram_writes[0]];
    assert.equal(load.data_reads[0].cpu_address, 0x2141);
    assert.equal(load.data_reads[0].value, null);
    assert.equal(actual.ram_offset, writer.ram_offset);
    assert.equal(actual.value, null);
    assert.equal(actual.byte_facts, null);
    assert.notEqual(actual.index, writer.index);
    assert.notEqual(
      overwrite.facts_after.ram_version,
      overwrite.facts.ram_version,
    );
    assert.equal(state(g, m.originalCopy).instruction.mnemonic, "TAX");
    assert.equal(state(g, m.restoreOriginal).instruction.mnemonic, "TXA");
  }
  return writer;
}
function verifyPrefetch(g, m, writer, complete) {
  assert.equal(g.prefetches.length, 1);
  const prefetch = g.prefetches[0],
    producer = g.states[prefetch.origin_state];
  assert.equal(producer.status, "dma-prefetch");
  assert.equal(producer.address, m.prefetchAddress);
  assert.equal(producer.facts.x_value, 0x60);
  assert.equal(producer.facts.register_ram_aliases.x_low, 0xc05);
  assert.deepEqual(prefetch.byte, producer.data_reads[0]);
  assert.equal(prefetch.byte.source, "ram");
  assert.equal(prefetch.byte.cpu_address, m.prefetchAddress);
  assert.equal(prefetch.byte.ram_offset, 0xc05);
  assert.equal(prefetch.byte.write_index, writer.index);
  assert.equal(prefetch.byte.value, null);
  assert.equal(producer.facts_after.prefetch_index, prefetch.index);
  const transfer = g.states.find((s) => s.status === "dma-transfer");
  if (!complete) {
    assert.equal(transfer, undefined);
    assert.equal(
      g.ram_writes.some((w) => w.ram_offset === 0xc05 && w.value === 0xea),
      false,
    );
    return;
  }
  assert.ok(transfer);
  assert.equal(transfer.transfer.a_address, 0x809200);
  assert.equal(transfer.transfer.b_address, 0x2180);
  assert.equal(transfer.transfer.count_before, 1);
  assert.equal(transfer.transfer.count_after, 0);
  assert.equal(transfer.data_reads[0].source, "rom");
  assert.equal(transfer.data_reads[0].value, 0xea);
  const overwrite = g.ram_writes[transfer.ram_writes[0]];
  assert.equal(overwrite.ram_offset, 0xc05);
  assert.equal(overwrite.value, 0xea);
  assert.notEqual(overwrite.index, writer.index);
  assert.deepEqual(overwrite.source, { kind: "data", read_index: 0 });
  assert.equal(transfer.facts_after.wram_address_low, 6);
  assert.equal(transfer.facts_after.wram_address_mid, 12);
  assert.equal(transfer.facts_after.x_value, 0x60);
  assert.notEqual(transfer.facts_after.register_ram_aliases?.x_low, 0xc05);
  const rts = state(g, m.prefetchAddress),
    byte = rts.instruction.source_bytes[0];
  assert.equal(rts.instruction.mnemonic, "RTS");
  assert.equal(rts.facts.prefetch_index, prefetch.index);
  assert.equal(byte.source, "ram");
  assert.equal(byte.value, 0x60);
  assert.equal(byte.write_index, writer.index);
  assert.notEqual(byte.write_index, overwrite.index);
  assert.equal(rts.facts.ram_version, transfer.facts_after.ram_version);
}
function verifyFull(g, profile, m) {
  assert.equal(g.termination, "queue-exhausted");
  assert.equal(g.coverage.pending_states, 0);
  const writer = verifyOriginalWriter(g, profile, m),
    outer = verifyStatus(g, profile, m),
    target = g.states.find((s) => s.address === m.callee);
  assert.ok(target);
  if (profile.mode === "prefetch") verifyPrefetch(g, m, writer, true);
  else {
    assert.equal(target.facts.a_low, profile.preserve ? 0x60 : 0x55);
    assert.equal(target.facts.x_value, 0);
    if (profile.expected_discovery) {
      assert.equal(target.status, "decoded");
      assert.equal(
        target.facts.register_ram_aliases.a_low,
        m.selected_ram_offset,
      );
      const byte =
        target.instruction.source_bytes[profile.mode === "operand" ? 1 : 0];
      assert.equal(byte.source, "ram");
      assert.equal(byte.value, 0x60);
      assert.equal(byte.write_index, writer.index);
      assert.equal(
        target.instruction.mnemonic,
        profile.mode === "operand" ? "LDA" : "RTS",
      );
      if (profile.mode === "operand") {
        assert.deepEqual(
          target.instruction.source_bytes.map((b) => b.value),
          [0xa9, 0x60],
        );
        assert.equal(target.facts_after.a_low, 0x60);
      }
    } else {
      assert.equal(target.status, "frontier");
      assert.equal(target.reason, "unmapped-source");
      assert.deepEqual(target.source_bytes, []);
      assert.notEqual(
        target.facts.register_ram_aliases?.a_low,
        m.selected_ram_offset,
      );
    }
  }
  const call = state(g, m.childCall),
    child = g.call_frames.find((f) => f.call_state === call.index);
  assert.ok(child);
  assert.equal(child.kind, "rts");
  assert.equal(child.parent_frame, outer.index);
  assert.equal(child.return_address, m.childReturn);
  const childEdge = returned(g, child, m.childReturn),
    outerEdge = returned(g, outer, m.continuation);
  assert.equal(childEdge !== undefined, profile.expected_discovery);
  assert.equal(outerEdge !== undefined, profile.expected_discovery);
  assert.equal(
    decoded(g, m.continuation).length > 0,
    profile.expected_discovery,
  );
  if (profile.expected_discovery) {
    const childReturn = g.states[childEdge.from_state],
      outerReturn = g.states[outerEdge.from_state];
    assert.equal(childReturn.status, "decoded");
    assert.equal(childReturn.instruction.mnemonic, "RTS");
    assert.equal(outerReturn.address, m.childReturn);
    assert.equal(outerReturn.instruction.mnemonic, "RTL");
    assert.deepEqual(childEdge.stack_reads, child.stack_indices.toReversed());
    assert.deepEqual(outerEdge.stack_reads, outer.stack_indices.toReversed());
  }
}
function verifyCut(g, profile, m, budget) {
  assert.equal(g.termination, "work-limit");
  assert.equal(g.coverage.examined_states, budget);
  assert.ok(g.coverage.pending_states > 0);
  verifyStatus(g, profile, m);
  assert.equal(decoded(g, m.continuation).length, 0);
  assert.equal(decoded(g, m.childReturn).length, 0);
  const address = profile.mode === "prefetch" ? m.prefetchAddress : m.callee;
  assert.equal(decoded(g, address).length, 0);
  assert.ok(
    g.states.some((s) => s.status === "pending" && s.address === address),
  );
  if (profile.mode === "prefetch") {
    verifyPrefetch(g, m, verifyOriginalWriter(g, profile, m), false);
    assert.equal(g.coverage.prefetch_states, 1);
    assert.equal(g.coverage.dma_states, 0);
    const pending = g.states.find(
      (s) => s.status === "pending" && s.address === address,
    );
    assert.notEqual(pending.facts.dma_cursor, null);
    assert.equal(pending.facts.prefetch_index, 0);
  }
}
export async function verifyPackageSnesQualifiedFetch(invoke, workspace) {
  let workflows = 0,
    cutoff_workflows = 0;
  for (const [position, profile] of profiles.entries()) {
    const f =
        profile.mode === "prefetch" ? prefetchFixture() : fixture(profile),
      digest = createHash("sha256").update(f.rom).digest("hex");
    assert.equal(digest, digests[position]);
    for (const cutoff of [false, true]) {
      const path = join(
          workspace,
          "literal-qualified-fetch-" +
            profile.name +
            (cutoff ? "-cut-0" : "") +
            ".smc",
        ),
        budget = cutoff ? cutBudgets[position] : f.max_work_items;
      await writeFile(path, f.rom);
      const input = { path, roots: f.roots, max_work_items: budget },
        evidence = await invoke("discover-snes-code", input);
      workflows++;
      assert.equal(evidence.parameters.path, path);
      assert.deepEqual(evidence.parameters.roots, input.roots);
      assert.equal(evidence.parameters.max_work_items, budget);
      assert.equal(evidence.subject.digest.sha256, digest);
      assert.equal(
        evidence.normalized_result.cartridge.artifact.sha256,
        digest,
      );
      assert.deepEqual(await readFile(path), f.rom);
      const g = evidence.normalized_result.discovery;
      assert.equal(g.status, "derived");
      if (cutoff) {
        cutoff_workflows++;
        verifyCut(g, profile, f.meta, budget);
      } else verifyFull(g, profile, f.meta);
    }
  }
  return { ok: true, programs: profiles.length, workflows, cutoff_workflows };
}
