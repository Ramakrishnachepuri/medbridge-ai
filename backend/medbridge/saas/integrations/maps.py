"""Clinic map links (SAAS_MAPS_ADAPTER). No geocoding and no map tiles are fetched by the server.

* ``osm_link`` (functional, default): a link to openstreetmap.org for coordinates the clinic record
  already holds (synthetic seed), with the attribution OpenStreetMap asks for. Nothing is sent to
  OpenStreetMap by the server; the person's browser opens the link only if they tap it. Live search
  through the public Nominatim service is deliberately not built (its policy: max 1 request per
  second, no personal data, no autocomplete: https://operations.osmfoundation.org/policies/nominatim/).
* ``mock`` (demo/test only): a link to an example.test address.
"""

from __future__ import annotations

from dataclasses import dataclass

from ..adapters import AdapterRefused

ATTRIBUTION = "\u00a9 OpenStreetMap contributors"


def _coords(lat: float, lon: float) -> tuple[float, float]:
    try:
        lat, lon = float(lat), float(lon)
    except (TypeError, ValueError) as e:
        raise AdapterRefused("invalid_coordinates") from e
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise AdapterRefused("invalid_coordinates")
    return round(lat, 5), round(lon, 5)


@dataclass
class OsmLink:
    name: str = "osm_link"

    def link(self, lat: float, lon: float, zoom: int = 17) -> dict:
        lat, lon = _coords(lat, lon)
        z = max(3, min(int(zoom), 19))
        return {"url": f"https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map={z}/{lat}/{lon}", "attribution": ATTRIBUTION, "provider": self.name}


@dataclass
class MockMaps:
    name: str = "mock"

    def link(self, lat: float, lon: float, zoom: int = 17) -> dict:
        lat, lon = _coords(lat, lon)
        return {"url": f"https://maps.example.test/?lat={lat}&lon={lon}", "attribution": "[MOCK]", "provider": self.name}


def make(name: str, env: str):
    return OsmLink() if name == "osm_link" else MockMaps()
