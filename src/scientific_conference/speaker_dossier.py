"""Pre-meeting speaker directory and public-profile dossiers.

A speaker dossier belongs to one meeting record and is deliberately independent
of acoustic ``speaker_map`` labels: the directory holds manually supplied
identities (name, affiliation, homepage) plus an optional public profile that a
researcher may generate before the meeting starts.  Everything is stored in the
existing ``meta`` table so no schema migration is required.
"""
from __future__ import annotations

import json
import re
import secrets
from urllib.parse import urlsplit

from .db import utc_now

META_KEY = "meeting:speakers"
MAX_SPEAKERS = 24
MAX_SOURCES = 40
MAX_BIO_CHARS = 20_000
MAX_NAME = 120
MAX_AFFILIATION = 200
MAX_HOMEPAGE = 500
MAX_NOTES = 2_000
ID_PATTERN = re.compile(r"^spk_[a-f0-9]{8}$")
ROLES = ("presenter", "speaker", "organizer", "other")
PROFILE_STATUS = ("draft", "manual")
PROFILE_ORIGINS = ("dsh_native", "manual")


def _new_id(used: set[str]) -> str:
    while True:
        candidate = "spk_" + secrets.token_hex(4)
        if candidate not in used:
            return candidate


def _line(value, *, field: str, maximum: int, minimum: int = 0) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(f"{field}需为文本")
    text = value.strip()
    if len(text) < minimum:
        raise ValueError(f"{field}不能为空")
    if len(text) > maximum:
        raise ValueError(f"{field}最多 {maximum} 个字符")
    if any(c in text for c in ("\n", "\r", "\x00")):
        raise ValueError(f"{field}需为单行文本")
    return text


def _web_url(value, *, field: str, maximum: int) -> str:
    text = _line(value, field=field, maximum=maximum)
    if not text:
        return ""
    if any(c.isspace() for c in text):
        raise ValueError(f"{field}不能包含空白字符")
    parts = urlsplit(text)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError(f"{field}必须是 http(s) 网址")
    if parts.username or parts.password:
        raise ValueError(f"{field}不能包含用户名或密码")
    return text


def _sources(value) -> list[dict[str, str]]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_SOURCES:
        raise ValueError(f"来源最多 {MAX_SOURCES} 条")
    out = []
    for item in value:
        if not isinstance(item, dict):
            raise ValueError("来源条目格式无效")
        url = _web_url(item.get("url"), field="来源网址", maximum=1_000)
        if not url:
            continue
        title = item.get("title")
        title = "" if title is None else str(title)
        if len(title) > 300 or any(c in title for c in ("\n", "\r", "\x00")):
            raise ValueError("来源标题最多 300 个字符且需为单行")
        out.append({"title": title.strip(), "url": url})
    return out


def _profile(value) -> dict | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("简介格式无效")
    bio = value.get("bio_md")
    if bio is None:
        bio = ""
    if not isinstance(bio, str) or len(bio) > MAX_BIO_CHARS:
        raise ValueError(f"简介最多 {MAX_BIO_CHARS} 个字符")
    status = value.get("status") or "draft"
    if status not in PROFILE_STATUS:
        raise ValueError("简介状态无效")
    origin = value.get("generated_by") or "manual"
    if origin not in PROFILE_ORIGINS:
        raise ValueError("简介来源无效")
    if not bio.strip() and not value.get("sources"):
        return None
    return {
        "bio_md": bio,
        "sources": _sources(value.get("sources")),
        "status": status,
        "generated_by": origin,
        # The server owns this timestamp; a client-supplied value is ignored.
        "saved_utc": "",
    }


def _entry(item, *, used: set[str], existing: dict[str, dict]) -> dict:
    if not isinstance(item, dict):
        raise ValueError("发言人条目格式无效")
    raw_id = item.get("id")
    if raw_id:
        if not isinstance(raw_id, str) or not ID_PATTERN.fullmatch(raw_id):
            raise ValueError("发言人编号无效")
        if raw_id in used:
            raise ValueError("发言人编号重复")
        identifier = raw_id
    else:
        identifier = _new_id(used)
    used.add(identifier)
    old = existing.get(identifier) or {}
    role = item.get("role") or "speaker"
    if role not in ROLES:
        raise ValueError("发言人角色无效")
    now = utc_now()
    # An identity-only update (no ``profile`` key) must not erase a profile
    # that another tab already generated.  An explicitly supplied profile is a
    # fresh save, so the server stamps its time and ignores client clocks.
    if "profile" in item:
        profile = _profile(item.get("profile"))
        if profile is not None:
            profile["saved_utc"] = now
    else:
        profile = old.get("profile") or None
    return {
        "id": identifier,
        "name": _line(item.get("name"), field="姓名", maximum=MAX_NAME, minimum=1),
        "affiliation": _line(item.get("affiliation"), field="机构", maximum=MAX_AFFILIATION),
        "homepage": _web_url(item.get("homepage"), field="主页", maximum=MAX_HOMEPAGE),
        "role": role,
        "notes": _line(item.get("notes"), field="备注", maximum=MAX_NOTES),
        "created_utc": str(old.get("created_utc") or now),
        "updated_utc": now,
        "profile": profile,
    }


def _validate(speakers, existing: dict[str, dict] | None = None) -> list[dict]:
    if speakers is None:
        return []
    if not isinstance(speakers, list):
        raise ValueError("发言人列表格式无效")
    if len(speakers) > MAX_SPEAKERS:
        raise ValueError(f"一场会议最多 {MAX_SPEAKERS} 位发言人")
    used: set[str] = set()
    return [_entry(item, used=used, existing=existing or {}) for item in speakers]


