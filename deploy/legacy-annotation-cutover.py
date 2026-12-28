#!/usr/bin/env python3
"""One-time #119 -> guarded-web cutover. No DDL; no locks at new startup.

Only stop the previously audited, exact container when no accepted job exists.
This is a short maintenance window: a brand-new submission to the old client can
get a network error, but cannot both receive 202 and then be lost in this cutover.
Subsequent releases use the application admission protocol, not this script.
"""
import ipaddress
import json
import os
import re
import secrets
import select
import subprocess
import sys
import time

LEGACY_IMAGE = "semanote:1636c4b0106570d82dad79ec46f8e99a04874721"
DBCLI = ["docker","compose","--env-file","/opt/semanote/environment","-f","deploy/compose.yaml",
         "exec","-T","database","sh","-c",
         'export MYSQL_PWD="$MYSQL_PASSWORD"; exec mysql --no-defaults --protocol=socket --batch --raw --silent '
         '--skip-column-names --skip-reconnect --unbuffered -u"$MYSQL_USER" "$MYSQL_DATABASE"']

class Session:
    def __init__(self, argv):
        self.p = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.buffer = b""

    def sql(self, sql, timeout=6):
        token = "smark_" + secrets.token_hex(12)
        self.p.stdin.write((sql + "; SELECT '" + token + "';\n").encode())
        self.p.stdin.flush()
        deadline = time.monotonic() + timeout
        lines = []
        while True:
            while b"\n" in self.buffer:
                line, self.buffer = self.buffer.split(b"\n",1)
                line = line.decode("ascii","strict").strip()
                if line == token:
                    return lines
                lines.append(line)
                if len(lines) > 1000: raise RuntimeError("unexpected response size")
            sec = deadline - time.monotonic()
            if sec <= 0 or not select.select([self.p.stdout],[],[],max(0,sec))[0]:
                raise RuntimeError("database guard timed out")
            chunk = os.read(self.p.stdout.fileno(),8192)
            if not chunk: raise RuntimeError("database guard lost")
            self.buffer += chunk

    def close(self):
        try: self.p.stdin.close()
        except BrokenPipeError: pass
        try: self.p.wait(timeout=3)
        except subprocess.TimeoutExpired: self.p.kill(); self.p.wait()
        self.p.stdout.close()

def capture(*cmd):
    return subprocess.check_output(cmd,text=True,stderr=subprocess.DEVNULL,timeout=6).strip()

def snapshot(cid):
    # Only the identities needed for this action; no container environment/settings.
    fmt = '{{.Id}}|{{.Config.Image}}|{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.service"}}|{{.State.Running}}|{{.Name}}|{{json .NetworkSettings.Networks}}'
    actual, image, project, service, running, name, networks = capture("docker","inspect","--format",fmt,cid).split("|",6)
    if not (actual.startswith(cid) and image == LEGACY_IMAGE and project == "semanote" and service == "web"
            and running == "true" and name == "/semanote-web-1"):
        raise RuntimeError("unexpected legacy container identity")
    nets = json.loads(networks)
    if len(nets) != 1: raise RuntimeError("unverified legacy network topology")
    network, binding = next(iter(nets.items()))
    ip = str(ipaddress.IPv4Address(binding["IPAddress"]))
    # Reverse DNS in Docker can expose its canonical container name instead of IP.
    allowed_hosts = [ip,name[1:],name[1:]+"."+network]
    if not all(re.fullmatch(r"[a-zA-Z0-9_.-]+",x) for x in allowed_hosts):
        raise RuntimeError("unverified database peer identity")
    return actual,allowed_hosts

