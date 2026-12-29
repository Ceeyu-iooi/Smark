package io.smark.service;

import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

/** Read-only probe for the deployer's POSIX exclusive fcntl lock; never creates or deletes a file. */
final class ReleaseAdmission {
    private ReleaseAdmission() {}

    static String state(String path, boolean busy) {
        if (path == null || path.isBlank()) return "open"; // ordinary offline installation
        try (FileChannel channel = FileChannel.open(Path.of(path), StandardOpenOption.READ);
             FileLock probe = channel.tryLock(0L, 1L, true)) {
            return probe != null ? "open" : busy ? "draining" : "drained";
        } catch (IOException | java.nio.file.InvalidPathException | OverlappingFileLockException | SecurityException unavailable) {
            return "unavailable"; // not proof of either safe admission or safe cutover
        }
    }
}
