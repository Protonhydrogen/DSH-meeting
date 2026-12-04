"use strict";
// Web-workbench assistant. It calls the local API and never controls the host UI.
(() => {
  if (document.body.classList.contains('is-embedded')) return;
  const panel = document.createElement('aside');
  panel.id = 'web-assistant';
  panel.setAttribute('aria-label', 'DSH 网页助手');
  const heading = document.createElement('header');
  heading.className = 'web-assistant-heading';
  const title = document.createElement('h2');
  title.textContent = 'DSH 网页助手';
  const close = document.createElement('button');
  close.type = 'button'; close.textContent = '收起';
  heading.append(title, close);
  const model = document.createElement('p');
  model.className = 'web-assistant-model';
  const messages = document.createElement('div');
  messages.className = 'web-assistant-messages';
  messages.setAttribute('aria-label', '会议对话');
  const status = document.createElement('p');
  status.className = 'web-assistant-status'; status.setAttribute('role', 'status');
  const form = document.createElement('form');
  form.className = 'web-assistant-composer';
  const label = document.createElement('label');
  label.htmlFor = 'web-assistant-input'; label.textContent = '对当前会议提出修改或问题';
  const input = document.createElement('textarea');
  input.id = 'web-assistant-input'; input.name = 'prompt'; input.rows = 4;
  input.maxLength = 12000; input.required = true;
  input.placeholder = '例如，把 Speaker 1 改为 LJL，并将灌溉问题补进总结。';
  const send = document.createElement('button');
  send.type = 'submit'; send.textContent = '发送'; send.className = 'primary';
  form.append(label, input, send);
  panel.append(heading, model, messages, status, form);
  document.body.append(panel);
  const toggle = document.createElement('button');
  toggle.type = 'button'; toggle.textContent = 'DSH 助手';
  toggle.setAttribute('aria-controls', panel.id);
  (document.querySelector('.header-actions') || document.querySelector('header') || document.body).append(toggle);
  let current = '', rendered = '', polling = false, submitted = false;
  const drafts = new Map();
  const analysisJobs = new Map();
  function open(value) {
    panel.hidden = !value;
    document.body.classList.toggle('web-assistant-open', value);
    toggle.setAttribute('aria-expanded', String(value));
    try { localStorage.setItem('meeting-web-assistant-open', String(value)); } catch {}
  }
  let initiallyOpen = innerWidth >= 1300;
  try { const saved = localStorage.getItem('meeting-web-assistant-open'); if (saved !== null) initiallyOpen = saved === 'true'; } catch {}
  open(initiallyOpen);
  toggle.addEventListener('click', () => { open(panel.hidden); if (!panel.hidden) input.focus(); });
  close.addEventListener('click', () => { open(false); toggle.focus(); });
  function selected() { return typeof sid === 'string' ? sid : ''; }
  async function request(route, data) {
    const response = await fetch(route, {
      method: data ? 'POST' : 'GET',
      headers: {'X-Conference-Token': typeof token === 'string' ? token : '', 'Content-Type':'application/json'},
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(15000)
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '网页助手请求失败');
    return result;
  }
  function text(tag, value, className) {
    const node = document.createElement(tag); node.textContent = value;
    if (className) node.className = className;
    return node;
  }
  function render(result) {
    const chat = result.chat || {messages:[]};
    for (const message of chat.messages || []) {
      const tracked = analysisJobs.get(message.id);
      if (tracked && !['pending','running'].includes(message.state)) {
        analysisJobs.delete(message.id);
        window.dispatchEvent(new CustomEvent('conference:web-analysis-status', {detail:{
          ...tracked, state:['completed','done'].includes(message.state)?'completed':'failed', error:message.error
        }}));
      }
    }
    const signature = JSON.stringify(chat.messages);
    model.textContent = result.model ? '会议模型 · ' + result.model : '使用项目配置的会议模型';
    if (signature !== rendered) {
      const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
      const nodes = [];
      for (const message of chat.messages || []) {
        nodes.push(text('div', message.prompt || '', 'web-chat-user'));
        if (message.answer) nodes.push(text('div', message.answer, 'web-chat-answer'));
        if (message.error) nodes.push(text('div', message.error, 'web-chat-error'));
        const labels = {pending:'已排队',running:'正在处理会议内容…',completed:'已完成',done:'已完成',error:'处理失败，原内容保留',failed:'处理失败，原内容保留',conflict:'会议内容已更新，请核对后重试'};
        nodes.push(text('small', labels[message.state] || message.state || ''));
      }
      if (!nodes.length) nodes.push(text('p', '可以组合修改文字归属、人物资料、导图、纪要和文献，也可以询问会议中的观点。', 'web-chat-empty'));
      messages.replaceChildren(...nodes); rendered = signature;
      if (nearBottom) messages.scrollTop = messages.scrollHeight;
    }
    status.textContent = result.available === false ? (result.error || '请配置可用的会议模型后使用网页助手。') : '';
  }
  input.addEventListener('input', () => drafts.set(current, input.value));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const id = selected(), prompt = input.value.trim();
    if (!id || !prompt || submitted) return;
    submitted = true; send.disabled = true; status.textContent = '正在提交…';
    const requestId = globalThis.crypto?.randomUUID?.() || ('web-' + Date.now() + '-' + Math.random().toString(16).slice(2));
    try {
      const result = await request('/api/web-chat', {session_id:id,request_id:requestId,prompt});
      if (id === selected()) {
        if (input.value.trim() === prompt) { input.value = ''; drafts.delete(id); }
        render(result);
      }
    } catch (error) { if (id === selected()) status.textContent = error.message; }
    finally { submitted = false; send.disabled = false; }
  });
  async function poll() {
    const id = selected();
    if (id !== current) {
      if (current) drafts.set(current, input.value);
      current = id; rendered = ''; messages.replaceChildren();
      input.value = drafts.get(id) || ''; status.textContent = '';
    }
    input.disabled = !id; send.disabled = !id || submitted;
    if (!id || polling || document.hidden) return;
    polling = true;
    try {
      const result = await request('/api/web-chat?session_id=' + encodeURIComponent(id));
      if (id === selected()) render(result);
    } catch (error) { if (id === selected()) status.textContent = error.message; }
    finally { polling = false; }
  }
  window.ScientificWebChat = {
    async requestAnalysis(data) {
      const targets = {summary:'summary',profile:'profile',research:'references'};
      const target = targets[data.kind];
      if (!target || !data.session_id || data.session_id !== selected()) throw Error('请选择当前会议和有效任务。');
      const prompt = '请根据当前会议资料完成下面的任务，并将完整结果用 document.set 写入 '+target+'。保留用户已有修订，资料不足的身份或文献明确待核实，不伪造已联网核查。\n\n'+String(data.question||'')+(data.template?'\n\n用户指定模板\n'+data.template:'');
      const requestId = data.request_id || crypto.randomUUID();
      const result = await request('/api/web-chat', {session_id:data.session_id,request_id:requestId,prompt,kind:data.kind});
      analysisJobs.set(requestId, {session_id:data.session_id,kind:data.kind});
      open(true);
      if (data.session_id === selected()) render(result);
      return {...result,queued:true};
    }
  };
  poll(); setInterval(poll, 1500);
})();
