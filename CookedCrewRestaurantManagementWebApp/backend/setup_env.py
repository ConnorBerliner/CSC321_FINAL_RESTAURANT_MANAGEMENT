"""Create backend/.env with a random secret key and demo password (run once)."""
import secrets
from pathlib import Path

env = Path(__file__).with_name(".env")
if env.exists():
    print(".env already exists: Unchanged.")
else:
    password = "Demo-" + secrets.token_urlsafe(8)
    env.write_text(
        f"DJANGO_SECRET_KEY={secrets.token_urlsafe(50)}\n"
        "DJANGO_DEBUG=1\n"
        "RESTAURANT_TIME_ZONE=America/Los_Angeles\n"
        "TAX_RATE=0.095\n"
        f"DEMO_PASSWORD={password}\n"
    )
    print(f"Created .env\nDemo accounts will use this password: {password}")
