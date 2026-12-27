"""Operator-only whole-database copies. See hosted/RECOVERY.md."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import resource
import shutil
import signal
import stat
import subprocess as sp
import sys
import tempfile

ROOT = Path.home() / ".mandarin-journal-copies"
SETTINGS = Path.home() / ".config/mandarin-journal/railway.json"
ENV = {key: os.environ[key] for key in ("HOME", "PATH", "SSH_AUTH_SOCK") if key in os.environ}
KEEP = 5
COPY = re.compile(r"[0-9]{8}T[0-9]{12}Z-[a-f0-9]{12}")
QUIET = dict(stdout=sp.DEVNULL, stderr=sp.DEVNULL)
RAILWAY_ERROR = "Railway SSH or remote dump failed. Check login, project link and database access."
TRANSFER_ERROR = "Incomplete or altered transfer. Check the connection and retry the save."

# A named pipe avoids storing another journal on Railway. Send a fixed-length
# trailer only after pg_dump, tee and the independent reader have all succeeded.
DUMP = b"""set -eo pipefail
export PGHOST=/var/run/postgresql PGDATABASE=journal PGUSER=postgres
export PGOPTIONS='-c default_transaction_read_only=on'
test "$(psql -XAtw -c "
  select rolsuper and current_setting('transaction_read_only') = 'on'
    and current_setting('server_version_num')::int / 10000 = 17
    and not pg_is_in_recovery() from pg_roles where rolname = current_user
