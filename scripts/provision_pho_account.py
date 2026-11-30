"""Provision or rotate one individually authenticated, read-only PHO account.

Run manually in a trusted environment with MONGO_URI set. This script does not
create accounts through the public application and never stores a plaintext password.
"""
import asyncio
import os
from datetime import datetime, timezone
from getpass import getpass

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from staff_accounts import hash_password, normalize_username


async def provision() -> None:
    uri = os.environ.get("MONGO_URI", "").strip()
    if not uri:
        raise SystemExit("Set MONGO_URI in the trusted environment before running this script.")
    db_name = os.environ.get("DB_NAME", "ward_tracker")
    try:
        username = normalize_username(input("PHO username: "))
    except ValueError as exc:
        raise SystemExit(str(exc))
    display_name = input("Display name (e.g. Provincial Head Office): ").strip() or username
    password = getpass("New password (14–256 characters): ")
    confirmation = getpass("Confirm password: ")
    if password != confirmation:
        raise SystemExit("Passwords do not match.")
    try:
        password_fields = hash_password(password)
    except ValueError as exc:
        raise SystemExit(str(exc))

    client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where())
    try:
        accounts = client[db_name]["staff_accounts"]
        await accounts.create_index("username", unique=True)
        existing = await accounts.find_one({"username": username}, {"token_version": 1, "created_at": 1})
        now = datetime.now(timezone.utc).isoformat()
        record = {
            "username": username,
            "display_name": display_name[:100],
            "role": "pho_viewer",
            "disabled": False,
            "token_version": int((existing or {}).get("token_version", 0)) + 1,
            "created_at": (existing or {}).get("created_at") or now,
            "updated_at": now,
            **password_fields,
        }
        await accounts.replace_one({"username": username}, record, upsert=True)
    finally:
        client.close()
    print("PHO viewer account provisioned. The password was not stored in plaintext.")
    print("Existing sessions for this username have been invalidated.")


if __name__ == "__main__":
    asyncio.run(provision())
