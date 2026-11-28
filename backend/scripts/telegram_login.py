"""One-time login for the Telegram API collector. Run it yourself on your own computer:

    cd backend && python scripts/telegram_login.py

1. Get API_ID and API_HASH at https://my.telegram.org -> "API development tools" (log in with the phone number of
   a DEDICATED account, not your personal one).
2. This script asks for them, then Telegram sends a login code to that account; type it here.
3. It prints a session string. Put it in Render -> prahari-osint-backend -> Environment as TELEGRAM_SESSION (and
   TELEGRAM_API_ID / TELEGRAM_API_HASH). Treat it like a password: anyone holding it can use that Telegram account.

The collector only reads public channels and groups. It never joins, posts or messages.
"""
import asyncio
import getpass
import re
import subprocess

from telethon import TelegramClient
from telethon.sessions import StringSession


# Ask for the app credentials, log in interactively (Telegram sends the code), and print the session string.
async def main() -> None:
    print("Values are on https://my.telegram.org -> API development tools -> 'App configuration'.")
    print("(The code my.telegram.org sends you to log in is NOT the api_hash.)\n")
    raw_id = input("TELEGRAM_API_ID (the 'App api_id' number): ").strip()
    if not raw_id.isdigit():
        raise SystemExit(f"api_id must be digits only (you typed {len(raw_id)} characters, not all digits). Run the script again.")
    api_hash = getpass.getpass("TELEGRAM_API_HASH (the 32-character 'App api_hash'; hidden while you paste): ").strip()
    if not re.fullmatch(r"[0-9a-f]{32}", api_hash):
        raise SystemExit(f"api_hash must be exactly 32 characters of 0-9 and a-f; what you pasted has {len(api_hash)} "
                         "characters. Copy 'App api_hash' again (not the login code) and run the script again.")
    api_id = int(raw_id)
    async with TelegramClient(StringSession(), api_id, api_hash) as client:
        await client.start()   # prompts for phone number, login code and 2FA password if set
        me = await client.get_me()
        print(f"\nLogged in as {me.first_name or ''} (@{me.username or 'no username'}).")
        session = client.session.save()
        print("\nTELEGRAM_SESSION (keep it secret; paste it into Render, never into git):\n")
        print(session)
        # On macOS also put it on the clipboard, so it can be pasted into Render with Cmd+V in one piece.
        try:
            subprocess.run(["pbcopy"], input=session.encode(), check=True)
            print(f"\nCopied to your clipboard ({len(session)} characters). In Render, paste it as the value of TELEGRAM_SESSION.")
        except (OSError, subprocess.CalledProcessError):
            print("\nSelect the whole line above and copy it.")


if __name__ == "__main__":
    asyncio.run(main())
