#!/usr/bin/env python3
"""Build a compact Nigeria-only Overture Places index for NJS static assets."""
import json
import os
import time
from datetime import date
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import duckdb

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "data" / "overture-ng.json"
MAX_BYTES = 24 * 1024 * 1024
MAX_RECORDS = 70000
# Nigeria-wide bounding box: west, south, east, north.
BBOX = (2.6, 4.2, 14.7, 13.9)


def _fetch_json(url: str) -> dict:
    request = Request(
        url,
        headers={
            "User-Agent": "NJS-Overture-Index/1.0 (+https://github.com/kodecxeterprises-bit/NJS)",
            "Accept": "application/json",
        },
    )
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def latest_release() -> str:
    catalog_url = "https://stac.overturemaps.org/catalog.json"
    last_error = None

    # STAC is authoritative. Retry temporary throttling and network failures.
    for attempt in range(4):
        try:
            catalog = _fetch_json(catalog_url)
            release = catalog.get("latest")
            if isinstance(release, str) and release:
                print(f"Using latest Overture STAC release: {release}")
                return release
            raise RuntimeError("Overture STAC did not provide a latest release.")
        except HTTPError as error:
            last_error = error
            if error.code != 429 and error.code < 500:
                break
            retry_after = error.headers.get("Retry-After")
            delay = int(retry_after) if retry_after and retry_after.isdigit() else 2 ** (attempt + 1)
            if attempt < 3:
                print(f"STAC returned HTTP {error.code}; retrying in {delay}s.")
                time.sleep(min(delay, 30))
        except (URLError, TimeoutError, OSError, ValueError) as error:
            last_error = error
            if attempt < 3:
                delay = 2 ** (attempt + 1)
                print(f"STAC lookup failed ({error}); retrying in {delay}s.")
                time.sleep(delay)

    # Fallback: Overture's published release calendar, mirrored on jsDelivr.
    calendar_urls = [
        "https://docs.overturemaps.org/release-calendar.json",
        "https://cdn.jsdelivr.net/gh/OvertureMaps/docs@main/static/release-calendar.json",
    ]
    for calendar_url in calendar_urls:
        try:
            calendar = _fetch_json(calendar_url)
            today = date.today().isoformat()
            available = [
                item for item in calendar.get("releases", [])
                if isinstance(item, dict)
                and isinstance(item.get("date"), str)
                and item["date"] <= today
                and isinstance(item.get("dataVersion"), str)
                and item["dataVersion"]
            ]
            if available:
                selected = max(available, key=lambda item: item["date"])
                release = selected["dataVersion"]
                print(
                    f"STAC unavailable ({last_error}); using latest published "
                    f"release-calendar entry: {release} ({selected['date']})."
                )
                return release
        except (HTTPError, URLError, TimeoutError, OSError, ValueError) as error:
            last_error = error
            print(f"Release calendar fallback failed at {calendar_url}: {error}")

    raise RuntimeError(
        "Could not determine an Overture release from STAC or the release calendar. "
        f"Last error: {last_error}"
    )


def main() -> None:
    release = latest_release()
    parquet = (
        f"s3://overturemaps-us-west-2/release/{release}/"
        "theme=places/type=place/*"
    )
    west, south, east, north = BBOX
    con = duckdb.connect()
    con.execute("INSTALL httpfs")
    con.execute("LOAD httpfs")
    con.execute("SET s3_region='us-west-2'")
    rows = con.execute(
        """
        SELECT
          id,
          names.primary AS name,
          basic_category AS category,
          addresses[1].freeform AS address,
          addresses[1].locality AS locality,
          addresses[1].region AS region,
          websites[1] AS website,
          phones[1] AS phone,
          confidence,
          operating_status
        FROM read_parquet(?, hive_partitioning=true)
        WHERE bbox.xmin BETWEEN ? AND ?
          AND bbox.ymin BETWEEN ? AND ?
          AND addresses[1].country = 'NG'
          AND names.primary IS NOT NULL
          AND length(trim(names.primary)) > 1
          AND (operating_status IS NULL OR operating_status <> 'permanently_closed')
        ORDER BY confidence DESC NULLS LAST
        LIMIT {MAX_RECORDS}
        """.replace("LIMIT {MAX_RECORDS}", f"LIMIT {MAX_RECORDS}"),
        [parquet, west, east, south, north],
    ).fetchall()
    con.close()

    records = []
    for row in rows:
        place_id, name, category, address, locality, region, website, phone, confidence, operating_status = row
        records.append({
            "id": str(place_id),
            "name": str(name).strip(),
            "category": str(category).strip() if category else None,
            "address": str(address).strip() if address else None,
            "city": str(locality).strip() if locality else None,
            "region": str(region).strip() if region else None,
            "website": str(website).strip() if website else None,
            "phone": str(phone).strip() if phone else None,
            "confidence": float(confidence) if confidence is not None else None,
        })

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "source": "Overture Maps Places",
        "release": release,
        "country": "NG",
        "generatedAt": __import__("datetime").datetime.now(
            __import__("datetime").timezone.utc
        ).isoformat(),
        "count": len(records),
        "records": records,
        "attribution": "Overture Maps Foundation; see https://docs.overturemaps.org/",
    }
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > MAX_BYTES:
        raise RuntimeError(
            f"Nigeria index is {len(encoded) / 1024 / 1024:.1f} MiB; "
            "refusing to create a static asset above the 24 MiB safety cap."
        )
    OUTPUT.write_bytes(encoded)
    print(f"Created {OUTPUT} with {len(records)} places from Overture {release} "
          f"({len(encoded) / 1024 / 1024:.2f} MiB).")


if __name__ == "__main__":
    main()
