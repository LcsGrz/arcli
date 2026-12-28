#!/usr/bin/env python3
"""Ejecuta un guion de docs/assets/tapes en una terminal y lo graba como asciicast v2 (.cast).

VHS no exporta .cast: esto entiende solo lo que usan esos guiones (ver `parse`) y corta ante cualquier otra cosa. Lo
corre scripts/demo/record.sh, que prepara el HOME temporal y el CUIT a tapar:

    python3 scripts/demo/tape-to-cast.py <guion.tape> [<salida.cast>]

Sin salida, escribe al lado del GIF del `Output` del guion; los que no sacan un GIF se saltean. Solo macOS y Linux.
"""

import codecs
import fcntl
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import sys
import termios
import time

KEYS = {
    "Enter": "\r",
    "Escape": "\x1b",
    "Space": " ",
    "Up": "\x1b[A",
    "Down": "\x1b[B",
    "Right": "\x1b[C",
    "Left": "\x1b[D",
}
# Los que solo cambian cómo se ve el GIF: el .cast toma los colores y la fuente de quien lo reproduce.
IGNORED_SETTINGS = {"Theme"}
SETTINGS = {"Shell", "FontSize", "Width", "Height", "Padding", "TypingSpeed", "WindowBar"} | IGNORED_SETTINGS
# Lo que borra la pantalla (`clear`): lo oculto antes de esto no se ve y puede tener el prompt de la máquina.
CLEAR = re.compile(r"\x1b\[[23]J")
WINDOW_BAR_PX = 30
# El ancho de las cajas de ARCLI (`CONTENT_WIDTH` en src/ui/theme/theme.ts): con más columnas sobra lugar a la derecha y
# la demo se ve corrida en el sitio.
MAX_COLUMNS = 92


class TapeError(Exception):
    pass


def seconds(text):
    match = re.fullmatch(r"(\d+(?:\.\d+)?)(ms|s)", text)
    if not match:
        raise TapeError(f"duración no soportada: {text}")
    return float(match[1]) / (1000 if match[2] == "ms" else 1)


