#!/usr/bin/env python3
"""Exercise the real CLI through a POSIX pseudo terminal (stdlib only)."""
import errno
import fcntl
import os
import pty
from pathlib import Path
import select
import shlex
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time


UTF8_LOCALE = "en_US.UTF-8" if sys.platform == "darwin" else "C.UTF-8"


def terminal_settings(fd):
    settings = termios.tcgetattr(fd)
    if sys.platform == "darwin":
        # XNU sets PENDIN when ICANON is restored and clears it on the next read.
        # This is pending-input state, not a leaked terminal configuration.
        settings[3] &= ~termios.PENDIN
    return settings


class Terminal:
    def __init__(self, binary, path, command="edit", width=80, height=24,
                 term="xterm-256color"):
        self.master, self.slave = os.openpty()
        self.original = terminal_settings(self.slave)
        fcntl.ioctl(self.slave, termios.TIOCSWINSZ,
                    struct.pack("HHHH", height, width, 0, 0))
        self.output = bytearray()
        self.process = subprocess.Popen(
            [binary, command, str(path)], stdin=self.slave,
            stdout=self.slave, stderr=self.slave,
            env={**os.environ, "TERM": term, "LC_ALL": UTF8_LOCALE},
        )

    def read(self, timeout=0.2):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            ready, _, _ = select.select([self.master], [], [],
                                        max(0, deadline - time.monotonic()))
            if not ready:
                break
            try:
                data = os.read(self.master, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not data:
                break
            self.output.extend(data)
        return bytes(self.output)

    def until(self, text, timeout=8):
        deadline = time.monotonic() + timeout
        encoded = text.encode()
        while time.monotonic() < deadline:
            if encoded in self.read(0.05):
                return
            assert self.process.poll() is None, (
                f"CLI exited before {text!r}: {self.output!r}")
        raise AssertionError(f"No {text!r} in terminal output: {self.output!r}")

    def send(self, keys):
        os.write(self.master, keys.encode() if isinstance(keys, str) else keys)
        self.read(0.08)

    def resize(self, width, height):
        fcntl.ioctl(self.slave, termios.TIOCSWINSZ,
                    struct.pack("HHHH", height, width, 0, 0))
        self.process.send_signal(signal.SIGWINCH)
        self.read(0.1)

    def wait(self):
        self.read(0.1)
        code = self.process.wait(timeout=8)
        self.read(0.05)
        assert code == 0, (code, self.output)
        restored = terminal_settings(self.slave)
        assert restored == self.original, (
            f"Terminal mode leaked: original={self.original!r}, restored={restored!r}")

    def close(self):
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=3)
        os.close(self.master)
        os.close(self.slave)


def suspend_resume(binary, note):
    """Use a controlling terminal with a shell to exercise real job control."""
    pid, master = pty.fork()
    if not pid:
        os.environ.update(TERM="xterm-256color", LC_ALL=UTF8_LOCALE,
                          PS1="JOB_READY> ")
        os.execl("/bin/bash", "bash", "--noprofile", "--norc", "--noediting", "-i")
    output = bytearray()

    def read():
        if select.select([master], [], [], 0.05)[0]:
            data = os.read(master, 65536)
            if not data:
                raise AssertionError("Job-control shell exited early")
            output.extend(data)

    def until(value):
        deadline = time.monotonic() + 8
        while value not in output and time.monotonic() < deadline:
            read()
        assert value in output, bytes(output)
        output.clear()

    try:
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
        until(b"JOB_READY>")
        original = terminal_settings(master)
        command = f"{shlex.quote(binary)} {shlex.quote(str(note))}\n"
        os.write(master, command.encode())
        until(b"NORMAL")
        os.write(master, b"iSaved \x1a")
        until(b"Stopped")
        assert terminal_settings(master) == original, "Suspend leaked terminal mode"
        assert note.read_text() == "original\n"
        os.write(master, b"fg\n")
        until(b"INSERT")
        os.write(master, b"\x1b:wq\r")
        until(b"JOB_READY>")
        assert note.read_text() == "Saved original\n", note.read_bytes()
        assert terminal_settings(master) == original, "Resume/exit leaked terminal mode"
        os.write(master, b"exit\n")
        # Keep draining the PTY while Bash exits; a full output queue can block it.
        deadline = time.monotonic() + 8
        while True:
            exited, status = os.waitpid(pid, os.WNOHANG)
            if exited:
                break
            assert time.monotonic() < deadline, f"Shell did not exit: {bytes(output)!r}"
            if select.select([master], [], [], 0.05)[0]:
                try:
                    output.extend(os.read(master, 65536))
                except OSError as error:
                    if error.errno != errno.EIO:
                        raise
        assert os.waitstatus_to_exitcode(status) == 0
    finally:
        try:
            os.killpg(pid, signal.SIGHUP)
        except ProcessLookupError:
            pass
        os.close(master)


