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

from telethon import TelegramClient
from telethon.sessions import StringSession


# Ask for the app credentials, log in interactively (Telegram sends the code), and print the session string.
async def main() -> None:
    api_id = int(input("TELEGRAM_API_ID: ").strip())
    api_hash = getpass.getpass("TELEGRAM_API_HASH (hidden): ").strip()
    async with TelegramClient(StringSession(), api_id, api_hash) as client:
        await client.start()   # prompts for phone number, login code and 2FA password if set
        me = await client.get_me()
        print(f"\nLogged in as {me.first_name or ''} (@{me.username or 'no username'}).")
        print("\nTELEGRAM_SESSION (keep it secret; paste it into Render, never into git):\n")
        print(client.session.save())


if __name__ == "__main__":
    asyncio.run(main())
