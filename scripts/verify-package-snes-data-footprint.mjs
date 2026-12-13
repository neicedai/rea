import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

/** Authored operand bounds, cursor effects and RAM caller PCs; no production address helpers. */
export async function verifyPackageSnesDataFootprint(invoke, workspace) {
  const store = (address, value) => [
    0xa9,
    value,
    0x8f,
    address & 255,
    (address >>> 8) & 255,
    address >>> 16,
  ];
  const prefix = [
    ...store(0x7e0600, 0x6b),
    ...store(0x2181, 0),
    ...store(0x2182, 6),
    ...store(0x2183, 0),
  ];
  const call = [0x22, 0, 0xa0, 0];
  const copiedCall = [
    0xe2, 0x20, 0xaf, 0x80, 0x21, 0, 0x8f, 0, 7, 0x7e, 0x22, 0, 7, 0x7e, 0x6b,
  ];
  const unknown = [0xaf, 0x40, 0x21, 0];
  const cases = [
    {
      name: "pointer-bit-envelope-disjoint",
      code: [0xb1, 0x20],
      index: "y",
      pointer: [null, null],
      highBits: 0x40,
      effects: 0,
    },
    {
      name: "pointer-bit-envelope-possible",
      code: [0xb1, 0x20],
      index: "y",
      pointer: [null, null],
      highBits: 0x20,
      effects: 1,
    },
    { name: "absolute-x-wram", code: [0xbd, 0, 0x40], bank: 0x7e, effects: 0 },
    {
      name: "absolute-y-wram-carry",
      code: [0xb9, 0xff, 0xff],
      index: "y",
      bank: 0x7e,
      effects: 0,
    },
    {
      name: "absolute-x-ff-byte",
      code: [0xbd, 0xff, 0xff],
      bank: 0xff,
      effects: 0,
    },
    {
      name: "absolute-x-ff-word",
      code: [0xbd, 0xff, 0xff],
      bank: 0xff,
      wordIndex: true,
      effects: 1,
    },
    {
      name: "long-x-wram-word",
      code: [0xbf, 0xff, 0xff, 0x7e],
      wordIndex: true,
      effects: 0,
    },
    {
      name: "long-x-io-byte-carry",
      code: [0xbf, 0xff, 0xff, 0x7f],
      effects: 0,
    },
    {
      name: "long-x-io-word-carry",
      code: [0xbf, 0xff, 0xff, 0x7f],
      wordIndex: true,
      effects: 1,
    },
    {
      name: "long-x-wrap24",
      code: [0xbf, 0xff, 0xff, 0xff],
      wordIndex: true,
      effects: 1,
    },
    { name: "direct-x-page-zero", code: [0xb5, 0xff], e: true, effects: 0 },
    {
      name: "direct-x-page-port",
      code: [0xb5, 0x40],
      e: true,
      direct: 0x2100,
      effects: 1,
    },
    {
      name: "masked-byte-index",
      code: [0xbd, 0x40, 0x21],
      mask: 0x0f,
      effects: 0,
    },
    {
      name: "masked-word-index",
      code: [0xbd, 0x40, 0x21],
      mask: 0x0f,
      wordIndex: true,
      effects: 0,
    },
    {
      name: "nonzero-index",
      code: [0xbd, 0x80, 0x21],
      branch: 0xd0,
      effects: 0,
    },
    {
      name: "nonnegative-index",
      code: [0xbd, 0, 0x21],
      branch: 0x10,
      effects: 0,
    },
    {
      name: "unknown-bank-disjoint",
      code: [0xbd, 0, 0x40],
      bank: null,
      effects: 0,
    },
    {
      name: "unknown-bank-possible",
      code: [0xbd, 0x80, 0x21],
      bank: null,
      effects: 1,
    },
    {
      name: "word-operand-once",
      code: [0xbd, 0x7f, 0x21],
      bank: null,
      word: true,
      effects: 1,
    },
    {
      name: "optional-high-once",
      code: [0xbd, 0x7f, 0x21],
      bank: null,
      unknownWidth: true,
      effects: 1,
    },
    {
      name: "indirect-known-pointer",
      code: [0xb1, 0x20],
      index: "y",
      pointer: [0, 0x40],
      bank: 0x7e,
      effects: 0,
    },
    {
      name: "indirect-partial-pointer",
      code: [0xb1, 0x20],
      index: "y",
      pointer: [null, 0x40],
      effects: 0,
    },
    {
      name: "indirect-unknown-wram",
      code: [0xb1, 0x20],
      index: "y",
      pointer: [null, null],
      bank: 0x7e,
      wordIndex: true,
      effects: 0,
    },
    {
      name: "indirect-unknown-io-carry",
      code: [0xb1, 0x20],
      index: "y",
      pointer: [null, null],
      bank: 0x7f,
      wordIndex: true,
      effects: 1,
    },
    {
      name: "long-indirect-partial-wram",
      code: [0xb7, 0x20],
      index: "y",
      pointer: [null, null, 0x7e],
      wordIndex: true,
      effects: 0,
    },
    {
      name: "long-indirect-unknown",
      code: [0xb7, 0x20],
      index: "y",
      pointer: [null, null, null],
      wordIndex: true,
      effects: 1,
    },
    {
      name: "pointer-and-operand-disjoint",
      code: [0xa1, 0x20],
      e: true,
      bank: 0x7e,
      effects: 0,
    },
    {
      name: "pointer-only-possible",
      code: [0xa1, 0x20],
      e: true,
      direct: 0x2100,
      bank: 0x7e,
      effects: 1,
    },
    { name: "operand-only-possible", code: [0xa1, 0x20], e: true, effects: 1 },
    {
      name: "both-phases-possible",
      code: [0xa1, 0x20],
      e: true,
      direct: 0x2100,
      effects: 2,
    },
    {
      name: "masked-pointer-index",
      code: [0xa1, 0x20],
      bank: 0x7e,
      wordIndex: true,
      mask: 0x0f,
      effects: 0,
    },
    {
      name: "mode-dependent-high-disjoint",
      code: [0xb5, 0xff],
      e: null,
      direct: 0x2100,
      knownIndex: 0,
      unknownWidth: true,
      dataReads: 1,
      effects: 0,
    },
    {
      name: "unaligned-pointer-disjoint",
      code: [0xa1, 0xff],
      e: true,
      direct: 0x2101,
      bank: 0x7e,
      effects: 0,
    },
    {
      name: "unaligned-pointer-possible",
      code: [0xa1, 0x80],
      e: true,
      direct: 0x20ff,
      bank: 0x7e,
      effects: 1,
    },
    {
      name: "nmi-disjoint-handler",
      code: [0xbd, 0, 0x40],
      bank: 0x7e,
      interrupt: "read",
      effects: 0,
    },
    {
      name: "nmi-changed-index",
      code: [0xbd, 0, 0x21],
      mask: 0x0f,
      interrupt: "change",
      effects: 1,
    },
    {
      name: "nmi-restored-index",
      code: [0xbd, 0, 0x21],
      mask: 0x0f,
      interrupt: "restore",
      effects: 0,
    },
    {
      name: "partial-stack-disjoint",
      code: [0xa3, 0x10],
      stackHigh: 0x40,
      effects: 0,
    },
    {
      name: "partial-stack-possible",
      code: [0xa3, 0x10],
      stackHigh: 0x21,
      effects: 1,
    },
    {
      name: "partial-stack-wrap",
      code: [0xa3, 0xff],
      stackHigh: 0xff,
      effects: 0,
    },
    {
      name: "unknown-direct-page",
      code: [0xb5, 0x40],
      direct: null,
      effects: 1,
    },
    {
      name: "direct-y-disjoint",
      code: [0xb6, 0x40],
      index: "y",
      e: true,
      direct: 0x2000,
      effects: 0,
    },
    {
      name: "direct-y-possible",
      code: [0xb6, 0x40],
      index: "y",
      e: true,
      direct: 0x2100,
      effects: 1,
    },
  ];
  let workflows = 0;
  for (const scenario of cases) {
    const preparation = [];
    if (scenario.pointer !== undefined)
      for (const [offset, byte] of scenario.pointer.entries())
        preparation.push(
          ...(offset === 1 && scenario.highBits !== undefined
            ? [
                ...unknown,
                0x29,
                0x0f,
                0x09,
                scenario.highBits,
                0x8f,
                0x21,
                0,
                0,
              ]
            : byte === null
              ? [...unknown, 0x8f, 0x20 + offset, 0, 0]
              : store(0x20 + offset, byte)),
        );
    if (scenario.stackHigh !== undefined)
      preparation.push(
        0xc2,
        0x20,
        0xaf,
        0,
        9,
        0x7e,
        0x29,
        0xff,
        0,
        0x09,
        0,
        scenario.stackHigh,
        0x1b,
        0xe2,
        0x20,
      );
    else if (scenario.knownIndex !== undefined)
      preparation.push(
        scenario.index === "y" ? 0xa0 : 0xa2,
        scenario.knownIndex,
      );
    else
      preparation.push(
        ...unknown,
        ...(scenario.mask === undefined ? [] : [0x29, scenario.mask]),
        scenario.index === "y" ? 0xa8 : 0xaa,
      );
    if (scenario.word) preparation.push(0xc2, 0x20);
    if (scenario.unknownWidth) preparation.push(...unknown, 0x48, 0x28);
    if (scenario.branch !== undefined)
      preparation.push(scenario.branch, 1, 0xdb);
    const address = 0xa000 + preparation.length;
    const restored =
      scenario.stackHigh === undefined
        ? []
        : [0xc2, 0x20, 0xa9, 0xed, 0x1f, 0x1b, 0xe2, 0x20];
    const bytes = snesCartridgeFixture("headered");
    const put = (at, code) => bytes.set(code, 512 + (at & 0x7fff));
    put(0x8000, [...prefix, ...call, 0xdb]);
    put(0xa000, [...preparation, ...scenario.code, ...restored, ...copiedCall]);
    if (scenario.interrupt !== undefined) {
      put(0xffea, [0, 0x90]);
      put(
        0x9000,
        scenario.interrupt === "read"
          ? [0xbd, 0, 0x40, 0x40]
          : [
              ...(scenario.interrupt === "restore" ? [0xda] : []),
              ...unknown,
              0xaa,
              ...(scenario.interrupt === "restore" ? [0xfa] : []),
              0x40,
            ],
      );
    }
    const roots = [
      {
        address: 0x808000,
        initial_cpu: {
          e: scenario.e === undefined ? false : scenario.e,
          m: true,
          x: !scenario.wordIndex,
          c: false,
        },
        initial_stack_pointer:
          scenario.e === true || scenario.e === null ? 0x1f0 : 0x1ff0,
        initial_direct_page:
          scenario.direct === undefined ? 0 : scenario.direct,
        initial_data_bank: scenario.bank === undefined ? 0 : scenario.bank,
        initial_interrupt_disable: true,
        interrupt_events:
          scenario.interrupt === undefined
            ? []
            : [{ before_address: address, kind: "nmi" }],
        hdma_events: [],
      },
    ];
    const path = join(workspace, `literal-data-footprint-${scenario.name}.smc`);
    await writeFile(path, bytes);
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 128,
    });
    workflows++;
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.path, path);
    assert.equal(evidence.parameters.max_work_items, 128);
    assert.equal(
      evidence.subject.digest.sha256,
      createHash("sha256").update(bytes).digest("hex"),
    );
    assert.equal(
      evidence.normalized_result.cartridge.artifact.sha256,
      evidence.subject.digest.sha256,
    );
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    const state = graph.states.find(
      (state) => state.status === "decoded" && state.address === address,
    );
    assert(state, scenario.name);
    assert.deepEqual(
      [
        state.facts_after.wram_address_low,
        state.facts_after.wram_address_mid,
        state.facts_after.wram_address_high,
      ],
      [scenario.effects ? null : 0, 6, 0],
      scenario.name,
    );
    if (scenario.effects > 1)
      assert.deepEqual(state.facts_after.wram_address_domain, {
        known_mask: 0x1fffe,
        offset: 0x600,
        span: 1,
      });
    assert.equal(
      state.data_reads.length,
      scenario.dataReads ?? 0,
      scenario.name,
    );
    assert.deepEqual(state.ram_invalidations, []);
    if (scenario.stackHigh === undefined) {
      assert.notEqual(state.facts.frame_index, null);
      assert.equal(state.facts_after.frame_index, state.facts.frame_index);
    } else {
      assert.equal(state.facts.sp_value, null);
      assert.equal(state.facts.frame_index, 0);
    }
    const ram = graph.states.find(
      (state) => state.status === "decoded" && state.address === 0x7e0700,
    );
    assert.equal(Boolean(ram), scenario.effects === 0, scenario.name);
    if (ram) {
      assert.equal(ram.instruction.mnemonic, "RTL");
      assert(
        ram.instruction.source_bytes.every(
          (byte) => byte.source === "ram" && byte.write_index !== null,
        ),
      );
      const returned = graph.edges.find(
        (edge) => edge.from_state === ram.index && edge.kind === "return",
      );
      assert.equal(returned.admission, "followed");
      assert.notEqual(returned.frame_index, null);
      const caller = graph.states.find(
        (state) =>
          state.status === "decoded" &&
          state.instruction.mnemonic === "RTL" &&
          state.address !== 0x7e0700,
      );
      const outer = graph.edges.find(
        (edge) => edge.from_state === caller.index && edge.kind === "return",
      );
      assert.equal(outer.admission, "followed");
      assert.equal(outer.target_address, 0x80801c);
      assert.equal(outer.frame_index, 0);
    } else
      assert(
        graph.states.some(
          (state) => state.status === "frontier" && state.address === 0x7e0700,
        ),
      );
    if (scenario.interrupt !== undefined) {
      const rti = graph.states.find(
        (state) =>
          state.status === "decoded" && state.instruction.mnemonic === "RTI",
      );
      const returned = graph.edges.find(
        (edge) => edge.from_state === rti.index && edge.kind === "return",
      );
      assert.equal(returned.admission, "followed");
      assert.notEqual(returned.frame_index, null);
      assert.equal(returned.target_address, address);
    }
    for (const item of graph.states) {
      const fetch =
        item.status === "decoded" ? item.instruction.source_bytes : [];
      for (const byte of [
        ...fetch,
        ...(item.data_reads ?? []),
        ...(item.data_pointer?.source_bytes ?? []),
      ]) {
        if (byte.source === "rom")
          assert.equal(bytes[byte.file_offset], byte.value);
        if (
          (byte.source === "ram" || byte.source === "wram-port") &&
          byte.write_index !== null
        ) {
          assert.equal(graph.ram_writes[byte.write_index].value, byte.value);
          assert.equal(
            graph.ram_writes[byte.write_index].ram_offset,
            byte.ram_offset,
          );
        }
      }
    }
    assert.equal(graph.termination, "queue-exhausted");
    assert.deepEqual(await readFile(path), bytes);
  }
  return { ok: true, workflows, original_unchanged: true };
}
