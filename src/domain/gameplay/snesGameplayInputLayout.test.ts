import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { parseSnesRom } from "../snes.js";
import {
  snesCodeDiscoveryReportSchema,
  type SnesCodeDiscoveryReport,
} from "../snesCodeDiscovery.js";
import { discoverSnesCode } from "../snesCodeDiscoveryDerivation.js";
import { mapSnesCpuAddress } from "../snesMapper.js";
import { err, ok } from "../result.js";
import { projectCartridgeGameplay } from "./cartridgeGameplayProjection.js";
import {
  snesGameplayFixture,
  snesGameplayFixtureBytes,
} from "./snesGameplay.fixture.js";
import { snesGameplayAutoInputLayout } from "./snesGameplayInputLayout.js";
import { adaptSnesGameplaySource } from "./snesGameplaySource.js";

const evidenceId = `ev_${"a".repeat(64)}`;
async function literal(program: readonly number[]) {
  const { bytes } = snesGameplayFixtureBytes("threshold");
  bytes.set([...program, 0xdb], 512);
  const parsed = parseSnesRom(bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const discovery = await discoverSnesCode(
    (address) => {
      const mapped = mapSnesCpuAddress(parsed.value, address);
      return mapped.status === "rom"
        ? ok({
            value: bytes[mapped.file_offset]!,
            file_offset: mapped.file_offset,
          })
        : err("Outside the literal layout fixture ROM");
    },
    [
      {
        address: 0x808000,
        entry_source: "caller",
        context: { e: false, m: true, x: true, c: null },
        stack_pointer: 0x1ff0,
        direct_page: 0,
        data_bank: 0,
        interrupt_events: [],
        hdma_events: [],
      },
    ],
    { maxWorkItems: 128 },
  );
  const report = snesCodeDiscoveryReportSchema.parse({
    cartridge: {
      artifact: {
        path: "/synthetic/sfc-standard-layout.smc",
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
      header: parsed.value,
      address_lookup: null,
      offset_lookup: null,
      limitations: ["Literal machine program, without observed device input."],
    },
    discovery: { ...discovery, status: "derived" },
  });
  return { report, source: adaptSnesGameplaySource(report) };
}
function resolve(report: SnesCodeDiscoveryReport, reference: string): unknown {
  let value: unknown = report;
  for (const part of reference.slice(1).split("/")) {
    expect(value, reference).not.toBeNull();
    value = (value as Record<string, unknown>)[part];
  }
  expect(value, reference).not.toBeUndefined();
  return value;
}

it("describes every automatic-read byte and I/O-bank mirror without inventing a device or sample", async () => {
  const addresses = [0, 0x3f, 0x80, 0xbf].flatMap((bank) =>
      Array.from({ length: 8 }, (_, offset) => bank * 65536 + 0x4218 + offset),
    ),
    program = addresses.flatMap((address) => [
      0xaf,
      address & 255,
      (address >>> 8) & 255,
      address >>> 16,
    ]),
    { report, source } = await literal(program),
    hypotheses = source.input_layout_hypotheses ?? [],
    projected = projectCartridgeGameplay(source, evidenceId);
  expect(hypotheses).toHaveLength(32);
  for (const [index, hypothesis] of hypotheses.entries()) {
    const offset = index % 8,
      channel = 1 + Math.floor(offset / 2),
      high = offset % 2 === 1;
    expect(hypothesis).toMatchObject({
      layout: "snes-standard-controller-auto",
      qualification: "standard-layout-hypothesis",
      channel,
      byte: high ? "high" : "low",
      connector: channel % 2 === 1 ? 1 : 2,
      data_line: channel <= 2 ? 0 : 1,
      prerequisites: [
        "standard-controller-data-format",
        "completed-automatic-read",
        "valid-serial-protocol",
      ],
    });
    expect(hypothesis.buttons).toEqual(
      (high
        ? ["B", "Y", "Select", "Start", "Up", "Down", "Left", "Right"]
        : ["A", "X", "L", "R"]
      ).map((button, bit) => ({ button, mask: 128 >>> bit })),
    );
    expect(resolve(report, hypothesis.access_ref)).toMatchObject({
      source: "unavailable",
      cpu_address: addresses[index],
      value: null,
    });
    expect(hypothesis.source_refs).toEqual([
      hypothesis.access_ref,
      `${hypothesis.access_ref}/cpu_address`,
      `/discovery/states/${index}/instruction`,
    ]);
    for (const reference of hypothesis.source_refs) resolve(report, reference);
    expect(projected.input_candidates[index]).toMatchObject({
      access_ref: hypothesis.access_ref,
      button_mapping: null,
      layout_hypotheses: [hypothesis],
    });
  }
});

it("keeps manual serial reads, unrelated banks and equal WRAM values outside the layout", async () => {
  const addresses = [0x4016, 0x4017, 0x4217, 0x4220, 0x404218, 0xc04218],
    { report, source } = await literal([
      0xa9,
      0x80,
      0x8f,
      0x18,
      0x42,
      0x7e,
      0xaf,
      0x18,
      0x42,
      0x7e,
      ...addresses.flatMap((address) => [
        0xaf,
        address & 255,
        (address >>> 8) & 255,
        address >>> 16,
      ]),
    ]),
    projected = projectCartridgeGameplay(source, evidenceId);
  expect(source.input_layout_hypotheses).toEqual([]);
  expect(projected.input_candidates).toHaveLength(2);
  expect(
    projected.input_candidates.every(
      (input) => input.layout_hypotheses.length === 0,
    ),
  ).toBe(true);
  expect(
    source.nodes
      .flatMap((node) => node.accesses)
      .find(
        (access) => access.kind === "read" && access.cpu_address === 0x7e4218,
      ),
  ).toMatchObject({ space: "snes-wram", value: 0x80 });
  expect(report.discovery.status).toBe("derived");
  for (const address of [...addresses, 0x7e4218, 0x7f4218, null, -1, NaN])
    expect(snesGameplayAutoInputLayout(address)).toBeNull();
});

it("retains both original automatic-read byte identities through a word load, XBA and word store", async () => {
  const { report, source } = await literal([
      0xc2, 0x20, 0xad, 0x18, 0x42, 0xeb, 0x8d, 0, 9,
    ]),
    hypotheses = source.input_layout_hypotheses ?? [],
    links = source.input_state_links ?? [];
  expect(hypotheses).toHaveLength(2);
  expect(
    hypotheses.map((hypothesis) => [hypothesis.access_ref, hypothesis.byte]),
  ).toEqual([
    ["/discovery/states/1/data_reads/0", "low"],
    ["/discovery/states/1/data_reads/1", "high"],
  ]);
  expect(
    links.map((link) => [link.address, link.input_ref, link.mask]),
  ).toEqual([
    [0x900, hypotheses[1]!.access_ref, null],
    [0x901, hypotheses[0]!.access_ref, null],
  ]);
  for (const hypothesis of hypotheses)
    expect(resolve(report, hypothesis.access_ref)).toMatchObject({
      value: null,
    });
  expect(
    source.nodes
      .flatMap((node) => node.accesses)
      .filter(
        (access) => access.kind === "write" && access.space === "snes-wram",
      ),
  ).toMatchObject([{ value: null }, { value: null }]);
});

it("keeps the new button-bit chain and the original reserved-bit chain physically distinct", async () => {
  for (const [kind, mask] of [
    ["flow-button", 128],
    ["flow-input", 1],
  ] as const) {
    const { report } = await snesGameplayFixture(kind),
      source = adaptSnesGameplaySource(report),
      hypothesis = source.input_layout_hypotheses?.[0],
      input = source.input_state_links?.[0],
      flow = source.memory_flows?.[0];
    expect(hypothesis).toBeDefined();
    expect(
      hypothesis?.buttons.filter((button) => (button.mask & mask) !== 0),
    ).toEqual(kind === "flow-button" ? [{ button: "A", mask: 128 }] : []);
    expect(input).toMatchObject({
      input_ref: hypothesis?.access_ref,
      relation: "local-masked-copy",
      mask,
    });
    expect(flow).toMatchObject({
      write_ref: input?.write_ref,
      qualification: "local-path-last-writer",
    });
    expect(
      source.transfers.filter((edge) => edge.condition !== null),
    ).toHaveLength(2);
    for (const edge of source.transfers.filter(
      (edge) => edge.condition !== null,
    )) {
      expect(edge.condition?.predicate).toMatchObject({
        kind: "comparison",
        width_bits: 8,
        operand: { origin: "immediate", known_mask: 255, value: mask },
      });
      expect(edge.condition?.subjects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "input-read",
            access_ref: hypothesis?.access_ref,
            mask,
          }),
        ]),
      );
      expect(edge.condition?.subjects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "state-variable",
            relation: "actual-read",
            access_ref: flow?.read_ref,
          }),
        ]),
      );
    }
    const projected = projectCartridgeGameplay(source, evidenceId);
    expect(projected.input_candidates[0]?.button_mapping).toBeNull();
    expect(projected.input_candidates[0]?.layout_hypotheses).toEqual([
      hypothesis,
    ]);
  }
});
