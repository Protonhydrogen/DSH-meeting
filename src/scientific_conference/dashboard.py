"""Local live dashboard. Standard library only; no CDN or frontend dependencies."""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
from contextlib import contextmanager
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request, build_opener, ProxyHandler

from . import summary_preferences as preferences
from .asr import RECORDING_BACKENDS, select_recording_backend
from .asr.base import AsrError
from .asr.qwen import QWEN_BACKEND, QwenBackend
from .config import load_config, project_root, to_plain
from .service import (start_session, create_meeting, update_meeting, spawn_runner,
                      spawn_translator, stop_translator,
                      translation_status, process_alive, open_store,
                      mark_boundary, stop_session, archive_session, _write_config_snapshot)
from .store import STATE_PLANNED, Store, StoreError


def restricted_windows_process():
    """Detect restricted tokens without elevating or changing permissions."""
    if os.name != "nt":
        return False
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    advapi = ctypes.WinDLL("advapi32", use_last_error=True)
    kernel.GetCurrentProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    advapi.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi.IsTokenRestricted.argtypes = [wintypes.HANDLE]
    token = wintypes.HANDLE()
    if not advapi.OpenProcessToken(kernel.GetCurrentProcess(), 8, ctypes.byref(token)):
        raise OSError("无法检查录音服务的 Windows 运行权限")
    try:
        return bool(advapi.IsTokenRestricted(token))
    finally:
        kernel.CloseHandle(token)


def _meeting_sort_key(item):
    """Recording start first, then plan, then creation (pre-creation is not a meeting time)."""
    from datetime import datetime

    value = item.get("started_utc") or item.get("scheduled_for") or item.get("created_utc") or ""
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.astimezone()
        return parsed.timestamp()
    except (TypeError, ValueError, OSError):
        return 0.0


