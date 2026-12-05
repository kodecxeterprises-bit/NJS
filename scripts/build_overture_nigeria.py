#!/usr/bin/env python3
"""Build bounded Overture Places country shards using spatial predicate pushdown.

Each country query filters Overture's bbox columns BEFORE selecting records.
This avoids the previous full-world window-function scan. The initial global
release covers a curated set of countries; more country bounds can be added
without changing the shard format or frontend.
"""
import json
import re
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
MAX_BYTES = 24 * 1024 * 1024
MAX_RECORDS_PER_COUNTRY = 1500
MAX_RECORDS_NIGERIA = 70000

# west, south, east, north. These rectangles are deliberately broad enough
# to cover each country's territory; Overture bbox columns enable row-group
# pruning before the country-code filter is applied.
COUNTRY_BOUNDS = {
    "NG": (2.6, 4.2, 14.7, 13.9),
    "GH": (-3.3, 4.5, 1.3, 11.2),
    "ZA": (16.4, -34.9, 32.9, -22.1),
    "KE": (33.9, -4.7, 41.9, 5.1),
    "EG": (24.7, 21.7, 36.9, 31.7),
    "MA": (-13.2, 27.6, -1.0, 35.9),
    "US": (-179.2, 18.9, -66.9, 71.5),
    "CA": (-141.0, 41.7, -52.6, 83.1),
    "GB": (-8.7, 49.8, 1.8, 60.9),
    "IE": (-10.7, 51.3, -5.9, 55.5),
    "DE": (5.8, 47.2, 15.1, 55.1),
    "FR": (-5.2, 41.3, 9.7, 51.2),
    "NL": (3.2, 50.7, 7.3, 53.7),
    "ES": (-9.3, 35.7, 4.4, 43.8),
    "IT": (6.6, 35.5, 18.8, 47.1),
    "TR": (25.6, 35.8, 44.8, 42.1),
    "AE": (51.5, 22.6, 56.4, 26.1),
    "SA": (34.5, 16.3, 55.7, 32.2),
    "IN": (68.1, 6.5, 97.4, 35.7),
    "JP": (122.9, 24.0, 153.9, 45.6),
    "KR": (124.6, 33.1, 131.9, 38.6),
    "SG": (103.6, 1.1, 104.1, 1.5),
    "AU": (112.9, -43.7, 153.6, -10.6),
    "NZ": (166.4, -47.3, 178.6, -34.4),
    "BR": (-73.9, -33.8, -34.7, 5.3),
    "MX": (-118.4, 14.5, -86.7, 32.7),
    "ID": (95.0, -11.0, 141.0, 6.1),
    "PH": (116.0, 4.5, 127.0, 21.2),
}

def _fetch_json(url: str) -> dict:
    request = Request(url, headers={
        "User-Agent": "NJS-Overture-Index/1.1 (+https://github.com/kodecxeterprises-bit/NJS)",
        "Accept": "application/json",
    })
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def latest_release() -> str:
    last_error = None
    for attempt in range(4):
        try:
            release = _fetch_json("https://stac.overturemaps.org/catalog.json").get("latest")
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
            print(f"Release calendar fallback failed: {error}")
    raise RuntimeError(f"Could not determine an Overture release. Last error: {last_error}")