def run(binary):
    with tempfile.TemporaryDirectory(prefix="mdeditor-pty-") as directory:
        note = Path(directory) / "中文 note.md"
        original = b"\xef\xbb\xbf# Title\r\n\r\nBody\r\n"
        note.write_bytes(original)
        terminal = Terminal(binary, note)
        try:
            terminal.until("NORMAL")
            terminal.send("iHello ")
            terminal.send(b"\x1b")
            terminal.send(":q\r")
            assert terminal.process.poll() is None, "Dirty :q discarded edits"
            terminal.resize(24, 10)
            terminal.send(":wq\r")
            terminal.wait()
            assert note.read_bytes() == b"\xef\xbb\xbfHello # Title\r\n\r\nBody\r\n"
        finally:
            terminal.close()

        note.write_text("alpha beta\n", encoding="utf-8")
        terminal = Terminal(binary, note)
        try:
            terminal.until("NORMAL")
            terminal.send("i")
            terminal.send(b"\x1b[200~\xe4\xb8\xad\xe6\x96\x87\n:quit!\x1b[201~")
            terminal.send(b"\x1b")
            terminal.send(":wq\r")
            terminal.wait()
            assert note.read_text() == "中文\n:quit!alpha beta\n", note.read_bytes()
        finally:
            terminal.close()

        terminal = Terminal(binary, note, command="view")
        try:
            terminal.until("NORMAL")
            terminal.send("ixdd")
            terminal.send(b"\x1b")
            terminal.send(":q\r")
            terminal.wait()
            assert note.read_text() == "中文\n:quit!alpha beta\n", "Read-only view mutated file"
        finally:
            terminal.close()

        note.write_text("original\n", encoding="utf-8")
        terminal = Terminal(binary, note)
        try:
            terminal.until("NORMAL")
            terminal.send("iMine ")
            terminal.send(b"\x1b")
            note.write_text("external\n", encoding="utf-8")
            terminal.send(":w\r")
            assert note.read_text() == "external\n", "Save overwrote external edit"
            terminal.send(":w!\r")
            assert note.read_text() == "Mine original\n", "Explicit overwrite did not save"
            terminal.send("A Keep")
            terminal.process.send_signal(signal.SIGINT)
            terminal.read(0.2)
            assert terminal.process.poll() is None, "SIGINT discarded the open editor"
            terminal.send(":w\r")
            assert note.read_text() == "Mine original Keep\n", note.read_bytes()
            terminal.process.terminate()
            terminal.wait()
        finally:
            terminal.close()

        note.write_text("original\n", encoding="utf-8")
        terminal = Terminal(binary, note)
        try:
            terminal.until("NORMAL")
            terminal.send(":help\r")
            terminal.send(b"\x1b[200~X\x1b[201~")
            terminal.send("q:q\r")
            terminal.wait()
            assert note.read_text() == "original\n", "Paste changed document behind help"
        finally:
            terminal.close()

        terminal = Terminal(binary, note)
        try:
            terminal.until("NORMAL")
            terminal.send("iKeep ")
            terminal.send(b"\x1b")
            terminal.send(b"\x1b[200~pending")
            terminal.process.send_signal(signal.SIGINT)
            terminal.read(0.1)
            terminal.send(b"\x1b:q!\r\x1b[201~")
            assert terminal.process.poll() is None, "Canceled paste executed its remainder"
            terminal.send(":wq\r")
            terminal.wait()
            assert note.read_text() == "Keep original\n", note.read_bytes()
        finally:
            terminal.close()

        note.write_text("original\n", encoding="utf-8")
        suspend_resume(binary, note)

        terminal = Terminal(binary, note, term="vt100")
        try:
            terminal.until("NORMAL")
            terminal.send("iMonochrome ")
            terminal.send(b"\x1b")
            terminal.send(":wq\r")
            terminal.wait()
            assert note.read_text() == "Monochrome Saved original\n"
        finally:
            terminal.close()
    print("PTY: edits, BOM/CRLF, dirty quit, resize, paste, read-only, conflicts, "
          "SIGINT, suspend/resume, monochrome and terminal restoration passed")


if __name__ == "__main__":
    run(str(Path(sys.argv[1]).resolve()))
