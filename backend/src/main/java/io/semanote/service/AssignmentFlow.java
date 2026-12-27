package io.semanote.service;

import io.semanote.api.ApiFailure;
import java.util.Map;
import java.util.Set;

/** The assignment alone owns handoff state. Account privileges and jobs never advance it. */
final class AssignmentFlow {
    private record Step(String owner, Set<String> actions) {}
    private static final Map<String,Step> steps = Map.of(
        "assigned", new Step("assigneeId",Set.of("submit")),
        "returned", new Step("assigneeId",Set.of("submit")),
        "submitted", new Step("reviewerId",Set.of("accept","return")),
        "accepted", new Step("",Set.of())
    );

    static String next(Map<String,Object> row, String actor, String action) {
        Step step = steps.get(row.get("state"));
        if (step == null || !step.actions.contains(action))
            throw new ApiFailure(409,"invalidTransition","任务状态已变化，请刷新。");
        if (!actor.equals(row.get(step.owner))) CollaborationService.denied();
        return switch (action) {
            case "submit" -> "submitted";
            case "accept" -> "accepted";
            case "return" -> "returned";
            default -> throw new IllegalStateException();
        };
    }

    // Project the next step from the same joined row used for version checks, never persist it.
    static String nextAction(Map<String,Object> row, String user) {
        Step step = steps.get(row.get("state"));
        if (step == null || step.actions.isEmpty()) return "done";
        if (!user.equals(row.get(step.owner))) return "wait";
        if (step.actions.contains("accept")) return "review";
        if (Boolean.TRUE.equals(row.get("archived")) || Integer.valueOf(1).equals(row.get("archived"))) return "restore";
        if ("returned".equals(row.get("state")) && java.util.Objects.equals(row.get("snapshotId"),row.get("currentSnapshotId"))) return "annotate";
        return row.get("currentSnapshotId") == null ? "annotate" : "submit";
    }
    /** A shared workspace may move beyond the handoff. Derive both from one joined read. */
    static void describe(Map<String,Object> row, String user) {
        Step step = steps.get(row.get("state"));
        String role = user.equals(row.get("assigneeId")) ? "assignee"
                : user.equals(row.get("reviewerId")) ? "reviewer" : "observer";
        Object pinned = row.get("snapshotId"), current = row.get("currentSnapshotId");
        row.put("participation",role);
        row.put("nextAction",nextAction(row,user));
        row.put("responsibleId",step == null || step.owner.isEmpty() ? null : row.get(step.owner));
        row.put("snapshotState",current == null ? "unsaved" : pinned == null ? "saved"
                : pinned.equals(current) ? "same" : "changed");
    }

    private AssignmentFlow() {}
}
