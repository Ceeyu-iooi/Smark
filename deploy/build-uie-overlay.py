"""Derive a worker from local immutable model layers; never copy the live container."""
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path


def out(*args):
    return subprocess.check_output(args, stderr=subprocess.DEVNULL)


def require(ok):
    if not ok:
        raise ValueError("overlay not applicable")


def repo_file(rev, name):
    path = "tools/uie/" + name
    entry = out("git", "ls-tree", rev, "--", path).decode().strip()
    require(re.fullmatch(r"100644 blob [0-9a-f]{40}\t" + re.escape(path), entry))
    return out("git", "show", rev + ":" + path)


def runtime(rev):
    recipe = repo_file(rev, "Dockerfile")
    pattern = rb"^COPY (serve\.py(?: [a-z][a-z0-9_]*\.py)*) \./$"
    lines = re.findall(pattern, recipe, re.M)
    require(len(lines) == 1)
    # Fingerprint the complete audited build recipe except its runtime file list.
    # Any new base, asset, install step or changed runtime configuration uses the clean build.
    masked = re.sub(pattern, b"# RUNTIME COPY", recipe, flags=re.M)
    require(hashlib.sha256(masked).hexdigest() == "38f7ca1f3e203b71c861dab7a5d04bd778484cbbbdb5c2aed9e7d126b72ab366")
    names = lines[0].decode().split()
    require(len(names) == len(set(names)))
    return names


def main(old, new):
    require(all(re.fullmatch(r"[a-f0-9]{40}", v) for v in (old, new)))
    require(out("git", "rev-parse", "HEAD").decode().strip() == new)
    out("git", "merge-base", "--is-ancestor", old, new)
    before, after = runtime(old), runtime(new)
    require(set(before) <= set(after))
    # Read immutable blobs (not a potentially dirty Docker context). Symlinks, globs,
    # subdirs and extra registry/build arguments cannot enter the derived build.
    assets = ("fetch-dual.py", "dual-requirements.txt", "keyword_assets.py")
    require(not set(after).intersection(assets))
    require(all(repo_file(old, f) == repo_file(new, f) for f in assets))
    source = {f: repo_file(new, f) for f in after}
    oldtag = "semanote-uie:" + old
    newtag = "semanote-uie:" + new

    def metadata(image):
        return json.loads(out("docker", "image", "inspect", image))[0]

    def live():
        fmt = '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Running}} {{.Config.Image}} {{.Image}}'
        return out("docker", "inspect", "--type", "container", "semanote-uie-1", "--format", fmt).decode().strip()

    base = metadata(oldtag)
    image = base["Id"]
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", image))
    require(live() == "semanote uie true " + oldtag + " " + image)
    require(not base["Config"].get("Volumes") and base["Config"].get("WorkingDir") == "/app"
            and base["Config"].get("User") == "10001:10001")
    # Standard Docker build, no RUN steps, pulls disabled. The context is *only*
    # the selected regular Git blobs, never the running filesystem, weights or secrets.
    with tempfile.TemporaryDirectory(prefix="semanote-uie-build-") as d:
        ctx = Path(d)
        for name, body in source.items():
            (ctx / name).write_bytes(body)
            (ctx / name).chmod(0o644)
        (ctx / "Dockerfile").write_text("FROM " + oldtag + "\nCOPY " + " ".join(after) + " ./\n")
        candidate = subprocess.check_output(
            ["docker", "build", "--pull=false", "--network=none", "--quiet", "."], cwd=d).decode().strip()
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", candidate))
    built = metadata(candidate)
    layers = base["RootFS"]["Layers"]
    require(layers and built["RootFS"]["Layers"][:-1] == layers)
    require(built["Id"] == candidate and all(base[k] == built[k] for k in ("Os", "Architecture")))
    for k in ("User", "Env", "Cmd", "Entrypoint", "WorkingDir", "Volumes", "Healthcheck"):
        require(base["Config"].get(k) == built["Config"].get(k))
    require(live() == "semanote uie true " + oldtag + " " + image and metadata(oldtag)["Id"] == image)
    # Verify bytes without running annotation or mounting credentials, model files or data.
    rows = out("docker", "run", "--rm", "--pull=never", "--network=none", "--read-only",
               "--cap-drop=ALL", "--security-opt=no-new-privileges", "--entrypoint=sha256sum",
               candidate, *["/app/" + n for n in after + list(assets)]).decode().splitlines()
    expected = {**source, **{f: repo_file(new, f) for f in assets}}
    require(rows == [hashlib.sha256(v).hexdigest() + "  /app/" + k for k, v in expected.items()])
    out("docker", "tag", candidate, newtag)


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except (ValueError, KeyError, IndexError, OSError, subprocess.SubprocessError):
        print("Verified local worker overlay unavailable; using the normal build", file=sys.stderr)
        sys.exit(1)
