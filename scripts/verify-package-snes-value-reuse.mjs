import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesCartridgeFixture } from "./verify-package-snes-fixture.mjs";

const loadUnknown = [0xaf, 0x40, 0x21, 0];
const partial = [...loadUnknown, 0x29, 0x80, 0x09, 0x6b];
const word = [0xc2, 0x20, ...loadUnknown, 0x29, 0, 0x80, 0x09, 0x6b, 0x6b];
const store = [0x8f, 0, 6, 0x7e];
const cases = [
  {
    name: "nmi-php-loop",
    setup: [],
    body: [0x08, 0x28],
    loop: true,
    around: true,
    stack: "PHP",
    pull: "PLP",
    pattern: [0xbf, 0x34],
  },
  {
    name: "irq-php-loop",
    kind: "irq",
    setup: [],
    body: [0x08, 0x28],
    loop: true,
    around: true,
    stack: "PHP",
    pull: "PLP",
    pattern: [0xbf, 0x34],
  },
  {
    name: "emulation-php-loop",
    e: true,
    setup: [],
    body: [0x08, 0x28],
    loop: true,
    around: true,
    stack: "PHP",
    pull: "PLP",
    pattern: [0xbf, 0x34],
  },
  {
    name: "word-mode-php-loop",
    setup: [0xc2, 0x30],
    body: [0x08, 0x28],
    loop: true,
    around: true,
    stack: "PHP",
    pull: "PLP",
    pattern: [0xbf, 4],
  },
  {
    name: "reread-pha-loop",
    setup: [],
    perIteration: partial,
    body: [0x48, 0x68],
    loop: true,
    around: true,
    stack: "PHA",
    pull: "PLA",
    pattern: [0x7f, 0x6b],
  },
  {
    name: "word-phx-loop",
    setup: [...word, 0xc2, 0x10, 0xaa, 0xe2, 0x20],
    body: [0xda, 0xfa],
    loop: true,
    around: true,
    stack: "PHX",
    pull: "PLX",
    pattern: [0x7f, 0x6b],
    width: 2,
  },
  {
    name: "word-phy-loop",
    setup: [...word, 0xc2, 0x10, 0xa8, 0xe2, 0x20],
    body: [0x5a, 0x7a],
    loop: true,
    around: true,
    stack: "PHY",
    pull: "PLY",
    pattern: [0x7f, 0x6b],
    width: 2,
  },
  {
    name: "php-status-changes",
    setup: [],
    body: [0x08, 0x28, 0x38, 0x08, 0x28],
    stackChanges: true,
  },
  {
    name: "php-ordinary-alias",
    setup: [],
    body: [0x08, 0xaf, 0xea, 0x1f, 0x7e, 0x8f, 0xea, 0x1f, 0x7e, 0x28],
    phpAlias: true,
    alias: true,
  },
  { name: "nmi-byte-loop", setup: partial, body: store, loop: true },
  {
    name: "reread-partial-loop",
    setup: [],
    body: [...partial, ...store],
    loop: true,
  },
  { name: "word-loop", setup: word, body: store, loop: true, high: true },
  {
    name: "index-x-loop",
    setup: [...word, 0xc2, 0x10, 0xaa, 0xe2, 0x20],
    body: [0x8e, 0, 6],
    loop: true,
    high: true,
  },
  {
    name: "index-y-loop",
    setup: [...word, 0xc2, 0x10, 0xa8, 0xe2, 0x20],
    body: [0x8c, 0, 6],
    loop: true,
    high: true,
  },
  {
    name: "rmw-loop",
    setup: [...partial, ...store, 0xa9, 0],
    body: [0x1c, 0, 6],
    loop: true,
  },
  {
    name: "copy-loop",
    setup: [...partial, 0x8f, 0, 7, 0x7e],
    body: [0xaf, 0, 7, 0x7e, ...store],
    loop: true,
  },
  {
    name: "irq-byte-loop",
    kind: "irq",
    setup: partial,
    body: store,
    loop: true,
  },
  {
    name: "emulation-byte-loop",
    e: true,
    setup: partial,
    body: store,
    loop: true,
  },
  {
    name: "known-byte-loop",
    setup: [0xa9, 0x6b],
    body: store,
    loop: true,
    known: true,
  },
  {
    name: "changed-bits",
    setup: partial,
    body: [...store, 0x49, 1, ...store],
    values: [
      [0x7f, 0x6b],
      [0x7f, 0x6a],
    ],
  },
  {
    name: "changed-mask",
    setup: [...loadUnknown, 0x29, 0x80, 0x09, 0x2b],
    body: [...store, ...loadUnknown, 0x29, 0xc0, 0x09, 0x2b, ...store],
    values: [
      [0x7f, 0x2b],
      [0x3f, 0x2b],
    ],
  },
  {
    name: "unknown-bytes",
    setup: loadUnknown,
    body: [...store, ...store],
    values: [
      [0, 0],
      [0, 0],
    ],
  },
  {
    name: "reuse-then-code",
    setup: partial,
    body: [...store, ...store, 0xaf, 0, 6, 0x7e, 0x29, 0x7f, 0x8f, 0, 4, 0x7e],
    code: true,
  },
  {
    name: "partial-stack",
    setup: partial,
    body: [0x48, 0x68, 0x48, 0x68],
    pulls: 2,
  },
  {
    name: "ordinary-then-stack",
    setup: partial,
    body: [0x8f, 0xea, 0x1f, 0x7e, 0x48, 0x68],
    pulls: 1,
  },
  {
    name: "stack-alias",
    setup: partial,
    body: [0x48, 0x8f, 0xea, 0x1f, 0x7e, 0x68],
    pulls: 1,
    alias: true,
  },
];

