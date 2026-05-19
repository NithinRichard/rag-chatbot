"""Reset a user's password (and optionally re-activate). Intended for local/dev ops.

Run inside the backend container (after `docker compose build backend` so scripts are copied):

    docker compose exec backend python scripts/reset_user_password.py user@example.com 'NewPassword!'

Or from the host with venv + DATABASE_URL pointed at your DB:

    python scripts/reset_user_password.py user@example.com 'NewPassword!'
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow running as `python scripts/reset_user_password.py` from repo root
if __name__ == "__main__":
    _backend_root = Path(__file__).resolve().parent.parent
    if str(_backend_root) not in sys.path:
        sys.path.insert(0, str(_backend_root))

from dotenv import load_dotenv
from fastapi_users.password import PasswordHelper
from sqlalchemy import func, select

load_dotenv()

from app.db import SyncSessionLocal
from app.models_db import User


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("email", help="User email")
    parser.add_argument("password", help="New password (min length per UserCreate rules)")
    parser.add_argument(
        "--activate",
        action="store_true",
        help="Set is_active=True (use if login fails after admin deactivation)",
    )
    args = parser.parse_args()

    email = args.email.strip()
    ph = PasswordHelper()

    with SyncSessionLocal() as session:
        user = session.scalar(
            select(User).where(func.lower(User.email) == email.lower())
        )
        if user is None:
            print(f"No user found with email: {email}", file=sys.stderr)
            print(
                "If you recently recreated Docker volumes, register again — the DB was empty.",
                file=sys.stderr,
            )
            return 1

        user.hashed_password = ph.hash(args.password)
        if args.activate:
            user.is_active = True

        session.commit()

    extra = " (is_active set True)" if args.activate else ""
    print(f"Password updated for {email}{extra}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
