"""Evidence-linked live digest. Never mutate transcript, facts or meeting minutes."""
import re

FAST = """
你为正在听会的人更新现场速览。只写这批发言改变了什么，优先顺序为结论或改口、关键限制、下一步、尚未解决的分歧。
每批通常只需0到2个新要点，每点尽量在35字以内。同一话题有进展时用一句完整判断替代过程描述。
重复表态、切换页面、致谢和无新增信息的演示跳过。不可丢失会改变含义的条件、否定、数字或明确问答。

识别现场问答，包括追问和跨批次答复。不要把讲者的反问、举例或自问自答当成现场提问。
将实质问题、回答作为各自有 evidenceIds 的独立 facts。问题另加 role:"question",ref:"q1"，text 用一句简洁的直接问句。
答复另加 role:"answer",answers:"q1",resolution:"answered"或"partial"。跨批次使用 openQuestions 中的 ref。
问题与答复各自仅引用连续编号，不能跳过中间编号。若中间有无关发言，分别提炼并用 answers 关联。
仅在发言确实回应该问题时关联，不能按前后位置猜测。没有明确答复就只记问题。保留回答中的条件、例外和不确定性。
"""
SLOW = """
这是实时看板，每章必须有 brief。概览用两句短句交代当前结论和最大悬念，力争60字以内。提炼为一句可独立理解的核心判断，通常40到85个汉字，最多110字。明确谁在何种条件下做了什么、结果或实际影响，保留一项具体数字或限制（若有）。
先在心里选出本主题最重要的一个问题，只用一句话回答它；不要罗列多个相关细节，禁止用分号、编号或换行拼接要点。
从已有 brief 与新证据中抽象共同含义，不照搬原句。新发言未改变核心结论就沿用原摘要。不要补写无关发言、未说完的话或演示步骤。
保留决定结论的条件、数字和否定，区分建议和规定。无定论就写关键分歧或尚待确认的问题。概览只写全局进展。
"""
PAIR = """
按 startMs 复查实际问答和追问，须在最外层返回 qaPairs:[{questionId:"问题事实ID",answerId:"答复事实ID",resolution:"answered或partial"}]。
没有问答返回空数组。仅关联本次可见、确实有对应关系的事实，遗漏答复时只给 questionId；不得用讲者自问、相邻无关发言或常识补答。
"""


def clean(text):
    return ' '.join(text.split()) if isinstance(text,str) else ''


def question_candidate(f):
    s = clean(f.get('text'))
    if re.search(r'举例|反问|自问自答|例如|假设|示例',s):
        return False
    return bool(re.search(r'询问|追问|提问者问|现场提问|有人问|提出疑问|请问|想问|请教|^(?:能否|如何|是否|为什么|怎样|怎么).*[?？]$',s))


def prune(doc):
    facts=doc['factsById']
    pairs=[]
    for pair in doc.get('qa',[]):
        q=facts.get(pair['questionId'])
        if not q or q['version']!=pair['questionVersion']:
            continue
        a=facts.get(pair.get('answerId'))
        if not a or a['version']!=pair.get('answerVersion'):
            pair={k:pair[k] for k in ('questionId','questionVersion') if k in pair}
            pair['resolution']='open'
        pairs.append(pair)
    if pairs!=doc.get('qa',[]):
        doc.pop('qaDigest',None)
    doc['qa']=pairs


def link(doc, qid, aid=None, resolution=None):
    facts=doc['factsById']
    q=facts.get(qid) if isinstance(qid,str) else None
    if not q:
        return
    pairs=doc.setdefault('qa',[])
    pair=next((p for p in pairs if p['questionId']==qid),None)
    if pair is None:
        pair=dict(questionId=qid,questionVersion=q['version'],resolution='open')
        pairs.append(pair)
    a=facts.get(aid) if isinstance(aid,str) else None
    if not a or aid==qid or a['startMs']<q['startMs'] or resolution not in ('partial','answered'):
        return
    if question_candidate(a) or re.search('未获答复|未得到明确答复|未明确回答',a['text']):
        return
    if pair.get('resolution')=='answered':
        return
    if pair.get('answerId') and facts[pair['answerId']]['startMs'] > a['startMs']:
        return
    if not clean(a['text']):
        return
    pair.update(answerId=aid,answerVersion=a['version'],resolution=resolution)


def open_questions(doc,job):
    prune(doc)
    pairs=sorted((p for p in doc['qa'] if p['resolution']!='answered'),
                 key=lambda p:doc['factsById'][p['questionId']]['startMs'])[-10:]
    job['questions']={f'P{i}':p['questionId'] for i,p in enumerate(pairs,1)}
    job['questionVersions']={k:doc['factsById'][k]['version'] for k in job['questions'].values()}
    return [dict(ref=r,text=doc['factsById'][k]['text']) for r,k in job['questions'].items()]


def ingest(doc,job,items):
    prune(doc)
    refs={r:k for r,k in job.get('questions',{}).items()
          if doc['factsById'].get(k,{}).get('version')==job.get('questionVersions',{}).get(k)}
    for key,item in items:
        role=item.get('role')
        if role=='question' or (not role and question_candidate(doc['factsById'][key])):
            link(doc,key)
            ref=item.get('ref')
            if isinstance(ref,str) and ref and ref not in refs:
                refs[ref]=key
        elif role=='answer' and isinstance(item.get('answers'),str):
            link(doc,refs.get(item['answers']),key,item.get('resolution'))


def prior_questions(doc, before):
    # Supply previous unresolved questions as context only, never as chapter members.
    prune(doc)
    facts = doc['factsById']
    ids = [p['questionId'] for p in doc['qa'] if p['resolution'] != 'answered'
           and facts[p['questionId']]['startMs'] < before]
    return sorted(ids, key=lambda k: facts[k]['startMs'])[-10:]


