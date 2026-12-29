package io.smark.api;

import com.fasterxml.jackson.databind.JsonNode;
import io.smark.service.CollaborationService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;

/** Account and assignment endpoints; no public registration or browser-stored credentials. */
@RestController
@RequestMapping("/api/v1")
public class CollaborationController {
    private final CollaborationService collaboration;
    private final boolean secure;
    public CollaborationController(CollaborationService collaboration,@Value("${smark.secure-cookie:true}") boolean secure) {this.collaboration=collaboration;this.secure=secure;}
    @GetMapping("/auth/me") public Object me() {return collaboration.profile();}
    @PostMapping("/auth/notices/{edition}")
    public Object acknowledge(@PathVariable String edition, @RequestBody JsonNode body) {
        collaboration.acknowledgeNotice(edition, body.path("userId").asText());
        return java.util.Map.of("seen",true);
    }
    @PostMapping("/auth/avatar") public Object avatar(@RequestBody JsonNode body) { return collaboration.changeAvatar(body); }
    @PostMapping("/auth/login") public Object login(@RequestBody JsonNode body) {
        if(!collaboration.enabled) throw new ApiFailure(409,"localMode","当前使用本机工作区。");
        String token=collaboration.login(body);
        return ResponseEntity.ok().header("Set-Cookie",cookie(token,28800)).body(java.util.Map.of("signedIn",true));
    }
    @PostMapping("/auth/logout") public Object logout(HttpServletRequest request) { collaboration.logout(request);return ResponseEntity.ok().header("Set-Cookie",cookie("",0)).body(java.util.Map.of("signedOut",true)); }
    private String cookie(String value,long seconds) { return ResponseCookie.from("semanote_session",value).httpOnly(true).secure(secure).sameSite("Strict").path("/").maxAge(seconds).build().toString(); }
    @GetMapping("/team") public Object team(){return collaboration.team();}
    @PostMapping("/users/{id}") public Object update(@PathVariable String id,@RequestBody JsonNode body){return collaboration.updateUser(id,body);}
    @PostMapping("/assignments/batch") public Object batch(@RequestBody JsonNode body){return collaboration.batch(body);}
    @PostMapping("/assignments/submit-batch") public Object submitBatch(@RequestBody JsonNode body){return collaboration.submitBatch(body);}
    @GetMapping("/users") public Object users(){return collaboration.users();}
    @PostMapping("/users") public Object createUser(@RequestBody JsonNode body){return collaboration.createUser(body);}
    @GetMapping("/activity") public Object activity(){return collaboration.activity();}
    @GetMapping("/assignments/summary") public Object summary(){return collaboration.assignmentSummary();}
    @GetMapping("/assignments") public Object assignments(){return collaboration.assignments();}
    @PostMapping("/assignments") public Object assign(@RequestBody JsonNode body){return collaboration.assign(body);}
    @PostMapping("/assignments/{id}/transition") public Object transition(@PathVariable String id,@RequestBody JsonNode body){return collaboration.transition(id,body);}
    @GetMapping("/assignments/{id}/events") public Object events(@PathVariable String id){return collaboration.events(id);}
}
