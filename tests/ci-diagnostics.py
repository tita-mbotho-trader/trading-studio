"""Print bounded sanitized diagnostic lines from disposable local CLI logs only."""
import re
import sys
from pathlib import Path

for line in Path(sys.argv[1]).read_text(errors="replace").splitlines()[-80:]:
    # Never print credentials or environment variables (even the disposable local ones).
    line = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", line)
    line = re.sub(r"(?i)(?:postgres(?:ql)?|https?)://[^\s'\"]+", "[redacted-url]", line)
    line = re.sub(r"eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,2}|sb_(?:secret|publishable)_[A-Za-z0-9_-]+", "[redacted-key]", line)
    if re.search(r"password|service.role.key|jwt.secret|access.token|authorization|api.key|secret.key|publishable.key|credential|anon.key|s3.access|s3.secret", line, re.I):
        # Function signatures contain intent tokens, not authentication secrets, but keep the log fail-closed.
        continue
    print(line[:800])
