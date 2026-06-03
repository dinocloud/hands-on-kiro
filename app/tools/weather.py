"""Weather domain tools.

The implementation is mocked on purpose: during the demo, swap this for a
real HTTP call (e.g. open-meteo) to show a tool changing live without
touching infra.
"""
from strands import tool


@tool
def get_weather(city: str) -> dict:
    """Get the current weather for a city.

    Args:
        city: City name, e.g. "Buenos Aires".

    Returns:
        Dict with city, temperature_c, condition, source.
    """
    # MOCK -- replace with a real API call during the live demo.
    return {
        "city": city,
        "temperature_c": 22,
        "condition": "partly cloudy",
        "source": "mock",
    }
