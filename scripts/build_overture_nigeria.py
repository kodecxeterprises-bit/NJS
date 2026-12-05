#!/usr/bin/env python3
"""Build country-sharded global Overture Places indexes for NJS static assets.

The global Places GeoParquet is scanned once. Each country receives a compact
JSON shard; Nigeria retains its larger legacy cap and /data/overture-ng.json
compatibility copy. No R2 bucket or paid maps API is used.
"""
import json
import re
import shutil
import time
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import duckdb

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "public" / "data"
SHARD_DIR = DATA_DIR / "overture"
MANIFEST = DATA_DIR / "overture-index.json"
LEGACY_NIGERIA = DATA_DIR / "overture-ng.json"
MAX_BYTES = 24 * 1024 * 1024  # Stay below Cloudflare's 25 MiB per-file limit.
MAX_RECORDS_PER_COUNTRY = 1500
MAX_RECORDS_NIGERIA = 70000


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
    for attempt in range(4):
        try:
            release = _fetch_json(catalog_url).get("latest")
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

    for calendar_url in (
        "https://docs.overturemaps.org/release-calendar.json",
        "https://cdn.jsdelivr.net/gh/OvertureMaps/docs@main/static/release-calendar.json",
    ):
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
                print(f"Using release-calendar fallback: {selected['dataVersion']}")
                return selected["dataVersion"]
        except (HTTPError, URLError, TimeoutError, OSError, ValueError) as error:
            last_error = error
            print(f"Release calendar fallback failed at {calendar_url}: {error}")

    raise RuntimeError(f"Could not determine an Overture release. Last error: {last_error}")


def encode_payload(release: str, country: str, records: list[dict]) -> bytes:
    payload = {
        "source": "Overture Maps Places",
        "release": release,
        "country": country,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "count": len(records),
        "records": records,
        "attribution": "Overture Maps Foundation; see https://docs.overturemaps.org/",
    }
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def main() -> None:
    release = latest_release()
    parquet = f"s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*"
    con = duckdb.connect()
    con.execute("INSTALL httpfs")
    con.execute("LOAD httpfs")
    con.execute("SET s3_region='us-west-2'")
    print("Scanning Overture Places once and retaining a bounded set per country...")
    rows = con.execute(
        """
        SELECT
          addresses[1].country AS country,
          id,
          names.primary AS name,
          basic_category AS category,
          addresses[1].freeform AS address,
          addresses[1].locality AS locality,
          addresses[1].region AS region,
          websites[1] AS website,
          phones[1] AS phone,
          confidence
        FROM read_parquet(?, hive_partitioning=true)
        WHERE addresses[1].country IS NOT NULL
          AND regexp_matches(addresses[1].country, '^[A-Z]{2}$')
          AND names.primary IS NOT NULL
          AND length(trim(names.primary)) > 1
          AND (operating_status IS NULL OR operating_status <> 'permanently_closed')
        QUALIFY row_number() OVER (
          PARTITION BY addresses[1].country
          ORDER BY confidence DESC NULLS LAST, id
        ) <= CASE WHEN addresses[1].country = 'NG'
                  THEN ? ELSE ? END
        ORDER BY country, confidence DESC NULLS LAST
        """,
        [parquet, MAX_RECORDS_NIGERIA, MAX_RECORDS_PER_COUNTRY],
    ).fetchall()
    con.close()

    grouped: dict[str, list[dict]] = {}
    for row in rows:
        country, place_id, name, category, address, locality, region, website, phone, confidence = row
        if not isinstance(country, str) or not re.fullmatch(r"[A-Z]{2}", country):
            continue
        grouped.setdefault(country, []).append({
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

    if "NG" not in grouped:
        raise RuntimeError("The global Overture query returned no Nigeria records; refusing to replace the working index.")

    SHARD_DIR.mkdir(parents=True, exist_ok=True)
    for old_shard in SHARD_DIR.glob("*.json"):
        old_shard.unlink()

    generated_at = datetime.now(timezone.utc).isoformat()
    countries = []
    total_records = 0
    total_bytes = 0
    for country in sorted(grouped):
        records = grouped[country]
        encoded = encode_payload(release, country, records)
        if len(encoded) > MAX_BYTES:
            raise RuntimeError(
                f"{country} shard is {len(encoded) / 1024 / 1024:.1f} MiB; "
                "refusing to publish a file above the 24 MiB safety cap."
            )
        shard_path = SHARD_DIR / f"{country}.json"
        shard_path.write_bytes(encoded)
        if country == "NG":
            LEGACY_NIGERIA.write_bytes(encoded)
        countries.append({
            "code": country,
            "count": len(records),
            "file": f"overture/{country}.json",
            "bytes": len(encoded),
        })
        total_records += len(records)
        total_bytes += len(encoded)
        print(f"Created {shard_path.relative_to(ROOT)}: {len(records)} records, {len(encoded) / 1024:.1f} KiB")

    manifest = {
        "source": "Overture Maps Places",
        "release": release,
        "generatedAt": generated_at,
        "countryCount": len(countries),
        "totalRecords": total_records,
        "countries": countries,
        "attribution": "Overture Maps Foundation; see https://docs.overturemaps.org/",
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(
        f"Created global manifest for {len(countries)} countries and {total_records} places "
        f"({total_bytes / 1024 / 1024:.1f} MiB of country shards)."
    )


if __name__ == "__main__":
    main()
