import { expect, it } from "vitest";
import { z } from "zod";
import type {
  GameplayRuleSummary,
  GameplayStatement,
} from "./gameplayExplanation.js";
import {
  gameplayVerificationTaskSchema,
  refineGameplayVerificationTasks,
  type GameplayVerificationTask,
} from "./gameplayVerificationTaskContract.js";

type Draft = Parameters<typeof refineGameplayVerificationTasks>[0];
const input = "/reads/input",
  read = "/reads/state",
  write = "/writes/state",
  edge = "/rules/0",
  otherEdge = "/rules/1",
  variable = "variable:snes-wram:2304";

function statement(
  topic: GameplayStatement["topic"],
  basis: GameplayStatement["basis"],
  [source_refs, annotation_ids, mechanic_node_ids]: [
    string[],
    string[],
    string[],
  ],
): GameplayStatement {
  return {
    topic,
    basis,
    source_refs,
    annotation_ids,
    mechanic_node_ids,
    text: "Original qualified claim or machine description.",
    verification:
      basis === "static-derivation" ? "machine-evidence" : "unverified-meaning",
  };
}
function task(
  target: GameplayVerificationTask["target"],
): GameplayVerificationTask {
  return {
    target,
    status: "unverified",
    question: "所称玩法含义是否与当前原始证据一致？",
    suggested_check: "对照所列条件、状态值与调用者解释，保留尚未确认的含义。",
    statement_indices: [0, 1, 2, 3, 4, 5],
    rule_summary_indices: [0],
    state_summary_indices: [0],
    source_refs: [input, read, write, edge],
  };
}
function fixture(): Draft {
  const statements = [
    statement("controls", "caller-interpretation", [
      [input],
      ["jump"],
      [`input:${input}`],
    ]),
    statement("state", "caller-interpretation", [
      [read, write],
      ["score"],
      [variable],
    ]),
    statement("win-loss", "caller-interpretation", [
      [edge],
      ["win"],
      [`condition:${edge}`],
    ]),
    {
      ...statement("controls", "hardware-layout-hypothesis", [
        [input, "/reads/other", edge, otherEdge],
        [],
        [`input:${input}`],
      ]),
      input_layout: {
        layout: "snes-standard-controller-auto" as const,
        access_ref: input,
        mask: 128,
      },
    },
    statement("mechanic", "static-derivation", [
      [edge, otherEdge, read, write],
      [],
      [`condition:${edge}`, variable],
    ]),
    statement("state", "static-derivation", [[read, write], [], [variable]]),
  ];
  const part = (index: number) => {
    const { topic: _topic, ...facts } = statements[index]!;
    return { ...facts, statement_indices: [index] };
  };
  const rule: GameplayRuleSummary = {
    condition_ref: edge,
    relation: "condition",
    qualification: null,
    inputs_and_guards: [part(0), part(3)],
    state_changes: [part(5), part(1)],
    condition: part(4),
    candidate_results: [part(2)],
    boundaries: [],
  };
  return {
    scope_point_ids: ["p0", "p1"],
    statements,
    rule_summaries: [
      rule,
      { ...rule, condition_ref: otherEdge, candidate_results: [] },
    ],
    state_summaries: [
      {
        space: "snes-wram",
        address: 0x900,
        semantic_role: null,
        read_refs: [read],
        write_refs: [write],
        operation_point_ids: ["p0"],
        condition_uses: [],
        related_rules: [{ rule_summary_index: 0, roles: ["tested-value"] }],
        meanings: [
          {
            annotation_id: "score",
            at_point_ids: ["p0", "p1"],
            statement_index: 1,
          },
        ],
        statement_indices: [5],
        boundaries: [],
      },
    ],
    verification_tasks: [
      task({
        type: "control-meaning",
        annotation_id: "jump",
        access_ref: input,
        mask: 128,
      }),
      task({
        type: "state-meaning",
        annotation_id: "score",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: ["p0", "p1"],
      }),
      task({
        type: "outcome-meaning",
        annotation_id: "win",
        edge_ref: edge,
        kind: "win",
      }),
      task({ type: "controller-layout", statement_index: 3 }),
      task({ type: "rule-behavior", rule_summary_index: 0 }),
    ],
  };
}
function parse(draft: Draft) {
  return z
    .array(gameplayVerificationTaskSchema)
    .superRefine((verification_tasks, context) =>
      refineGameplayVerificationTasks(
        { ...draft, verification_tasks },
        context,
      ),
    )
    .safeParse(draft.verification_tasks);
}
function reject(mutate: (draft: Draft) => void) {
  const draft = fixture();
  mutate(draft);
  expect(parse(draft).success).toBe(false);
}

