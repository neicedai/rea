import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { verifySnesReferenceInterrupts } from "./snes-reference-interrupts.mjs";
import { verifySnesReferenceControl } from "./snes-reference-control.mjs";
import { readPinnedReferenceArtifact } from "./pinned-reference-artifact.mjs";

// Shared authored files in release v1.4 match the source archive at this commit.
// No binary is redistributed and this verifier never downloads its inputs.
const commit = "5ecdf555da920f0bd7b157542141965a8120186d";
const artifacts = [
  [
    "LICENSE",
    1063,
    "8d22899b4e22435aefc1865666f889402750a1fffdf8957ce87f03f2d6d40fec",
  ],
  [
    "cputest/main.asm",
    7498,
    "29e05d360ee27659cfb951f6fe760b254c6558dda8e74649b9039a968c9070b7",
  ],
  [
    "cputest/tests-basic.map",
    122568,
    "a61853df392cf5b757606277578aa0f8a79ce8315aebee23484ecbd059fa0fcc",
  ],
  [
    "cputest/tests-basic.inc",
    668237,
    "c2f33c9dd64088bf6676f32e56678470f5f0176f9dd3c89e594e9dbf2ea011a8",
  ],
  [
    "cputest/tests-basic.txt",
    190718,
    "cc5fca504344d771f7b7a5e65c51e4485dbcbaba378edb88df381d6c9819e289",
  ],
  [
    "cputest/tests-full.map",
    175908,
    "d660337ef108266c67bed35f4e0e443ba280528bf85367afe88033e0beee806a",
  ],
  [
    "cputest/tests-full.inc",
    992980,
    "bb24faafda4e22fdf6a5788deaa73151c27a65df6ca1b8495cbc7e8c7c38a21e",
  ],
  [
    "cputest/tests-full.txt",
    282634,
    "abbd5b5afdf3a669cf16859bd2e509938e1eff1a1ac4c0deef7217c0ee35f60b",
  ],
  [
    "cputest/cputest-basic.sfc",
    262144,
    "d479bde706b9e16d76c0dfe98e2b2d3f5348f9dcb911e6a36b898f4201fc98bb",
  ],
  [
    "cputest/cputest-full.sfc",
    262144,
    "f61de78d346a68c166d67472a414e5d207368889d37b977d1338f9221ca6400e",
  ],
];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Authenticate the original external ROMs and independent source oracles. */
export function qualifySnesReferenceArtifacts(files) {
  for (const [path, size, digest] of artifacts) {
    const bytes = files.get(path);
    assert.ok(
      bytes instanceof Uint8Array,
      `Missing reference artifact: ${path}`,
    );
    assert.equal(bytes.length, size, `Reference size: ${path}`);
    assert.equal(sha256(bytes), digest, `Reference SHA-256: ${path}`);
  }
}

// Fixed profile sizes bound allocations even if a caller supplies a different file.
async function readArtifacts(directory) {
  const files = new Map();
  for (const [path, size, digest] of artifacts) {
    files.set(
      path,
      await readPinnedReferenceArtifact(join(directory, path), size, digest),
    );
  }
  return files;
}

const decoded = (graph, address) => {
  const state = graph.states.find(
    (state) => state.status === "decoded" && state.address === address,
  );
  assert.ok(state, `Reference instruction $${address.toString(16)}`);
  return state;
};