def meeting_history(cfg):
    """Read each history entry independently of dashboard mutations."""
    from . import meeting_metadata, speaker_dossier

    sessions = []
    for path in cfg.output_root.glob("*/session.sqlite3"):
        sid = path.parent.name
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", sid):
            continue
        try:
            store = Store.open(cfg.output_root, sid, read_timeout=0.05)
            try:
                row = store.session()
                metadata = meeting_metadata.read(store)
                speaker_count = len(speaker_dossier.summary(store))
            finally:
                store.db.close()
        except (sqlite3.Error, StoreError, OSError):
            # A busy or unavailable database should not hide every other meeting.
            # The manifest is a local summary and can serve as a fallback here.
            try:
                row = json.loads(path.with_name("manifest.json").read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if not isinstance(row, dict) or row.get("session_id") != sid:
                continue
            presenter, report_title = meeting_metadata.infer(row.get("title") or "")
            metadata = {"presenter": presenter, "report_title": report_title,
                        "original_title": row.get("title", ""), "metadata_inferred": True,
                        "scheduled_for": "", "location": ""}
            speaker_count = 0
        item = {key: row.get(key) for key in ("session_id", "title", "state", "created_utc", "started_utc")}
        item.update(metadata)
        item["meeting_time"], item["meeting_time_source"] = meeting_metadata.meeting_clock(
            row, item["scheduled_for"])
        item["speaker_count"] = speaker_count
        if item["state"] in ("starting", "recording", "draining") and not process_alive(row.get("pid")):
            item["state"] = "interrupted"
        sessions.append(item)
    return sorted(sessions, key=_meeting_sort_key, reverse=True)


def checked_store(cfg, sid):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", sid or ""):
        raise ValueError("无效的会话编号")
    if not (cfg.output_root / sid / "session.sqlite3").is_file():
        raise FileNotFoundError("会议不存在")
    return open_store(cfg, sid)


def runner_alive(store):
    """Return whether this session's saved runner still looks reusable.

    Closed-session runners exit after draining their queue.  Their PID file is
    intentionally retained for diagnostics, but Windows can later reuse that
    PID for an unrelated process.  Treat an old PID file on a closed meeting as
    stale even when the numeric PID happens to be alive.
    """
    try:
        pid_path = store.paths.root / "runner.pid"
        pid = int(pid_path.read_text().strip())
        alive = process_alive(pid)
        if alive and store.session_state() in ("closed", "failed"):
            alive = time.time() - pid_path.stat().st_mtime <= 15 * 60
        return alive
    except (OSError, ValueError):
        return False


AUTO_SUMMARY_READY = """
SELECT 1 FROM sessions s WHERE s.session_id=? AND s.state='closed'
AND json_extract(s.config_json, '$.privacy.allow_cloud_notes') = 1
AND EXISTS (SELECT 1 FROM meta WHERE key='dsh_auto_summary' AND value='1')
AND EXISTS (SELECT 1 FROM events WHERE session_id=s.session_id AND dedupe_key='session.closed')
AND EXISTS (SELECT 1 FROM segments WHERE session_id=s.session_id AND is_final=1
            AND superseded_by IS NULL AND trim(text)<>'')
AND NOT EXISTS (SELECT 1 FROM notes WHERE session_id=s.session_id AND mode='session'
                AND agent='dsh_native' AND state='active' AND provisional=0)
"""


def snapshot(cfg, sid):
    store = checked_store(cfg, sid)
    try:
        row = store.session()
        from .meeting_metadata import read as report_metadata, meeting_clock
        from . import speaker_dossier
        metadata=report_metadata(store)
        moment, moment_source = meeting_clock(row, metadata["scheduled_for"])
        live = {}
        try:
            live = json.loads((store.paths.root / "status.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        notes = store.notes()
        from .review_layers import epoch
        current_review_epoch=epoch(store)
        runner_is_alive = runner_alive(store)
        config = json.loads(row["config_json"])
        defaults = preferences.effective(cfg,store)
        translation = translation_status(cfg, sid)
        from .web_translation import opposite_language
        target_lang = ((translation.get("target_language") if translation.get('enabled') else None) or opposite_language(store)).lower()
        # Only the fields the page renders: never ship the whole table.
        translations = {
            segment_id: {
                "text": item.get("text") or "",
                "target_lang": item.get("target_lang"),
                "state": item.get("state"),
                "error": item.get("error"),
                "backend": item.get("backend"),
                "updated_utc": item.get("updated_utc"),
                "human_confirmed":item.get("human_confirmed",False),
                "stale_source":item.get("stale_source",False),
                "review_revision":item.get("review_revision",0),
            }
            for segment_id, item in store.translation_map(target_lang).items()
        }
        from .reading import reading_blocks
        from . import reading_pages as reading_module
        from . import meeting_edits, meeting_live, web_assistant
        workspace = meeting_edits.state(store)
        workspace['live'] = meeting_live.dashboard_state(store)
        if not workspace['live'].get('realtime') and 'academic' not in meeting_live._read(store):
            workspace['live']['academic']=defaults['defaultMeetingType']=='academic'
        segments = meeting_edits.project_segments(store, store.segments())
        closed_now = row['state'] in ('closed', 'failed')
        cloud_model = bool(config.get('privacy', {}).get('allow_cloud_notes') and web_assistant.model_status(cfg)['available'])
        # Opened pages request the semantic/repair pass; the worker reads this
        # queue instead of opening every meeting database on each tick.
        if cloud_model:
            try:
                if reading_module.pending_count(store, segments, closed=closed_now):
                    reading_module.note(cfg, sid)
                else:
                    reading_module.forget(cfg, sid)
            except Exception:
                pass
        note_versions = {}
        for item in store.db.query("SELECT mode,IFNULL(target_id,'') AS target,COUNT(*) AS n FROM notes GROUP BY mode,IFNULL(target_id,'')"):
            note_versions[(item['mode'], item['target'])] = item['n']
        working = {r['type']: r['n'] for r in store.db.query("SELECT type,COUNT(*) AS n FROM tasks WHERE state='leased' GROUP BY type")}
        return {"ok": True, "display_schema_version": 1, "session_id": sid, "title": row.get("title"), **metadata,
                "created_utc": row.get("created_utc"), "started_utc": row.get("started_utc"),
                "meeting_time": moment, "meeting_time_source": moment_source,
                "scheduled_for": metadata["scheduled_for"], "location": metadata["location"],
                "speaker_dossiers": speaker_dossier.summary(store),
                "speaker_profile": speaker_dossier.read_profile(store),
                "workspace": workspace, "use_native_analysis":bool(preferences.minutes_route(defaults)), "meeting_defaults": {k:defaults[k] for k in ("defaultTranscriptLanguage","defaultMeetingType","defaultEnableTranslation","defaultTranslationTarget","defaultAsrModel")},
                "working_tasks": working, "review_epoch":current_review_epoch, "diarization":{"ready": False},
                "reading_blocks": reading_blocks(segments, closed=closed_now),
                "reading_pages": {"paragraphs": reading_module.paragraphs(store, segments, translations, target_lang, closed=closed_now),
                                  **reading_module.public_state(store)},
                "state": row["state"], "error": row.get("last_error"),
                "language": config.get("notes", {}).get("language", cfg.notes.language),
                "asr_backend": (live.get("asr") or {}).get("backend", config.get("asr", {}).get("backend")),
                "capture_source": (store.db.query_one("SELECT value FROM meta WHERE key='capture_source'") or {"value": "microphone"})["value"],
                "auto_summary": bool(store.db.query_one("SELECT 1 FROM meta WHERE key='dsh_auto_summary' AND value='1'")),
                "auto_summary_ready": row["state"] == "closed" and bool(store.db.query_one(AUTO_SUMMARY_READY, (sid,))),
                "recorder_alive": process_alive(row.get("pid")), "runner_alive": runner_is_alive,
                "live": live, "tasks": store.task_counts(), "segments": segments,
                "summary_retry": dict(store.db.query_one(
                    "SELECT state,available_at_utc,attempts FROM tasks WHERE state IN ('failed','dead') ORDER BY available_at_utc LIMIT 1") or {}),
                "summary_interval_ms": int((store.db.query_one("SELECT value FROM meta WHERE key='summary_interval_ms'") or {'value':config.get('segmenter',{}).get('provisional_interval_ms',30000)})['value']),
                "speakers": store.speakers(),
                "notes": [{**{k: n.get(k) for k in ("note_id", "mode", "target_id", "source_revision", "content_md", "content_json", "agent", "updated_utc")},
                           "stale_review":json.loads(n.get("content_json") or "{}").get("_review_epoch",0)!=current_review_epoch,
                           "version_count": note_versions.get((n['mode'], n.get('target_id') or ''), 1)} for n in notes],
                "agent": config.get("runner", {}).get("agent", "unknown"),
                "translation": translation,
                "text_translation_available": cloud_model,
                "translations": translations,
                "translation_target": target_lang,
                "output_dir": str(store.paths.root)}
    finally:
        store.db.close()


def section_update(snapshot, previous):
    """Stateless conditional delivery. Legacy callers always get the full snapshot."""
    keys = ("segments", "translations", "notes", "workspace", "reading_blocks", "reading_pages")
    prior = previous.split(".")
    prefix = prior[0].split("-")
    if len(prefix) == 2:
        prior[0] = prefix[0]
    current = []
    payload = snapshot.copy()
    for index, key in enumerate(keys):
        data = json.dumps(snapshot[key], ensure_ascii=False, separators=(",", ":")).encode()
        digest = hashlib.sha256(data).hexdigest()[:24]
        current.append(f"{digest}-{len(snapshot[key])}" if key == "segments" else digest)
        if len(prior) == len(keys) and prior[index] == digest:
            del payload[key]
        elif key == "segments" and len(prefix) == 2 and re.fullmatch(r"[0-9]{1,8}", prefix[1]):
            count = int(prefix[1])
            # Verify the complete prefix. Human edits and superseded rows force full delivery.
            if 0 < count < len(snapshot[key]):
                head = json.dumps(snapshot[key][:count], ensure_ascii=False, separators=(",", ":")).encode()
                if hashlib.sha256(head).hexdigest()[:24] == prefix[0]:
                    payload["_append"] = count
                    payload[key] = snapshot[key][count:]
    payload["_sections"] = ".".join(current)
    return payload


def summary_interval(cfg):
    try:
        value=json.loads((cfg.output_root/'_live'/'preferences.json').read_text(encoding='utf-8'))['summary_interval_seconds']
        if type(value) is int and 10<=value<=300: return value
    except (OSError,ValueError,KeyError,TypeError): pass
    return 30


def frame_ancestors(cfg) -> str:
    """CSP ``frame-ancestors`` source list for pages loaded from this panel.

    ``'self'`` alone blocks every other origin, which is why the DSH sidebar
    browser (an iframe on the DSH GUI port) rendered an empty frame: different
    port means different origin. Configured loopback origins are added, and so
    is the GUI that launched this process (``DSH_WEB_URL``), because that port
    is assigned dynamically and cannot be hard-coded in a config file.

    DSH NEXT (Desktop) no longer serves its shell over http: the window is
    ``dsh-app://app/`` on a registered custom scheme, so no loopback source can
    ever match its origin and the Meetings panel stayed blank. The scheme itself
    is therefore allowed, and ``DSH_FRAME_ANCESTOR`` adds a concrete origin for
    other desktop shells.
    """
    sources = ["'self'"]
    for origin in cfg.dashboard.embed_origins or []:
        origin = str(origin).strip()
        if origin and origin not in sources:
            sources.append(origin)
    parts = urlsplit(os.environ.get("DSH_WEB_URL", "").strip())
    if parts.scheme in ("http", "https") and parts.netloc:
        origin = f"{parts.scheme}://{parts.netloc}"
        if origin not in sources:
            sources.append(origin)
    for source in ("dsh-app:", os.environ.get("DSH_FRAME_ANCESTOR", "").strip()):
        if source and source not in sources:
            sources.append(source)
    return " ".join(sources)


def external_link(value) -> str:
    """A public http(s) address that may be handed to the desktop's browser.

    The panel is framed by the DSH shell in a sandbox without ``allow-popups``, so
    ``target=_blank`` links are dropped by Chromium. Embedded panels therefore ask
    this local service to open the browser. Only public web addresses are accepted:
    no other schemes, no credentials, no loopback/local names and no whitespace.
    """
    if not isinstance(value, str):
        raise ValueError("请输入要打开的链接")
    text = value.strip()
    if not 2 < len(text) <= 2000 or any(char in text for char in "\r\n\t ") :
        raise ValueError("链接格式无效")
    parts = urlsplit(text)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.username or parts.password:
        raise ValueError("只能打开 http/https 公开链接")
    host = (parts.hostname or "").strip(".").lower()
    if not host or host in ("localhost", "127.0.0.1", "::1", "0.0.0.0") or host.endswith((".local", ".internal", ".localhost")):
        raise ValueError("只能打开公开链接，本机地址不受支持")
    return text


class Dashboard(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, cfg, token=None):
        self.cfg = cfg
        self.cfg.segmenter.provisional_interval_ms=summary_interval(cfg)*1000
        self.token = token or secrets.token_urlsafe(32)
        self.lock = threading.Lock()
        self.active = None
        self.frame_ancestors = frame_ancestors(cfg)
        super().__init__(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self.server_port}"
        from .web_assistant import Worker
        self.web_worker = Worker(cfg).start()

    @contextmanager
    def operation(self):
        # A disconnected page must not leave a pending start queued for minutes.
        if not self.lock.acquire(timeout=2):
            raise TimeoutError("会议服务正忙，本次操作没有执行，请稍后重试。")
        try:
            yield
        finally:
            self.lock.release()

    def server_close(self):
        worker = getattr(self, 'web_worker', None)
        if worker is not None:
            worker.close()
        super().server_close()

    def start_recording(self, title="", consent=False, profile_id=None, presenter="", report_title=None, session_id="",
                        source="microphone", language=None, dsh_auto_summary=False,
                        asr_backend=None, qwen_language=None, qwen_chunk_seconds=None,
                        word_timestamps=None):
        from .meeting_metadata import validate,save as save_metadata
        if source not in ("microphone", "system"):
            raise ValueError("Invalid recording source")
        defaults = preferences.read(self.cfg)
        if session_id:
            planned=checked_store(self.cfg,session_id)
            try:
                defaults.update(preferences.overrides(planned))
            finally:
                planned.db.close()
        explicit_language = language
        if language is None and preferences.path(self.cfg).exists():
            language=defaults['defaultTranscriptLanguage']
        if asr_backend is None and defaults['defaultAsrModel']!=self.cfg.asr.backend:
            asr_backend=defaults['defaultAsrModel']
        if language not in (None, "auto","zh-en","zh", "en"):
            raise ValueError("Choose Chinese or English for this meeting")
        metadata=validate(presenter,report_title if report_title is not None else title) if report_title is not None or presenter else None
        target = str(session_id or "").strip()
        with self.operation():
            recording_cfg = copy.deepcopy(self.cfg)
            if asr_backend is not None:
                select_recording_backend(recording_cfg, asr_backend)
            if qwen_language is not None:
                if qwen_language not in ("inherit", "auto", "zh", "en"):
                    raise ValueError("无效的 Qwen 识别语言")
                recording_cfg.asr.qwen.language = qwen_language
            if qwen_chunk_seconds is not None:
                if type(qwen_chunk_seconds) not in (int, float) or not 0.5 <= qwen_chunk_seconds <= 4:
                    raise ValueError("Qwen 流式更新间隔须为 0.5 至 4 秒")
                recording_cfg.asr.qwen.chunk_seconds = qwen_chunk_seconds
            if word_timestamps is not None:
                if type(word_timestamps) is not bool:
                    raise ValueError("无效的 Whisper 词级时间戳设置")
                recording_cfg.asr.word_timestamps = word_timestamps
            recording_cfg.segmenter.provisional_interval_ms=summary_interval(self.cfg)*1000
            if language in ('auto','zh-en'):
                recording_cfg.asr.language_hints=[] if language=='auto' else ['zh','en']
                if recording_cfg.asr.backend=='azure':
                    raise ValueError('当前 Azure 转录配置需要选择中文或英文')
                recording_cfg.asr.qwen.language='auto'
            elif language:
                recording_cfg.asr.language_hints = [language]
                recording_cfg.asr.azure.language = {"zh": "zh-CN", "en": "en-US"}[language]
                recording_cfg.notes.language = language
            resuming = False
            if target:
                target_store = checked_store(self.cfg, target)
                try:
                    row = target_store.session()
                    resuming = row["state"] != STATE_PLANNED
                    snapshot_path = target_store.paths.root / "config.snapshot.yaml"
                    if resuming and snapshot_path.exists():
                        recording_cfg = load_config(snapshot_path, env=False)
                    if row["state"] not in (STATE_PLANNED, "starting", "recording", "draining"):
                        raise ValueError("只有筹备中的会议可以从头开始录音")
                finally:
                    target_store.db.close()
            if profile_id is not None:
                from .glossary import profile
                recording_cfg.asr.glossary_profile = profile(profile_id)['id']
            # Repeated clicks/calls reattach; also discover sessions after a dashboard restart.
            candidates = ([self.active] if self.active else [])
            candidates += [p.parent.name for p in self.cfg.output_root.glob("*/session.sqlite3")]
            for sid in dict.fromkeys(candidates):
                # Look for a live recorder without migrating or opening every old store for writes.
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", sid):
                    continue
                db_path = self.cfg.output_root / sid / "session.sqlite3"
                if not db_path.is_file():
                    continue
                try:
                    db = sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.15)
                    try:
                        candidate = db.execute("SELECT state,pid FROM sessions WHERE session_id=?", (sid,)).fetchone()
                    finally:
                        db.close()
                except sqlite3.Error as exc:
                    raise ValueError(f"无法确认会议 {sid} 的录音状态，请稍后重试：{exc}") from exc
                if not candidate or candidate[0] not in ("starting", "recording", "draining") or not process_alive(candidate[1]):
                    continue
                store = checked_store(self.cfg, sid)
                try:
                    row = store.session()
                    if row["state"] in ("starting", "recording", "draining") and process_alive(row.get("pid")):
                        if target and sid != target:
                            raise ValueError("已有会议正在录音，请先停止后再开始本会议")
                        existing_config = json.loads(row["config_json"])
                        existing_asr = existing_config.get("asr", {})
                        requested_asr = to_plain(recording_cfg.asr)
                        previous_source = (store.db.query_one("SELECT value FROM meta WHERE key='capture_source'") or {"value": "microphone"})["value"]
                        if source != previous_source or (language in ("zh","en") and existing_config.get("notes", {}).get("language") != language) or any(existing_asr.get(key) != requested_asr.get(key) for key in
                               ("backend", "model", "language_hints", "initial_prompt", "glossary_profile", "word_timestamps")) or (
                                   recording_cfg.asr.backend == QWEN_BACKEND and existing_asr.get("qwen") != requested_asr.get("qwen")):
                            raise ValueError("Active recording uses different ASR settings or audio source. Stop it before starting another recording.")
                        existing_runner = existing_config.get("runner", {})
                        requested_runner = to_plain(self.cfg.runner)
                        if (existing_runner.get("agent") != requested_runner.get("agent") or
                            (self.cfg.runner.agent == "openai_compatible" and
                             existing_runner.get("openai", {}) != requested_runner.get("openai", {}))):
                            raise ValueError("已有会议正在使用另一套总结配置，请先停止该会议，再开始新的模型总结会议。")
                        self.active = sid
                        if defaults['defaultEnableTranslation']:
                            self.start_translation(sid)
                        return {"ok": True, "session_id": sid, "reused": True, "state": row["state"]}
                finally:
                    store.db.close()
            # Validate the notes adapter before starting the microphone.
            from .agents import build_agent
            if self.cfg.runner.agent != "external":
                build_agent(recording_cfg)
            options = {}
            if source != "microphone":
                options["source"] = source
            if dsh_auto_summary and recording_cfg.runner.agent == "external":
                options["dsh_auto_summary"] = True
            # The recorder owns ASR startup. Never wait for a GPU under the dashboard lock.
            info = start_session(
                recording_cfg,
                session_id=target or None,
                title=title if target else (title or ("Meeting" if language == "en" else "学术会议")),
                consent=consent,
                **options,
            )
            self.active = info["session_id"]
            if explicit_language and not resuming:
                store=checked_store(self.cfg,self.active)
                try:
                    preferences.update_overrides(store,{'defaultTranscriptLanguage':language})
                finally:
                    store.db.close()
            try:
                if metadata and not resuming:
                    store=checked_store(self.cfg,self.active)
                    try:save_metadata(store,*metadata,display_title=not bool(target))
                    finally:store.db.close()
                info["runner_pid"] = (0 if self.cfg.runner.agent == "external"
                                      else spawn_runner(self.cfg, self.active))
            except Exception:
                stop_session(self.cfg, self.active, wait=False)
                raise
            if resuming and (self.cfg.output_root / target / 'translation.state.json').exists():
                translated = None
            elif defaults['defaultEnableTranslation'] and preferences.path(self.cfg).exists():
                translated=self.set_translation(self.active,enabled=True,target_language=({'zh':'en','en':'zh'}.get(language) or defaults['defaultTranslationTarget']),prefer_text=True).get('pid')
            elif not preferences.path(self.cfg).exists():
                translated=self.start_translation(self.active)
            else:
                translated=None
            if translated:
                info["translation_pid"] = translated
            return {"ok": True, **info}

    def start_translation(self, sid, *, target_language=None, explicitly_enabled=False):
        """Start the translation worker when the configuration asks for it."""
        if (self.cfg.translation.backend or "none") == "none":
            return None
        if not self.cfg.translation.enabled and not explicitly_enabled:
            return None
        status = translation_status(self.cfg, sid)
        if status.get("alive"):
            return status.get("pid")
        try:
            return spawn_translator(self.cfg, sid, target_language=target_language)
        except Exception:
            return None

    def set_translation(self, sid, *, enabled: bool, target_language: str = "", prefer_text: bool = False):
        """Turn realtime translation on/off from the panel."""
        backend = (self.cfg.translation.backend or "none").lower()
        from . import web_translation, web_assistant
        from .translation import read_translation_state
        store = checked_store(self.cfg, sid)
        try:
            current = read_translation_state(self.cfg, sid)
            target = target_language or web_translation.opposite_language(store)
            use_web = (prefer_text or current.backend == web_translation.BACKEND or
                backend == 'none' or (backend == 'whisper_translate' and target == 'zh'))
            if use_web and (current.backend == web_translation.BACKEND or web_assistant.model_status(self.cfg)['available']):
                result = web_translation.configure(self.cfg, store, enabled, target)
                self.web_worker.wake()
                return {'ok':True, **result}
        finally:
            store.db.close()
        if enabled and backend == "none":
            raise ValueError(
                "未配置翻译后端。请在 config 里设置 translation.backend"
                "（whisper_translate 可离线译成英文，或 openai_compatible / cli）"
            )
        if enabled and backend == "whisper_translate":
            target = (target_language or self.cfg.translation.target_language or "en").lower()
            if not target.startswith("en"):
                raise ValueError("whisper_translate 只能译成英文；其他目标语言请配置 openai_compatible 或 cli 后端")
        if not enabled:
            return {"ok": True, **stop_translator(self.cfg, sid)}
        pid = self.start_translation(sid, target_language=target_language or None, explicitly_enabled=True)
        status = translation_status(self.cfg, sid)
        return {"ok": True, "pid": pid, **status}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Never log access tokens or transcript content.

    def respond(self, status, data, content_type="application/json; charset=utf-8"):
        body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", f"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors {self.server.frame_ancestors}")
        try:
            self.connection.settimeout(6)
            self.end_headers()
            self.wfile.write(body)
        except (ConnectionError, TimeoutError):
            self.close_connection = True

    def authorized(self):
        if self.headers.get("Host") != urlsplit(self.server.origin).netloc:
            return False
        origin = self.headers.get("Origin")
        if origin and origin != self.server.origin:
            return False
        return secrets.compare_digest(self.headers.get("X-Conference-Token", ""), self.server.token)

    def do_GET(self):
        route = urlsplit(self.path)
        if route.path in ("/", "/app.js", "/notebook.js", "/assistant.js", "/workbench.js", "/workbench.css", "/review.js", "/embed.js", "/timeline.js", "/markdown.js", "/workspace.js", "/meeting-template.js", "/web-chat.js", "/web-chat.css"):
            if self.headers.get("Host") != urlsplit(self.server.origin).netloc:
                return self.respond(403, {"error": "Invalid host"})
            name = "dashboard.html" if route.path == "/" else ("assistant.js" if route.path=="/assistant.js" else ("notebook.js" if route.path=="/notebook.js" else "dashboard.js"))
            if route.path in ("/workbench.js", "/workbench.css", "/review.js", "/embed.js", "/timeline.js", "/markdown.js", "/workspace.js", "/meeting-template.js", "/web-chat.js", "/web-chat.css"):
                name = route.path[1:]
            mime = "text/html; charset=utf-8" if route.path == "/" else ("text/css; charset=utf-8" if route.path.endswith(".css") else "text/javascript; charset=utf-8")
            return self.respond(200, Path(__file__).with_name(name).read_bytes(), mime)
        if not self.authorized():
            return self.respond(403, {"error": "请使用 Agent 返回的完整面板链接"})
        try:
            if route.path == '/api/summary-preferences':
                from .summary_preferences import read
                return self.respond(200,read(self.server.cfg))
            if route.path == '/api/web-chat':
                from . import web_assistant
                query = parse_qs(route.query)
                store = checked_store(self.server.cfg, query.get('session_id', [''])[0])
                try:
                    status = web_assistant.model_status(self.server.cfg)
                    return self.respond(200, {'ok':True, 'chat':web_assistant.state(store),
                        **status, 'model':self.server.cfg.runner.openai.model})
                finally:
                    store.db.close()
            if route.path == "/api/health":
                return self.respond(200, {"ok":True})
            if route.path == "/api/info":
                cfg = self.server.cfg
                sessions = meeting_history(cfg)
                defaults=preferences.read(cfg)
                from .glossary import catalog
                credential_ready = True
                if cfg.runner.agent == 'openai_compatible' and cfg.runner.openai.require_api_key:
                    from .credentials import credential_path
                    credential_ready = bool(os.environ.get(cfg.runner.openai.api_key_env)) or bool(
                        cfg.runner.openai.credential_name and credential_path(cfg.runner.openai.credential_name).exists())
                return self.respond(200, {"ok": True, "sessions": sessions, "active": self.server.active,
                    "summary_credential_ready": credential_ready,
                    "summary_interval_seconds": summary_interval(cfg),
                    "speaker_profiles": catalog()['speakers'],
                    "glossary_profile": cfg.asr.glossary_profile,
                    "asr_defaults": {"backend": defaults["defaultAsrModel"], "whisper_model": cfg.asr.model,
                                     "word_timestamps": cfg.asr.word_timestamps,
                                     "qwen_language": cfg.asr.qwen.language,
                                     "qwen_chunk_seconds": cfg.asr.qwen.chunk_seconds},
                    "agent": cfg.runner.agent, "device": str(cfg.audio.device_id),
                    "language": defaults["defaultTranscriptLanguage"], "system_audio_available": sys.platform == "win32",
                    "cloud_audio": cfg.privacy.upload_audio, "cloud_notes": cfg.privacy.allow_cloud_notes,
                    "translation_backend": cfg.translation.backend,
                    "translation_target": cfg.translation.target_language,
                    "output_root": str(cfg.output_root)})
            if route.path == '/api/audio/waveform':
                from .playback import audio_waveform
                query=parse_qs(route.query)
                store=checked_store(self.server.cfg,query.get('session_id',[''])[0])
                try:return self.respond(200,{'ok':True,'session_id':store.session_id,**audio_waveform(store)})
                finally:store.db.close()
            if route.path == '/api/audio':
                from .playback import audio_clip
                query=parse_qs(route.query)
                store=checked_store(self.server.cfg,query.get('session_id',[''])[0])
                try:
                    body=audio_clip(store,int(query.get('start_ms',['0'])[0]),int(query.get('end_ms',['60000'])[0]))
                    return self.respond(200,body,'audio/wav')
                finally:store.db.close()
            if route.path in ('/api/notebook','/api/notebook/image'):
                from . import notebook
                query=parse_qs(route.query)
                with self.server.operation():
                    store=checked_store(self.server.cfg,query.get('session_id',[''])[0])
                    try:
                        if route.path.endswith('/image'):
                            body,mime=notebook.image(store,query.get('id',[''])[0])
                            return self.respond(200,body,mime)
                        return self.respond(200,notebook.read(store))
                    finally:
                        store.db.close()
            if route.path == "/api/caption":
                sid = parse_qs(route.query).get("session_id", [""])[0]
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", sid):
                    raise ValueError("无效的会话编号")
                status = json.loads((self.server.cfg.output_root / sid / "status.json").read_text(encoding="utf-8"))
                return self.respond(200, {k:status.get(k) for k in ("session_id","updated_utc","asr_final","asr_partial")})
            if route.path == "/api/snapshot":
                sid = parse_qs(route.query).get("session_id", [""])[0]
                result = snapshot(self.server.cfg, sid)
                previous = parse_qs(route.query).get("sections")
                if previous:
                    result = section_update(result, previous[0])
                return self.respond(200, result)
            if route.path == "/api/speakers/dossier":
                from . import meeting_metadata, speaker_dossier
                sid = parse_qs(route.query).get("session_id", [""])[0]
                with self.server.operation():
                    store = checked_store(self.server.cfg, sid)
                    try:
                        return self.respond(200, {"ok": True, "session_id": sid,
                                                  "speakers": speaker_dossier.read(store),
                                                  **meeting_metadata.read_schedule(store)})
                    finally:
                        store.db.close()
            return self.respond(404, {"error": "Not found"})
        except (ValueError, FileNotFoundError) as exc:
            return self.respond(400, {"error": str(exc)})
        except TimeoutError as exc:
            return self.respond(503, {"error": str(exc)})
        except Exception as exc:
            return self.respond(500, {"error": str(exc)})

    def discard_rejected_body(self):
        # On Windows unread request bytes can reset the connection before the error arrives.
        previous_timeout=self.connection.gettimeout()
        try:
            size=int(self.headers.get('Content-Length','0'))
            if 0<size<=17*1024*1024:
                deadline=time.monotonic()+.25
                while size and time.monotonic()<deadline:
                    self.connection.settimeout(max(.001,deadline-time.monotonic()))
                    part=self.rfile.read1(min(size,65536))
                    if not part:break
                    size-=len(part)
        except (OSError,ValueError):pass
        finally:self.connection.settimeout(previous_timeout)

    def do_POST(self):
        if not self.authorized():
            self.discard_rejected_body()
            return self.respond(403, {"error": "Invalid origin or token"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            route_path = urlsplit(self.path).path
            upload=route_path=='/api/notebook/image'
            dossier_body=route_path in ('/api/speakers/dossier','/api/speakers/profile','/api/meeting/speaker-profile')
            maximum=17*1024*1024 if upload else (1000000 if route_path=='/api/notebook' or route_path.startswith('/api/review/') or route_path.startswith('/api/reading/') or dossier_body else 16384)
            if not 0 < size <= maximum:
                self.discard_rejected_body()
                raise ValueError("Invalid body size")
            data = json.loads(self.rfile.read(size))
            route = urlsplit(self.path).path
            if route=='/api/summary-preferences':
                from .summary_preferences import save
                return self.respond(200,save(self.server.cfg,data))
            if route.startswith('/api/review/') or route in ('/api/speakers/new','/api/speakers/merge','/api/speakers/rename','/api/speakers/bulk'):
                from . import review_layers as review,meeting_speakers as speakers
                with self.server.operation():
                    store=checked_store(self.server.cfg,data.get('session_id',''))
                    try:
                        if route=='/api/review/read':result=review.details(store,data.get('segment_ids'))
                        elif route=='/api/review/save':result=review.save_batch(store,data.get('edits'))
                        elif route=='/api/review/undo':result=review.undo(store,data.get('segment_id'),data.get('field'),data.get('revision'))
                        elif route=='/api/speakers/new':result={'speaker_id':speakers.new_speaker(store),'speakers':store.speakers()}
                        elif route=='/api/speakers/merge':result=speakers.merge(store,data.get('source'),data.get('target'))
                        elif route=='/api/speakers/rename':result=speakers.rename(store,data.get('speaker_id'),data.get('display_name'),expected_updated_utc=data.get('expected_updated_utc'))
                        elif route=='/api/speakers/bulk':result=speakers.assign_bulk(store,data.get('speaker_id'),data.get('scope'),from_segment_id=data.get('from_segment_id'))
                        else:return self.respond(404,{'error':'Not found'})
                        if route in ('/api/review/save','/api/review/undo'):
                            changed=data.get('edits',[]) if route.endswith('/save') else [data]
                            if any(x.get('field')=='transcript' for x in changed):
                                translated=translation_status(self.server.cfg,store.session_id)
                                if translated.get('enabled'):self.server.start_translation(store.session_id,target_language=translated.get('target_language'),explicitly_enabled=True)
                        return self.respond(200,{'ok':True,**result})
                    except review.ReviewConflict as exc:return self.respond(409,{'error':str(exc)})
                    finally:store.db.close()
            if route == '/api/reading/save':
                from . import reading_pages, meeting_edits as edits
                with self.server.operation():
                    store = checked_store(self.server.cfg, data.get('session_id', ''))
                    try:
                        reading_pages.save(store, data)
                        translation = translation_status(self.server.cfg, store.session_id)
                        target = (translation.get('target_language') or '').lower()
                        from .web_translation import opposite_language
                        target = target or opposite_language(store)
                        translations = {key: {'text': value.get('text') or '', 'target_lang': value.get('target_lang')}
                                        for key, value in store.translation_map(target).items()}
                        segments = edits.project_segments(store, store.segments())
                        pages = reading_pages.paragraphs(store, segments, translations, target,
                                                         closed=store.session()['state'] in ('closed', 'failed'))
                        self.server.web_worker.wake()
                        return self.respond(200, {'ok': True, 'session_id': store.session_id,
                                                  'paragraphs': pages, **reading_pages.public_state(store)})
                    except reading_pages.ParagraphConflict as exc:
                        return self.respond(409, {'error': str(exc)})
                    except ValueError as exc:
                        return self.respond(400, {'error': str(exc)})
                    finally:
                        store.db.close()
            if route == '/api/web-chat':
                from . import web_assistant
                with self.server.operation():
                    store = checked_store(self.server.cfg, data.get('session_id', ''))
                    try:
                        chat = web_assistant.enqueue(store, data.get('request_id'), data.get('prompt'),data.get('kind','question'))
                        status = web_assistant.model_status(self.server.cfg)
                    finally:
                        store.db.close()
                self.server.web_worker.wake()
                return self.respond(200, {'ok':True, 'chat':chat, **status,
                    'model':self.server.cfg.runner.openai.model, 'queued':True})
            if route in ('/api/workspace/edit', '/api/live/config', '/api/live/edit','/api/live/request'):
                from . import meeting_edits, meeting_live
                with self.server.operation():
                    store = checked_store(self.server.cfg, data.get('session_id', ''))
                    try:
                        if route in ('/api/live/edit','/api/live/request'):
                            from . import realtime_summary
                            (realtime_summary.edit if route.endswith('/edit') else realtime_summary.enqueue)(store,data)
                            workspace = meeting_edits.state(store)
                            workspace['live'] = meeting_live.dashboard_state(store)
                        elif route == '/api/live/config':
                            if 'academic' not in data and 'meetingType' not in data and not meeting_live._read(store).get('manualMode'):
                                data=dict(data,academic=preferences.effective(self.server.cfg,store)['defaultMeetingType']=='academic')
                            live = meeting_live.configure(store, data)
                            self.server.web_worker.wake()
                            workspace = meeting_edits.state(store)
                            workspace['live'] = live
                        else:
                            command = data.get('command') or {key:data.get(key) for key in
                                ('operation_id','expected_revision','operations')}
                            workspace = meeting_edits.apply(store, command, actor='human')
                            workspace['live'] = meeting_live.dashboard_state(store)
                        return self.respond(200, {'ok':True, 'workspace':workspace})
                    except meeting_edits.WorkspaceConflict as error:
                        return self.respond(409, {'error':str(error), 'workspace':meeting_edits.state(store)})
                    finally:
                        store.db.close()
            if route == '/api/meeting/metadata':
                from .meeting_metadata import save as save_metadata
                with self.server.operation():
                    store=checked_store(self.server.cfg,data.get('session_id',''))
                    try:
                        # A meeting pre-created via "new meeting" keeps its
                        # explicit name even after recording starts.
                        from .meeting_metadata import is_planned_origin
                        planned = store.session()["state"] == STATE_PLANNED or is_planned_origin(store)
                        result = {'ok':True,'session_id':store.session_id,**save_metadata(store,data.get('presenter',''),data.get('report_title',''),display_title=not planned)}
                    finally:store.db.close()
                return self.respond(200, result)
            if route == '/api/meetings/create':
                with self.server.operation():
                    result = create_meeting(
                        self.server.cfg,
                        title=str(data.get('title', '')),
                        agenda=str(data.get('agenda', '')),
                        presenter=str(data.get('presenter', 'none')),
                        report_title=str(data.get('report_title', 'none')),
                        scheduled_for=str(data.get('scheduled_for', '')),
                        location=str(data.get('location', '')),
                    )
                return self.respond(200, {'ok': True, **result})
            if route == '/api/meetings/update':
                sid = str(data.get('session_id', ''))
                fields = {}
                for key in ('title', 'agenda', 'presenter', 'report_title', 'scheduled_for', 'location'):
                    if key in data:
                        fields[key] = data[key] if isinstance(data[key], str) else str(data[key] or '')
                with self.server.operation():
                    result = update_meeting(self.server.cfg, sid, **fields)
                return self.respond(200, {'ok': True, **result})
            if route == '/api/open-external':
                # The sandboxed panel iframe cannot open popups; the local service
                # asks the operating system for the user's default browser.
                import webbrowser
                target = external_link(data.get('url'))
                opened = bool(webbrowser.open(target, new=2))
                return self.respond(200 if opened else 500, {'ok': opened, 'url': target} if opened else {'error': '系统未能打开浏览器'})
            if route == '/api/meeting/speaker-profile':
                from . import speaker_dossier
                with self.server.operation():
                    store = checked_store(self.server.cfg, data.get('session_id', ''))
                    try:
                        saved = speaker_dossier.save_single_profile(
                            store,
                            bio_md=data.get('bio_md', ''),
                            sources=data.get('sources'),
                            name=data.get('name'),
                            status=data.get('status', 'draft'),
                            generated_by=data.get('generated_by', 'dsh_native'),
                        )
                        return self.respond(200, {'ok': True, 'session_id': store.session_id,
                                                  'speaker': saved,
                                                  'profile': speaker_dossier.read_profile(store)})
                    finally:
                        store.db.close()
            if route == '/api/speakers/dossier':
                from . import speaker_dossier
                with self.server.operation():
                    store = checked_store(self.server.cfg, data.get('session_id', ''))
                    try:
                        saved = speaker_dossier.save(store, data.get('speakers'))
                        return self.respond(200, {'ok': True, 'session_id': store.session_id, 'speakers': saved})
                    finally:
                        store.db.close()
            if route == '/api/speakers/profile':
                from . import speaker_dossier
                with self.server.operation():
                    store = checked_store(self.server.cfg, data.get('session_id', ''))
                    try:
                        saved = speaker_dossier.save_profile(
                            store,
                            str(data.get('speaker_id', '')),
                            data.get('bio_md', ''),
                            sources=data.get('sources'),
                            status=data.get('status', 'draft'),
                            generated_by=data.get('generated_by', 'dsh_native'),
                        )
                        return self.respond(200, {'ok': True, 'session_id': store.session_id, 'speaker': saved})
                    finally:
                        store.db.close()
            if route == '/api/notebook/export':
                from .notebook import combined_markdown
                with self.server.operation():
                    store=checked_store(self.server.cfg,data.get('session_id',''))
                    try:return self.respond(200,{'markdown':combined_markdown(store)})
                    finally:store.db.close()
            if route in ('/api/notebook','/api/notebook/image'):
                from . import notebook
                with self.server.operation():
                    store=checked_store(self.server.cfg,data.get('session_id',''))
                    try:
                        result=notebook.add_image(store,data) if route.endswith('/image') else notebook.save(store,data.get('text'),data.get('revision'))
                        return self.respond(200,result)
                    except notebook.NotebookConflict as exc:
                        return self.respond(409,{'error':str(exc)})
                    finally:
                        store.db.close()
            if route == '/api/summary/interval':
                seconds=data.get('seconds')
                if type(seconds) is not int or not 10<=seconds<=300:
                    raise ValueError('Summary interval must be an integer from 10 to 300 seconds')
                with self.server.operation():
                    control=None
                    if data.get('session_id'):
                        store=checked_store(self.server.cfg,data['session_id'])
                        try:
                            row=store.session()
                            if row['state'] in ('starting','recording') and process_alive(row.get('pid')):
                                control=store.push_control('summary_interval',{'seconds':seconds})
                        finally: store.db.close()
                    path=self.server.cfg.output_root/'_live'/'preferences.json'
                    path.parent.mkdir(parents=True,exist_ok=True)
                    temp=path.with_suffix('.tmp')
                    temp.write_text(json.dumps({'summary_interval_seconds':seconds}),encoding='utf-8')
                    temp.replace(path)
                    self.server.cfg.segmenter.provisional_interval_ms=seconds*1000
                    return self.respond(200,{'ok':True,'seconds':seconds,'control_id':control,'queued':control is not None})
            if route == "/api/start":
                return self.respond(200, self.server.start_recording(
                    str(data.get("report_title", data.get("title", "")))[:300], data.get("consent") is True,
                    data.get("profile_id"), presenter=data.get("presenter", ""), report_title=data.get("report_title"),
                    session_id=str(data.get("session_id") or ""), source=data.get("source", "microphone"),
                    language=data.get("language"), dsh_auto_summary=data.get("dsh_auto_summary") is True,
                    asr_backend=data.get("asr_backend"), qwen_language=data.get("qwen_language"),
                    qwen_chunk_seconds=data.get("qwen_chunk_seconds"),
                    word_timestamps=data.get("word_timestamps")))
            sid = data.get("session_id", "")
            if route == "/api/history/delete":
                if data.get("confirm_session_id") != sid:
                    raise ValueError("删除确认与所选会议不一致")
                with self.server.operation():
                    result = archive_session(self.server.cfg, sid)
                    if self.server.active == sid:
                        self.server.active = None
                return self.respond(200, {"ok": True, **result})
            store = checked_store(self.server.cfg, sid)
            store.db.close()
            if route in ('/api/summary/retry', '/api/summary/overview', '/api/assistant/query'):
                with self.server.operation():
                    store=checked_store(self.server.cfg,sid)
                    try:
                        from .db import utc_now
                        config=json.loads(store.session()['config_json'])
                        if config.get('runner',{}).get('agent')!='openai_compatible':
                            raise ValueError('This meeting does not use the independent API summary backend')
                        from .runner import Runner
                        from .agents import OfflineExtractiveAgent
                        session_cfg=load_config(store.paths.root/'config.snapshot.yaml')
                        if not session_cfg.privacy.allow_cloud_notes:
                            raise ValueError('当前会议未允许云端模型处理')
                        # Scheduling is local; only the independent worker calls the model.
                        scheduler=Runner(session_cfg,store,agent=OfflineExtractiveAgent())
                        if route == '/api/assistant/query':
                            from .meeting_assistant import enqueue
                            overview=enqueue(store,data.get('instruction'),data.get('request_id'),data.get('update_map') is True,data.get('mode','strict'))
                            created=[]
                        else:
                            overview=scheduler.request_overview() if route == '/api/summary/overview' else {}
                            created=scheduler.poll_and_enqueue(limit=scheduler.events.max_seq(sid)+1)
                        with store.db.tx() as conn:
                            count=conn.execute("UPDATE tasks SET state='pending', attempts=0, available_at_utc=?, lease_owner=NULL, lease_expires_utc=NULL WHERE session_id=? AND state IN ('failed','dead') AND (type LIKE 'note.%' OR type IN ('assistant.query','transcript.review'))",(utc_now(),sid)).rowcount
                        alive=runner_alive(store)
                        pid=None if alive else spawn_runner(self.server.cfg,sid)
                        result={'requeued':count,'enqueued':len(created),'runner_reused':alive,'runner_pid':pid,**overview}
                    finally:
                        store.db.close()
            elif route == "/api/stop":
                result = stop_session(self.server.cfg, sid, wait=False)
            elif route == "/api/asr/switch":
                backend = data.get("backend")
                if backend not in RECORDING_BACKENDS:
                    raise ValueError("无效的转录模型")
                store = checked_store(self.server.cfg, sid)
                try:
                    row = store.session()
                    if row["state"] != "recording" or not process_alive(row.get("pid")):
                        raise ValueError("只有录音中可以切换转录模型")
                    if row["asr_backend"] not in RECORDING_BACKENDS:
                        raise ValueError("这场录音的转录后端不支持切换")
                    result = {"control_id": store.push_control("asr_switch", {"backend": backend}), "queued": True}
                finally:
                    store.db.close()
            elif route == '/api/profile':
                from .glossary import profile
                selected = profile(data.get('profile_id','general'))
                store = checked_store(self.server.cfg, sid)
                try:
                    if store.session()['state'] != 'recording' or not process_alive(store.session().get('pid')):
                        raise ValueError('Speaker switching requires an active recording')
                    result = {'control_id':store.push_control('profile', {'profile_id':selected['id']}), 'queued':True}
                finally:
                    store.db.close()
            elif route == "/api/boundary":
                result = mark_boundary(self.server.cfg, sid, data.get("kind", "turn"))
            elif route == "/api/translation":
                result = self.server.set_translation(
                    sid,
                    enabled=data.get("enabled") is True,
                    target_language=str(data.get("target_language") or "")[:16],
                    prefer_text=data.get('prefer_text') is True,
                )
                if not data.get('automatic'):
                    store=checked_store(self.server.cfg,sid)
                    try:
                        changes={'defaultEnableTranslation':data.get('enabled') is True}
                        if data.get('target_language') in ('zh','en'):
                            changes['defaultTranslationTarget']=data['target_language']
                        preferences.update_overrides(store,changes)
                    finally:
                        store.db.close()
            else:
                return self.respond(404, {"error": "Not found"})
            return self.respond(200, {"ok": True, **result})
        except (ValueError, PermissionError, FileNotFoundError) as exc:
            return self.respond(400, {"error": str(exc)})
        except TimeoutError as exc:
            return self.respond(503, {"error": str(exc)})
        except Exception as exc:
            return self.respond(500, {"error": str(exc)})


def _request(info, route, data=None):
    req = Request(info["origin"] + route,
                  data=json.dumps(data).encode() if data is not None else None,
                  headers={"X-Conference-Token": info["token"], "Content-Type": "application/json"})
    # This is always a loopback call; never route private transcripts via a system proxy.
    with build_opener(ProxyHandler({})).open(req, timeout=15) as response:
        return json.load(response)


def ensure_dashboard(cfg):
    cfg = copy.deepcopy(cfg)
    # Shorter windows / periodic drafts only for this live mode, not global config.
    cfg.asr.max_window_ms = min(cfg.asr.max_window_ms, 8000)
    cfg.segmenter.provisional_interval_ms = min(cfg.segmenter.provisional_interval_ms, 30000)
    cfg.runner.poll_wait_ms = min(cfg.runner.poll_wait_ms, 1000)
    # Shorter audio chunks make realtime translation appear sooner (the
    # translator can only cut a segment once its audio file exists) and reduce
    # what a crash can lose.
    cfg.audio.chunk_seconds = min(cfg.audio.chunk_seconds, 3)
    cfg.translation.poll_wait_ms = min(cfg.translation.poll_wait_ms, 1000)
    # A new implementation must not silently reuse a daemon with old Python code.
    fingerprint = b''.join(Path(__file__).with_name(name).read_bytes() for name in
        ('dashboard.py', 'recorder.py', 'db.py', 'store.py', 'service.py', 'meeting_edits.py', 'meeting_live.py', 'realtime_summary.py', 'live_digest.py', 'summary_preferences.py', 'web_assistant.py', 'web_translation.py', 'reading_pages.py'))
    digest = hashlib.sha256(json.dumps(to_plain(cfg), sort_keys=True).encode() + fingerprint).hexdigest()[:16]
    runtime = cfg.output_root / "_live"
    runtime.mkdir(parents=True, exist_ok=True)
    ready = runtime / f"{digest}.json"
    # Windows byte-range lock serializes simultaneous Agent launches across processes.
    lock_path = runtime / f"{digest}.lock"
    with lock_path.open("a+b") as lock:
        lock.seek(0)
        if not lock.read(1):
            lock.write(b"0")
            lock.flush()
        lock.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
        try:
            try:
                info = json.loads(ready.read_text(encoding="utf-8"))
                if info.get("audio_runtime") == "desktop":
                    _request(info, "/api/health")
                    return info
            except (OSError, ValueError):
                pass
            if restricted_windows_process():
                raise PermissionError(
                    "当前 Agent 沙箱可以枚举设备，但不能打开 Windows 麦克风。"
                    "请让 Agent 使用经批准的非沙箱 exec（require_escalated）运行同一 live 命令，"
                    "或由用户双击 scripts/conference-live.cmd。无需管理员权限；"
                    "正常环境下启动一次后，后续沙箱调用可复用该本地服务。")
            config_path = runtime / f"{digest}.yaml"
            _write_config_snapshot(cfg, config_path)
            env = dict(os.environ)
            env["PYTHONPATH"] = str(project_root() / "src") + os.pathsep + env.get("PYTHONPATH", "")
            env["PYTHONDONTWRITEBYTECODE"] = "1"
            env["PYTHONIOENCODING"] = "utf-8"
            kwargs = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
            instance = secrets.token_hex(16)
            with (runtime / "dashboard.log").open("a", encoding="utf-8") as log:
                proc = subprocess.Popen([sys.executable, "-m", "scientific_conference.dashboard",
                    "--config", str(config_path), "--ready", str(ready), "--instance", instance], env=env,
                    cwd=str(project_root()), stdin=subprocess.DEVNULL, stdout=log, stderr=log, **kwargs)
            deadline = time.monotonic() + 12
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    raise RuntimeError("面板启动失败，请查看 meetings/_live/dashboard.log")
                try:
                    info = json.loads(ready.read_text(encoding="utf-8"))
                    if info.get("instance") == instance:
                        _request(info, "/api/health")
                        return info
                except (OSError, ValueError):
                    pass
                time.sleep(.15)
            raise TimeoutError("面板尚未就绪，请重试")
        finally:
            if os.name == "nt":
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)


def launch_live(cfg, *, start=False, consent=False, title="", session_id=""):
    info = ensure_dashboard(cfg)
    result = {"ok": True}
    if start:
        result = _request(info, "/api/start", {"title": title, "consent": consent})
        session_id = result["session_id"]
    elif session_id:
        _request(info, "/api/snapshot?session_id=" + session_id)
    result["dashboard_url"] = info["origin"] + "/#token=" + info["token"] + ("&session=" + session_id if session_id else "")
    result["message"] = "请在 Agent 浏览器面板打开 dashboard_url；网页每秒刷新，不需要持续轮询聊天。"
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    parser.add_argument("--ready", required=True)
    parser.add_argument("--instance", default="")
    args = parser.parse_args()
    if restricted_windows_process():
        raise PermissionError("麦克风面板不能从受限 Windows 进程启动；请使用经批准的桌面运行环境。")
    # Detached instances receive an already resolved configuration snapshot.
    # Reapplying SC_* overrides could restore the legacy notes runner in DSH.
    server = Dashboard(load_config(args.config, env=not bool(args.instance)))
    ready = Path(args.ready)
    temp = ready.with_suffix(".tmp")
    temp.write_text(json.dumps({"origin": server.origin, "token": server.token, "pid": os.getpid(), "instance": args.instance, "audio_runtime": "desktop"}), encoding="utf-8")
    os.replace(temp, ready)
    server.serve_forever()


if __name__ == "__main__":
    main()