it("retains all five unverified question targets and their original canonical support without changing meaning status", () => {
  const draft = fixture(),
    before = structuredClone(draft),
    parsed = parse(draft);
  expect(parsed.success).toBe(true);
  if (parsed.success) expect(parsed.data).toEqual(draft.verification_tasks);
  expect(draft).toEqual(before);
  expect(parse({ ...draft, verification_tasks: [] }).success).toBe(true);
  draft.statements[0]!.text = "A different display label mentioning mask $40.";
  draft.statements[3]!.text =
    "Both input reads also appear in this merged display.";
  expect(parse(draft).success).toBe(true);
});

it("advertises strict questions with a fixed unverified status and rejects executable or duplicated identity fields", () => {
  const json = z.toJSONSchema(gameplayVerificationTaskSchema);
  expect(json).toMatchObject({ type: "object", additionalProperties: false });
  expect(json.required).toEqual(
    expect.arrayContaining([
      "status",
      "question",
      "suggested_check",
      "statement_indices",
      "rule_summary_indices",
      "state_summary_indices",
      "source_refs",
      "target",
    ]),
  );
  expect(json.properties?.status).toMatchObject({ const: "unverified" });
  const original = fixture().verification_tasks[0]!;
  for (const value of [
    { ...original, status: "verified" },
    { ...original, question: "" },
    { ...original, suggested_check: "" },
    { ...original, execute: { tool: "run_emulator" } },
    { ...original, statement_indices: [] },
    { ...original, target: { ...original.target, mask: 0 } },
    {
      ...original,
      target: {
        type: "controller-layout",
        statement_index: 3,
        input_layout: {
          layout: "snes-standard-controller-auto",
          access_ref: input,
          mask: 128,
        },
      },
    },
  ])
    expect(gameplayVerificationTaskSchema.safeParse(value).success).toBe(false);
});

it("rejects foreign or duplicate draft indices and unsupported proof references", () => {
  for (const mutate of [
    (draft: Draft) => draft.verification_tasks[0]!.statement_indices.push(0),
    (draft: Draft) => draft.verification_tasks[0]!.statement_indices.push(999),
    (draft: Draft) => draft.verification_tasks[0]!.rule_summary_indices.push(0),
    (draft: Draft) =>
      draft.verification_tasks[0]!.rule_summary_indices.push(999),
    (draft: Draft) =>
      draft.verification_tasks[0]!.state_summary_indices.push(0),
    (draft: Draft) =>
      draft.verification_tasks[0]!.state_summary_indices.push(999),
    (draft: Draft) => draft.verification_tasks[0]!.source_refs.push(input),
    (draft: Draft) =>
      draft.verification_tasks[0]!.source_refs.push("/foreign/proof"),
  ])
    reject(mutate);
});

it("binds caller control and state questions to exact canonical annotations and complete state meaning point sets", () => {
  for (const mutate of [
    (draft: Draft) => {
      draft.statements[0]!.topic = "state";
    },
    (draft: Draft) => {
      draft.statements[0]!.basis = "static-derivation";
    },
    (draft: Draft) => {
      draft.statements[0]!.verification = "machine-evidence";
    },
    (draft: Draft) => {
      draft.statements[0]!.annotation_ids = ["other-action"];
    },
    (draft: Draft) => {
      draft.statements[0]!.mechanic_node_ids = ["input:/other/read"];
    },
    (draft: Draft) => {
      draft.statements[0]!.source_refs = ["/other/read"];
    },
    (draft: Draft) => {
      draft.verification_tasks[1]!.target = {
        type: "state-meaning",
        annotation_id: "score",
        space: "snes-wram",
        address: 0x901,
        at_point_ids: ["p0", "p1"],
      };
    },
    (draft: Draft) => {
      draft.verification_tasks[1]!.target = {
        type: "state-meaning",
        annotation_id: "score",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: ["p0"],
      };
    },
    (draft: Draft) => {
      draft.verification_tasks[1]!.target = {
        type: "state-meaning",
        annotation_id: "score",
        space: "snes-wram",
        address: 0x900,
        at_point_ids: ["p0", "p0"],
      };
    },
    (draft: Draft) => {
      draft.verification_tasks[1]!.statement_indices = [0, 2, 3, 4, 5];
    },
    (draft: Draft) => {
      draft.scope_point_ids = ["p0"];
    },
    (draft: Draft) => {
      draft.state_summaries[0]!.meanings[0]!.annotation_id = "other-meaning";
    },
  ])
    reject(mutate);
  const reordered = fixture();
  reordered.verification_tasks[1]!.target = {
    type: "state-meaning",
    annotation_id: "score",
    space: "snes-wram",
    address: 0x900,
    at_point_ids: ["p1", "p0"],
  };
  expect(parse(reordered).success).toBe(true);
});