/** Static source-qualified slices, not a CPU execution or whole-ROM test pass. */
export async function verifySnesReferenceDiscovery({
  directory,
  invoke,
  scope = "discovery",
}) {
  assert.ok(
    scope === "discovery" || scope === "control-transfers",
    "Unknown reference scope",
  );
  const selected = resolve(directory);
  const originals = await readArtifacts(selected);
  const runs = [];
  const interruptSlices = [];
  const controlSlices = [];
  for (const name of ["basic", "full"]) {
    if (scope === "control-transfers" && name === "basic") continue;
    const relative = `cputest/cputest-${name}.sfc`;
    const path = join(selected, relative);
    const run = async (profile, root, limit) => {
      const input = { path, roots: [root], max_work_items: limit };
      const evidence = await invoke("discover-snes-code", input);
      assert.equal(evidence.parameters.path, path);
      assert.deepEqual(evidence.parameters.roots, [root]);
      assert.equal(evidence.parameters.max_work_items, limit);
      assert.equal(
        evidence.subject.digest.sha256,
        sha256(originals.get(relative)),
      );
      assert.equal(
        evidence.normalized_result.cartridge.artifact.sha256,
        sha256(originals.get(relative)),
      );
      const graph = evidence.normalized_result.discovery;
      assert.equal(graph.status, "derived");
      runs.push({
        rom: relative,
        profile,
        input,
        evidence_id: evidence.evidence_id,
        termination: graph.termination,
        coverage: graph.coverage,
        frontiers: graph.frontiers.map(({ address, reason }) => ({
          address,
          reason,
        })),
      });
      return graph;
    };

    if (scope === "control-transfers") {
      controlSlices.push(...(await verifySnesReferenceControl(run)));
      continue;
    }

    const unknown = await run("reset-unknown-hdma", { address: "reset" }, 128);
    assert.equal(
      unknown.states[unknown.roots[0].state_index].facts.hdma_enable,
      null,
    );
    assert.ok(
      unknown.frontiers.some(
        (f) => f.address === 0x80b7 && f.reason === "dma-context",
      ),
    );
    assert.equal(
      unknown.states.filter((s) => s.status === "dma-transfer").length,
      0,
    );

    const qualified = await run(
      "reset-disabled-hdma-prefix",
      { address: "reset", initial_hdma_enable: 0 },
      96,
    );
    assert.equal(
      qualified.states[qualified.roots[0].state_index].facts.hdma_enable,
      0,
    );
    assert.equal(qualified.termination, "work-limit");
    assert.equal(qualified.coverage.examined_states, 96);
    assert.equal(qualified.coverage.pending_states, 1);
    assert.equal(
      qualified.frontiers.some((f) => f.reason === "dma-context"),
      false,
    );
    const dma = qualified.states.filter((s) => s.status === "dma-transfer");
    assert.ok(dma.length > 0);
    assert.equal(dma[0].transfer.count_before, 0); // main.asm: STZ DMA count -> 65536 bytes
    assert.equal(dma[0].transfer.b_address, 0x2118);
    assert.ok(dma.every((s) => s.transfer.a_valid && s.transfer.b_valid));
    assert.notEqual(qualified.states.at(-1).facts.dma_cursor, null);

    // test0000 is $008294 in the author's map. Skip only its LDX/JSL init_test
    // prologue; these explicitly supplied facts match that routine's exit.
    const graph = await run(
      "test0000-pc-wrap-and-raw-return",
      {
        address: 0x829b,
        initial_cpu: { e: false, m: true, x: false, c: false },
        initial_stack_pointer: 0x1ef,
        initial_direct_page: 0,
        initial_data_bank: 0,
        initial_interrupt_disable: true,
        initial_decimal_mode: false,
        interrupt_events: [],
        hdma_events: [],
      },
      85,
    );
    assert.equal(graph.termination, "work-limit");
    assert.equal(graph.coverage.examined_states, 85);
    const nop = decoded(graph, 0x7effff),
      jump = decoded(graph, 0x7e0000);
    assert.equal(nop.instruction.mnemonic, "NOP");
    assert.equal(nop.instruction.next_address, 0x7e0000);
    assert.deepEqual(
      jump.instruction.source_bytes.map((b) => b.value),
      [0x5c, 0xe9, 0x82, 0],
    );
    for (const state of [nop, jump])
      for (const byte of state.instruction.source_bytes) {
        assert.equal(byte.source, "ram");
        const writer = graph.ram_writes[byte.write_index];
        assert.equal(writer.value, byte.value);
        assert.equal(writer.ram_offset, byte.ram_offset);
      }
    assert.equal(
      graph.states.some((s) => s.address === 0x7f0000),
      false,
    );
    const rawReturn = graph.edges.find(
      (e) =>
        e.from_state === decoded(graph, 0x8293).index && e.kind === "return",
    );
    assert.equal(rawReturn.admission, "followed");
    assert.equal(rawReturn.target_address, 0x82ec);
    assert.equal(rawReturn.frame_index, null); // original JSR bytes were popped and recreated
    assert.equal(rawReturn.stack_reads.length, 2);
    assert.ok(
      graph.frontiers.some(
        (f) =>
          f.state_index === decoded(graph, 0x82e9).index &&
          f.reason === "call-return-context",
      ),
    );
    assert.ok(
      graph.edges.some(
        (e) =>
          e.from_state === decoded(graph, 0x8192).index &&
          e.kind === "return" &&
          e.admission === "followed" &&
          e.frame_index !== null,
      ),
    );
    assert.equal(decoded(graph, 0x82fd).facts_after.x_value, 0x1234); // author's expected result_a
    for (const address of [0x82ef, 0x82f4, 0x82fb, 0x8302]) {
      const state = decoded(graph, address);
      assert.ok(
        graph.edges.some(
          (e) =>
            e.from_state === state.index &&
            e.kind === "branch-taken" &&
            e.admission === "excluded",
        ),
      );
    }
    assert.equal(
      graph.states.some((s) => s.status === "decoded" && s.address === 0x8307),
      false,
    ); // @fail
    const next = graph.states.filter((s) => s.status === "pending");
    assert.deepEqual(
      next.map((s) => s.address),
      [0x830a],
    ); // test0001 is not executed
    interruptSlices.push(...(await verifySnesReferenceInterrupts(run, name)));
  }
  const after = await readArtifacts(selected);
  for (const [path, bytes] of originals)
    assert.deepEqual(after.get(path), bytes);
  return {
    ok: true,
    profile: "gilyon-snes-tests-v1.4",
    scope,
    commit,
    source: `https://github.com/gilyon/snes-tests/tree/${commit}`,
    license: "MIT",
    requested_directory: directory,
    resolved_directory: selected,
    artifacts: artifacts.map(([path, size, sha256]) => ({
      path,
      size,
      sha256,
    })),
    workflows: runs.length,
    runs,
    interrupt_slices: interruptSlices,
    control_slices: controlSlices,
    original_unchanged: true,
    observed_execution: false,
    full_rom_pass: false,
    hardware_interrupts_verified: false,
  };
}
