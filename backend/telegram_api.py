"""Official Telegram API collector (Telethon, MTProto) for public channels and groups.

Enabled only when all three are set (otherwise the server falls back to the public t.me/s web preview):
  TELEGRAM_API_ID, TELEGRAM_API_HASH   from https://my.telegram.org -> API development tools
  TELEGRAM_SESSION                     a StringSession made once with backend/scripts/telegram_login.py

What it collects (read-only; it never joins, posts, reacts or messages):
  channel profile: title, @username, description ("about"), subscriber count, created date, verified / scam / fake
                   flags, broadcast vs group, linked discussion group, t.me links in the description
  each message:    id, link (t.me/<channel>/<id>), date, edit date, text, views, forwards, reply count, author
                   signature or sender (groups), forwarded-from channel/user, media type, links and @mentions

Use a dedicated Telegram account, not a personal one: Telegram may limit accounts that read many channels quickly.
"""
import asyncio
import logging
import os
from typing import Any, Dict, List, Optional, Tuple

log = logging.getLogger("prahari.telegram_api")

MAX_MESSAGES_PER_READ = int(os.environ.get("PRAHARI_TG_MAX_MESSAGES", "200"))   # first read of a channel = newest N
MAX_FLOOD_WAIT_SECONDS = 60   # wait out short rate limits; skip the channel for this cycle on longer ones


class CollectorError(Exception):
    """The channel could not be read (not found, private, not a channel, rate-limited)."""


# True when the Telegram API credentials are present (the collector is then used instead of the web preview).
def configured() -> bool:
    return all(os.environ.get(k, "").strip() for k in ("TELEGRAM_API_ID", "TELEGRAM_API_HASH", "TELEGRAM_SESSION"))


def _iso(dt) -> Optional[str]:
    return dt.isoformat() if dt else None


# Human-readable media type of a Telethon message ("photo", "video", "document", ...), or None.
def _media_type(msg) -> Optional[str]:
    if getattr(msg, "photo", None):
        return "photo"
    if getattr(msg, "video", None):
        return "video"
    if getattr(msg, "voice", None):
        return "voice"
    if getattr(msg, "sticker", None):
        return "sticker"
    if getattr(msg, "document", None):
        return "document"
    if getattr(msg, "web_preview", None):
        return "link_preview"
    return "other" if getattr(msg, "media", None) else None


# URLs and @mentions that Telegram itself marked in the message (more reliable than regex on the text).
def _entities(msg) -> Tuple[List[str], List[str]]:
    urls, mentions = [], []
    text = msg.message or ""
    for ent in getattr(msg, "entities", None) or []:
        kind = type(ent).__name__
        piece = text[ent.offset: ent.offset + ent.length]
        if kind == "MessageEntityTextUrl" and getattr(ent, "url", None):
            urls.append(ent.url)
        elif kind == "MessageEntityUrl":
            urls.append(piece)
        elif kind == "MessageEntityMention":
            mentions.append(piece)
    return urls, mentions


