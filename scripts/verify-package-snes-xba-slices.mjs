import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { snesXbaCopyProgram } from "./verify-package-snes-xba-copy.mjs";

const highSetup = [0xe2, 0x20, 0xad, 0x40, 0x21, 0xc2, 0x20];
const byteSetup = [0xe2, 0x30, 0xad, 0x40, 0x21];
const byteSave = [0xaa, 0xda, 0xae, 0x40, 0x21, 0xfa, 0x8a];
const profiles = [
  ...[null, "nmi", "irq"].map((kind) => ({
    name: `high-round-${kind ?? "plain"}`,
    kind,
    setup: highSetup,
    source: "high",
  })),
  {
    name: "high-byte-save",
    kind: "nmi",
    setup: byteSetup,
    between: byteSave,
    source: "high",
  },
  {
    name: "high-word-x",
    kind: "nmi",
    setup: highSetup,
    between: [0xaa, 0xda, 0xae, 0x40, 0x21, 0xfa, 0x8a],
    source: "high",
  },
  {
    name: "high-word-y",
    kind: "nmi",
    setup: highSetup,
    between: [0xa8, 0x5a, 0xac, 0x40, 0x21, 0x7a, 0x98],
    source: "high",
  },
  {
    name: "high-word-d",
    kind: "nmi",
    setup: highSetup,
    between: [0x5b, 0x0b, 0xad, 0x40, 0x21, 0x2b, 0x7b],
    source: "high",
  },
  ...["nmi", "irq"].map((kind) => ({
    name: `keep-high-${kind}`,
    kind,
    between: [0xe2, 0x20, 0xad, 0x40, 0x21],
    second: false,
    target_address: 0x7f0184,
    highSwapped: true,
  })),
  {
    name: "low-only",
    kind: "nmi",
    setup: [0xaa, 0xe2, 0x10, 0xc2, 0x10, 0x8a],
    second: false,
    target_address: 0x7f0184,
    source: "low",
    highSwapped: true,
  },
  {
    name: "inc-high-source",
    kind: "nmi",
    setup: highSetup,
    between: [0x1a],
    source: "high",
    highOffset: 256,
    target_address: 0x7f0184,
  },
  {
    name: "adc-high-source",
    kind: "nmi",
    between: [0x18, 0x69, 0, 1],
    second: false,
    target_address: 0x7f0284,
    highSwapped: true,
    highOffset: 1,
  },
  {
    name: "sbc-high-source",
    kind: "nmi",
    between: [0x38, 0xe9, 0, 1],
    second: false,
    highSwapped: true,
    highOffset: 255,
  },
  {
    name: "byte-wrap-high",
    kind: "nmi",
    between: [0xe2, 0x20, 0x09, 0xff, 0x1a],
    second: false,
    target_address: 0x7f0184,
    highSwapped: true,
  },
  {
    name: "constant-no-witness",
    kind: "nmi",
    setup: [0xa9, 1, 0],
    source: "constant",
  },
  {
    name: "cross-word-pull",
    kind: "nmi",
    setup: byteSetup,
    between: [0x48, 0xc2, 0x20, 0x68],
    source: "high",
    highOffset: 65535,
    after_save_sp: 0,
    damaged: true,
  },
  {
    name: "word-replace",
    kind: "nmi",
    setup: highSetup,
    between: [0xad, 0x40, 0x21],
    source: "high",
    blocked: true,
  },
  {
    name: "overwritten-save",
    kind: "nmi",
    setup: byteSetup,
    between: [
      0xaa, 0xda, 0xa9, 0, 0x8f, 1, 0, 0x7e, 0xae, 0x40, 0x21, 0xfa, 0x8a,
    ],
    source: "high",
    blocked: true,
  },
];
const at = (g, a) =>
  g.states.find((s) => s.status === "decoded" && s.address === a);
const copy = (offset, state, swap = false, width = 16) => ({
  width,
  offset,
  origin_state: state,
  ...(swap ? { byte_swapped: true } : {}),
});