def accept_pairs(doc,job,reply):
    prune(doc)
    if job.get('topicBundles') or not isinstance(reply,dict) or not isinstance(reply.get('qaPairs'),list):
        return
    hidden={k for group in job.get('detailGroups',{}).values() for k in group}
    visible=set(job.get('batch',job['versions']))-hidden
    questions=visible.union(job.get('priorQuestions',[]))
    for item in reply['qaPairs'][:20]:
        if not isinstance(item,dict):
            continue
        q,a=item.get('questionId'),item.get('answerId')
        if not isinstance(q,str) or q not in questions:
            continue
        if a is not None and (not isinstance(a,str) or a not in visible):
            continue
        link(doc,q,a,item.get('resolution'))


def brief(text,ids,facts):
    text=clean(text)
    if not text or len(set(text))<2 or re.search(r'[；;]|[。！？]\s*[^”’」』]',text) or len(text)>(110 if re.search('[一-鿿]',text) else 260):
        return ''
    if len(ids)>1 and any(clean(facts[k]['text'])==text or
                          (len(clean(facts[k]['text']))>=12 and clean(facts[k]['text']) in text) for k in ids):
        return ''
    return text


def restore(doc,candidates):
    # Reuse a previous digest only if its supporting items still belong to this topic.
    for ch in doc['chapters']:
        ids=set(ch['factIds'])
        if ch.get('brief'):
            continue
        best=max((c for c in candidates if c.get('brief') and set(c['factIds'])<=ids),
                 key=lambda c:len(c['factIds']),default=None)
        if best and len(best['factIds'])>=len(ids)*0.6:
            ch['brief']=best['brief']



def missing(doc):
    return [c for c in doc['chapters'] if len(c['factIds']) > 1 and not c.get('brief')]


def repair_material(doc, fields):
    facts = doc['factsById']
    fields['targets'] = {}
    chapters = []
    for ch in missing(doc):
        ids = ch['factIds']
        sample = list(dict.fromkeys([*ch.get('highlightIds', []), ids[0],
                                     ids[len(ids)//2], *ids[-3:]]))
        fields['targets'][ch['id']] = [ch['title'], ids, [facts[k]['version'] for k in ids]]
        chapters.append(dict(id=ch['id'], title=ch['title'],
                             evidence=[facts[k]['text'] for k in sample if k in ids]))
    return dict(chapters=chapters)


def repair(doc, job, reply):
    items = reply.get('chapters') if isinstance(reply, dict) else None
    if not isinstance(items, list):
        return
    targets = {c['id']: c for c in missing(doc)}
    facts = doc['factsById']
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get('id'), str):
            continue
        ch = targets.get(item['id'])
        if not ch:
            continue
        ids = ch['factIds']
        if job['targets'].get(ch['id']) != [ch['title'], ids, [facts[k]['version'] for k in ids]]:
            continue
        text = brief(item.get('brief'), ids, facts)
        if text:
            ch['brief'] = text


def dashboard_digest(doc, ended, through_ms=0):
    """Bound the reader payload without breaking correction, replay or minutes."""
    if not doc:
        return doc
    facts = doc.get('factsById', {})
    ended = ended or doc.get('phase') == 'finalized'
    out = {k:doc[k] for k in ('phase','meetingType','overview','updatedAt','actionItems') if k in doc}
    out['ended'] = ended
    if ended and doc.get('qaDigest'):
        out['qaDigest'] = doc['qaDigest']
    out['hasContent'] = bool(facts or doc.get('overview') or doc.get('chapters'))
    chapters = [c for c in doc.get('chapters', []) if c.get('brief') or c.get('isUserEdited')]
    priority = doc.get('spotlightTitles', [])
    def rank(ch):
        title = ch['title']
        return (0 if ch.get('isUserEdited') else 1,
                priority.index(title) if title in priority else len(priority),
                0 if not ended and ch.get('status') == 'active' else 1)
    out['chapters'] = [{k:ch[k] for k in ('id','title','brief','status','isUserEdited') if k in ch}
                       for ch in sorted(chapters,key=rank)]
    def stamp(f):
        return f.get('endMs') or f.get('startMs') or 0
    now = max(through_ms or 0, max(map(stamp,facts.values()),default=0))
    def last(pair):
        return stamp(facts.get(pair.get('answerId')) or facts[pair['questionId']])
    pairs = [pair for pair in doc.get('qa',[]) if pair.get('questionId') in facts]
    paired = {pair.get(k) for pair in pairs for k in ('questionId','answerId')}
    if ended:
        pairs.sort(key=lambda pair:(pair['questionId'] in doc.get('keyQuestions',[]),pair['questionId']==doc.get('keyQuestionId'),
                                   pair.get('resolution') in ('partial','open'),last(pair)),reverse=True)
    else:
        pairs = sorted((pair for pair in pairs if last(pair)>now-180000),key=last,reverse=True)
    out['qa'] = [{k:p[k] for k in ('questionId','answerId','resolution') if k in p} for p in pairs[:6]]
    keep = {p.get(k) for p in out['qa'] for k in ('questionId','answerId')}
    if not ended:
        latest = sorted((f for k,f in facts.items() if k not in paired and stamp(f)>now-180000),
                        key=stamp,reverse=True)
        seen = set()
        for f in latest:
            key = f.get('topic') or f['text']
            if key in seen:
                continue
            seen.add(key)
            keep.add(f['id'])
            if len(seen)>=3:
                break
    out['factsById'] = {k:{field:f[field] for field in ('id','version','text','startMs','endMs','timestamp','label','isUserEdited') if field in f}
                        for k,f in facts.items() if k in keep}
    return out
