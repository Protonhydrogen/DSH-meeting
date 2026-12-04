"""Local live-summary preferences shared by the dashboard and DSH."""
import copy
import hashlib
import json
import os
import re
import uuid
from urllib.parse import urlsplit

def path(cfg):
    return cfg.output_root / '_live' / 'summary-preferences.json'

TEMPLATE_DEFAULTS = {
    'realtimeSummary': '根据本场转写提取有来源的事实，保留数字、条件与否定词。',
    'meetingMinutes': '按议题整理讨论、决定与未解决的问题，保留证据来源。',
    'speakerSummary': '依据发言证据区分报告人、主持人和提问者，保留身份不确定性。',
    'sourceVerify': '核对可用来源，列明证据及尚未确认的内容。',
}


def model_ref(provider, model):
    return json.dumps([provider,model],ensure_ascii=False,separators=(',',':'))


def route(ref):
    if ref in ('direct','follow_realtime'):
        return None
    try:
        pair=json.loads(ref)
    except (TypeError,ValueError):
        raise ValueError('请选择 DSH 模型') from None
    if not isinstance(pair,list) or len(pair)!=2 or not all(isinstance(x,str) and 0<len(x)<=200 and x.isprintable() for x in pair):
        raise ValueError('无效的 DSH 模型标识')
    return dict(provider=pair[0],model=pair[1])


def minutes_route(prefs):
    choice=prefs['minutesModel']
    return route(prefs['realtimeModel'] if choice=='follow_realtime' else choice)


def read(cfg):
    try:
        saved=json.loads(path(cfg).read_text(encoding='utf8'))
    except FileNotFoundError:
        saved={}
    backend=cfg.asr.backend
    from .asr import RECORDING_BACKENDS
    names={'faster_whisper':'Whisper · 分块转写','qwen3_asr':'Qwen3-ASR · 流式转写'}
    options={key:names.get(key,key) for key in RECORDING_BACKENDS}
    options.setdefault(backend,backend)
    legacy=saved.get('summaryModel') or cfg.runner.openai.model
    default=dict(endpoint=cfg.runner.openai.base_url,model=legacy,template='',
                 defaultMeetingType='academic',defaultTranscriptLanguage=('zh' if cfg.notes.language.startswith('zh') else 'en'),
                 defaultAsrModel=backend,defaultEnableTranslation=cfg.translation.enabled,
                 defaultTranslationTarget='zh' if cfg.translation.target_language.startswith('zh') else 'en',
                 minutesModel='follow_realtime',allowWebSearchForVerification=False)
    default.update(saved)
    default['asrOptions']=[dict(id=k,name=v) for k,v in options.items()]
    default['templateDefaults']=dict(TEMPLATE_DEFAULTS)
    templates=dict.fromkeys(TEMPLATE_DEFAULTS,'')
    templates['realtimeSummary']=saved.get('template') or saved.get('summaryTemplate','')
    templates.update(saved.get('templates',{}))
    default['templates']=templates
    default['template']=templates['realtimeSummary']
    default.setdefault('realtimeModel',model_ref(saved['provider'],saved['nativeModel']) if saved.get('provider') else 'direct')
    return default


def render(prefs,key,meeting_type,language):
    value=prefs['templates'][key] or TEMPLATE_DEFAULTS[key]
    return value.replace('{{meeting_type}}',meeting_type).replace('{{language}}',language)


def prompt(cfg,key,meeting_type,language):
    return render(read(cfg),key,meeting_type,language)


def overrides(store):
    row=store.db.query_one("SELECT value FROM meta WHERE key='meetings:preferences'")
    return json.loads(row['value']) if row else {}


def update_overrides(store,changes):
    with store.db.tx() as conn:
        current=overrides(store)
        current.update(changes)
        conn.execute("INSERT OR REPLACE INTO meta(key,value) VALUES('meetings:preferences',?)",(json.dumps(current),))


def effective(cfg,store):
    return {**read(cfg),**overrides(store)}

