import { expect, it } from "vitest";
import {
  gameplayDraftSchema,
  type GameplayDraft,
  type GameplayStatement,
} from "./gameplayExplanation.js";
import { gameplayStateSummarySchema } from "./gameplayStateSummaryContract.js";
import { gameplayVariableId } from "./gameplayMechanicGraph.js";

const variable = gameplayVariableId("snes-wram", 0x900);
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
    verification:
      basis === "static-derivation" ? "machine-evidence" : "unverified-meaning",
    text: "Qualified canonical statement.",
    source_refs,
    annotation_ids,
    mechanic_node_ids,
  };
}
function fixture(): GameplayDraft {
  const statements = [
    statement("state", "static-derivation", [
      ["/reads/0", "/writes/0", "/rules/0", "/conditions/operand"],
      [],
      [variable],
    ]),
    statement("state", "caller-interpretation", [
      ["/reads/0"],
      ["score"],
      [variable],
    ]),
    statement("mechanic", "static-derivation", [
      ["/rules/0"],
      [],
      ["condition:/rules/0"],
    ]),
  ];
  return {
    game_id: "selected",
    title: "Scoped game",
    identity: "caller-defined",
    interpretation_origin: "caller",
    meaning_verification: "unverified",
    entry_point_ids: ["read"],
    scope_point_ids: ["read", "update", "branch"],
    statements,
    rule_summaries: [
      {
        condition_ref: "/rules/0",
        relation: "condition",
        qualification: null,
        inputs_and_guards: [],
        state_changes: [],
        condition: {
          text: "The retained comparison is equal to one.",
          basis: "static-derivation",
          verification: "machine-evidence",
          source_refs: ["/rules/0"],
          annotation_ids: [],
          mechanic_node_ids: ["condition:/rules/0"],
          statement_indices: [2],
        },
        candidate_results: [],
        boundaries: [],
      },
    ],
    state_summaries: [
      {
        space: "snes-wram",
        address: 0x900,
        semantic_role: null,
        read_refs: ["/reads/0"],
        write_refs: ["/writes/0"],
        operation_point_ids: ["update"],
        condition_uses: [
          {
            condition_ref: "/rules/0",
            at_point_id: "read",
            access_ref: "/reads/0",
            relation: "actual-read",
            role: "lhs",
            mask: 0x80,
            byte_position: 0,
            source_refs: ["/reads/0", "/conditions/operand"],
          },
        ],
        related_rules: [
          { rule_summary_index: 0, roles: ["tested-value", "write-target"] },
        ],
        meanings: [
          {
            annotation_id: "score",
            at_point_ids: ["read"],
            statement_index: 1,
          },
        ],
        statement_indices: [0],
        boundaries: [
          "Shared physical identity does not prove a reaching-write relation.",
        ],
      },
    ],
    verification_tasks: [],
    sections: [
      {
        topic: "objective",
        title: "目标",
        statement_indices: [],
        question_indices: [],
      },
      {
        topic: "controls",
        title: "按键",
        statement_indices: [],
        question_indices: [],
      },
      {
        topic: "state",
        title: "状态",
        statement_indices: [0, 1],
        question_indices: [],
      },
      {
        topic: "mechanic",
        title: "规则",
        statement_indices: [2],
        question_indices: [],
      },
      {
        topic: "progression",
        title: "推进",
        statement_indices: [],
        question_indices: [],
      },
      {
        topic: "win-loss",
        title: "胜负",
        statement_indices: [],
        question_indices: [],
      },
    ],
    coverage: {
      source_status: "derived",
      frontier_refs: [],
      pending_refs: [],
      unresolved_transfer_refs: [],
      unassigned_frontier_refs: [],
      unassigned_pending_refs: [],
    },
    draft_text: "Scope-qualified state and rule navigation.",
    unresolved_questions: [],
    whole_game_rules_complete: false,
  };
}

function reject(mutate: (draft: GameplayDraft) => void) {
  const draft = fixture();
  mutate(draft);
  const parsed = gameplayDraftSchema.safeParse(draft);
  expect(parsed.success).toBe(false);
  if (!parsed.success)
    expect(
      parsed.error.issues.some((issue) => issue.path[0] === "state_summaries"),
    ).toBe(true);
}

