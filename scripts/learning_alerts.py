"""Operator output for scheduled recording. Keep stdout reserved for JSON records."""
import sys


def annotate(level, message):
    """Callers supply fixed text, validated codes and counts only."""
    if level not in ("notice", "warning", "error"):
        raise ValueError("invalid_annotation_level")
    message = message.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::{level}::SelfLearning {message}", file=sys.stderr, flush=True)


def summary(path, title, lines):
    if not path:
        return
    try:
        with open(path, "a", encoding="utf-8") as output:
            output.write(f"### SelfLearning · {title}\n\n" + "\n\n".join(lines) + "\n\n")
    except (OSError, ValueError):
        annotate("warning", "could not write the GitHub summary.")
