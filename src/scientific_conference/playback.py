"""Read bounded PCM clips on the existing absolute audio timeline."""
import io
import sys
import wave
from array import array
from collections import OrderedDict
from pathlib import Path

# Each entry owns a whole meeting: cached chunk decodes plus incremental aggregates.
# Meetings, never individual chunks, are evicted so a long meeting stays coherent.
_WAVEFORM_CACHE = OrderedDict()
_WAVEFORM_SESSION_LIMIT = 8


def _chunk_peaks(path, row, bucket_ms):
    peaks = {}
    with wave.open(str(path), 'rb') as wav:
        rate = wav.getframerate()
        if (rate, wav.getnchannels(), wav.getsampwidth()) != (16000, 1, 2):
            raise ValueError('Waveform requires the saved 16 kHz mono PCM audio')
        frames_read = 0
        while True:
            current_ms = row['start_ms'] + frames_read * 1000 // rate
            bucket = current_ms // bucket_ms
            boundary_ms = (bucket + 1) * bucket_ms
            frames = max(1, (boundary_ms - current_ms) * rate // 1000)
            data = wav.readframes(frames)
            if not data:
                break
            samples = array('h')
            samples.frombytes(data)
            if sys.byteorder != 'little':
                samples.byteswap()
            peak = max(max(samples), -min(samples)) / 32768.0
            peaks[bucket] = max(peaks.get(bucket, 0.0), peak)
            frames_read += len(samples)
    return [(bucket * bucket_ms, round(peak, 5)) for bucket, peak in sorted(peaks.items())]


def _waveform_session(root):
    key = str(root)
    entry = _WAVEFORM_CACHE.get(key)
    if entry is None:
        entry = {'chunks': {}, 'aggregates': {}}
        _WAVEFORM_CACHE[key] = entry
    _WAVEFORM_CACHE.move_to_end(key)
    while len(_WAVEFORM_CACHE) > _WAVEFORM_SESSION_LIMIT:
        _WAVEFORM_CACHE.popitem(last=False)
    return entry


def _merge_peaks(target, chunk_peaks):
    for time_ms, peak in chunk_peaks:
        target[time_ms] = max(target.get(time_ms, 0.0), peak)


def audio_waveform(store, bucket_ms=2000):
    if type(bucket_ms) is not int or not 250 <= bucket_ms <= 10000:
        raise ValueError('Invalid waveform bucket')
    root = store.paths.root.resolve()
    duration = 0
    rows = store.db.query('SELECT * FROM audio_chunks ORDER BY chunk_index')
    session = _waveform_session(root)
    chunks = session['chunks']
    aggregate = session['aggregates'].get(bucket_ms)
    rebuild = aggregate is None
    if aggregate is None:
        aggregate = {'peaks': {}, 'indices': set()}
        session['aggregates'][bucket_ms] = aggregate
    current = set()
    for row in rows:
        duration = max(duration, row['end_ms'])
        index = row['chunk_index']
        name = row['converted_path']
        if not name:
            continue
        path = (root / Path(name)).resolve()
        if not path.is_relative_to(root):
            raise ValueError('Audio path is outside the meeting')
        if not path.is_file():
            continue
        stat = path.stat()
        identity = (str(path), stat.st_size, stat.st_mtime_ns, row['start_ms'], row['end_ms'])
        cached = chunks.get(index)
        if cached is None:
            cached = {'identity': identity, 'peaks': {}}
            chunks[index] = cached
        elif cached['identity'] != identity:
            cached = {'identity': identity, 'peaks': {}}
            chunks[index] = cached
            rebuild = True
        current.add(index)
        if bucket_ms not in cached['peaks']:
            cached['peaks'][bucket_ms] = _chunk_peaks(path, row, bucket_ms)
            if index in aggregate['indices']:
                rebuild = True
    if set(chunks) != current or aggregate['indices'] - current:
        rebuild = True
    for index in list(chunks):
        if index not in current:
            del chunks[index]
    if rebuild:
        peaks = {}
        for index in current:
            _merge_peaks(peaks, chunks[index]['peaks'][bucket_ms])
        aggregate['peaks'] = peaks
    else:
        for index in current - aggregate['indices']:
            _merge_peaks(aggregate['peaks'], chunks[index]['peaks'][bucket_ms])
    aggregate['indices'] = current
    return {'bucket_ms': bucket_ms, 'duration_ms': duration,
            'peaks': [{'time_ms': time_ms, 'peak': peak} for time_ms, peak in sorted(aggregate['peaks'].items())]}


def audio_clip(store,start_ms,end_ms):
    if type(start_ms) is not int or type(end_ms) is not int or not 0<=start_ms<end_ms or end_ms-start_ms>60000:
        raise ValueError('Audio clip must cover 1–60,000 ms')
    rows=store.db.query('SELECT * FROM audio_chunks WHERE end_ms>? AND start_ms<? ORDER BY chunk_index',(start_ms,end_ms))
    if not rows:raise FileNotFoundError('此时间点没有保存的音频')
    rate=16000;pcm=bytearray((end_ms-start_ms)*rate//1000*2);found=False
    root=store.paths.root.resolve()
    for row in rows:
        name=row['converted_path']
        if not name:continue
        path=(root/Path(name)).resolve()
        if not path.is_relative_to(root):raise ValueError('Audio path is outside the meeting')
        if not path.is_file():continue
        with wave.open(str(path),'rb') as wav:
            if (wav.getframerate(),wav.getnchannels(),wav.getsampwidth())!=(rate,1,2):raise ValueError('Playback requires the saved 16 kHz mono PCM audio')
            lo=max(start_ms,row['start_ms']);hi=min(end_ms,row['end_ms'])
            offset=(lo-row['start_ms'])*rate//1000
            if offset>=wav.getnframes():continue
            wav.setpos(offset);chunk=wav.readframes((hi-lo)*rate//1000)
            dest=(lo-start_ms)*rate//1000*2;pcm[dest:dest+len(chunk)]=chunk;found=True
    if not found:raise FileNotFoundError('音频文件不可用；转录与笔记仍保留')
    buf=io.BytesIO()
    with wave.open(buf,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(rate);wav.writeframes(pcm)
    return buf.getvalue()