// Literal byte-source expressions and CPU programs. The shared fixture owns
// only ROM setup; no production register/stack/ALU helper supplies this oracle.
function verify(g, p, c) {
  assert.equal(
    g.termination,
    p.damaged ? "work-limit" : "queue-exhausted",
    p.name,
  );
  if (p.damaged) {
    assert.equal(g.coverage.examined_states, 512);
    assert.ok(g.coverage.pending_states > 0);
  }
  const first = at(g, c.first),
    second = at(g, c.second);
  assert.ok(first && second, p.name);
  assert.equal(first.instruction.mnemonic, "XBA");
  if (p.source === "high") {
    assert.equal(first.facts_after.stack_pointer_copies.a.width, 8);
    assert.deepEqual(
      first.facts_after.stack_pointer_copies.a,
      copy(0, first.index, true, 8),
    );
    assert.equal(first.facts_after.stack_pointer_copies.a_high, undefined);
  } else if (p.source === "low") {
    assert.equal(first.facts_after.stack_pointer_copies.a, null);
    assert.deepEqual(
      first.facts_after.stack_pointer_copies.a_high,
      copy(0, first.index, true),
    );
  } else if (p.source === "constant")
    assert.equal(first.facts_after.stack_pointer_copies?.a ?? null, null);
  else
    assert.deepEqual(
      first.facts_after.stack_pointer_copies.a,
      copy(0, first.index, true),
    );
  for (const s of [first, second]) {
    assert.equal(s.facts_after.sp_value, s.facts.sp_value);
    assert.equal(s.facts_after.stack_index, s.facts.stack_index);
    assert.equal(s.facts_after.stack_height, s.facts.stack_height);
    assert.equal(s.facts_after.frame_index, s.facts.frame_index);
    assert.deepEqual(s.ram_writes, []);
  }
  const pulled = at(g, c.pulled),
    stored = at(g, c.pointerStore);
  assert.ok(pulled && stored, p.name);
  if (p.source === "constant" || p.blocked) {
    assert.equal(pulled.facts_after.stack_pointer_copies?.a_high, undefined);
  } else {
    const expected = copy(p.highOffset ?? 0, pulled.index, !!p.highSwapped);
    assert.deepEqual(pulled.facts_after.stack_pointer_copies.a_high, expected);
    assert.equal(pulled.facts_after.stack_pointer_copies.a, null);
    assert.equal(stored.facts.a_high, (c.targetAddress >>> 8) & 255);
    assert.equal(pulled.facts.sp_value, p.after_save_sp ?? 65535);
    assert.equal(pulled.facts_after.sp_value, p.damaged ? 2 : 1);
  }
  const pointer = g.indirect_pointers.find(
    (x) => x.state_index === at(g, c.jump).index,
  );
  assert.ok(pointer);
  assert.equal(pointer.target_address, p.blocked ? null : c.targetAddress);
  if (!p.blocked) {
    const target = at(g, c.targetAddress);
    assert.ok(target, p.name);
    assert.deepEqual(
      target.instruction.source_bytes.map((b) => b.value),
      [0x5c, ...(p.kind ? [0x80, 0x0c, 0x7f] : [0x80, 0x84, 0x80])],
    );
    for (const b of target.instruction.source_bytes) {
      assert.equal(b.source, "ram");
      const w = g.ram_writes[b.write_index];
      assert.equal(w.value, b.value);
      assert.equal(w.ram_offset, b.ram_offset);
      assert.equal(g.states[w.state_index].instruction.mnemonic, "STA");
    }
    assert.deepEqual(
      pointer.source_bytes.map((b) => b.value),
      [0x84, (c.targetAddress >>> 8) & 255],
    );
  }
  const returned = g.edges.filter(
    (e) => e.kind === "return" && (e.frame_index === 0 || e.frame_index === 1),
  );
  const intact = !p.blocked && !p.damaged;
  assert.equal(returned.length, intact ? (p.kind ? 2 : 1) : 0, p.name);
  if (intact) {
    assert.ok(at(g, c.continuation));
    assert.deepEqual(
      returned.map((e) => e.frame_index),
      p.kind ? [1, 0] : [0],
    );
    assert.deepEqual(
      returned.map((e) => e.target_address),
      p.kind ? [0x808480, c.continuation] : [c.continuation],
    );
    assert.ok(
      g.stack_bytes
        .slice(0, p.kind ? 6 : 2)
        .every((b) => b.physical_address === null),
    );
    if (p.kind) {
      const rti = at(g, 0x7f0c80);
      assert.equal(rti.facts_after.frame_index, 0);
      assert.equal(rti.facts_after.interrupt_disable, false);
      assert.equal(rti.facts_after.decimal_mode, false);
      assert.deepEqual(rti.instruction.context_after, {
        e: false,
        m: true,
        x: true,
        c: false,
      });
    }
  }
  if (p.damaged) {
    const destructive = at(g, c.first + 4);
    assert.equal(destructive.instruction.mnemonic, "PLA");
    const lower = g.stack_bytes[destructive.facts.stack_index],
      status = g.stack_bytes[lower.parent_index];
    assert.equal(lower.role, "data");
    assert.equal(status.role, "interrupt-status");
    assert.equal(status.frame_index, 1);
    assert.equal(destructive.facts_after.stack_index, status.parent_index);
    assert.equal(
      destructive.facts_after.stack_height,
      destructive.facts.stack_height - 2,
    );
    assert.notEqual(destructive.facts_after.frame_index, 1);
    const rti = at(g, 0x7f0c80),
      raw = g.edges.find(
        (e) => e.from_state === rti.index && e.kind === "return",
      );
    assert.equal(rti.index, 123); // 90 copy decodes + setup/call/entry/trampoline + the complete authored body
    assert.deepEqual(
      rti.data_reads.map((b) => [b.cpu_address, b.value]),
      [
        [3, 0x80],
        [4, 0x84],
        [5, 0x80],
        [6, (c.continuation - 1) & 255],
      ],
    );
    assert.equal(raw.admission, "followed");
    assert.equal(
      raw.target_address,
      (((c.continuation - 1) & 255) << 16) | 0x8084,
    );
    assert.equal(raw.frame_index, null);
    assert.equal(rti.facts_after.frame_index, null);
    const entry = g.states.find((s) => s.status === "interrupt-entry");
    assert.ok(
      g.edges.some(
        (e) =>
          e.from_state === entry.index &&
          e.kind === "interrupt-continuation" &&
          e.admission === "unresolved",
      ),
    );
  }
}

