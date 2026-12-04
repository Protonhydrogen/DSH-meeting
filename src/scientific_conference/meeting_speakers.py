"""Session-local anonymous speakers and conservative ASR interval projection."""
import json
import re
import uuid
from .db import utc_now
from . import review_layers as review

UNKNOWN='speaker_unknown'

def validate_speaker(store,speaker):
    if speaker==UNKNOWN:return
    if not isinstance(speaker,str) or not store.db.query_one('SELECT 1 FROM speaker_map WHERE session_id=? AND speaker_id=?',(store.session_id,speaker)):raise ValueError('Unknown speaker label')

def register(conn,session_id,sid):
    if sid==UNKNOWN:return
    row=conn.execute('SELECT 1 FROM speaker_map WHERE session_id=? AND speaker_id=?',(session_id,sid)).fetchone()
    if not row:
        labels=conn.execute('SELECT display_name FROM speaker_map WHERE session_id=?',(session_id,)).fetchall()
        used=[int(m.group(1)) for r in labels if (m:=re.fullmatch(r'Speaker (\d+)',r[0] or ''))]
        conn.execute('INSERT INTO speaker_map VALUES (?,?,?,?,?)',(session_id,sid,f'Speaker {max(used,default=0)+1}','anonymous',utc_now()))

def new_speaker(store):
    sid='anon_'+uuid.uuid4().hex[:10]
    with store.db.tx() as conn:register(conn,store.session_id,sid)
    return sid

def rename(store,speaker_id,display_name,*,expected_updated_utc):
    """Change only this meeting's display label; acoustic identity stays anonymous."""
    validate_speaker(store,speaker_id)
    if speaker_id==UNKNOWN:raise ValueError('Unknown 不能改名，请先指定 Speaker')
    if not isinstance(display_name,str):raise ValueError('请输入 Speaker 名称')
    name=display_name.strip()
    if not name or len(name)>120 or any(ord(c)<32 for c in name):raise ValueError('名称须为 1–120 个字符，不能包含换行')
    with store.db.tx() as conn:
        old=conn.execute('SELECT * FROM speaker_map WHERE session_id=? AND speaker_id=?',(store.session_id,speaker_id)).fetchone()
        if not old or not isinstance(expected_updated_utc,str) or old['updated_utc']!=expected_updated_utc:raise review.ReviewConflict('Speaker 名称已被修改，请重新打开后再改名。')
        if old['display_name']==name:return dict(speakers=store.speakers(),review_epoch=review.epoch(store))
        now=utc_now()
        if now<=old['updated_utc']:
            from datetime import datetime,timedelta
            now=(datetime.fromisoformat(old['updated_utc'].replace('Z','+00:00'))+timedelta(milliseconds=1)).isoformat(timespec='milliseconds').replace('+00:00','Z')
        conn.execute('UPDATE speaker_map SET display_name=?,source=?,updated_utc=? WHERE session_id=? AND speaker_id=?',(name,'manual_label',now,store.session_id,speaker_id))
        conn.execute('INSERT INTO speaker_alias_history(session_id,speaker_id,old_name,new_name,created_utc) VALUES (?,?,?,?,?)',(store.session_id,speaker_id,old['display_name'],name,now))
        review.bump(conn)
    return dict(speakers=store.speakers(),review_epoch=review.epoch(store))


def merge(store,source,target):
    validate_speaker(store,source);validate_speaker(store,target)
    if source==target:raise ValueError('Choose two different speakers')
    items=[dict(segment_id=s['segment_id'],field='speaker',value=target,revision=review.head(store,s['segment_id'],'speaker')['revision']) for s in store.segments() if s.get('speaker_id')==source]
    # Keep one atomic merge; large meetings are allowed beyond editor batch size.
    return review.save_batch(store,items,limit=100000) if items else dict(segments=[],review_epoch=review.epoch(store))

BULK_SCOPES=('unknown_all','unknown_from','all_from','all')

