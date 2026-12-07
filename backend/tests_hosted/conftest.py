import os

# Never let a developer's real keys or .env leak into the tests.
for k in ("GEMINI_API_KEY", "GROQ_API_KEY"):
    os.environ[k] = ""
os.environ.setdefault("WARMUP_ON_START", "false")
