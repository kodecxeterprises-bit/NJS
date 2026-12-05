#!/usr/bin/env python3
"""Build a compact Nigeria-only Overture Places index for NJS static assets."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

import duckdb

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "data" / "overture-ng.json"
MAX_BYTES = 24 * 1024 * 1024
# Nigeria-wide bounding box: west, south, east, north.
BBOX = (2.6, 4.2, 14.7, 13.9)


def latest_release() -> str:
    request = Request(
        "https://stac.overturemaps.org/catalog.json",
        headers={"User-Agent": "NJS-Overture-Index/1.0"},
    )
    with urlopen(request, timeout=30) as response:
        catalog = json.load(response)
    release = catalog.get("latest")
    if not isinstance(release, str) or not release:
        raise RuntimeError("Overture STAC did not provide a latest release.")
    return release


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
        LIMIT 100000
        """,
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
            "operatingStatus": str(operating_status) if operating_status else None,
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
