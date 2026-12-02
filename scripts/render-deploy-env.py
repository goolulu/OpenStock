#!/usr/bin/env python3
"""Render the workflow's APP_* settings for Compose. Redirect stdout to a private file."""

import ipaddress
import json
import os
import re
import sys
from urllib.parse import quote


def validate_port(name, value):
    if not re.fullmatch(r"[0-9]{1,5}", value) or not 1 <= int(value) <= 65535:
        sys.exit(f"{name} must be an integer between 1 and 65535.")


def mongodb_uri(settings):
    """Consume separate MongoDB settings and return a URI with encoded credentials."""
    host = settings.pop("MONGODB_HOST", "host.docker.internal").strip()
    port = settings.pop("MONGODB_PORT", "27017").strip()
    database = settings.pop("MONGODB_DATABASE", "openstock").strip()
    auth_source = settings.pop("MONGODB_AUTH_SOURCE", "admin").strip()
    if not host or not database or not auth_source:
        sys.exit("MONGODB_HOST, MONGODB_DATABASE and MONGODB_AUTH_SOURCE must not be blank.")
    if ":" in host:
        # Accept IPv6 literals, with or without brackets; do not accept URLs or host:port.
        try:
            host = "[" + str(ipaddress.IPv6Address(host.strip("[]"))) + "]"
        except ValueError:
            sys.exit("MONGODB_HOST must be a hostname or IP address without a scheme or port.")
    elif not re.fullmatch(r"[a-zA-Z0-9_.-]+", host):
        sys.exit("MONGODB_HOST must be a hostname or IP address without a scheme or port.")
    validate_port("MONGODB_PORT", port)
    username = quote(settings.pop("MONGODB_USERNAME"), safe="")
    password = quote(settings.pop("MONGODB_PASSWORD"), safe="")
    return (
        f"mongodb://{username}:{password}@{host}:{port}/"
        f"{quote(database, safe='')}?authSource={quote(auth_source, safe='')}"
    )


def main():
    settings = {
        key[4:]: value
        for key, value in os.environ.items()
        if key.startswith("APP_") and value
    }
    required = ("MONGODB_USERNAME", "MONGODB_PASSWORD", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "FMP_API_KEY")
    missing = [key for key in required if not settings.get(key, "").strip()]
    if missing:
        sys.exit("Configure the missing GitHub Actions settings: " + ", ".join(missing))
    if settings.get("NEXT_PUBLIC_OPENSTOCK_DATA_MODE", "cached") not in ("cached", "realtime"):
        sys.exit("NEXT_PUBLIC_OPENSTOCK_DATA_MODE must be cached or realtime.")
    if "OPENSTOCK_PORT" in settings:
        validate_port("OPENSTOCK_PORT", settings["OPENSTOCK_PORT"])
    if settings.get("MCP_OAUTH_ENABLED", "").strip() != "true":
        # A disabled release does not need the client's secret or registration settings.
        for key in tuple(settings):
            if key.startswith("MCP_OAUTH_") and key != "MCP_OAUTH_ENABLED":
                del settings[key]
    settings["MONGODB_URI"] = mongodb_uri(settings)

    # Compose expands dollars inside double quotes; $$ preserves their literal value.
    # JSON quoting also protects whitespace, quotes, backslashes and line breaks.
    for key, value in sorted(settings.items()):
        print(key + "=" + json.dumps(value.replace("$", "$$"), ensure_ascii=False))


if __name__ == "__main__":
    main()