def assign_bulk(store,speaker_id,scope,from_segment_id=None):
    """Attribute many segments to one existing speaker in a single review batch."""
    if scope not in BULK_SCOPES:raise ValueError('不支持的批量归属范围')
    if speaker_id==UNKNOWN:raise ValueError('请选择具体的 Speaker 标签')
    validate_speaker(store,speaker_id)
    rows=store.segments()
    start=None
    if scope in ('unknown_from','all_from'):
        if not isinstance(from_segment_id,str) or not from_segment_id:raise ValueError('请选择起始段落')
        origin=next((s for s in rows if s['segment_id']==from_segment_id),None)
        if origin is None:raise ValueError('起始段落不存在或不属于本会议')
        start=origin['start_ms']
    targets=[s for s in rows if s['speaker_id']!=speaker_id and (start is None or s['start_ms']>=start)
             and (scope in ('all','all_from') or s['speaker_id']==UNKNOWN)]
    items=[dict(segment_id=s['segment_id'],field='speaker',value=speaker_id,revision=review.head(store,s['segment_id'],'speaker')['revision']) for s in targets]
    # One atomic batch; a whole meeting is larger than the editor's per-save limit.
    result=review.save_batch(store,items,limit=100000) if items else dict(affected_count=0)
    return dict(session_id=store.session_id,speaker_id=speaker_id,affected_count=result['affected_count'],speakers=store.speakers(),review_epoch=review.epoch(store))

def apply_intervals(store,intervals,*,model):
    if store.session_state() not in ('closed','failed'):raise ValueError('会后分离需要会议已停止')
    if not isinstance(intervals,list) or len(intervals)>100000:raise ValueError('Invalid speaker intervals')
    clean=[]
    for interval in intervals:
        start,end,sid=interval.get('start_ms'),interval.get('end_ms'),interval.get('speaker_id')
        if type(start) is not int or type(end) is not int or not 0<=start<end<=604800000:raise ValueError('Invalid speaker timing')
        if not re.fullmatch(r'(?:diar|speaker)_\d{2,5}|speaker_unknown',sid or ''):raise ValueError('Use anonymous speaker IDs')
        clean.append(dict(start_ms=start,end_ms=end,speaker_id=sid))
    clean.sort(key=lambda x:(x['start_ms'],x['end_ms']))
    # Exclusive intervals must not overlap. Keep uncertain/overlapped speech Unknown upstream.
    if any(b['start_ms']<a['end_ms'] for a,b in zip(clean,clean[1:])):raise ValueError('Speaker intervals overlap')
    run=uuid.uuid4().hex
    with store.db.tx() as conn:
        for sid in dict.fromkeys(x['speaker_id'] for x in clean):register(conn,store.session_id,sid)
        conn.execute('INSERT INTO speaker_runs VALUES (?,?,?,?)',(run,model,json.dumps(clean),utc_now()))
        conn.execute("INSERT INTO meta VALUES ('speaker:active_run',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",(run,));review.bump(conn)
    return run

def project(store,rows):
    active=store.db.query_one("SELECT value FROM meta WHERE key='speaker:active_run'")
    if not active:return
    run=store.db.query_one('SELECT intervals_json FROM speaker_runs WHERE run_id=?',(active['value'],))
    if not run:return
    intervals=json.loads(run['intervals_json'])
    for row in rows:
        start,end=row['start_ms'],row['end_ms'];duration=max(1,end-start)
        hits=[x for x in intervals if x['end_ms']>start and x['start_ms']<end]
        covered={}
        for x in hits:covered[x['speaker_id']]=covered.get(x['speaker_id'],0)+min(end,x['end_ms'])-max(start,x['start_ms'])
        voices=[key for key,value in covered.items() if value>=min(100,duration*.1)]
        row['speaker_boundary']=len(voices)>1
        row['speaker_id']=voices[0] if len(voices)==1 and covered[voices[0]]/duration>=.6 else UNKNOWN
        row['speaker_source']='post_meeting'
