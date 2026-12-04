"""Conference-specific spelling hints, not claims about a speaker's results."""
from pathlib import Path
import json

CATALOG = Path(__file__).resolve().parents[2] / 'config' / 'speaker-profiles.json'

def catalog():
    data=json.loads(CATALOG.read_text(encoding='utf-8-sig')) if CATALOG.is_file() else {'speakers': [], 'common': []}
    general=json.loads(CATALOG.with_name('chemistry-biology-glossary.json').read_text(encoding='utf-8-sig'))
    data['general']=general
    data['term_definitions']=general['term_definitions']
    return data

def profile(profile_id='general'):
    data = catalog()
    if profile_id == 'general':
        return {'id':'general', 'speaker':'Unassigned', 'topic':'General chemistry and life sciences', 'terms':list(dict.fromkeys(data['general']['core']+[t for terms in data['general']['topics'].values() for t in terms]))}
    found = next((p for p in data['speakers'] if p['id'] == profile_id), None)
    if found is None:
        raise ValueError('Unknown conference speaker profile')
    return {**found, 'terms':list(dict.fromkeys(found['terms'] + data['common']))}

def prompt(profile_id='general'):
    p = profile(profile_id)
    # Short hints only: do not crowd the decoder context with the whole agenda.
    result = 'English scientific speech. Vocabulary: '
    for term in p['terms'][:24]:
        if len(result) + len(term) + 2 > 700:
            break
        result += term + ', '
    return result.rstrip(', ')


def contextual_terms(text, limit=80):
    """Rank domain topics without using author names or speaker labels."""
    data=catalog()['general']
    text=text.lower()
    ranked=sorted(data['topics'].values(),key=lambda terms:sum(1 for t in terms if len(t)>3 and t.lower() in text),reverse=True)
    return list(dict.fromkeys(data['core']+[t for terms in ranked[:2] for t in terms]))[:limit]