/** Literal repeated writes, bit patterns and physical stack slots; no production RAM interpreter. */
export async function verifyPackageSnesValueReuse(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const original = snesCartridgeFixture("headered");
    const put = (address, bytes) =>
      original.set(bytes, 512 + (address & 0x7fff));
    const callRam = item.e ? [0x20, 0, 4] : [0x22, 0, 4, 0x7e];
    put(0x8000, [
      ...(item.code ? [] : [0xa9, item.e ? 0x60 : 0x6b, 0x8f, 0, 4, 0x7e]),
      0x20,
      0,
      0xa0,
      0xdb,
    ]);
    put(0xa000, [0xea, 0x60]);
    const sequence = item.around
      ? [...(item.perIteration ?? []), item.body[0], ...callRam, item.body[1]]
      : [...item.body, ...callRam];
    const rti = 0x9000 + item.setup.length + sequence.length + 4;
    const tail = item.loop
      ? [0x80, -(sequence.length + 2) & 255]
      : [0x5c, rti & 255, rti >>> 8, 0x80, 0x40];
    put(0x9000, [...item.setup, ...sequence, ...tail]);
    for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
      put(vector, [0, 0x90]);
    const path = join(workspace, `literal-value-reuse-${item.name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: { e: item.e ?? false, m: true, x: true, c: false },
        initial_stack_pointer: item.e ? 0x1f0 : 0x1ff0,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events: [],
        interrupt_events: [
          { before_address: 0x80a000, kind: item.kind ?? "nmi" },
        ],
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 96,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(
      graph.termination,
      "queue-exhausted",
      `${item.name}: repeated value proofs must converge`,
    );
    const handler = graph.states.filter(
      (s) =>
        s.status === "decoded" && s.address >= 0x9000 && s.address < 0xa000,
    );
    if (item.loop) {
      assert.ok(graph.coverage.examined_states < 64, item.name);
      const offset = item.high ? 0x601 : 0x600;
      const writers = handler.filter((s) =>
        item.stack
          ? s.instruction.mnemonic === item.stack
          : s.ram_writes.some((i) => graph.ram_writes[i].ram_offset === offset),
      );
      assert.ok(writers.length >= 2, item.name);
      const rows = writers.map((s) =>
        item.stack
          ? s.ram_writes
              .map((i) => graph.ram_writes[i])
              .find((w) => w.byte_facts !== null)
          : graph.ram_writes[
              s.ram_writes.find(
                (i) => graph.ram_writes[i].ram_offset === offset,
              )
            ],
      );
      for (const row of rows) {
        assert.equal(row.value, item.known ? 0x6b : null);
        if (!item.known)
          assert.deepEqual(
            [row.byte_facts.known_mask, row.byte_facts.value],
            item.pattern ?? [0x7f, 0x6b],
          );
      }
      const stable = writers.find(
        (s) => s.facts.ram_version === s.facts_after.ram_version,
      );
      assert.ok(
        stable,
        `${item.name}: physical events must not force a new value version`,
      );
      assert.ok(stable.ram_writes.length > 0);
      if (item.name === "rmw-loop") {
        const first = rows[0].index;
        for (const s of writers.filter(
          (s) => s.instruction.mnemonic === "TRB",
        )) {
          assert.equal(s.data_reads[0].write_index, first);
          assert.notEqual(s.ram_writes[0], first);
        }
      }
    }
    if (item.stack) {
      let reused = false;
      const pulls = handler.filter((s) => s.instruction.mnemonic === item.pull);
      assert.ok(pulls.length >= 2, item.name);
      for (const pop of pulls) {
        const count = item.width ?? 1;
        assert.equal(pop.facts.stack_height, (item.e ? 5 : 6) + count);
        assert.equal(pop.facts_after.stack_height, item.e ? 5 : 6);
        const push =
          graph.states[graph.stack_bytes[pop.facts.stack_index].origin_state];
        assert.equal(push.instruction.mnemonic, item.stack);
        let head = pop.facts.stack_index;
        for (const [i, byte] of pop.data_reads.entries()) {
          const physical = graph.ram_writes[push.ram_writes.at(-1 - i)];
          assert.equal(physical.source.kind, "stack");
          assert.equal(physical.source.stack_index, head);
          assert.equal(physical.state_index, push.index);
          const witness = graph.ram_writes[byte.write_index];
          assert.equal(witness.value, physical.value);
          if (witness.value === null)
            assert.deepEqual(
              [witness.byte_facts.known_mask, witness.byte_facts.value],
              item.pattern,
            );
          reused ||= witness.index !== physical.index;
          head = graph.stack_bytes[head].parent_index;
        }
        if (item.stack === "PHP") {
          assert.equal(pop.instruction.context_after.c, false);
          assert.equal(
            pop.instruction.context_after.m,
            item.name !== "word-mode-php-loop",
          );
          assert.equal(
            pop.instruction.context_after.x,
            item.name !== "word-mode-php-loop",
          );
          assert.equal(pop.facts_after.interrupt_disable, true);
        }
      }
      assert.ok(
        reused,
        `${item.name}: logical stack identity must be independent of the value witness`,
      );
    }
    if (item.stackChanges) {
      const pushes = handler.filter((s) => s.instruction.mnemonic === "PHP");
      assert.deepEqual(
        pushes.map((s) => {
          const w = graph.ram_writes[s.ram_writes[0]];
          return [w.byte_facts.known_mask, w.byte_facts.value];
        }),
        [
          [0xbf, 0x34],
          [0xbf, 0x35],
        ],
      );
      for (const s of pushes)
        assert.notEqual(s.facts.ram_version, s.facts_after.ram_version);
      assert.deepEqual(
        handler
          .filter((s) => s.instruction.mnemonic === "PLP")
          .map((s) => s.instruction.context_after.c),
        [false, true],
      );
    }
    if (item.phpAlias) {
      const pop = handler.find((s) => s.instruction.mnemonic === "PLP");
      assert.equal(pop.facts.stack_height, 0);
      assert.equal(pop.facts_after.stack_height, 0);
      assert.equal(pop.instruction.context_after.m, true);
      assert.equal(pop.instruction.context_after.x, true);
      assert.equal(pop.instruction.context_after.c, false);
    }
    if (item.values) {
      const writes = handler.filter((s) => s.instruction.mnemonic === "STA");
      assert.equal(writes.length, 2);
      assert.deepEqual(
        writes.map((s) => {
          const byte = graph.ram_writes[s.ram_writes[0]];
          return [
            byte.byte_facts?.known_mask ?? 0,
            byte.byte_facts?.value ?? 0,
          ];
        }),
        item.values,
      );
      for (const s of writes)
        assert.notEqual(
          s.facts.ram_version,
          s.facts_after.ram_version,
          item.name,
        );
    }
    if (item.code) {
      const stores = handler.filter((s) => s.instruction.mnemonic === "STA");
      assert.equal(stores.length, 3);
      const read = handler.find(
        (s) =>
          s.instruction.mnemonic === "LDA" &&
          s.data_reads.some(
            (b) => b.source === "ram" && b.ram_offset === 0x600,
          ),
      );
      assert.equal(read.data_reads[0].write_index, stores[0].ram_writes[0]);
      assert.equal(
        stores[1].facts.ram_version,
        stores[1].facts_after.ram_version,
      );
      assert.equal(graph.ram_writes[stores[2].ram_writes[0]].value, 0x6b);
    }
    if (item.pulls) {
      const pulls = handler.filter((s) => s.instruction.mnemonic === "PLA");
      assert.equal(pulls.length, item.pulls);
      for (const pull of pulls) {
        assert.deepEqual(
          [
            pull.facts_after.register_byte_facts.a_low.known_mask,
            pull.facts_after.register_byte_facts.a_low.value,
          ],
          [0x7f, 0x6b],
        );
        assert.equal(pull.facts.stack_height, item.alias ? 0 : 7);
        assert.equal(pull.facts_after.stack_height, item.alias ? 0 : 6);
        if (!item.alias) {
          const push =
            graph.states[
              graph.stack_bytes[pull.facts.stack_index].origin_state
            ];
          assert.equal(push.instruction.mnemonic, "PHA");
          const write = graph.ram_writes[push.ram_writes[0]];
          assert.equal(write.source.kind, "stack");
          assert.equal(write.source.stack_index, pull.facts.stack_index);
        }
      }
    }
    assert.ok(
      graph.states.some(
        (s) =>
          s.status === "decoded" && s.address === (item.e ? 0x400 : 0x7e0400),
      ),
      item.name,
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index !== null &&
          e.target_address >= 0x9000 &&
          e.target_address < 0xa000,
      ),
      item.name,
    );
    const entry = graph.states.find((s) => s.status === "interrupt-entry");
    assert.ok(entry);
    const originalReturns = !item.loop && !item.alias;
    assert.equal(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === entry.interrupt_frame,
      ),
      originalReturns,
      item.name,
    );
    assert.equal(
      graph.edges.some(
        (e) =>
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index === 0,
      ),
      originalReturns,
      item.name,
    );
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.parameters.max_work_items, 96);
    assert.deepEqual(await readFile(path), original);
  }
  return { ok: true, workflows, original_unchanged: true };
}
