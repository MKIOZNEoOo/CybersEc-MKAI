from pathlib import Path

from setuptools import setup


BASE_DIR = Path(__file__).resolve().parent


def read_requirements() -> list[str]:
    req_path = BASE_DIR / "requirements.txt"
    if not req_path.exists():
        return []
    requirements = []
    for line in req_path.read_text().splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        requirements.append(stripped)
    return requirements


setup(
    name="ai-mkcore",
    version="0.1.0",
    description="Local web UI with Ollama proxy for aiMKcore.",
    py_modules=["aiMKcore"],
    install_requires=read_requirements(),
    python_requires=">=3.9",
    entry_points={"console_scripts": ["ai-mkcore=aiMKcore:main"]},
)