def encode_payload(release: str, country: str, records: list[dict], generated_at: str) -> bytes:
    payload = {
        "source": "Overture Maps Places",
        "release": release,
        "country": country,
        "generatedAt": generated_at,
        "count": len(records),
        "records": records,
        "attribution": "Overture Maps Foundation; see https://docs.overturemaps.org/",
    }
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def main() -> None:
    release = latest_release()
    parquet = f"s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*"
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SHARD_DIR.mkdir(parents=True, exist_ok=True)

    con = duckdb.connect()
    con.execute("INSTALL httpfs")
    con.execute("LOAD httpfs")
    con.execute("SET s3_region='us-west-2'")
    con.execute("SET threads=2")
    con.execute("SET enable_progress_bar=true")

    generated_at = datetime.now(timezone.utc).isoformat()
    country_entries = []
    total_records = 0
    total_bytes = 0

    try:
        for country, (west, south, east, north) in COUNTRY_BOUNDS.items():
            cap = MAX_RECORDS_NIGERIA if country == "NG" else MAX_RECORDS_PER_COUNTRY
            print(
                f"Extracting {country}: bbox=({west}, {south}, {east}, {north}), "
                f"maximum={cap} records. Spatial filters are applied before country filtering.",
                flush=True,
            )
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
                WHERE bbox.xmin BETWEEN ? AND ?
                  AND bbox.ymin BETWEEN ? AND ?
                  AND addresses[1].country = ?
                  AND names.primary IS NOT NULL
                  AND length(trim(names.primary)) > 1
                  AND (operating_status IS NULL OR operating_status <> 'permanently_closed')
                LIMIT ?
                """,
                [parquet, west, east, south, north, country, cap],
            ).fetchall()

            records = []
            for row in rows:
                found_country, place_id, name, category, address, locality, region, website, phone, confidence = row
                if found_country != country or not isinstance(name, str) or not name.strip():
                    continue
                records.append({
                    "id": str(place_id),
                    "name": name.strip(),
                    "category": str(category).strip() if category else None,
                    "address": str(address).strip() if address else None,
                    "city": str(locality).strip() if locality else None,
                    "region": str(region).strip() if region else None,
                    "website": str(website).strip() if website else None,
                    "phone": str(phone).strip() if phone else None,
                    "confidence": float(confidence) if confidence is not None else None,
                })

            records.sort(key=lambda item: item["confidence"] if item["confidence"] is not None else -1, reverse=True)
            if not records:
                print(f"No named places returned for {country}; skipping its shard.", flush=True)
                continue

            encoded = encode_payload(release, country, records, generated_at)
            if len(encoded) > MAX_BYTES:
                raise RuntimeError(
                    f"{country} shard is {len(encoded) / 1024 / 1024:.1f} MiB; "
                    "refusing to publish a file above the 24 MiB safety cap."
                )
            shard_path = SHARD_DIR / f"{country}.json"
            temporary_path = shard_path.with_suffix(".json.tmp")
            temporary_path.write_bytes(encoded)
            temporary_path.replace(shard_path)
            if country == "NG":
                LEGACY_NIGERIA.write_bytes(encoded)

            country_entries.append({
                "code": country,
                "count": len(records),
                "file": f"overture/{country}.json",
                "bytes": len(encoded),
            })
            total_records += len(records)
            total_bytes += len(encoded)
            print(
                f"Completed {country}: {len(records)} records, "
                f"{len(encoded) / 1024:.1f} KiB.",
                flush=True,
            )
    finally:
        con.close()

    if not any(item["code"] == "NG" for item in country_entries):
        raise RuntimeError("Nigeria returned no records; refusing to replace the working global manifest.")

    # Remove stale shards only after every country query has completed.
    active_files = {item["file"].split("/")[-1] for item in country_entries}
    for old_shard in SHARD_DIR.glob("*.json"):
        if old_shard.name not in active_files:
            old_shard.unlink()

    manifest = {
        "source": "Overture Maps Places",
        "release": release,
        "generatedAt": generated_at,
        "countryCount": len(country_entries),
        "totalRecords": total_records,
        "coverage": "Initial global rollout across configured countries; coverage expands by adding country bounding boxes.",
        "countries": country_entries,
        "attribution": "Overture Maps Foundation; see https://docs.overturemaps.org/",
    }
    manifest_tmp = MANIFEST.with_suffix(".json.tmp")
    manifest_tmp.write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    manifest_tmp.replace(MANIFEST)
    print(
        f"Created {len(country_entries)} country shards containing {total_records} places "
        f"({total_bytes / 1024 / 1024:.1f} MiB total).",
        flush=True,
    )


if __name__ == "__main__":
    main()