it("retains a physical state inventory, exact condition uses and separate caller labels without inferring a semantic role", () => {
  const draft = fixture();
  expect(gameplayDraftSchema.parse(draft)).toEqual(draft);
  expect(gameplayStateSummarySchema.parse(draft.state_summaries[0])).toEqual(
    draft.state_summaries[0],
  );
  const equivalent = fixture(),
    summary = equivalent.state_summaries[0]!;
  summary.read_refs = [];
  summary.condition_uses[0]!.relation = "value-equivalent";
  summary.condition_uses[0]!.access_ref = null;
  summary.condition_uses[0]!.at_point_id = "branch";
  expect(
    gameplayDraftSchema.parse(equivalent).state_summaries[0]!.condition_uses[0],
  ).toMatchObject({
    relation: "value-equivalent",
    access_ref: null,
    at_point_id: "branch",
  });
  expect(summary.semantic_role).toBeNull();
});

it("rejects duplicate physical identities, indices and roles or navigation outside the draft", () => {
  for (const mutate of [
    (draft: GameplayDraft) =>
      draft.state_summaries.push(structuredClone(draft.state_summaries[0]!)),
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.statement_indices.push(0),
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.statement_indices = [999];
    },
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.read_refs.push("/reads/0"),
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.operation_point_ids.push("update"),
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.operation_point_ids.push("outside"),
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.condition_uses[0]!.at_point_id = "outside";
    },
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.meanings[0]!.at_point_ids = ["outside"];
    },
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.meanings[0]!.at_point_ids.push("read"),
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.related_rules[0]!.roles.push("tested-value"),
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.related_rules.push(
        structuredClone(draft.state_summaries[0]!.related_rules[0]!),
      ),
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.related_rules[0]!.rule_summary_index = 999;
    },
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.meanings.push(
        structuredClone(draft.state_summaries[0]!.meanings[0]!),
      ),
  ])
    reject(mutate);
});

it("requires inventories and condition proofs to stay supported and does not invent a scoped read from an old witness", () => {
  for (const mutate of [
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.read_refs.push("/foreign/read"),
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.write_refs.push("/foreign/write"),
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.condition_uses[0]!.access_ref = null;
    },
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.condition_uses[0]!.access_ref = "/outside/read";
    },
    (draft: GameplayDraft) =>
      draft.state_summaries[0]!.condition_uses[0]!.source_refs.push(
        "/foreign/proof",
      ),
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.condition_uses[0]!.condition_ref =
        "/foreign/rule";
    },
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.read_refs = [];
    },
  ])
    reject(mutate);
});

it("requires pure machine state overviews and independently supported caller state meanings", () => {
  for (const mutate of [
    (draft: GameplayDraft) => {
      draft.statements[0]!.topic = "mechanic";
    },
    (draft: GameplayDraft) => {
      draft.statements[0]!.basis = "caller-interpretation";
    },
    (draft: GameplayDraft) => {
      draft.statements[0]!.verification = "unverified-meaning";
    },
    (draft: GameplayDraft) => draft.statements[0]!.annotation_ids.push("score"),
    (draft: GameplayDraft) => {
      draft.statements[0]!.mechanic_node_ids = [
        gameplayVariableId("snes-wram", 0x901),
      ];
    },
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.meanings[0]!.statement_index = 0;
    },
    (draft: GameplayDraft) => {
      draft.state_summaries[0]!.meanings[0]!.statement_index = 999;
    },
    (draft: GameplayDraft) => {
      draft.statements[1]!.topic = "controls";
    },
    (draft: GameplayDraft) => {
      draft.statements[1]!.verification = "machine-evidence";
    },
    (draft: GameplayDraft) => {
      draft.statements[1]!.annotation_ids = ["unrelated-label"];
    },
    (draft: GameplayDraft) => {
      draft.statements[1]!.mechanic_node_ids = [
        gameplayVariableId("nes-ram", 0x100),
      ];
    },
  ])
    reject(mutate);
  const { state_summaries: _summaries, ...missing } = fixture();
  expect(gameplayDraftSchema.safeParse(missing).success).toBe(false);
  expect(
    gameplayStateSummarySchema.safeParse({
      ...fixture().state_summaries[0],
      semantic_role: "score",
    }).success,
  ).toBe(false);
});
