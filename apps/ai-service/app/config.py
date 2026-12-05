import os
from pathlib import Path

from dotenv import dotenv_values


def load_gemini_env() -> None:
    project_root = Path(__file__).resolve().parents[3]
    for env_file in (project_root / ".env.mysql.local", project_root / ".env"):
        values = dotenv_values(env_file)
        for key in (
            "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_TUNED_ENDPOINT",
            "QDRANT_URL", "QDRANT_LOCAL_PATH", "QDRANT_COLLECTION", "EMBEDDING_MODEL",
        ):
            if value := values.get(key):
                os.environ.setdefault(key, value)
