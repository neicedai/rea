import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const store = (address, value) => [
  0xa9,
  value,
  0x8f,
  address & 255,
  (address >>> 8) & 255,
  address >>> 16,
];
const resume = (target) => [
  0xc2,
  0x20,
  0xa9,
  0xf0,
  0x1f,
  0x1b,
  0xe2,
  0x20,
  0x22,
  target & 255,
  (target >>> 8) & 255,
  target >>> 16,
  0xdb,
];
const literal = (address, bytes) =>
  bytes.flatMap((value, offset) => store(address + offset, value));
const cases = [
  { name: "nmi", kind: "nmi" },
  { name: "nmi-second-enable", kind: "nmi", sp: 0x420c },
  { name: "nmi-third-enable", kind: "nmi", sp: 0x420d, entryDecimal: true },
  {
    name: "nmi-status-enable",
    kind: "nmi",
    sp: 0x420e,
    mask: 0x22,
    portUnknown: true,
  },
  { name: "irq", kind: "irq" },
  { name: "irq-conditional", kind: "irq", i: null },
  {
    name: "nmi-wmdata-dummy",
    kind: "nmi",
    portDummy: true,
    sp: 0x420c,
    mask: 0x21,
    target: 0x7e0401,
  },
  { name: "brk", action: [0, 0x55], kind: "brk" },
  { name: "cop", action: [2, 0x66], kind: "cop" },
  { name: "pha", prepare: [0xa9, 0x80], action: [0x48] },
  { name: "php", action: [0x08], mask: 0x22 },
  { name: "php-partial", action: [0x08], unknown: true, partialStatus: true },
  { name: "phk", action: [0x4b] },
  { name: "phb", action: [0x8b] },
  { name: "phd", action: [0x0b] },
  { name: "pea", action: [0xf4, 0, 0x80] },
  { name: "per", action: [0x62, 0, 0], relative: true },
  {
    name: "pei",
    action: [0xd4, 0],
    pei: true,
    cursor: 0x301,
    target: 0x7e0301,
  },
  { name: "jsr", action: [0x20, 0, 0xa0], call: true },
  { name: "jsl-first", action: [0x22, 0, 0xa0, 0x80], call: true },
  { name: "jsl-second", action: [0x22, 0, 0xa0, 0x80], call: true, sp: 0x420c },
  { name: "jsl-third", action: [0x22, 0, 0xa0, 0x80], call: true, sp: 0x420d },
  {
    name: "indexed-jsr",
    prepare: [0xa2, 0, 0],
    action: [0xfc, 0, 0xa1],
    call: true,
  },
  { name: "nmi-unavailable-rti", kind: "nmi", rawRti: true },
  { name: "nmi-constructed-rti", kind: "nmi", constructed: true },
  { name: "nmi-missing-config", kind: "nmi", missing: true },
  {
    name: "unknown-enable",
    prepare: [0xaf, 0, 9, 0x7e],
    action: [0x48],
    unknown: true,
  },
  {
    name: "late-ram-bank",
    action: [0x22, 0, 0xa0, 0x80],
    call: true,
    ram: "late",
    cursor: 0x500,
    payload: [0xdb, 0xff, 0xff, 0],
    mask: 0x7e,
  },
  {
    name: "late-ram-unavailable",
    action: [0x22, 0, 0xa0, 0x80],
    call: true,
    ram: "late",
    cursor: 0x500,
    missing: true,
    blocked: true,
  },
  {
    name: "post-dma-indexed-table",
    prepare: [0xa2, 0, 0],
    action: [0xfc, 0, 6],
    call: true,
    ram: "table",
    cursor: 0x600,
    payload: [0, 8],
    mask: 5,
  },
  {
    name: "unknown-m-push",
    prepare: [
      0xc2, 0x20, 0xa9, 0xff, 3, 0x1b, 0xe2, 0x20, 0x28, 0xc2, 0x10, 0xa2, 0x0b,
      0x42, 0x9a,
    ],
    action: [0x48],
    width: "m",
  },
  {
    name: "unknown-x-push",
    prepare: [
      0xc2, 0x20, 0xa9, 0xf0, 0x1f, 0x1b, 0xe2, 0x20, 0x28, 0xc2, 0x20, 0xa9,
      0x0b, 0x42, 0x1b, 0xe2, 0x20,
    ],
    action: [0xda],
    width: "x",
  },
  {
    name: "pre-dma-indexed-high",
    prepare: [0xa2, 0, 0],
    action: [0xfc, 0, 6],
    call: true,
    ram: "table",
    cursor: 0x502,
    payload: [7],
    mask: 2,
    sp: 0x420c,
    preDmaHigh: true,
  },
  {
    name: "prefetch-opcode-changed",
    prepare: [0xa9, 0x80],
    action: [0x48],
    ram: "prefetch",
    cursor: 0x501,
    payload: [0xdb],
    prefetchBlocked: true,
  },
  {
    name: "prefetch-opcode-unchanged",
    prepare: [0xa9, 0x80],
    action: [0x48],
    ram: "prefetch",
    cursor: 0x501,
    payload: [0xc2],
  },
  {
    name: "callee-prefetch-unavailable",
    action: [0x22, 0, 4, 0x7e],
    call: true,
    sp: 0x420d,
    calleeBlocked: true,
  },
  {
    name: "callee-prefetch-changed",
    action: [0x22, 0, 4, 0x7e],
    call: true,
    sp: 0x420d,
    calleeBlocked: true,
    seedCallee: true,
    payload: [0xdb],
  },
  {
    name: "pre-dma-indexed-unavailable",
    prepare: [0xa2, 0, 0],
    action: [0xfc, 0],
    ram: "partial",
    cursor: 0x502,
    payload: [6],
    mask: 2,
    sp: 0x420c,
    blocked: true,
    delayedFailure: true,
  },
];

