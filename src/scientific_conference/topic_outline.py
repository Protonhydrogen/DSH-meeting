"""Bound the meeting outline, never the number of evidence items."""
from collections import Counter
from math import sqrt
import re


def limit(mode):
    return 4 if mode == 'academic' else 10


def instruction(mode):
    focus = ('按独立研究工作组织，通常1至4项。背景、方法、验证、结果、局限和问答均跟随所属研究工作。'
             if mode == 'academic' else
             '按同一目标、业务问题或决策组织，通常2至6项。演示步骤、不同角色的提问、举例与补充说明属于细节。')
    return (focus + f'一级主题最多{limit(mode)}个，不凑数。先比较全场已有主题，再判断是否真的出现独立新主题。'
            '同义或隔时重提的内容归回原主题；不按发言顺序、时间片、说话人或细节标签拆章。'
            '每章选1至3条能代表问题、结论或限制的highlightIds。概览总结全场，不只总结最近发言。')


def features(text):
    result = Counter()
    for word in re.findall(r'[a-z0-9][a-z0-9._+-]*|[\u3400-\u9fff]+', text.casefold()):
        if len(word) <= 2 or word[0].isascii():
            result[word] += 1
        else:
            result.update(word[i:i+2] for i in range(len(word)-1))
    return result


def similarity(a,b):
    denom = sqrt(sum(x*x for x in a.values()) * sum(x*x for x in b.values()))
    return sum(x*b.get(k,0) for k,x in a.items()) / denom if denom else 0


def clock(ms):
    return '%02d:%02d' % (ms//60000,ms//1000%60)


def refresh(ch, facts, *, details=False):
    ids = ch['factIds']
    ids.sort(key=lambda k:facts[k]['startMs'])
    ch['startTime'] = clock(facts[ids[0]]['startMs'])
    ch['endTime'] = clock(max(facts[k]['endMs'] for k in ids))
    picks = [k for k in ch.get('highlightIds',[]) if k in ids][:3]
    ch['highlightIds'] = picks or list(dict.fromkeys([ids[0],ids[len(ids)//2],ids[-1]]))
    if details or ch.get('subgroups'):
        groups = {}
        for k in ids:
            title = facts[k].get('topic') or ch['title']
            groups.setdefault(title,[]).append(k)
        ch['subgroups'] = [dict(title=t, factIds=part, startTime=clock(facts[part[0]]['startMs']))
                           for t,part in groups.items()]


def compact(doc, *, attach=False):
    """Fallback for over-split model output. Retain IDs and avoid rewriting user titles."""
    facts = doc['factsById']
    locked = [ch for ch in doc['chapters'] if ch.get('isUserEdited')]
    auto = [ch for ch in doc['chapters'] if not ch.get('isUserEdited')]
    count = max(1, limit(doc['meetingType'])-len(locked))
    used = set()
    def signature(ch):
        sample = Counter()
        for k in ch['factIds']:
            f = facts[k]
            sample.update(features(f.get('topic','') or f.get('label','')))
        return sample + Counter({k:6 for k in features(ch['title'])})
    groups = []
    vectors = {}
    changed = set()
    for ch in locked + auto:
        ids = [k for k in dict.fromkeys(ch['factIds']) if k in facts and k not in used]
        if not ids:
            continue
        if ids != ch['factIds']:
            changed.add(ch['id'])
            ch['factIds'] = ids
        used.update(ids)
        if ch.get('isUserEdited'):
            continue
        groups.append(ch)
        vectors[ch['id']] = signature(ch)
    # Merge exact repeated headings even when below the ceiling.
    by_title = {}
    def combine(dst,src):
        dst['factIds'].extend(src['factIds'])
        vectors[dst['id']].update(vectors[src['id']])
        changed.add(dst['id'])
        if src.get('status')=='active':
            dst['status']='active'
    for ch in groups:
        key = re.sub(r'[\W_]+','',ch['title'].casefold()) or ch['id']
        if key in by_title:
            combine(by_title[key],ch)
        else:
            by_title[key]=ch
    groups = list(by_title.values())
    # Keep substantial, distinct anchors. Merge by topical similarity, with
    # temporal proximity only breaking ties when the vocabulary is disjoint.
    if len(groups)>count:
        ranked = sorted(groups,key=lambda c:-len(c['factIds']))
        anchors = [ranked.pop(0)]
        while len(anchors)<count:
            choice = max(ranked,key=lambda c:(1-max(similarity(vectors[c['id']],vectors[a['id']]) for a in anchors))*sqrt(len(c['factIds'])))
            ranked.remove(choice)
            anchors.append(choice)
        for ch in ranked:
            target = max(anchors,key=lambda a:(similarity(vectors[ch['id']],vectors[a['id']]),
                -abs(facts[a['factIds'][0]]['startMs']-facts[ch['factIds'][0]]['startMs'])))
            combine(target,ch)
        groups=anchors
    if attach and groups:
        for k,f in facts.items():
            if k in used:
                continue
            v = features(f.get('topic','') or f.get('label','')) + features(f.get('text','')[:90])
            target = max(groups,key=lambda a:(similarity(v,vectors[a['id']]),facts[a['factIds'][-1]]['startMs']))
            target['factIds'].append(k)
            changed.add(target['id'])
    result = [ch for ch in locked if ch['factIds']] + groups
    for ch in result:
        if ch['id'] in changed:
            refresh(ch,facts,details=True)
    doc['chapters'] = sorted(result,key=lambda c:facts[c['factIds'][0]]['startMs'])

