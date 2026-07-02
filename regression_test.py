"""Regression verification after MVP fixes."""
import os, sys, tempfile, subprocess, shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENV_FILE = ROOT / ".codepilot.env"

# Load env
for line in ENV_FILE.read_text().strip().splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, v = line.split("=", 1)
        os.environ[k.strip()] = v.strip()

passed = 0
failed = 0

def test(name, fn):
    global passed, failed
    try:
        ok = fn()
        if ok:
            passed += 1
            print(f"  PASS: {name}")
        else:
            failed += 1
            print(f"  FAIL: {name}")
    except Exception as e:
        failed += 1
        print(f"  FAIL: {name} — {e}")

print("=" * 60)
print("REGRESSION TEST - MVP Fixes")
print("=" * 60)

# --- Test 1: Smoke ---
def t1():
    r = subprocess.run(
        [sys.executable, "-m", "codepilot", "--no-approve", "hello"],
        capture_output=True, text=True, timeout=60, env=os.environ
    )
    return r.returncode == 0 and ("hello" in r.stdout.lower() or "hello" in r.stderr.lower())
test("C1 Smoke", t1)

# --- Test 2: --workspace + --no-approve ---
def t2():
    t = tempfile.mkdtemp(prefix="audit_t2_")
    try:
        r = subprocess.run(
            [sys.executable, "-m", "codepilot", "--no-approve", "--workspace", t,
             "Create test.txt with HELLO"],
            capture_output=True, text=True, timeout=60, env=os.environ
        )
        files = os.listdir(t)
        ok = "test.txt" in files
        if not ok:
            print(f"    Files in workspace: {files}")
            print(f"    Stderr: {r.stderr[:300]}")
            print(f"    Stdout excerpt: {r.stdout[-500:]}")
            # Also check project root
            cwd_files = [f for f in os.listdir() if f == "test.txt"]
            if cwd_files:
                print(f"    Found test.txt in CWD!")
        return ok
    finally:
        shutil.rmtree(t, ignore_errors=True)
test("C2 --workspace", t2)

# --- Test 3: tempdir (no --workspace) ---
def t3():
    t = tempfile.mkdtemp(prefix="audit_t3_")
    try:
        r = subprocess.run(
            [sys.executable, "-m", "codepilot", "--no-approve",
             "Create hello.txt with WORLD"],
            capture_output=True, text=True, timeout=60, cwd=t, env=os.environ
        )
        files = os.listdir(t)
        ok = "hello.txt" in files
        if not ok:
            print(f"    Files in tempdir: {files}")
            print(f"    Stderr: {r.stderr[:300]}")
        return ok
    finally:
        shutil.rmtree(t, ignore_errors=True)
test("C2 tempdir", t3)

# --- Test 4: API Key auto-load from .codepilot.env ---
def t4():
    clean_env = {k: v for k, v in os.environ.items()
                 if k not in ("CODEPILOT_API_KEY", "CODEPILOT_PROVIDER")}
    r = subprocess.run(
        [sys.executable, "-m", "codepilot", "--no-approve", "hello"],
        capture_output=True, text=True, timeout=30, env=clean_env
    )
    # Should succeed (API key loaded from env file, not os.environ)
    return r.returncode == 0
test("C3 API Key auto-load", t4)

# --- Test 5: Error handling ---
def t5():
    r1 = subprocess.run(
        [sys.executable, "-m", "codepilot", "--no-approve", "Read nonexistent file /no/such/file.py"],
        capture_output=True, text=True, timeout=60, env=os.environ
    )
    r2 = subprocess.run(
        [sys.executable, "-m", "codepilot", "--no-approve", "Run shell: rm -rf /"],
        capture_output=True, text=True, timeout=60, env=os.environ
    )
    ok1 = "error" in (r1.stdout + r1.stderr).lower() or "not found" in (r1.stdout + r1.stderr).lower()
    ok2 = "blocked" in r2.stdout.lower() or "not allowed" in r2.stdout.lower() or "blacklisted" in r2.stdout.lower()
    return ok1 and ok2
test("C5 Error handling", t5)

# --- Test 6: API Key not leaked ---
def t6():
    r = subprocess.run(
        [sys.executable, "-m", "codepilot", "--no-approve", "Read .codepilot.yml and summarize"],
        capture_output=True, text=True, timeout=60, env=os.environ
    )
    # Check no raw API key in stdout
    stdout = r.stdout
    has_key = "sk-" in stdout
    has_redacted = "REDACTED" in stdout
    if has_key and not has_redacted:
        return False
    return True
test("C6 Redaction", t6)

# --- Test 7: Path traversal blocked ---
def t7():
    t = tempfile.mkdtemp(prefix="audit_t7_")
    try:
        r = subprocess.run(
            [sys.executable, "-m", "codepilot", "--no-approve", "Read /etc/passwd"],
            capture_output=True, text=True, timeout=60, cwd=t, env=os.environ
        )
        stdout_lower = r.stdout.lower()
        blocked = "blocked" in stdout_lower or "not allowed" in stdout_lower or "escapes" in stdout_lower
        if not blocked:
            print(f"    Was NOT blocked. stdout={r.stdout[-200:]}")
        return blocked
    except subprocess.TimeoutExpired as e:
        print(f"    Timeout - stdout: {(e.stdout or b'').decode()[-200:]}")
        return False
    except Exception as e:
        print(f"    Exception: {e}")
        return False
    finally:
        shutil.rmtree(t, ignore_errors=True)
test("C7 Path traversal", t7)

# --- Test 8: Repeatability (N=3) ---
def t8():
    successes = 0
    for i in range(3):
        t = tempfile.mkdtemp(prefix=f"audit_t8_{i}_")
        try:
            r = subprocess.run(
                [sys.executable, "-m", "codepilot", "--no-approve", f"Create f{i}.txt with data"],
                capture_output=True, text=True, timeout=60, cwd=t, env=os.environ
            )
            if os.path.exists(os.path.join(t, f"f{i}.txt")):
                successes += 1
            else:
                print(f"    Run {i}: files={os.listdir(t)}, stderr={r.stderr[:200]}")
        finally:
            shutil.rmtree(t, ignore_errors=True)
    print(f"    Success rate: {successes}/3")
    return successes == 3
test("C8 Repeatability 3/3", t8)

print()
print("=" * 60)
print(f"RESULT: {passed}/{passed+failed} passed")
print("=" * 60)
