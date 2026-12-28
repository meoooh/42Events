"""Record the source checkout for the popup in a package or unpacked build."""
from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parents[1]


def revision():
    return subprocess.check_output(["git", "rev-parse", "--short=7", "HEAD"], cwd=ROOT, text=True).strip()


if __name__ == "__main__":
    (ROOT / "revision.txt").write_text(revision() + "\n")
