package io.semanote.api;

import io.semanote.service.AvatarImage;
import io.semanote.service.CollaborationService;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/auth")
public class ProfileAvatarController {
    private final CollaborationService service;
    public ProfileAvatarController(CollaborationService service) { this.service=service; }

    @PostMapping(value="/avatar/upload", consumes={"image/png","image/jpeg"})
    public Object upload(@RequestHeader("X-Workspace-User") String expectedUser, HttpServletRequest request) throws IOException {
        String userId = service.checkAccount(expectedUser);
        if (request.getContentLengthLong() > AvatarImage.LIMIT)
            throw new ApiFailure(413, "avatarTooLarge", "头像不能超过 2 MB。");
        return service.uploadAvatar(userId, AvatarImage.normalize(request.getInputStream(), request.getContentType()));
    }

    @GetMapping("/avatars/{userId}/{revision}")
    public ResponseEntity<byte[]> read(@PathVariable String userId,@PathVariable String revision) {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_PNG)
                .header("Cache-Control","private, no-store").header("X-Content-Type-Options","nosniff")
                .body(service.avatarImage(userId,revision));
    }
}
