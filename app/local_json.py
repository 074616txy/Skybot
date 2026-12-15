import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile


def save(path: Path, data):
    raw = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
    tmp = NamedTemporaryFile(dir=path.parent, delete=False)
    temp = Path(tmp.name)
    try:
        with tmp:
            tmp.write(raw)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)
