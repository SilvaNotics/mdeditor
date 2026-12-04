"""Exercise the CI detach workaround without mounting a real disk image."""

import pathlib
import subprocess
import unittest


SCRIPT = pathlib.Path(__file__).with_name("hdiutil.sh")


class DetachTests(unittest.TestCase):
    def run_shim(self, failures, code=16, message="Resource busy", command="detach"):
        return subprocess.run(
            ["bash", "-c", r'''
attempt=0
function /usr/bin/hdiutil() {
    attempt=$((attempt + 1))
    printf 'call:%s:%s\n' "$attempt" "$*" >&2
    if [[ "$1" != detach ]]; then return 0; fi
    [[ -f /dev/stdout ]] || { echo 'output is not a regular file'; return 90; }
    if (( attempt <= failures )); then echo "$message" >&2; return "$code"; fi
    echo detached
}
function sleep() { printf 'wait:%s\n' "$1" >&2; }
failures=$2 code=$3 message=$4
source "$1" "$5" /dev/disk2
''', "test", str(SCRIPT), str(failures), str(code), message, command],
            capture_output=True, text=True, check=False,
        )

    def test_recovers_after_old_three_attempt_limit(self):
        result = self.run_shim(3)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("detached", result.stdout)
        self.assertIn("wait:8", result.stderr)

    def test_resource_busy_with_exit_two_is_retried(self):
        result = self.run_shim(1, code=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("detached", result.stdout)

    def test_other_errors_keep_original_status_without_retry(self):
        result = self.run_shim(10, code=7, message="no such disk")
        self.assertEqual(result.returncode, 7)
        self.assertNotIn("wait:", result.stderr)

    def test_persistent_busy_stops_and_reports_failure(self):
        result = self.run_shim(10)
        self.assertEqual(result.returncode, 16)
        self.assertIn("call:5:detach /dev/disk2", result.stdout)
        self.assertNotIn("call:6:", result.stdout)

    def test_other_operations_are_forwarded(self):
        result = self.run_shim(0, command="info")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("call:1:info /dev/disk2", result.stderr)


if __name__ == "__main__":
    unittest.main()