def _load(raw) -> list[dict]:
    if not raw:
        return []
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict) and ID_PATTERN.fullmatch(str(item.get("id") or ""))]


def _read_json(store) -> list[dict]:
    row = store.db.query_one("SELECT value FROM meta WHERE key=?", (META_KEY,))
    return _load(row["value"] if row else None)


def read(store) -> list[dict]:
    """Full directory, including profile bodies (corrupt storage reads as empty)."""
    return _read_json(store)


def summary(store) -> list[dict]:
    """Lightweight directory for the 1-second snapshot poll (no bio bodies)."""
    out = []
    for item in _read_json(store):
        profile = item.get("profile") or {}
        out.append({
            "id": item.get("id"),
            "name": item.get("name") or "",
            "affiliation": item.get("affiliation") or "",
            "homepage": item.get("homepage") or "",
            "role": item.get("role") or "speaker",
            "notes": item.get("notes") or "",
            "has_profile": bool(profile.get("bio_md")),
            "profile_status": profile.get("status") or "",
            "profile_saved_utc": profile.get("saved_utc") or "",
            "updated_utc": item.get("updated_utc") or "",
        })
    return out


def save(store, speakers) -> list[dict]:
    """Replace the directory. Known ids keep their ``created_utc``."""
    existing = {item["id"]: item for item in _read_json(store)}
    normalized = _validate(speakers, existing)
    payload = json.dumps(normalized, ensure_ascii=False)
    with store.db.tx() as conn:
        conn.execute("DELETE FROM meta WHERE key=?", (META_KEY,))
        if normalized:
            conn.execute("INSERT INTO meta(key,value) VALUES (?,?)", (META_KEY, payload))
    return normalized


def find(store, speaker_id: str) -> dict | None:
    for item in _read_json(store):
        if item.get("id") == speaker_id:
            return item
    return None


def upsert(store, *, name: str, affiliation: str = "", homepage: str = "",
           role: str | None = None) -> dict:
    """Create or match one speaker by name (used by the MCP adapter)."""
    speakers = _read_json(store)
    target = next((item for item in speakers
                   if str(item.get("name") or "").strip().lower() == str(name or "").strip().lower()), None)
    if target is None:
        speakers.append({"name": name, "affiliation": affiliation, "homepage": homepage,
                         "role": role or "speaker", "notes": "", "profile": None})
    else:
        target["affiliation"] = affiliation or target.get("affiliation", "")
        target["homepage"] = homepage or target.get("homepage", "")
        if role:
            target["role"] = role
    saved = save(store, speakers)
    for item in saved:
        if str(item.get("name") or "").strip().lower() == str(name or "").strip().lower():
            return item
    raise ValueError("保存发言人失败")


def save_profile(store, speaker_id: str, bio_md: str, *, sources=None,
                 status: str = "draft", generated_by: str = "dsh_native") -> dict:
    """Attach one public profile to an existing speaker and persist it."""
    speakers = _read_json(store)
    index = next((i for i, item in enumerate(speakers) if item.get("id") == speaker_id), None)
    if index is None:
        raise ValueError("发言人不存在")
    if not isinstance(bio_md, str) or not bio_md.strip():
        raise ValueError("简介不能为空")
    if len(bio_md) > MAX_BIO_CHARS:
        raise ValueError(f"简介最多 {MAX_BIO_CHARS} 个字符")
    if status not in PROFILE_STATUS:
        raise ValueError("简介状态无效")
    if generated_by not in PROFILE_ORIGINS:
        raise ValueError("简介来源无效")
    speakers[index] = {**speakers[index], "profile": {
        "bio_md": bio_md, "sources": _sources(sources), "status": status,
        "generated_by": generated_by, "saved_utc": utc_now(),
    }}
    saved = save(store, speakers)
    return next(item for item in saved if item.get("id") == speaker_id)


def read_profile(store) -> dict | None:
    """The meeting's single public speaker profile (legacy single-speaker pane).

    The directory may hold several identities, but the pre-meeting pane shows
    one speaker: the first entry that actually has a profile.
    """
    for item in _read_json(store):
        profile = item.get("profile") or {}
        if profile.get("bio_md"):
            return {"speaker_id": item.get("id"), "name": item.get("name") or "", **profile}
    return None


def save_single_profile(store, *, bio_md: str, sources=None, name: str | None = None,
                        status: str = "draft", generated_by: str = "dsh_native") -> dict:
    """Save the one profile used by the old single-speaker pane.

    Target selection: explicit name, then the meeting presenter, then a
    presenter-role entry, then the first entry.  A missing entry is created so a
    pre-created meeting with no speaker directory still works.
    """
    from . import meeting_metadata

    speakers = _read_json(store)
    presenter = str(name or meeting_metadata.read(store).get("presenter") or "").strip()
    target = None
    if presenter and presenter.lower() != "none":
        target = next((item for item in speakers
                       if str(item.get("name") or "").strip().lower() == presenter.lower()), None)
    if target is None:
        target = next((item for item in speakers if item.get("role") == "presenter"), None)
    if target is None and speakers:
        target = speakers[0]
    if target is None:
        target = upsert(
            store,
            name=presenter if presenter and presenter.lower() != "none" else "Speaker",
            role="presenter",
        )
    saved = save_profile(store, target["id"], bio_md, sources=sources,
                         status=status, generated_by=generated_by)
    return {"speaker_id": saved["id"], "name": saved["name"], **(saved.get("profile") or {})}
