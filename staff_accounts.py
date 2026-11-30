"""Password hashing and username normalization for individually provisioned staff accounts."""
import hashlib
import hmac
import re
import secrets

PASSWORD_MIN_LENGTH = 14
PASSWORD_MAX_LENGTH = 256
SCRYPT_N = 1 << 14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_KEY_LENGTH = 64
SCRYPT_MAX_MEMORY = 128 * 1024 * 1024


def normalize_username(value: str) -> str:
    username = str(value or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,63}", username):
        raise ValueError("Username must be 3–64 characters and use letters, numbers, dots, underscores or hyphens.")
    return username


def hash_password(password: str) -> dict:
    if not isinstance(password, str) or not PASSWORD_MIN_LENGTH <= len(password) <= PASSWORD_MAX_LENGTH:
        raise ValueError(f"Password must be between {PASSWORD_MIN_LENGTH} and {PASSWORD_MAX_LENGTH} characters.")
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_KEY_LENGTH,
        maxmem=SCRYPT_MAX_MEMORY,
    )
    return {
        "password_hash": digest.hex(),
        "password_salt": salt.hex(),
        "password_n": SCRYPT_N,
    }


def verify_password(password: str, account: dict) -> bool:
    if not isinstance(password, str) or len(password) > PASSWORD_MAX_LENGTH:
        return False
    try:
        salt = bytes.fromhex(account["password_salt"])
        expected = bytes.fromhex(account["password_hash"])
        n = int(account.get("password_n", SCRYPT_N))
        if n != SCRYPT_N:
            return False
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=n,
            r=SCRYPT_R,
            p=SCRYPT_P,
            dklen=SCRYPT_KEY_LENGTH,
            maxmem=SCRYPT_MAX_MEMORY,
        )
    except (KeyError, TypeError, ValueError):
        return False
    return hmac.compare_digest(actual, expected)