it("preserves unlinked caller state questions while requiring every supplied overview to match their exact meaning", () => {
  const unlinked = fixture();
  unlinked.verification_tasks = [unlinked.verification_tasks[1]!];
  unlinked.verification_tasks[0]!.state_summary_indices = [];
  unlinked.state_summaries = [];
  expect(parse(unlinked).success).toBe(true);
  unlinked.verification_tasks[0]!.statement_indices = [0, 2, 3, 4, 5];
  expect(parse(unlinked).success).toBe(false);
  for (const mutate of [
    (draft: Draft) => {
      draft.state_summaries = [
        ...draft.state_summaries,
        { ...draft.state_summaries[0]!, address: 0x901 },
      ];
    },
    (draft: Draft) => {
      draft.state_summaries = [
        ...draft.state_summaries,
        {
          ...draft.state_summaries[0]!,
          meanings: [
            {
              annotation_id: "score",
              at_point_ids: ["p0"],
              statement_index: 1,
            },
          ],
        },
      ];
    },
    (draft: Draft) => {
      draft.state_summaries = [
        ...draft.state_summaries,
        {
          ...draft.state_summaries[0]!,
          meanings: [
            {
              annotation_id: "score",
              at_point_ids: ["p0", "p1"],
              statement_index: 4,
            },
          ],
        },
      ];
    },
  ])
    reject((draft) => {
      mutate(draft);
      draft.verification_tasks[1]!.state_summary_indices.push(1);
    });
});

it("keeps outcomes on the exact target edge and layout questions on their explicitly indexed input identity", () => {
  for (const mutate of [
    (draft: Draft) => {
      draft.verification_tasks[2]!.rule_summary_indices = [1];
    },
    (draft: Draft) => {
      draft.verification_tasks[2]!.target = {
        type: "outcome-meaning",
        annotation_id: "win",
        edge_ref: otherEdge,
        kind: "win",
      };
    },
    (draft: Draft) => {
      draft.verification_tasks[2]!.target = {
        type: "outcome-meaning",
        annotation_id: "win",
        edge_ref: edge,
        kind: "progression",
      };
    },
    (draft: Draft) => {
      draft.statements[2]!.mechanic_node_ids = [`condition:${otherEdge}`];
    },
    (draft: Draft) => {
      draft.verification_tasks[3]!.statement_indices = [0, 1, 2, 4, 5];
    },
    (draft: Draft) => {
      draft.statements[3]!.input_layout = undefined;
    },
    (draft: Draft) => {
      draft.statements[3]!.basis = "caller-interpretation";
    },
    (draft: Draft) => {
      draft.statements[3]!.mechanic_node_ids = ["input:/reads/other"];
    },
  ])
    reject(mutate);
  const unlinked = fixture();
  unlinked.verification_tasks[2]!.rule_summary_indices = [];
  expect(parse(unlinked).success).toBe(true);
});

it("requires behavior tasks to retain every part of their exact rule rather than a shared proof or one machine paragraph", () => {
  for (const mutate of [
    (draft: Draft) => {
      draft.verification_tasks[4]!.rule_summary_indices = [];
    },
    (draft: Draft) => {
      draft.verification_tasks[4]!.target = {
        type: "rule-behavior",
        rule_summary_index: 999,
      };
    },
    (draft: Draft) => {
      draft.verification_tasks[4]!.statement_indices = [4];
    },
    (draft: Draft) => {
      draft.verification_tasks[4]!.statement_indices = [0, 1, 3, 4, 5];
    },
  ])
    reject(mutate);
});