/** Literal 65816 programs; assertions do not import decoder, stack, DMA or graph producers. */
export async function verifyPackageSnesStackDma(invoke, workspace) {
  let workflows = 0;
  let base;
  for (const item of cases) {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    const cursor = item.cursor ?? 0x400;
    const payload = item.payload ?? [0x6b];
    const setup = [
      [0x420c, 0],
      [0x2181, cursor & 255],
      [0x2182, cursor >>> 8],
      [0x2183, 0],
    ];
    for (let channel = 0; channel < 8; channel++)
      for (const [offset, value] of [
        [0, 0],
        [1, 0x80],
        [2, 0],
        [3, 0x92],
        [4, 0x80],
        [5, payload.length],
        [6, 0],
      ])
        if (!(item.missing && channel === (item.ram ? 1 : 7) && offset === 5))
          setup.push([0x4300 + channel * 16 + offset, value]);
    const prepare = item.prepare ?? [];
    const action = [...(item.action ?? [0xea])];
    const target = item.target ?? 0x7e0400;
    let prefix = setup.flatMap(([address, value]) => store(address, value));
    if (item.name === "irq-conditional")
      prefix.push(...literal(0x7e0400, [0x6b]));
    if (item.seedCallee) prefix.push(...literal(0x7e0400, [0x6b]));
    if (item.pei) prefix.push(...literal(0x7e0300, [0, 0x80]));
    if (item.ram) {
      prefix.push(
        ...literal(
          0x7e0500,
          item.delayedFailure ? action : [...action, ...resume(target)],
        ),
      );
      prefix.push(...literal(0x7e0400, [0x6b]));
      if (item.ram === "table") {
        prefix.push(...literal(0x7e0600, [0, 7]));
        prefix.push(...literal(0x7e0700, [0xdb]));
        prefix.push(...literal(0x7e0800, resume(target)));
      }
    }
    prefix.push(...prepare);
    const at = item.portDummy
      ? 0x2180
      : item.ram
        ? 0x7e0500
        : 0x808000 + prefix.length;
    if (item.relative) {
      const displacement = (0x8000 - at - 3) & 65535;
      action.splice(1, 2, displacement & 255, displacement >>> 8);
    }
    put(
      0x808000,
      item.portDummy
        ? [...prefix, 0x5c, 0x80, 0x21, 0]
        : item.ram
          ? [...prefix, 0x5c, 0, 5, 0x7e]
          : [...prefix, ...action, ...resume(target)],
    );
    put(0xa000, resume(target));
    put(0xa100, [0, 0xa0]);
    put(0x809200, payload);
    let handler = resume(target);
    if (item.rawRti) handler = [0x40];
    if (item.constructed)
      handler = [
        0xc2,
        0x20,
        0xa9,
        0xec,
        0x1f,
        0x1b,
        0xe2,
        0x20,
        ...literal(0x7e1fed, [0x30, at & 255, (at >>> 8) & 255, 0x80]),
        0x40,
      ];
    put(0x9000, handler);
    for (const vector of [0xffea, 0xffee, 0xffe6, 0xffe4])
      put(vector, [0, 0x90]);
    const hardware = item.kind === "nmi" || item.kind === "irq";
    const root = {
      address: 0x808000,
      initial_cpu: { e: false, m: true, x: false, c: false },
      initial_stack_pointer: item.sp ?? 0x420b,
      initial_direct_page: item.pei ? 0x300 : 0x8000,
      initial_data_bank: 0x80,
      initial_interrupt_disable: item.i === undefined ? false : item.i,
      initial_decimal_mode: item.partialStatus ? null : !!item.entryDecimal,
      initial_condition_flags: {
        negative: false,
        zero: false,
        overflow: false,
      },
      hdma_events: [],
      interrupt_events: hardware
        ? [{ before_address: at, kind: item.kind }]
        : [],
    };
    const path = join(workspace, `literal-stack-dma-${item.name}.smc`);
    await writeFile(path, original);
    const input = { path, roots: [root], max_work_items: 320 };
    const evidence = await invoke("discover-snes-code", input);
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived", item.name);
    assert.equal(graph.termination, "queue-exhausted", item.name);
    assert.deepEqual(evidence.parameters.roots, [root]);
    assert.equal(evidence.parameters.max_work_items, 320);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), original);
    const starts = graph.states.filter(
      (s) => s.status === "stack-step" && s.stack_action.startsWith("start-"),
    );
    assert.equal(starts.length, item.width ? 2 : 1, item.name);
    for (const start of starts) {
      assert.equal(start.address, at);
      assert.equal(start.data_reads.length, 0);
      assert.equal(start.facts_after.interrupt_event_index, hardware ? 1 : 0);
      assert.equal(
        start.facts_after.sp_value,
        0x420b === (item.sp ?? 0x420b) ? 0x420b : item.sp,
      );
    }
    const complete = graph.states.filter(
      (s) => s.status === "stack-step" && s.stack_action === "control",
    );
    assert.equal(
      complete.length,
      item.blocked && !item.delayedFailure ? 0 : starts.length,
      item.name,
    );
    assert.ok(
      complete.every(
        (s) =>
          s.facts_after.stack_bus_cursor === null &&
          s.facts_after.frame_index === null,
      ),
    );
    const triggers = graph.dma_triggers;
    assert.equal(triggers.length, item.width ? 2 : 1, item.name);
    assert.ok(
      triggers.every(
        (t) =>
          t.write.source.kind === "unowned-stack" &&
          t.write.cpu_address === 0x420b,
      ),
    );
    if (item.width === "m") {
      assert.deepEqual(
        triggers.map((t) => t.write.value).sort((a, b) => a - b),
        [3, 255],
      );
      assert.equal(graph.coverage.dma_states, 10);
      assert.ok(
        graph.states.some(
          (s) =>
            s.status === "mode-condition" &&
            s.cause === "stack-width" &&
            s.flag === "m",
        ),
      );
    } else if (item.missing || item.unknown || item.width === "x") {
      assert.equal(graph.coverage.dma_states, item.width ? 2 : 1);
      assert.ok(graph.states.some((s) => s.status === "dma-unresolved"));
      assert.equal(
        graph.states.some(
          (s) => s.status === "decoded" && s.address === target,
        ),
        false,
      );
      if (item.unknown || item.width)
        assert.ok(triggers.every((t) => t.write.value === null));
      if (item.width)
        assert.ok(
          graph.states.some(
            (s) =>
              s.status === "mode-condition" &&
              s.cause === "stack-width" &&
              s.flag === "x",
          ),
        );
    } else {
      const mask =
        item.mask ??
        (item.sp === 0x420d
          ? (at + (hardware ? 0 : 3)) & 255
          : item.sp === 0x420c || action[0] === 0x20 || action[0] === 0xfc
            ? ((at + 2) >>> 8) & 255
            : 0x80);
      assert.equal(triggers[0].write.value, mask, item.name);
      assert.equal(
        graph.coverage.dma_states,
        mask.toString(2).replaceAll("0", "").length * payload.length,
        item.name,
      );
      assert.equal(
        graph.ram_writes.some(
          (w) =>
            w.ram_offset === cursor + (item.portDummy ? 1 : 0) &&
            w.value === payload[0] &&
            graph.states[w.state_index].status === "dma-transfer",
        ),
        !item.portUnknown,
        item.name,
      );
    }
    if (item.blocked) {
      const blocked = graph.states.find(
        (s) => s.status === "stack-step" && s.stack_result?.kind === "blocked",
      );
      assert.ok(blocked);
      assert.equal(
        blocked.stack_result.address,
        at + (item.delayedFailure ? 2 : 3),
      );
      assert.deepEqual(blocked.source_bytes, []);
      assert.equal(blocked.facts_after.stack_bus_cursor, null);
      const boundary = graph.frontiers.find((f) => f.reason === "stack-source");
      assert.equal(boundary.state_index, blocked.index);
      assert.deepEqual(
        boundary.source_bytes.map((b) => b.value),
        item.delayedFailure ? [0xfc, 0] : [0x22, 0, 0xa0],
      );
      if (item.delayedFailure) {
        const failedRead = graph.states.find(
          (s) => s.status === "stack-step" && s.stack_action === "fetch-late",
        );
        const transfer = graph.states.find((s) => s.status === "dma-transfer");
        assert.ok(
          failedRead.index < transfer.index && transfer.index < blocked.index,
        );
        assert.equal(failedRead.stack_result, null);
        assert.ok(failedRead.stack_fetch_failure.message.length > 0);
        assert.equal(blocked.stack_instruction, null);
        assert.ok(
          graph.ram_writes.some(
            (w) =>
              w.ram_offset === 0x502 &&
              w.value === 6 &&
              w.state_index === transfer.index,
          ),
        );
      }
      assert.equal(
        graph.edges.some(
          (e) => e.from_state === blocked.index && e.kind === "call",
        ),
        false,
      );
      continue;
    }
    if (item.prefetchBlocked || item.calleeBlocked) {
      const prefetch = graph.states.find(
        (s) => s.status === "stack-step" && s.stack_action === "fetch-next",
      );
      assert.ok(prefetch);
      assert.ok(
        prefetch.index <
          graph.states.find((s) => s.status === "dma-transfer").index,
      );
      assert.equal(
        prefetch.data_reads[0].value,
        item.calleeBlocked ? (item.seedCallee ? 0x6b : null) : 0xc2,
      );
      const address = item.calleeBlocked ? 0x7e0400 : 0x7e0501;
      const consumed = graph.states.find(
        (s) =>
          s.address === address &&
          (s.status === "decoded" || s.status === "frontier"),
      );
      assert.ok(consumed);
      assert.equal(
        graph.prefetches[consumed.facts.prefetch_index].origin_state,
        prefetch.index,
      );
      if (item.calleeBlocked && !item.seedCallee) {
        assert.equal(consumed.status, "frontier");
        assert.equal(consumed.reason, "prefetch-source");
      } else {
        assert.equal(consumed.status, "decoded");
        assert.equal(
          consumed.instruction.mnemonic,
          item.calleeBlocked ? "RTL" : "REP",
        );
        assert.equal(consumed.facts_after.prefetch_index, null);
      }
      if (item.calleeBlocked) {
        assert.equal(complete[0].stack_result.kind, "call");
        assert.ok(
          graph.edges.some(
            (e) =>
              e.from_state === complete[0].index &&
              e.kind === "call" &&
              e.admission === "followed" &&
              e.target_address === address,
          ),
        );
        assert.ok(
          graph.edges.some(
            (e) =>
              e.from_state === complete[0].index &&
              e.kind === "call-continuation" &&
              e.admission === "unresolved",
          ),
        );
      }
      continue;
    }
    if (hardware || item.kind === "brk" || item.kind === "cop") {
      const transfer = graph.states.find(
        (s) => s.status === "dma-transfer" || s.status === "dma-unresolved",
      );
      assert.equal(
        transfer.facts.sp_value,
        item.sp === 0x420e ? 0x420a : 0x4209,
        item.name,
      );
      assert.equal(
        transfer.facts.interrupt_disable,
        item.sp === 0x420d || item.sp === 0x420e,
        item.name,
      );
      if (item.entryDecimal) assert.equal(transfer.facts.decimal_mode, false);
      if (item.sp === 0x420e)
        assert.ok(
          graph.states.find(
            (s) => s.status === "stack-step" && s.stack_action === "vector-low",
          ).index < transfer.index,
        );
      assert.equal(complete[0].stack_result.kind, "interrupt");
      assert.equal(complete[0].stack_result.handler_address, 0x9000);
      assert.equal(complete[0].facts_after.interrupt_disable, true);
      assert.equal(complete[0].facts_after.decimal_mode, false);
      assert.deepEqual(
        graph.states
          .filter(
            (s) =>
              s.status === "stack-step" &&
              (s.stack_action === "control" || s.stack_action === "vector-low"),
          )
          .flatMap((s) => s.data_reads)
          .map((b) => b.cpu_address),
        [
          item.kind === "nmi"
            ? 0xffea
            : item.kind === "irq"
              ? 0xffee
              : item.kind === "brk"
                ? 0xffe6
                : 0xffe4,
          (item.kind === "nmi"
            ? 0xffea
            : item.kind === "irq"
              ? 0xffee
              : item.kind === "brk"
                ? 0xffe6
                : 0xffe4) + 1,
        ],
      );
      assert.equal(
        graph.call_frames.some((f) => f.kind === "rti"),
        false,
      );
      if (hardware)
        assert.ok(
          graph.states.some(
            (s) =>
              s.status === "stack-step" &&
              s.stack_action === "dummy" &&
              s.data_reads.length === 1,
          ),
        );
      if (item.portDummy) {
        const dummy = graph.states.find(
          (s) => s.status === "stack-step" && s.stack_action === "dummy",
        );
        assert.equal(dummy.data_reads[0].source, "wram-port");
        assert.equal(dummy.facts.wram_address_low, 0);
        assert.equal(dummy.facts_after.wram_address_low, 1);
      }
    }
    if (item.pei) {
      const pointer = graph.states.find(
        (s) => s.status === "stack-step" && s.stack_action === "pointer",
      );
      assert.deepEqual(
        pointer.data_pointer.source_bytes.map((b) => b.value),
        [0, 0x80],
      );
      const pushes = graph.states.filter(
        (s) => s.status === "stack-step" && s.stack_action === "push",
      );
      assert.deepEqual(
        pushes.map((s) =>
          s.dma_triggers.length
            ? graph.dma_triggers[s.dma_triggers[0]].write.value
            : s.other_writes[0].value,
        ),
        [0x80, 0],
      );
    }
    if (item.ram === "late") {
      assert.deepEqual(
        complete[0].stack_instruction.source_bytes.map((b) => b.value),
        [0x22, 0, 0xa0, 0],
      );
      assert.equal(complete[0].stack_result.target_address, 0xa000);
      assert.ok(
        graph.ram_writes.some(
          (w) =>
            w.ram_offset === 0x500 &&
            graph.states[w.state_index].status === "dma-transfer" &&
            w.value === 0xdb,
        ),
      );
      assert.ok(
        complete[0].stack_instruction.source_bytes
          .slice(0, 3)
          .every(
            (b) =>
              b.write_index <
              complete[0].stack_instruction.source_bytes[3].write_index,
          ),
      );
    }
    if (item.ram === "table") {
      assert.equal(
        complete[0].stack_result.target_address,
        item.preDmaHigh ? 0x7e0700 : 0x7e0800,
      );
      const pointer =
        graph.indirect_pointers[complete[0].stack_result.pointer_index];
      assert.deepEqual(
        pointer.source_bytes.map((b) => b.value),
        item.preDmaHigh ? [0, 7] : [0, 8],
      );
      if (item.preDmaHigh) {
        const late = graph.states.find(
          (s) => s.status === "stack-step" && s.stack_action === "fetch-late",
        );
        assert.equal(late.source_bytes[0].value, 6);
        assert.ok(
          late.index <
            graph.states.find((s) => s.status === "dma-transfer").index,
        );
        assert.ok(
          graph.ram_writes.some(
            (w) =>
              w.ram_offset === 0x502 &&
              w.value === 7 &&
              graph.states[w.state_index].status === "dma-transfer",
          ),
        );
        continue;
      }
      assert.equal(
        graph.states[
          graph.ram_writes[pointer.source_bytes[1].write_index].state_index
        ].status,
        "dma-transfer",
      );
      assert.ok(
        graph.ram_writes.some(
          (w) =>
            w.ram_offset === 0x600 &&
            w.value === 0 &&
            graph.states[w.state_index].status === "dma-transfer",
        ),
      );
      assert.equal(
        graph.states.some(
          (s) => s.status === "decoded" && s.address === 0x7e0700,
        ),
        false,
      );
    }
    if (item.rawRti) {
      const rti = graph.states.find(
        (s) => s.status === "decoded" && s.instruction.mnemonic === "RTI",
      );
      assert.deepEqual(
        rti.data_reads.map((b) => b.cpu_address),
        [0x4208, 0x4209, 0x420a, 0x420b],
      );
      assert.equal(
        graph.edges.some(
          (e) =>
            e.from_state === rti.index &&
            e.kind === "return" &&
            e.admission === "followed",
        ),
        false,
      );
    } else if (
      !item.missing &&
      !item.unknown &&
      item.width !== "x" &&
      !item.portUnknown
    ) {
      assert.ok(
        graph.states.some(
          (s) =>
            s.status === "decoded" &&
            s.address === target &&
            s.instruction.mnemonic === "RTL",
        ),
        item.name,
      );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index !== null,
        ),
        item.name,
      );
    }
    if (item.constructed)
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.target_address === at &&
            e.admission === "followed" &&
            e.frame_index === null,
        ),
      );
    if (item.name === "nmi") base = { input, graph, original };
  }
  // Each cutoff is derived from a literal full trace, then independently re-executed.
  const special = base.graph.states.filter(
    (s) => s.status === "stack-step" || s.status === "dma-transfer",
  );
  for (const phase of special) {
    const budget = phase.index + 1;
    const evidence = await invoke("discover-snes-code", {
      ...base.input,
      max_work_items: budget,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, budget);
    assert.equal(graph.coverage.pending_states, 1);
    assert.deepEqual(
      graph.states.slice(0, budget),
      base.graph.states.slice(0, budget),
    );
    const pending = graph.states.at(-1);
    assert.equal(pending.status, "pending");
    assert.deepEqual(pending.facts, base.graph.states[budget].facts);
    assert.equal(
      graph.states.some((s) => s.status === "decoded" && s.address === 0x9000),
      false,
    );
    assert.equal(graph.call_frames.length, 0);
  }
  const capacityBytes = Buffer.from(base.original);
  // The last two literal channel-seven setup pairs encode DAS=$0000 (65,536 bytes).
  capacityBytes[512 + 58 * 6 + 1] = 0;
  const capacityPath = join(workspace, "literal-stack-dma-capacity.smc");
  await writeFile(capacityPath, capacityBytes);
  const bounded = (
    await invoke("discover-snes-code", {
      ...base.input,
      path: capacityPath,
      max_work_items: 4096,
    })
  ).normalized_result.discovery;
  workflows++;
  assert.equal(bounded.termination, "work-limit");
  assert.equal(bounded.coverage.examined_states, 4096);
  assert.equal(bounded.coverage.pending_states, 1);
  assert.equal(bounded.coverage.dma_states, 3972);
  const pending = bounded.states.at(-1);
  assert.equal(pending.status, "pending");
  assert.equal(pending.facts.sp_value, 0x4209);
  assert.notEqual(pending.facts.dma_cursor, null);
  assert.equal(
    bounded.stack_bus_cursors[pending.facts.stack_bus_cursor].push_index,
    2,
  );
  assert.equal(
    bounded.states.some(
      (s) => s.status === "stack-step" && s.stack_action === "control",
    ),
    false,
  );
  assert.deepEqual(await readFile(capacityPath), capacityBytes);
  return { ok: true, workflows, original_unchanged: true };
}
