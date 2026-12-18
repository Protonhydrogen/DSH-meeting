"""Recording policies. A provider owns its startup and stream construction."""
from dataclasses import dataclass
from typing import Callable

from .base import ASR_SAMPLE_RATE
from .streaming import StreamingTranscriber


@dataclass(frozen=True)
class Policy:
    factory: Callable | None = None
    stream_factory: Callable | None = None
    deferred: bool = False
    nonblocking: bool = False
    restore_clock: bool = False
    batch_ms: int = 0
    status_seconds: float = 2.0
    backlog: int = 0


def _qwen(cfg):
    from .qwen import QwenBackend
    return QwenBackend(cfg.asr.qwen, language_hints=cfg.asr.language_hints)


def _qwen_stream(cfg, backend, gate, offset_ms, diarizer):
    from .qwen import QwenTranscriber
    return QwenTranscriber(
        backend, gate, session_offset_ms=offset_ms,
        max_window_ms=round(cfg.asr.qwen.max_utterance_seconds * 1000),
        preroll_ms=max(500, cfg.vad.min_speech_ms + cfg.vad.pad_ms + 100),
        end_hold_ms=max(0, gate.min_silence_ms - gate.pad_ms) + gate.frame_samples * 1000 / ASR_SAMPLE_RATE,
        diarizer=diarizer,
    )


DEFAULT = Policy()
PROVIDERS = {
    'faster_whisper': DEFAULT,
    'qwen3_asr': Policy(_qwen, _qwen_stream, deferred=True, nonblocking=True,
                        restore_clock=True, batch_ms=750, status_seconds=0.5, backlog=6000),
}


def policy(name):
    return PROVIDERS.get(name, DEFAULT)


def make_stream(cfg, backend, gate, offset_ms, diarizer):
    factory = policy(backend.name).stream_factory
    if factory:
        return factory(cfg, backend, gate, offset_ms, diarizer)
    return StreamingTranscriber(
        backend, gate, session_offset_ms=offset_ms,
        max_window_ms=cfg.asr.max_window_ms,
        overlap_ms=max(1000, cfg.vad.pad_ms * 4),
        min_segment_ms=cfg.asr.min_segment_ms,
        preroll_ms=max(300, cfg.vad.pad_ms + 200),
        diarizer=diarizer,
    )

