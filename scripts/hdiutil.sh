#!/bin/bash
# Tauri CLI 2.13 vendors create-dmg 1.2.1, whose short detach retries fail
# on busy CI runners. Follow create-dmg's upstream fix (PR #198): capture
# output to a regular file and retry Resource busy regardless of exit code.
if [[ "${1:-}" != detach ]]; then
    /usr/bin/hdiutil "$@"
    exit $?
fi

detach_log=$(mktemp "${TMPDIR:-/tmp}/mdeditor-hdiutil.XXXXXXXX") || exit 1
trap 'rm -f "$detach_log"' EXIT
for detach_attempt in 1 2 3 4 5; do
    if /usr/bin/hdiutil "$@" >"$detach_log" 2>&1; then
        cat "$detach_log"
        exit 0
    else
        detach_status=$?
    fi
    cat "$detach_log"
    if ! grep -q 'Resource busy' "$detach_log" || (( detach_attempt == 5 )); then
        exit "$detach_status"
    fi
    echo "Disk image is busy; retrying detach ($detach_attempt/5)." >&2
    sleep "$((2 ** detach_attempt))"
done
