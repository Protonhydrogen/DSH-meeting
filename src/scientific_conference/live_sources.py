"""Explicit DeepSeek Search/Fetch for a user-specified verification query."""
import json
import os
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


def retrieve(cfg, query):
    from .credentials import load_into_environment
    config = cfg.runner.openai
    if config.base_url.rstrip('/') not in ('https://api.deepseek.com','https://api.deepseek.com/v1'):
        raise ValueError('外部核实需要官方 DeepSeek 端点')
    if config.credential_name:
        load_into_environment(config.credential_name, config.api_key_env)
    key = os.environ.get(config.api_key_env)
    if not key:
        raise ValueError('缺少 DeepSeek API 凭据')
    def call(tool, body):
        request = Request('https://api.deepseek.com/v1/tools/'+tool,
                          data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+key})
        with urlopen(request,timeout=20) as response:
            return json.loads(response.read(4_000_001))
    pages=[]
    for hit in call('search',dict(query=query,count=2)).get('results',[]):
        url=hit['url']
        if urlsplit(url).scheme not in ('https','http'):
            continue
        page=call('fetch',dict(url=url))
        if page.get('content'):
            pages.append(dict(url=url,title=page.get('title') or hit['title'],content=page['content'][:6000]))
    return pages
