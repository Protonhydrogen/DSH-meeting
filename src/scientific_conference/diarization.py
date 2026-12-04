"""Speaker labelling backends.

Honest scope statement
----------------------
Voice activity detection cannot identify a person, and an offline clustering
backend cannot prove a real name either.  This module therefore offers:

``none``
    every segment is labelled ``speaker_unknown``.  This is the **default** and
    is the only mode that makes no claim about who was speaking.

``local_mfcc``
    an **experimental** offline diarizer: MFCC statistics per utterance are
    clustered online with cosine similarity, producing ``speaker_01``-style
    session-local labels.  Its accuracy is measured by ``conference selftest``
    and reported in ``docs/04-acceptance.md``; treat the labels as a hint that
    a human should confirm.

``azure``
    labels come from the Azure ConversationTranscriber adapter and are already
    attached to the ASR result, so :class:`NullDiarizer` is used here.

Real names are attached separately through ``conference.set_speaker`` with an
explicit source (``agenda``/``manual``), and the mapping history is preserved.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

import numpy as np

__all__ = ["Diarizer", "NullDiarizer", "LocalMfccDiarizer", "load_diarizer", "mfcc_features"]

SPEAKER_UNKNOWN = "speaker_unknown"


class Diarizer:
    name = "none"

    def assign(
        self,
        samples: np.ndarray,
        sample_rate: int,
        *,
        start_ms: int = 0,
        end_ms: int = 0,
        text: str = "",
    ) -> tuple[str | None, float | None]:
        return None, None

    def info(self) -> dict[str, Any]:
        return {"backend": self.name}

    def reset(self) -> None:
        return None


class NullDiarizer(Diarizer):
    name = "none"


# --------------------------------------------------------------------------
# feature extraction
# --------------------------------------------------------------------------
def _mel_filterbank(n_mels: int, n_fft: int, sample_rate: int, fmin: float = 20.0, fmax: float | None = None) -> np.ndarray:
    fmax = fmax or sample_rate / 2.0
    def hz_to_mel(f: float) -> float:
        return 2595.0 * math.log10(1.0 + f / 700.0)

    def mel_to_hz(m: float) -> float:
        return 700.0 * (10 ** (m / 2595.0) - 1.0)

    mels = np.linspace(hz_to_mel(fmin), hz_to_mel(fmax), n_mels + 2)
    freqs = mel_to_hz(mels)
    bins = np.floor((n_fft + 1) * freqs / sample_rate).astype(int)
    bins = np.clip(bins, 0, n_fft // 2)
    fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float64)
    for i in range(1, n_mels + 1):
        left, center, right = bins[i - 1], bins[i], bins[i + 1]
        if center == left:
            center = left + 1
        if right == center:
            right = center + 1
        for k in range(left, min(center, fb.shape[1])):
            fb[i - 1, k] = (k - left) / max(1, center - left)
        for k in range(center, min(right, fb.shape[1])):
            fb[i - 1, k] = (right - k) / max(1, right - center)
    return fb


def _dct_matrix(n_out: int, n_in: int) -> np.ndarray:
    m = np.zeros((n_out, n_in), dtype=np.float64)
    for k in range(n_out):
        for n in range(n_in):
            m[k, n] = math.cos(math.pi * k * (2 * n + 1) / (2 * n_in))
    m[0, :] *= math.sqrt(1.0 / n_in)
    m[1:, :] *= math.sqrt(2.0 / n_in)
    return m


@dataclass
class MfccConfig:
    n_mfcc: int = 20
    n_mels: int = 26
    n_fft: int = 512
    hop_ms: float = 10.0
    win_ms: float = 25.0
    lifter: int = 22


def mfcc_features(samples: np.ndarray, sample_rate: int, cfg: MfccConfig | None = None) -> np.ndarray:
    """Return an ``(n_frames, n_mfcc + 1)`` matrix (MFCCs + log energy)."""
    cfg = cfg or MfccConfig()
    x = np.asarray(samples, dtype=np.float64).ravel()
    if sample_rate != 16000:
        from .audio.resample import resample_fixed

        x = resample_fixed(x, sample_rate, 16000).astype(np.float64)
        sample_rate = 16000
    win = int(sample_rate * cfg.win_ms / 1000.0)
    hop = max(1, int(sample_rate * cfg.hop_ms / 1000.0))
    if x.size < win:
        x = np.pad(x, (0, win - x.size))
    n_frames = 1 + (x.size - win) // hop
    if n_frames <= 0:
        return np.zeros((0, cfg.n_mfcc + 1), dtype=np.float64)

    idx = np.arange(win)[None, :] + hop * np.arange(n_frames)[:, None]
    frames = x[idx]
    frames = frames * np.hamming(win)[None, :]

    mag = np.abs(np.fft.rfft(frames, n=cfg.n_fft, axis=1)) ** 2
    fb = _mel_filterbank(cfg.n_mels, cfg.n_fft, sample_rate)
    mel = np.log(mag @ fb.T + 1e-10)
    dct = _dct_matrix(cfg.n_mfcc, cfg.n_mels)
    mfcc = mel @ dct.T
    if cfg.lifter > 0:
        n = np.arange(cfg.n_mfcc)
        lift = 1 + (cfg.lifter / 2) * np.sin(np.pi * n / cfg.lifter)
        mfcc = mfcc * lift[None, :]
    energy = np.log(np.sum(frames**2, axis=1) + 1e-10)[:, None]
    return np.concatenate([mfcc, energy], axis=1)


def _estimate_f0(samples: np.ndarray, sample_rate: int, *, fmin: float = 60.0, fmax: float = 400.0) -> float | None:
    """Autocorrelation pitch estimate over the voiced frames of an utterance.

    Cepstral mean normalisation deliberately removes the channel colouring, and
    with it much of the vocal-tract information that separates two talkers.  The
    fundamental frequency survives that normalisation and is the single most
    useful cheap cue, so it is added back as its own weighted block.
    """
    from .audio.resample import resample_fixed

    x = np.asarray(samples, dtype=np.float64).ravel()
    if sample_rate != 16000:
        x = resample_fixed(x, sample_rate, 16000).astype(np.float64)
        sample_rate = 16000
    win = int(0.04 * sample_rate)
    hop = int(0.02 * sample_rate)
    if x.size < win * 2:
        return None
    lo = max(2, int(sample_rate / fmax))
    hi = min(win - 2, int(sample_rate / fmin))
    if hi <= lo:
        return None
    estimates: list[float] = []
    for start in range(0, x.size - win, hop):
        frame = x[start : start + win]
        energy = float(np.sqrt(np.mean(frame**2)))
        if energy < 0.01:
            continue
        frame = frame - frame.mean()
        corr = np.correlate(frame, frame, mode="full")[win - 1 :]
        if corr[0] <= 0:
            continue
        corr = corr / corr[0]
        window = corr[lo:hi]
        if window.size == 0:
            continue
        peak = int(np.argmax(window)) + lo
        if corr[peak] < 0.3:
            continue
        estimates.append(sample_rate / peak)
    if len(estimates) < 3:
        return None
    return float(np.median(estimates))


def _utterance_vector(samples: np.ndarray, sample_rate: int, cfg: MfccConfig) -> np.ndarray | None:
    feats = mfcc_features(samples, sample_rate, cfg)
    if feats.shape[0] < 3:
        return None
    # Cepstral mean normalisation removes the channel/microphone colouring.
    feats = feats - feats.mean(axis=0, keepdims=True)
    use = feats[:, 1:-1]  # drop c0 (energy-ish) and the raw log-energy column
    if use.shape[1] == 0:
        return None
    spectral = np.concatenate([use.mean(axis=0), use.std(axis=0)])
    spectral_norm = np.linalg.norm(spectral)
    if spectral_norm < 1e-9:
        return None
    spectral = spectral / spectral_norm

    parts = [spectral]
    f0 = _estimate_f0(samples, sample_rate)
    if f0:
        # log-pitch, scaled so that a 20 % pitch difference is a full unit
        parts.append(np.array([math.log(f0 / 150.0) / 0.18]))
    vec = np.concatenate(parts)
    norm = np.linalg.norm(vec)
    return vec / norm if norm > 1e-9 else None


@dataclass
class _Cluster:
    speaker_id: str
    centroid: np.ndarray
    count: int = 1

    def update(self, vec: np.ndarray) -> None:
        n = self.count
        self.centroid = (self.centroid * n + vec) / (n + 1)
        norm = np.linalg.norm(self.centroid)
        if norm > 1e-9:
            self.centroid = self.centroid / norm
        self.count = n + 1


@dataclass
class LocalMfccDiarizer(Diarizer):
    """Experimental online speaker clustering (see module docstring)."""

    name = "local_mfcc"
    threshold: float = 0.75
    max_speakers: int = 8
    stickiness: float = 0.04
    min_speech_ms: int = 600
    mfcc: MfccConfig = field(default_factory=MfccConfig)

    def __post_init__(self) -> None:
        self._clusters: list[_Cluster] = []
        self._last: str | None = None
        self.assignments: list[dict[str, Any]] = []

    def reset(self) -> None:
        self._clusters = []
        self._last = None
        self.assignments = []

    def assign(
        self,
        samples: np.ndarray,
        sample_rate: int,
        *,
        start_ms: int = 0,
        end_ms: int = 0,
        text: str = "",
    ) -> tuple[str | None, float | None]:
        if (end_ms - start_ms) < self.min_speech_ms or len(text.strip()) < 2:
            return None, None
        vec = _utterance_vector(samples, sample_rate, self.mfcc)
        if vec is None:
            return None, None

        if not self._clusters:
            self._clusters.append(_Cluster("speaker_01", vec.copy()))
            self._last = "speaker_01"
            self._record(start_ms, end_ms, "speaker_01", 1.0)
            return "speaker_01", 1.0

        sims = np.array([float(np.dot(c.centroid, vec)) for c in self._clusters])
        best = int(np.argmax(sims))
        best_sim = float(sims[best])

        # Prefer the previous speaker unless another voice is clearly closer.
        if self._last is not None:
            for i, c in enumerate(self._clusters):
                if c.speaker_id == self._last and i != best:
                    if sims[i] + self.stickiness >= best_sim:
                        best, best_sim = i, float(sims[i])

        if best_sim >= self.threshold:
            cluster = self._clusters[best]
            cluster.update(vec)
            self._last = cluster.speaker_id
            self._record(start_ms, end_ms, cluster.speaker_id, best_sim)
            return cluster.speaker_id, round(best_sim, 4)

        if len(self._clusters) < self.max_speakers:
            sid = f"speaker_{len(self._clusters) + 1:02d}"
            self._clusters.append(_Cluster(sid, vec.copy()))
            self._last = sid
            self._record(start_ms, end_ms, sid, 0.0)
            return sid, 0.0

        cluster = self._clusters[best]
        cluster.update(vec)
        self._last = cluster.speaker_id
        self._record(start_ms, end_ms, cluster.speaker_id, best_sim)
        return cluster.speaker_id, round(best_sim, 4)

    def _record(self, start_ms: int, end_ms: int, speaker_id: str, sim: float) -> None:
        self.assignments.append(
            {
                "start_ms": start_ms,
                "end_ms": end_ms,
                "speaker_id": speaker_id,
                "similarity": round(float(sim), 4),
            }
        )

    def info(self) -> dict[str, Any]:
        return {
            "backend": self.name,
            "experimental": True,
            "threshold": self.threshold,
            "max_speakers": self.max_speakers,
            "stickiness": self.stickiness,
            "clusters": [
                {"speaker_id": c.speaker_id, "utterances": c.count} for c in self._clusters
            ],
        }


def load_diarizer(cfg) -> Diarizer:
    backend = cfg.diarization.backend
    if backend == "local_mfcc":
        return LocalMfccDiarizer(
            threshold=cfg.diarization.threshold,
            max_speakers=cfg.diarization.max_speakers,
            stickiness=cfg.diarization.stickiness,
        )
    return NullDiarizer()