def save(cfg, data):
    data=dict(data)
    previous=read(cfg)
    choice=data.get('realtimeModel')
    if choice is not None:
        if choice=='follow_realtime':
            raise ValueError('实时模型不能跟随自身')
        selected=route(choice)
        data.update(provider=selected['provider'] if selected else '',nativeModel=selected['model'] if selected else '')
    templates={**previous['templates'],**data.get('templates',{})}
    if 'template' in data and 'templates' not in data:
        templates['realtimeSummary']=data['template']
    if set(templates)!=set(TEMPLATE_DEFAULTS) or any(not isinstance(t,str) or len(t)>1000 for t in templates.values()):
        raise ValueError('模板无效或超过 1000 字')
    data['template']=templates['realtimeSummary']
    extra={}
    choices=dict(defaultMeetingType=('academic','general'), defaultTranscriptLanguage=('auto','zh','en','zh-en'),
                 defaultAsrModel=[a['id'] for a in previous['asrOptions']],defaultTranslationTarget=('zh','en'))
    for field,allowed in choices.items():
        extra[field]=data.get(field,previous[field])
        if extra[field] not in allowed:
            raise ValueError('无效设置 '+field)
    for field in ('defaultEnableTranslation','allowWebSearchForVerification'):
        extra[field]=data.get(field,previous[field])
        if type(extra[field]) is not bool:
            raise ValueError('无效设置 '+field)
    slow=data.get('minutesModel',previous['minutesModel'])
    if slow=='direct':
        raise ValueError('请选择 DSH 纪要模型或跟随实时模型')
    route(slow)
    extra.update(templates=templates,minutesModel=slow)
    template=data.get('template','')
    if not isinstance(template,str) or len(template)>1000:
        raise ValueError('总结模板最长为 1000 字')
    if data.get('provider'):
        provider=data['provider']
        model=data.get('nativeModel','')
        if not all(isinstance(x,str) and 0<len(x)<=200 and x.isprintable() for x in (provider,model)):
            raise ValueError('请选择有效的 DSH 提供商和模型')
        result=read(cfg)
        result.update(provider=provider,nativeModel=model,template=template.strip())
    else:
        endpoint = data['endpoint'].strip().rstrip('/')
        url = urlsplit(endpoint)
        if not url.hostname or url.username or url.password or url.query or url.fragment or not (
            url.scheme=='https' or url.scheme=='http' and url.hostname in ('127.0.0.1','localhost','::1')
        ):
            raise ValueError('请输入 HTTPS 接口或本机 HTTP 地址')
        model = data['model'].strip()
        if not re.fullmatch(r'[\w./:-]{1,150}', model) or len(data['template'])>1000:
            raise ValueError('请检查模型 ID 和模板长度')
        if data.get('key'):
            from .credentials import save as save_key
            if endpoint==cfg.runner.openai.base_url.rstrip('/'):
                raise ValueError('默认接口沿用工作台的现有凭据')
            save_key(credential(endpoint),data['key'])
            os.environ.pop(key_environment(endpoint),None)
        result = dict(endpoint=endpoint, model=model, template=data['template'].strip())
    result.update(extra)
    result['realtimeModel']=model_ref(result['provider'],result['nativeModel']) if result.get('provider') else 'direct'
    for field in ('templateDefaults','asrOptions'):
        result.pop(field,None)
    target=path(cfg)
    target.parent.mkdir(exist_ok=True,parents=True)
    temporary=target.with_suffix('.'+uuid.uuid4().hex)
    temporary.write_text(json.dumps(result,ensure_ascii=False),encoding='utf8')
    os.replace(temporary,target)
    return read(cfg)

def credential(endpoint):
    return 'meeting-summary-'+hashlib.sha256(endpoint.encode()).hexdigest()[:24]

def key_environment(endpoint):
    return 'MEETING_SUMMARY_KEY_'+hashlib.sha256(endpoint.encode()).hexdigest()[:16].upper()

def runtime(cfg, prefs):
    clone=copy.deepcopy(cfg)
    options=clone.runner.openai
    if prefs['endpoint'].rstrip('/')!=options.base_url.rstrip('/'):
        from .credentials import credential_path
        name=credential(prefs['endpoint'])
        options.credential_name=name if credential_path(name).is_file() else ''
        options.api_key_env=key_environment(prefs['endpoint'])
        options.require_api_key=False
        options.thinking=''
    options.base_url=prefs['endpoint']
    options.model=prefs['model']
    return clone
