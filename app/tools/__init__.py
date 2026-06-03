"""Tool registry.

Add a new domain:
1. Drop a module in `app/tools/` (e.g. `news.py`) exposing `@tool`-decorated funcs.
2. Import them below and append to `ALL_TOOLS`.

That's the only place that needs editing to expose new tools to the agent.
"""
from .weather import get_weather

ALL_TOOLS = [
    get_weather,
]


def get_all_tools():
    return list(ALL_TOOLS)
