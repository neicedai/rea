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
const unknownE = [0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xfb];
const restoreSp = [0x18, 0xfb, 0xc2, 0x20, 0xa9, 0xf0, 0x1f, 0x1b, 0xe2, 0x20];
const cases = [
  {
    name: "native-rmw",
    body: [0xc2, 0x20, 0xee, 0xff, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "direct-rmw",
    direct: 0x1f00,
    body: [0xc2, 0x20, 0xe6, 255, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "indexed-rmw",
    body: [0xa2, 255, 0xc2, 0x20, 0xfe, 0, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "mirrored-bank",
    bank: 0x80,
    body: [0xc2, 0x20, 0xee, 0xff, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "store-then-clobber",
    body: [0xc2, 0x20, 0xa9, 0x6b, 0, 0x8d, 255, 0x1f, 0xe2, 0x20],
    operation: "STA",
    fresh: false,
    position: 1,
  },
  {
    name: "zero-then-clobber",
    body: [0xc2, 0x20, 0x9c, 255, 0x1f, 0xe2, 0x20],
    operation: "STZ",
    fresh: false,
    position: 1,
  },
  { name: "byte-control", body: [0xee, 255, 0x1f], fresh: true, intact: true },
  {
    name: "decrement",
    seed: 0x6c,
    body: [0xc2, 0x20, 0xce, 255, 0x1f, 0xe2, 0x20],
    operation: "DEC",
    fresh: true,
  },
  {
    name: "rotate-carry",
    seed: 0x35,
    carry: true,
    body: [0xc2, 0x20, 0x2e, 255, 0x1f, 0xe2, 0x20],
    operation: "ROL",
    fresh: true,
  },
  {
    name: "partial-rotate",
    seed: 0xd6,
    body: [0xc2, 0x20, 0x6e, 255, 0x1f, 0xe2, 0x20],
    operation: "ROR",
    fresh: true,
    partial: true,
  },
  {
    name: "bit-reset",
    seed: 0x6f,
    body: [0xc2, 0x20, 0xa9, 4, 0, 0x1c, 255, 0x1f, 0xe2, 0x20],
    operation: "TRB",
    fresh: true,
  },
  {
    name: "possible-high",
    body: [0xaf, 0x40, 0x21, 0, 0x48, 0x28, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: true,
    optional: true,
  },
  {
    name: "conditional-high-ram-tail",
    direct: 0x1f00,
    body: [...unknownE, 0xe6, 255, ...restoreSp],
    fresh: true,
    optional: true,
    unknownE: true,
  },
  {
    name: "conditional-handler-high-ram-tail",
    direct: 0x1f00,
    interrupt: "nmi",
    body: [...unknownE, 0xe6, 255, ...restoreSp],
    fresh: true,
    optional: true,
    unknownE: true,
  },
  {
    name: "conditional-high-partial-tail",
    direct: 0x1f00,
    seed: 0xd6,
    body: [...unknownE, 0x66, 255, ...restoreSp],
    operation: "ROR",
    partial: true,
    fresh: true,
    optional: true,
    unknownE: true,
  },
  {
    name: "nmi-fresh-call",
    interrupt: "nmi",
    body: [0xc2, 0x20, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "irq-fresh-call",
    interrupt: "irq",
    body: [0xc2, 0x20, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "nmi-constructed-rti",
    interrupt: "nmi",
    constructed: true,
    body: [0xc2, 0x20, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "irq-constructed-rti",
    interrupt: "irq",
    constructed: true,
    body: [0xc2, 0x20, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: true,
  },
  {
    name: "emulation-intact-rti",
    e: true,
    interrupt: "nmi",
    body: [0xee, 255, 0x1f],
    fresh: true,
    intact: true,
  },
  {
    name: "dma-late-source",
    copy: "dma",
    body: [0xc2, 0x20, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: false,
  },
  {
    name: "hdma-late-source",
    copy: "hdma",
    body: [0xc2, 0x20, 0xee, 255, 0x1f, 0xe2, 0x20],
    fresh: false,
  },
];

// The public delta contract is sufficient to reconstruct retained writes without decoding instructions.
const replay = (graph) => {
  const versions = [];
  for (const version of graph.ram_versions) {
    const state = graph.states[version.origin_state],
      root = new Map(
        version.parent_index === null ? [] : versions[version.parent_index],
      );
    let invalidation = 0;
    for (let position = 0; position <= state.ram_writes.length; position++) {
      while (
        state.ram_invalidations[invalidation]?.write_position === position
      ) {
        const range = state.ram_invalidations[invalidation++];
        assert.ok(
          "start" in range,
          "This literal oracle only emits physical ranges",
        );
        for (const offset of root.keys())
          if (offset >= range.start && offset < range.end) root.delete(offset);
      }
      if (position < state.ram_writes.length) {
        const index = state.ram_writes[position],
          write = graph.ram_writes[index],
          prior = root.get(write.ram_offset),
          previous = prior === undefined ? undefined : graph.ram_writes[prior];
        const same =
          previous !== undefined &&
          (write.value !== null
            ? previous.value === write.value
            : write.byte_facts !== null &&
              previous.byte_facts !== null &&
              write.byte_facts.known_mask === previous.byte_facts.known_mask &&
              write.byte_facts.value === previous.byte_facts.value);
        if (!same) root.set(write.ram_offset, index);
      }
    }
    assert.equal(
      invalidation,
      state.ram_invalidations.length,
      "Every invalidation belongs between retained writes",
    );
    versions.push(root);
  }
  return versions;
};

/** Literal word bus order and fresh-write return witnesses, independent of a production interpreter. */
export async function verifyPackageSnesWriteOrder(invoke, workspace) {
  let workflows = 0;
  for (const item of cases) {
    const original = snesCartridgeFixture("headered");
    const put = (address, code) => original.set(code, 512 + (address & 0x7fff));
    const prefix = [
      ...store(0x7e1fff, item.seed ?? 0x6a),
      ...store(0x7e0400, 0x6b),
    ];
    const repair = item.partial
      ? [0xaf, 255, 0x1f, 0x7e, 0x29, 0x7f, 0x8f, 255, 0x1f, 0x7e]
      : [];
    const copy = !item.copy
      ? []
      : [
          ...[
            [0x2181, 0],
            [0x2182, 4],
            [0x2183, 0],
            [0x4300, item.copy === "hdma" ? 0x40 : 0],
            [0x4301, 0x80],
            [0x4302, item.copy === "hdma" ? 0 : 255],
            [0x4303, item.copy === "hdma" ? 0x82 : 0x1f],
            [0x4304, item.copy === "hdma" ? 0x80 : 0x7e],
            ...(item.copy === "hdma"
              ? [[0x4307, 0x7e]]
              : [
                  [0x4305, 1],
                  [0x4306, 0],
                ]),
          ].flatMap(([a, v]) => store(a, v)),
          ...store(item.copy === "hdma" ? 0x420c : 0x420b, 1),
        ];
    put(0x8200, [0x81, 255, 0x1f, 0]);
    const target = item.copy ? 0x7e0400 : 0x7e1fff;
    const body = [...item.body, ...repair, ...copy],
      invokeRam = [0x22, target & 255, (target >>> 8) & 255, target >>> 16];
    let call, checkpoint;
    if (item.interrupt) {
      put(0x8000, [...prefix, 0x20, 0, 0xa0, 0xdb]);
      put(0x9000, [0x5c, 0, 0x91, 0x80]);
      if (item.constructed) {
        put(0x9100, [...body, 0xa9, 0x80, 0x48, 0xf4, 0, 0xa0, 0x08, 0x40]);
        put(0xa000, [...invokeRam, 0x60]);
        call = 0x80a000;
      } else {
        put(0x9100, [...body, ...invokeRam, 0x40]);
        put(0xa000, [0xea, 0x60]);
        call = 0x809100 + body.length;
      }
      for (const vector of [0xffea, 0xffee, 0xfffa, 0xfffe])
        put(vector, [0, 0x90]);
    } else {
      call = checkpoint = 0x808000 + prefix.length + body.length;
      put(0x8000, [...prefix, ...body, ...invokeRam, 0xdb]);
    }
    const path = join(workspace, `literal-write-order-${item.name}.smc`);
    await writeFile(path, original);
    const roots = [
      {
        address: 0x808000,
        initial_cpu: {
          e: item.e ?? false,
          m: true,
          x: true,
          c: item.carry ?? false,
        },
        initial_stack_pointer: item.e ? 0x1f0 : 0x1ff0,
        initial_direct_page: item.direct ?? 0,
        initial_data_bank: item.bank ?? 0,
        initial_interrupt_disable: false,
        initial_decimal_mode: false,
        hdma_events:
          item.copy === "hdma"
            ? ["frame-start", "scanline"].map((kind) => ({
                before_address: checkpoint,
                kind,
              }))
            : [],
        interrupt_events: item.interrupt
          ? [{ before_address: 0x80a000, kind: item.interrupt }]
          : [],
      },
    ];
    const evidence = await invoke("discover-snes-code", {
      path,
      roots,
      max_work_items: 256,
    });
    workflows++;
    const graph = evidence.normalized_result.discovery;
    assert.equal(graph.status, "derived");
    assert.equal(graph.termination, "queue-exhausted");
    const ram = graph.states.find(
      (s) => s.status === "decoded" && s.address === target,
    );
    assert.equal(
      Boolean(ram),
      item.fresh,
      `${item.name}: definite late RAM write was discarded`,
    );
    if (ram) {
      assert.equal(ram.instruction.mnemonic, "RTL");
      const byte = ram.instruction.source_bytes[0],
        write = graph.ram_writes[byte.write_index];
      assert.equal(write.value, 0x6b);
      if (!item.partial && !item.copy)
        assert.equal(
          graph.states[write.state_index].instruction.mnemonic,
          item.operation ?? "INC",
        );
      assert.ok(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.target_address === call + 4 &&
            e.frame_index !== null,
        ),
      );
    }
    const bodyStart = item.interrupt ? 0x809100 : 0x808000 + prefix.length;
    const rmw = graph.states.find(
      (s) =>
        s.status === "decoded" &&
        s.address >= bodyStart &&
        s.address < bodyStart + item.body.length &&
        (!item.optional || s.context.m === false) &&
        s.ram_writes.some((w) => graph.ram_writes[w].ram_offset === 0x1fff) &&
        s.instruction.mnemonic === (item.operation ?? "INC"),
    );
    assert.ok(rmw);
    if (item.intact) assert.deepEqual(rmw.ram_invalidations, []);
    else {
      assert.equal(rmw.ram_invalidations[0].start, 0);
      assert.equal(rmw.ram_invalidations[0].end, 0x20000);
      assert.equal(rmw.ram_invalidations[0].write_position, item.position ?? 0);
      assert.equal(
        rmw.other_writes[0].cpu_address,
        ((item.bank ?? 0) << 16) | 0x2000,
      );
      assert.equal(rmw.other_writes[0].definite, true);
      if (item.unknownE) {
        assert.equal(rmw.context.e, false);
        assert.equal(rmw.context.m, false);
        assert.equal(rmw.data_reads.length, 2);
      }
    }
    if (item.optional) {
      const byte = graph.states.find(
        (s) =>
          s.status === "decoded" &&
          s.address === rmw.address &&
          s.context.m === true,
      );
      assert.ok(byte, item.name);
      assert.deepEqual(byte.ram_invalidations, []);
      assert.deepEqual(byte.other_writes, []);
      assert.equal(byte.data_reads.length, 1);
    }
    assert.equal(graph.ram_writes[rmw.ram_writes[0]].ram_offset, 0x1fff);
    if (item.partial)
      assert.deepEqual(
        {
          known_mask: graph.ram_writes[rmw.ram_writes[0]].byte_facts.known_mask,
          value: graph.ram_writes[rmw.ram_writes[0]].byte_facts.value,
        },
        { known_mask: 0x7f, value: 0x6b },
      );
    const versions = replay(graph);
    if (item.copy) {
      assert.ok(
        graph.states.some((s) =>
          s.data_reads?.some(
            (b) =>
              b.source === "ram" &&
              b.ram_offset === 0x1fff &&
              b.write_index === rmw.ram_writes[0] &&
              b.value === 0x6b,
          ),
        ),
      );
      assert.equal(
        graph.states.some((s) =>
          s.io_writes?.some((w) => w.cpu_address === 0x2180),
        ),
        false,
      );
      const atCall = graph.states.find(
        (s) => s.status === "decoded" && s.address === call,
      );
      assert.ok(atCall);
      assert.equal(
        versions[atCall.facts.ram_version].get(0x1fff),
        rmw.ram_writes[0],
      );
    }
    for (const state of graph.states) {
      if (state.status !== "decoded") continue;
      for (const byte of [
        ...state.instruction.source_bytes,
        ...state.data_reads,
      ]) {
        if (byte.source !== "ram") continue;
        assert.equal(
          versions[state.facts.ram_version]?.get(byte.ram_offset) ?? null,
          byte.write_index,
        );
      }
    }
    if (item.interrupt) {
      const entry = graph.states.find((s) => s.status === "interrupt-entry");
      assert.ok(entry);
      assert.equal(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === entry.interrupt_frame,
        ),
        item.intact === true,
      );
      if (item.constructed)
        assert.ok(
          graph.edges.some(
            (e) =>
              e.kind === "return" &&
              e.admission === "followed" &&
              e.frame_index === null &&
              e.target_address === 0x80a000,
          ),
        );
      assert.equal(
        graph.edges.some(
          (e) =>
            e.kind === "return" &&
            e.admission === "followed" &&
            e.frame_index === 0,
        ),
        item.intact === true,
      );
    }
    assert.deepEqual(await readFile(path), original);
    const digest = createHash("sha256").update(original).digest("hex");
    assert.equal(evidence.subject.digest.sha256, digest);
    assert.deepEqual(evidence.parameters.roots, roots);
    assert.equal(evidence.normalized_result.cartridge.artifact.sha256, digest);
  }
  return { ok: true, workflows, original_unchanged: true };
}
