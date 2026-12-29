#!/usr/bin/env python3
"""Exec the cutover command under a deployment-only POSIX (not BSD flock) lease."""
import fcntl
import os
import stat
import sys

def run(path, argv):
    if not argv:
        raise ValueError('missing cutover command')
    # The directory is operator-owned, mounted read-only in the web container.
    # Never unlink or replace the stable inode: that would split host/JVM locks.
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o644)
    if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_nlink != 1:
        raise ValueError('expected regular lease file')
    os.fchmod(fd, 0o644)
    fcntl.lockf(fd, fcntl.LOCK_EX | fcntl.LOCK_NB, 1)
    # fcntl locks survive exec of this PID, but are not inherited by children.
    # Exit/crash of the cutover shell releases admission with no stale flag.
    os.set_inheritable(fd, True)
    os.execvp(argv[0], argv)

if __name__ == '__main__':
    run(sys.argv[1], sys.argv[2:])