def cutover(fence, admin, allowed_hosts, stop, stopped, kill_peer):
    names = ",".join("'"+h+"'" for h in allowed_hosts)
    select_sessions = ("SELECT ID FROM information_schema.PROCESSLIST WHERE USER=SUBSTRING_INDEX(CURRENT_USER(),'@',1) "
                       "AND DB=DATABASE() AND SUBSTRING_INDEX(HOST,':',1) IN ("+names+") "
                       "AND ID <> CONNECTION_ID()")
    def peers():
        rows = admin.sql(select_sessions)
        if any(not s.isdecimal() for s in rows): raise RuntimeError("unverified peer ids")
        return rows
    # If hostname resolution does not identify the old Hikari pool, defer before stopping anything.
    if not peers(): raise RuntimeError("could not identify legacy database connections; old web left running")
    # Check first without a lock, so a busy production site is not stalled even briefly.
    active = "SELECT COUNT(*) FROM annotationJob WHERE state IN ('queued','running')"
    if admin.sql(active) != ["0"]: raise RuntimeError("accepted work still active; old web left running")
    try:
        rows = fence.sql("SET SESSION lock_wait_timeout=2; LOCK TABLES annotationJob READ; "+active)
        if rows != ["0"]: raise RuntimeError("an annotation arrived before fence; old web left running")
        # The second SQL command includes an exact same-session lock assertion indirectly:
        # --skip-reconnect keeps stdout bound to the session that fenced INSERT. Never start
        # the new JVM here: its recovery UPDATE/DDL must run only after UNLOCK.
        if not fence.sql("SELECT CONNECTION_ID()")[0].isdecimal():
            raise RuntimeError("unguarded cutover refused")
        pre_stop_peers = set(peers())
        stop()
        if not stopped(): raise RuntimeError("old web not confirmed stopped")
        # A disconnected client waiting on a metadata lock can still execute once released.
        # Kill only JDBC peers from this exact, now-stopped web; never other writers/readers.
        deadline = time.monotonic()+1.5
        while peers() and time.monotonic()<deadline: time.sleep(.05)
        for sid in peers():
            if sid not in pre_stop_peers: raise RuntimeError("unverified DB peer after old web stopped")
            kill_peer(sid)  # only this stopped container's preexisting peers; natural close preferred
        deadline = time.monotonic()+3
        while peers():
            if time.monotonic() >= deadline: raise RuntimeError("old DB sessions still present")
            time.sleep(.05)
        if fence.sql(active) != ["0"]: raise RuntimeError("active work appeared under fence")
    finally:
        fence.close()  # SQL EOF releases all locks even on timeout; no startup under table lock.

def main():
    cid=sys.argv[1] if len(sys.argv)==2 else ""
    if os.getcwd()!="/opt/semanote/source" or not re.fullmatch(r"[0-9a-f]{12,64}",cid): return 2
    actual,hosts = snapshot(cid)
    make_fence = Session(DBCLI)
    admin = Session(DBCLI)
    # Separate *already connected*, non-reconnecting channel, only for KILL. --force
    # tolerates ER_NO_SUCH_THREAD when a verified peer closes naturally; the independent
    # monitor still has to prove all scoped peers disappeared. A server restart cannot
    # redirect a KILL at a reused numeric process ID from a new MySQL epoch.
    killer = Session(DBCLI[:-1]+[DBCLI[-1].replace("mysql --no-defaults","mysql --no-defaults --force",1)])
    def is_stopped(): return capture("docker","inspect","--format","{{.State.Running}}",actual)=="false"
    def kill_peer(sid):
        if not sid.isdecimal(): raise RuntimeError("invalid DB peer id")
        # An already naturally closed session is harmless; verify absence from admin below.
        killer.sql("KILL CONNECTION "+sid)
    stopping = False
    try:
        try:
            killer.sql("SELECT CONNECTION_ID()")
            def stop():
                nonlocal stopping
                if snapshot(actual)[0] != actual: raise RuntimeError("legacy identity changed")
                stopping = True
                subprocess.run(["docker","stop","--time","8",actual],check=True,timeout=14,
                               stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            cutover(make_fence,admin,hosts,stop,is_stopped,kill_peer)
        finally:
            if make_fence.p.poll() is None: make_fence.close()
            admin.close(); killer.close()
    except Exception:
        # Lock is already released. Only restore an exact old container this call tried to stop.
        if stopping and is_stopped():
            subprocess.run(["docker","start",actual],check=True,timeout=15,stdout=subprocess.DEVNULL)
            # UIE shares the web network namespace. Verify the exact container owner before restart.
            worker = capture("docker","ps","-q","--filter","name=^/semanote-uie-1$",
                             "--filter","label=com.docker.compose.project=semanote",
                             "--filter","label=com.docker.compose.service=uie")
            if worker and re.fullmatch(r"[0-9a-f]{12,64}",worker):
                subprocess.run(["docker","restart","--time","5",worker],check=True,timeout=15,stdout=subprocess.DEVNULL)
        raise
    print("Legacy web drained; database fence released before new web startup")
    return 0

if __name__=="__main__":
    try: sys.exit(main())
    except (RuntimeError,ValueError,OSError,subprocess.SubprocessError) as exc:
        # SQL bodies, container configuration and user content are deliberately not logged.
        print("Legacy cutover deferred/failed: "+(str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__),file=sys.stderr)
        sys.exit(7)