def parse(source, name):
    """Los pasos del guion como (`verbo`, valor), más sus `Set` y su `Output`."""
    steps, settings, output = [], {}, None
    for number, line in enumerate(source.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        tokens = re.findall(r'"[^"]*"|\S+', line)
        try:
            while tokens:
                command = tokens.pop(0)
                if command == "Output":
                    output = tokens.pop(0)
                elif command == "Require":
                    program = tokens.pop(0)
                    if not shutil.which(program):
                        raise TapeError(f"falta {program}")
                elif command == "Set":
                    key, value = tokens.pop(0), tokens.pop(0).strip('"')
                    if key not in SETTINGS:
                        raise TapeError(f"Set {key} no está soportado")
                    if key == "Shell" and value != "bash":
                        raise TapeError("solo Set Shell bash")
                    settings[key] = value
                elif command == "Type":
                    text = tokens.pop(0)
                    if len(text) < 2 or text[0] != '"' or text[-1] != '"':
                        raise TapeError("Type lleva el texto entre comillas dobles")
                    steps.append(("type", text[1:-1]))
                elif command == "Sleep":
                    steps.append(("sleep", seconds(tokens.pop(0))))
                elif command in ("Hide", "Show"):
                    steps.append((command.lower(), None))
                elif command in KEYS:
                    count = int(tokens.pop(0)) if tokens and tokens[0].isdigit() else 1
                    steps.extend([("key", KEYS[command])] * count)
                else:
                    raise TapeError(f"comando no soportado: {command}")
        except IndexError:
            raise TapeError(f"{name}:{number}: a {command} le falta un valor") from None
        except TapeError as error:
            raise TapeError(f"{name}:{number}: {error}") from None
    return steps, settings, output


def terminal_size(settings):
    """Columnas y filas que entran en la ventana de VHS de esas medidas, sin pasar el ancho de ARCLI."""
    font = float(settings.get("FontSize", 22))
    padding = 2 * float(settings.get("Padding", 60))
    bar = WINDOW_BAR_PX if "WindowBar" in settings else 0
    cols = int((float(settings.get("Width", 1200)) - padding) / (font * 0.6))
    rows = int((float(settings.get("Height", 600)) - padding - bar) / (font * 1.2))
    return min(cols, MAX_COLUMNS), rows


class Terminal:
    """Un bash en un pty, con lo que escribe anotado en el tiempo. Lo de `Hide` no ocupa tiempo."""

    def __init__(self, cols, rows, env):
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
            os.execvpe("bash", ["bash", "--norc", "--noprofile", "-i"], env)
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self.events = []
        self.hidden = None
        self.buffer = ""
        self.start = time.monotonic()

    def now(self):
        return round((self.hidden or time.monotonic()) - self.start, 3)

    def wait(self, duration):
        end = time.monotonic() + duration
        while (left := end - time.monotonic()) > 0:
            if not select.select([self.fd], [], [], left)[0]:
                continue
            try:
                data = os.read(self.fd, 65536)
            except OSError:
                time.sleep(left)
                return
            self.record(self.decoder.decode(data))

    def record(self, text):
        if self.hidden:
            self.buffer += text
        elif text:
            self.events.append([self.now(), "o", text])

    def write(self, text):
        os.write(self.fd, text.encode())

    def hide(self):
        self.hidden = self.hidden or time.monotonic()

    def show(self):
        if not self.hidden:
            return
        self.start += time.monotonic() - self.hidden
        self.hidden = None
        clears = list(CLEAR.finditer(self.buffer))
        if clears:
            self.buffer = "\x1b[H\x1b[2J" + self.buffer[clears[-1].end() :]
        self.record(self.buffer)
        self.buffer = ""

    def close(self):
        os.kill(self.pid, signal.SIGKILL)
        os.waitpid(self.pid, 0)
        os.close(self.fd)


def shell_env():
    """Lo justo del entorno: nada que apunte a la config real (`ARCLI_CONFIG_DIR`, `XDG_*`) ni nombre esta máquina."""
    demo_home = os.environ.get("ARCLI_DEMO_HOME")
    if not demo_home:
        raise TapeError("falta ARCLI_DEMO_HOME: correr con scripts/demo/record.sh")
    env = {key: os.environ[key] for key in ("PATH", "ARCLI_DEMO_HOME", "ARCLI_REPO", "ARCLI_DEMO_CUIT") if key in os.environ}
    env.update(
        BASH_SILENCE_DEPRECATION_WARNING="1",
        COLORTERM="truecolor",
        HOME=demo_home,
        LC_ALL="en_US.UTF-8",
        PS1="$ ",
        TERM="xterm-256color",
    )
    return env


def private_data(text):
    """Qué dato de esta máquina aparece en la grabación, o `None`. El CUIT lo tapa mask-cuit.mjs: esto lo controla."""
    plain = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
    cuit = re.sub(r"\D", "", os.environ.get("ARCLI_DEMO_CUIT", ""))
    checks = {
        "el CUIT": [cuit, f"{cuit[:2]}-{cuit[2:10]}-{cuit[10:]}"] if len(cuit) == 11 else [],
        "una carpeta de esta máquina": [
            os.environ.get("HOME"),
            os.environ.get("ARCLI_DEMO_HOME"),
            os.environ.get("ARCLI_REPO"),
        ],
    }
    return next((what for what, values in checks.items() if any(value and value in plain for value in values)), None)


def record(steps, settings):
    cols, rows = terminal_size(settings)
    speed = seconds(settings.get("TypingSpeed", "50ms"))
    terminal = Terminal(cols, rows, shell_env())
    try:
        for verb, value in steps:
            if verb == "type":
                for char in value:
                    terminal.write(char)
                    terminal.wait(speed)
            elif verb == "key":
                terminal.write(value)
                terminal.wait(speed)
            elif verb == "sleep":
                terminal.wait(value)
            elif verb == "hide":
                terminal.hide()
            else:
                terminal.show()
        # Un evento vacío: así la última pausa también dura en la reproducción.
        if not terminal.hidden:
            terminal.events.append([terminal.now(), "o", ""])
    finally:
        terminal.close()
    return {"version": 2, "width": cols, "height": rows}, terminal.events


def main(tape, target=None):
    with open(tape, encoding="utf-8") as file:
        steps, settings, output = parse(file.read(), os.path.basename(tape))
    if target is None:
        if not output or not output.endswith(".gif"):
            print(f"{tape}: no saca un GIF, no lleva .cast")
            return
        target = output[: -len(".gif")] + ".cast"
    header, events = record(steps, settings)
    found = private_data("".join(event[2] for event in events))
    if found:
        raise TapeError(f"{tape}: la grabación muestra {found}; no se escribió {target}")
    with open(target, "w", encoding="utf-8") as file:
        for line in (header, *events):
            file.write(json.dumps(line, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    try:
        main(*sys.argv[1:])
    except TapeError as error:
        sys.exit(str(error))