")" = t
umask 077
dir=$(mktemp -d)
trap 'rm -f "$dir/pipe" "$dir/hash"; rmdir "$dir"' EXIT
mkfifo "$dir/pipe"
sha256sum < "$dir/pipe" > "$dir/hash" &
reader=$!
pg_dump -w -Fc --lock-wait-timeout=10s | tee "$dir/pipe"
wait "$reader"
cat "$dir/hash"
"""


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def check_tool(name):
    error = f"Put PostgreSQL 17 {name} on PATH."
    try:
        version = sp.check_output([name, "--version"], stderr=sp.DEVNULL, env=ENV)
    except (OSError, sp.SubprocessError):
        sys.exit(error)
    require(b" 17." in version, error)


def read_archive(path, error):
    try:
        result = sp.run(["pg_restore", "--exit-on-error", "-f", os.devnull, path], env=ENV, **QUIET)
    except OSError:
        sys.exit("Could not run pg_restore. Check the PostgreSQL 17 installation.")
    require(result.returncode == 0, error)


def check_restore():
    check_tool("pg_restore")
    # A table of contents alone can be read even without gzip support.
    # Regenerate in recovery/ against an empty disposable PostgreSQL 17 database:
    # psql -X -c 'CREATE TABLE probe(i int); INSERT INTO probe VALUES (1);'
    # pg_dump -Fc -Z gzip -a -t public.probe > gzip.dump
    probe = Path(__file__).with_name("gzip.dump")
    require(os.access(probe, os.R_OK), "Missing or unreadable gzip sample. Check the recovery checkout.")
    read_archive(probe, "pg_restore cannot read gzip. Put a gzip-enabled PostgreSQL 17 build on PATH.")


def private(path, mode):
    info = path.lstat()
    require(info.st_uid == os.getuid() and info.st_mode == mode,
            "Expected a private, owner-only copy folder and files.")


def checksum(file):
    file.seek(0)
    digest = hashlib.sha256()
    for chunk in iter(lambda: file.read(1024 * 1024), b""):
        digest.update(chunk)
    return digest.hexdigest()


def prune():
    # Never infer ownership from a filename alone. Bind the receipt to the
    # actual file. Ignore unrelated contents, even inside a copy directory.
    copies = []
    for folder in sorted(ROOT.iterdir(), reverse=True):
        if not COPY.fullmatch(folder.name) or not stat.S_ISDIR(folder.lstat().st_mode):
            continue
        archive, receipt = folder / "journal.dump", folder / "receipt"
        try:
            info = archive.lstat()
            if (stat.S_ISREG(info.st_mode) and stat.S_ISREG(receipt.lstat().st_mode)
                    and receipt.stat().st_size < 128
                    and re.fullmatch(rb"[a-f0-9]{64} " + str(info.st_ino).encode(), receipt.read_bytes())):
                copies.append(folder)
        except FileNotFoundError:
            continue
    for folder in copies[KEEP:]:
        archive = folder / "journal.dump"
        with archive.open("rb") as old:
            if checksum(old) != (folder / "receipt").read_text().split()[0]:
                continue
        archive.unlink()
        (folder / "receipt").unlink()
        if not any(folder.iterdir()):
            folder.rmdir()


def invalid_constant(_):
    # Python otherwise accepts NaN and Infinity, unlike the updater's JSON.parse.
    raise ValueError


def configured_target():
    # Only an absent file permits using the caller's link. Don't follow a
    # dangling symlink or treat a failed read as a missing configuration.
    error = "Check ~/.config/mandarin-journal/railway.json for read access and valid JSON with projectId and environmentId."
    try:
        try:
            file = SETTINGS.lstat()
        except FileNotFoundError:
            return None
        folder = SETTINGS.parent.lstat()
        require(folder.st_mode == stat.S_IFDIR | 0o700 and folder.st_uid == os.getuid()
                and file.st_mode == stat.S_IFREG | 0o600 and file.st_uid == folder.st_uid and file.st_nlink == 1,
                "Use a private ~/.config/mandarin-journal (0700) and one owner-only regular railway.json (0600).")
        settings = json.loads(SETTINGS.read_text(encoding="utf-8"), parse_constant=invalid_constant)
        target = settings["projectId"], settings["environmentId"]
        require(all(isinstance(value, str) and value.strip() for value in target), error)
        return target
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        sys.exit(error)


def railway_target():
    expected = configured_target()
    directory = SETTINGS.parent if expected else Path.cwd()
    where = "~/.config/mandarin-journal" if expected else "the current directory"
    error = f"Cannot verify the Railway link. Check railway login and run railway link in {where}."
    env = {**ENV, "RAILWAY_NO_AUTO_UPDATE": "1"}

    # Check the directory link without any shell token or target overrides.
    def query(*args):
        result = sp.run(["railway", *args, "--json"], cwd=directory, env=env, stdin=sp.DEVNULL,
                        stdout=sp.PIPE, stderr=sp.DEVNULL, timeout=120)
        if result.returncode == 127:
            sys.exit("Check Node (node) and the Railway CLI on PATH.")
        require(result.returncode == 0, error)
        return json.loads(result.stdout)

    try:
        environments = query("environment", "list")["environments"]
        environment, = [e["id"] for e in environments if e["isLinked"] is True]
        project = query("status")["id"]
        require(all(isinstance(value, str) and value.strip() for value in (project, environment)), error)
    except (OSError, sp.SubprocessError, ValueError, TypeError, KeyError, RecursionError):
        sys.exit(error)
    require(expected is None or expected == (project, environment),
            f"Wrong linked Railway project or environment. Check railway link in {where}.")
    return directory, {**env, "RAILWAY_PROJECT_ID": project, "RAILWAY_ENVIRONMENT_ID": environment}


def transfer(out, directory, env):
    # Write on the Mini ourselves so a full disk can't look like an SSH failure.
    try:
        ssh = sp.Popen(["railway", "ssh", "-s", "postgres", "--", "bash", "-s"],
                       cwd=directory, env=env, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.DEVNULL)
    except OSError:
        sys.exit("Could not start Railway. Check the Railway CLI on PATH.")
    with ssh:
        try:
            with ssh.stdin:
                ssh.stdin.write(DUMP)
        except BrokenPipeError:
            sys.exit(RAILWAY_ERROR)
        shutil.copyfileobj(ssh.stdout, out)
        require(ssh.wait() == 0, RAILWAY_ERROR)


def save():
    require(shutil.which("railway"), "Put the Railway CLI (railway) on PATH.")
    directory, env = railway_target()
    ROOT.mkdir(mode=0o700, exist_ok=True)
    private(ROOT, stat.S_IFDIR | 0o700)
    fd = os.open(ROOT / ".lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "r+b") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("Another save is running. Try again when it finishes.")
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        final = ROOT / (stamp + "-" + os.urandom(6).hex())
        with tempfile.TemporaryDirectory(dir=ROOT, prefix=".partial-") as tmp:
            path = Path(tmp) / "journal.dump"
            with path.open("x+b") as out:
                transfer(out, directory, env)
                # A clean SSH exit alone doesn't establish that the dump ran.
                received = out.seek(0, os.SEEK_END)
                require(received, "No dump received. Check Railway SSH and database access.")
                # sha256sum reads stdin and ends its output with "  -\n".
                size = received - 68
                require(size > 0, TRANSFER_ERROR)
                out.seek(size)
                trailer = out.read()
                out.truncate(size)
                os.fsync(out.fileno())
                sha = checksum(out)
                require(trailer == (sha + "  -\n").encode(), TRANSFER_ERROR)
                inode = os.fstat(out.fileno()).st_ino
            read_archive(path, "pg_restore could not read the new copy. Check the PostgreSQL 17 tools and retry.")
            with (Path(tmp) / "receipt").open("x") as receipt:
                receipt.write(f"{sha} {inode}")
                receipt.flush()
                os.fsync(receipt.fileno())
            os.rename(tmp, final)
        print(f"Saved and checked {final / 'journal.dump'} ({size:,} bytes).", flush=True)
        try:
            prune()
        except OSError:
            sys.exit("Copy saved. Could not finish removing old copies.")


# Only accept a fresh local cluster. Role creation deliberately fails on
# collisions, so existing logins can never inherit restored privileges.
PREPARE = b"""
begin;
do $$
begin
  if current_setting('server_version_num')::int / 10000 <> 17 or
     current_setting('listen_addresses') <> '' or inet_server_addr() is not null or
     exists (select from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()) or
     exists (select from pg_namespace where nspname !~ '^pg_' and nspname not in ('public','information_schema')) or
     -- FirstNormalObjectId in PostgreSQL 17. Include objects in public.
     exists (select from pg_class where oid >= 16384) or
     exists (select from pg_proc where oid >= 16384) or
     exists (select from pg_largeobject_metadata)
  then raise exception 'Expected a private empty PostgreSQL 17 database'; end if;
