"""Local live-summary preferences shared by the dashboard and DSH."""
import copy
import hashlib
import re
import json
import os
import uuid
from urllib.parse import urlsplit

def path(cfg):
    return cfg.output_root / '_live' / 'summary-preferences.json'

TEMPLATE_DEFAULTS = {
    'realtimeSummary': '根据本场转写提取有来源的事实，保留数字、条件与否定词。',
    'meetingMinutes': '先根据整场发言的主要目的与实际内容选择模板。以研究问题、方法、实验数据、论文结果和科学讨论为主体用学术；培训演示、项目协调、部署、管理和决策为主体用常规。不要因出现科研术语或高校名称就判断为学术。混合会议按主要目的选一种，另一部分放入专题。手动指定优先。学术卡片突出研究问题、方法与对照、关键数据、证据局限和下一步验证，详录保留实际报告人的工作、文献、未发表提示与待核实项。常规卡片突出场景、方案、限制、决策与执行分工。\n默认生成图文会议纪要，按以下 Markdown 层级输出，正文使用会议指定语言，不写代码围栏。只用本场材料，不虚构发言人、行动、数据或图片。未识别的发言人不猜测身份。\n# 实际会议标题\n发言人：仅列已知身份或稳定的发言标签\n主题摘要：开头直说谁在向谁介绍什么、为什么、怎样做。宣讲示范写产品全名和实际操作顺序。以原始发言为准，不承袭旧稿的分类和措辞。\n## 核心结论\n- 每项写出结论、适用条件和影响，区分建议与决定。\n## 用实际议题命名的章节\n### 具体子主题\n- 每张卡片用二至四条短句提炼关键事实、约束和解决办法；每章按实际内容安排一至三张卡片，可有多个章节。\n## 问答摘要\n| 问题场景 | 核心解答与适用条件 |\n| --- | --- |\n| 按问题归并同类追问 | 保留关键限制，未答或部分回答须标明 |\n## 待办事项\n- [ ] 具体行动、已明确的负责人和期限\n## 详细纪要\n### 一、用实际主题命名\n#### 具体子题\n- **要点** 结合背景、数据、原因、方案和边界展开，避免照抄速览。相关段落下用 ![说明](attachments/实际文件名) 插入本场真实配图，逐张结合画面与发言配图，每张一次。导入时间仅作线索，线上回看前一分钟、线下优先回看前一至五分钟，主题匹配优先，无相关图片就省略。\n### 现场问答详录\n按主题整理提问、答复与追问，保留已知发言人。没有问答或待办时省略对应部分。不要把示例占位文字写入成稿。\n读者版不显示来源编号、时间戳、匿名机器标签、YAML、核查过程或无关板块。标题具体。讲清真实例子和关键步骤，避免保守套话。',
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


def model_route(prefs, lane):
    ref=prefs[lane+'Model']
    if ref=='follow_realtime':
        ref=prefs['realtimeModel']
    selected=route(ref)
    effort=prefs.get(lane+'Effort','default')
    if selected and effort!='default':
        selected['reasoningEffort']=effort
    return selected


def minutes_route(prefs):
    return model_route(prefs,'minutes')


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
                 minutesModel='follow_realtime',realtimeEffort='default',minutesEffort='default',allowWebSearchForVerification=False)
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
    for field in ('realtimeEffort','minutesEffort'):
        effort=data.get(field,previous[field])
        if not isinstance(effort,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,48}',effort):
            raise ValueError('无效思考强度')
        extra[field]=effort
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