export async function verifyPackageSnesXbaSlices(invoke, workspace) {
  let workflows = 0;
  const cuts = [];
  const run = async (p, c, budget = 512, suffix = "") => {
    const path = join(workspace, `literal-xba-slices-${p.name}${suffix}.smc`);
    await writeFile(path, c.bytes);
    const input = { path, roots: [c.root], max_work_items: budget },
      e = await invoke("discover-snes-code", input);
    workflows++;
    assert.equal(e.parameters.path, path);
    assert.deepEqual(e.parameters.roots, input.roots);
    assert.equal(e.parameters.max_work_items, budget);
    const digest = createHash("sha256").update(c.bytes).digest("hex");
    assert.equal(e.subject.digest.sha256, digest);
    assert.equal(e.normalized_result.cartridge.artifact.sha256, digest);
    assert.deepEqual(await readFile(path), c.bytes);
    const g = e.normalized_result.discovery;
    assert.equal(g.status, "derived");
    return g;
  };
  for (const p of profiles) {
    const c = snesXbaCopyProgram(p),
      g = await run(p, c);
    verify(g, p, c);
    if (p.name === "high-round-nmi")
      for (const address of [c.first, c.pulled, 0x7f0c80])
        cuts.push({ p, c, address, index: at(g, address).index });
    if (p.name === "cross-word-pull") {
      cuts.push({
        p,
        c,
        address: c.first + 4,
        index: at(g, c.first + 4).index,
      });
      cuts.push({ p, c, address: 0x7f0c80, index: at(g, 0x7f0c80).index });
    }
  }
  let cutoff_workflows = 0;
  for (const { p, c, address, index } of cuts)
    for (const after of [false, true]) {
      const budget = index + Number(after),
        g = await run(p, c, budget, `-cut-${cutoff_workflows}`);
      cutoff_workflows++;
      assert.equal(g.termination, "work-limit");
      assert.equal(g.coverage.examined_states, budget);
      assert.equal(at(g, address) !== undefined, after);
      assert.equal(
        g.edges.some((e) => e.kind === "return" && e.frame_index === 0),
        false,
      );
      if (!after)
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === address),
        );
      if (p.damaged && address === 0x7f0c80 && after) {
        const target = (((c.continuation - 1) & 255) << 16) | 0x8084;
        assert.ok(
          g.states.some((s) => s.status === "pending" && s.address === target),
        );
        assert.equal(at(g, target), undefined);
      }
    }
  return {
    ok: true,
    programs: profiles.length,
    workflows,
    cutoff_workflows,
    original_unchanged: true,
  };
}