end $$;
revoke all on database journal from public;
create role journal_owner nologin;
create role journal_migrator login noinherit;
grant journal_owner to journal_migrator;
create role journal_importer login;
create role journal_web login;
create role journal_worker login;
"""


def load(path, socket):
    check_tool("psql")
    require(socket.is_absolute(), "Specify the private local socket directory.")
    private(socket, stat.S_IFDIR | 0o700)
    private(path.parent, stat.S_IFDIR | 0o700)
    private(path, stat.S_IFREG | 0o600)
    receipt = path.with_name("receipt")
    private(receipt, stat.S_IFREG | 0o600)
    with path.open("rb") as archive:
        require(receipt.read_bytes().partition(b" ")[0] == checksum(archive).encode(),
                "Load failed. Archive checksum mismatch.")
        archive.seek(0)
        env = {"PATH": os.environ["PATH"], "PGHOST": str(socket), "PGPORT": "5432",
               "PGOPTIONS": "-c log_statement=none -c log_min_messages=panic -c log_min_error_statement=panic"}
        # An EOF from a failed producer must roll back, even between valid SQL
        # statements. Only send COMMIT after pg_restore has exited successfully.
        with sp.Popen(["psql", "-Xqw", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "journal"],
                      env=env, stdin=sp.PIPE, **QUIET) as sql:
            with sql.stdin as stream:
                stream.write(PREPARE)
                stream.flush()
                sp.run(["pg_restore", "--exit-on-error", "-f", "-"], stdin=archive,
                       stdout=stream, stderr=sp.DEVNULL, env=env, check=True)
                stream.write(b"\ncommit;\n")
            require(sql.wait() == 0, "Load failed. Check the empty database, role names and tools.")
    print("Loaded journal. Application connections are disabled.")


if __name__ == "__main__":
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        check_restore()
        if sys.argv[1:] == ["save"]:
            save()
        elif len(sys.argv) == 4 and sys.argv[1] == "load":
            load(Path(sys.argv[2]), Path(sys.argv[3]))
        else:
            sys.exit("Usage: mini.py save | mini.py load COPY/journal.dump SOCKET_DIRECTORY")
    except KeyboardInterrupt:
        sys.exit("Interrupted. Check for a completed copy before retrying.")
    except (OSError, sp.SubprocessError):
        if sys.argv[1:2] == ["load"]:
            sys.exit("Load failed. Check the copy, free space and empty socket-only cluster without Journal roles.")
        sys.exit("Could not save on the Mini. Check free disk space and folder permissions.")
