package io.semanote.service;

import io.semanote.api.ApiFailure;
import org.junit.jupiter.api.Test;
import java.util.Map;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;

class AssignmentFlowTest {
    @Test void onlyCurrentParticipantCanMoveThePinnedVersion() {
        for (var state : List.of("assigned","returned","submitted","accepted")) {
            var row = Map.<String,Object>of("state",state,"assigneeId","writer","reviewerId","reader");
            for (String user : List.of("writer","reader","manager")) {
                String expected = switch (state) {
                    case "accepted" -> "done";
                    case "submitted" -> user.equals("reader") ? "review" : "wait";
                    default -> user.equals("writer") ? "annotate" : "wait";
                };
                assertEquals(expected,AssignmentFlow.nextAction(row,user));
                for (String action : List.of("submit","accept","return")) {
                    if ((expected.equals("review") && !action.equals("submit")) ||
                        (expected.equals("annotate") && action.equals("submit")))
                        assertNotEquals(state,AssignmentFlow.next(row,user,action));
                    else assertThrows(ApiFailure.class,()->AssignmentFlow.next(row,user,action));
                }
            }
        }
    }

    @Test void stopCannotAffectAnotherTurnOrAnAcceptedCommit() {
        for (int i=0;i<200;i++) {
            var turn = new JobService.ChatTurn("current");
            var cancelled = new AtomicInteger();
            assertFalse(turn.stop("old"));
            var stop = CompletableFuture.supplyAsync(()->turn.stop("current"));
            turn.register(cancelled::incrementAndGet);
            boolean committed;
            try { turn.beginCommit(); committed=true; }
            catch (ApiFailure stopped) { committed=false; }
            assertNotEquals(committed,stop.join());
            assertEquals(committed?0:1,cancelled.get());
        }
    }
}