class TelethonCollector:
    """Keeps one authorised Telethon client open and reads channels with it."""

    def __init__(self):
        self._client = None
        self._lock_obj: Optional[asyncio.Lock] = None
        self._names: Dict[int, str] = {}   # peer id -> "@username" or title, for forwarded-from

    # Created inside the running event loop (Python 3.9 binds a Lock to the loop current at creation).
    @property
    def _lock(self) -> asyncio.Lock:
        if self._lock_obj is None:
            self._lock_obj = asyncio.Lock()
        return self._lock_obj

    # Connect with the saved session; raises CollectorError if the session is missing or logged out.
    async def _ensure(self):
        if self._client is not None and self._client.is_connected():
            return self._client
        from telethon import TelegramClient
        from telethon.sessions import StringSession
        client = TelegramClient(StringSession(os.environ["TELEGRAM_SESSION"].strip()),
                                int(os.environ["TELEGRAM_API_ID"]), os.environ["TELEGRAM_API_HASH"].strip(),
                                flood_sleep_threshold=MAX_FLOOD_WAIT_SECONDS)
        await client.connect()
        if not await client.is_user_authorized():
            await client.disconnect()
            raise CollectorError("TELEGRAM_SESSION is not logged in; run backend/scripts/telegram_login.py again")
        self._client = client
        return client

    # "@name" or title for a peer (channel/user) id, looked up once and cached.
    async def _peer_name(self, client, peer) -> Optional[str]:
        if peer is None:
            return None
        pid = getattr(peer, "channel_id", None) or getattr(peer, "user_id", None) or getattr(peer, "chat_id", None)
        if pid in self._names:
            return self._names[pid]
        try:
            ent = await client.get_entity(peer)
            name = f"@{ent.username}" if getattr(ent, "username", None) else (getattr(ent, "title", None) or
                   " ".join(x for x in (getattr(ent, "first_name", None), getattr(ent, "last_name", None)) if x) or None)
        except Exception:   # private or deleted origin
            name = None
        self._names[pid] = name
        return name

    # Read a public channel/group: its profile and messages newer than `min_id` (newest `limit` on first read).
    async def fetch(self, handle: str, min_id: int = 0, limit: int = MAX_MESSAGES_PER_READ) -> Dict[str, Any]:
        from telethon import errors
        from telethon.tl.functions.channels import GetFullChannelRequest
        from telethon.tl.types import Channel

        async with self._lock:
            client = await self._ensure()
            try:
                entity = await client.get_entity(handle)
            except (errors.UsernameInvalidError, errors.UsernameNotOccupiedError, ValueError) as exc:
                raise CollectorError(f"@{handle} does not exist on Telegram") from exc
            except errors.FloodWaitError as exc:
                raise CollectorError(f"Telegram rate limit: wait {exc.seconds}s") from exc
            if not isinstance(entity, Channel):
                raise CollectorError(f"@{handle} is a person's account, not a channel or group")

            about, subscribers, linked_chat = None, getattr(entity, "participants_count", None), None
            try:
                full = await client(GetFullChannelRequest(entity))
                about = full.full_chat.about or None
                subscribers = full.full_chat.participants_count or subscribers
                linked_chat = full.full_chat.linked_chat_id
            except errors.ChannelPrivateError as exc:
                raise CollectorError(f"@{handle} is private") from exc
            except Exception:   # profile details are a bonus; messages still matter
                pass

            profile = {
                "id": entity.id, "username": getattr(entity, "username", None), "title": entity.title,
                "about": about, "subscribers": subscribers, "createdAt": _iso(getattr(entity, "date", None)),
                "type": "group" if getattr(entity, "megagroup", False) else "channel",
                "verified": bool(getattr(entity, "verified", False)), "scam": bool(getattr(entity, "scam", False)),
                "fake": bool(getattr(entity, "fake", False)), "linkedChatId": linked_chat,
            }

            messages: List[Dict[str, Any]] = []
            skipped_media_only = 0
            try:
                async for msg in client.iter_messages(entity, limit=limit, min_id=min_id or 0):
                    text = (msg.message or "").strip()
                    if not text:
                        skipped_media_only += 1 if getattr(msg, "media", None) else 0
                        continue
                    urls, mentions = _entities(msg)
                    fwd = getattr(msg, "fwd_from", None)
                    forwarded_from = None
                    if fwd is not None:
                        forwarded_from = await self._peer_name(client, fwd.from_id) or fwd.from_name
                    author = getattr(msg, "post_author", None)
                    if not author and profile["type"] == "group" and getattr(msg, "sender_id", None):
                        author = await self._peer_name(client, msg.from_id)
                    replies = getattr(getattr(msg, "replies", None), "replies", None)
                    messages.append({
                        "messageId": msg.id, "url": f"https://t.me/{profile['username'] or handle}/{msg.id}",
                        "date": _iso(msg.date), "editedAt": _iso(getattr(msg, "edit_date", None)), "text": text,
                        "views": getattr(msg, "views", None), "forwards": getattr(msg, "forwards", None),
                        "replies": replies, "author": author, "forwardedFrom": forwarded_from,
                        "mediaType": _media_type(msg), "links": urls, "mentions": mentions,
                    })
            except errors.FloodWaitError as exc:
                if not messages:
                    raise CollectorError(f"Telegram rate limit: wait {exc.seconds}s") from exc
            except errors.ChannelPrivateError as exc:
                raise CollectorError(f"@{handle} is private") from exc
            messages.sort(key=lambda m: m["messageId"])   # oldest first, so the graph builds in order
            return {"profile": profile, "messages": messages, "skippedMediaOnly": skipped_media_only}

    async def close(self) -> None:
        if self._client is not None:
            await self._client.disconnect()
            self._client = None


COLLECTOR = TelethonCollector()
