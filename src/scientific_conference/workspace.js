'use strict';
// Shared reading surfaces. Business data stays in the existing store; native
// requests cross only the authenticated nonce/origin bridge in embed.js.
(()=>{
 const native=()=>document.body.classList.contains('is-embedded');
 let snapshot=null,report=null,view='timeline',editing=null,saving=null,accepted=null,shown='',sourcesKey='';
 const defaultTemplate=window.ScientificMeetingTemplate?.markdown_structure||'';
 const englishTemplate=['## Summary','## Speaker and meeting details','## Research question','## Methods and evidence','## Findings and limitations','## Questions and discussion','## Actions and owners','## Verified references','## Items to verify'].join('\n\n');
 let pending=null,requestTimer=null,requestError=null,profileSavedText='',webQueued=null;
 function statusNode(kind){return $(({summary:'native-summary-status',profile:'profile-status',research:'literature-status'})[kind]);}
 function clearPending(){if(requestTimer)clearTimeout(requestTimer);requestTimer=null;pending=null;}
 const renderer=window.ScientificMarkdown;
 const style=document.createElement('style');style.textContent=renderer?.css||'';document.head.append(style);
 function stored(key,fallback=''){try{return localStorage.getItem(key)??fallback;}catch{return fallback;}}
 function store(key,value){try{localStorage.setItem(key,value);}catch{}}
 function noteHead(){return snapshot?.notes?.filter(n=>n.mode==='session'&&n.agent==='dsh_native').sort((a,b)=>b.updated_utc.localeCompare(a.updated_utc))[0]?.note_id||null;}
 const images=()=>typeof notebooks!=='undefined'&&snapshot?notebooks.get(snapshot.session_id)?.imageUrls||{}:{};
 // Decorate only trusted renderer nodes. Markdown remains the editable source.
 function layoutMinutes(target){
  const nodes=Array.from(target.children||[]);
  if(!nodes.some(n=>n.tagName==='H2'&&/^(核心结论|Key conclusions|Key takeaways)$/i.test(n.textContent.trim())))return;
  let section=null,grid=null,card=null,detail=false;
  for(const node of nodes){
   if(node.tagName==='H2'){
    const title=node.textContent.trim();
    detail=detail||/^(详细纪要|详细记录|Detailed minutes|Detailed notes)/i.test(title);
    section=element('section');section.className='minutes-block '+(detail?'minutes-detail':/核心结论|key conclusions|key takeaways/i.test(title)?'minutes-key':/待办|action items/i.test(title)?'minutes-tasks':/问答|Q&A/i.test(title)?'minutes-qa':'minutes-topic');
    target.append(section);section.append(node);grid=card=null;continue;
   }
   if(!section)continue;
   if(!detail&&node.tagName==='H3'&&section.classList.contains('minutes-topic')){
    if(!grid){grid=element('div');grid.className='minutes-grid';section.append(grid);}
    card=element('article');card.className='minutes-tile';grid.append(card);
   }
   (card||section).append(node);
   for(const img of node.querySelectorAll('img[alt]')){
    img.tabIndex=0;img.setAttribute('role','button');
    img.onclick=()=>{$('slide-full').src=img.src;$('slide-full').alt=img.alt;$('slide-dialog').showModal();};
    img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();img.click();}};
    if(img.alt){const caption=element('span',img.alt);caption.className='minutes-caption';img.after(caption);}
   }
   if(section.classList.contains('minutes-tasks'))for(const li of node.querySelectorAll('li')){
    if(li.firstChild?.nodeType===3)li.firstChild.nodeValue=li.firstChild.nodeValue.replace(/^\[ \]\s*/, '☐ ').replace(/^\[x\]\s*/i,'☑ ');
   }
  }
  const topics=Array.from(target.querySelectorAll('.minutes-topic'));
  const key=target.querySelector('.minutes-key');
  if(key&&topics.length>1){
   const nav=element('nav'),english=key.querySelector('h2').textContent.trim().toLowerCase().startsWith('key');
   const name=english?'Meeting map':'议题导览';
   nav.className='minutes-map';nav.setAttribute('aria-label',name);
   nav.append(element('strong',name));
   const branches=element('div');nav.append(branches);
   for(const block of topics){
    const button=element('button',block.querySelector('h2').textContent.trim());
    button.type='button';button.onclick=()=>{block.tabIndex=-1;block.focus({preventScroll:true});block.scrollIntoView({block:'start'});};
    branches.append(button);
   }
   key.after(nav);
  }
 }
 function paint(id,text){const target=$(id);if(!target)return;const key=String(text||'')+'\0'+Object.values(images()).join('|');if(target.dataset.rendered===key)return;target.dataset.rendered=key;if(renderer){target.innerHTML=renderer.render(text||'',{images:images()});if(id==='native-report')layoutMinutes(target);}else target.textContent=text||'';}
 function summary(){return report?.run?.kind==='summary'&&['starting','running','saving','cancelling','verifying'].includes(report.run.state)?report.run:report?.analyses?.summary||(report?.run?.kind==='summary'?report.run:null);}
 function summaryDocument(){
  const run=summary();
  const latest=snapshot?.notes?.filter(n=>n.agent==='dsh_native'&&n.mode==='session').sort((a,b)=>b.updated_utc.localeCompare(a.updated_utc))[0];
  if(!run)return {text:latest?.content_md||'',note_id:latest?.note_id||null};
  if(accepted&&accepted.run_id===run.id&&accepted.session_id===snapshot?.session_id){
    if(!latest||latest.note_id===accepted.expected_note_id||latest.note_id===accepted.note_id)return {text:accepted.text,note_id:accepted.note_id};
    accepted=null; // Another window published a newer body/head pair.
  }
  if(latest&&run.state==='completed'&&(latest.note_id===run.note_id||!run.started_at||latest.updated_utc>=run.started_at))return {text:latest.content_md||'',note_id:latest.note_id};
  return {text:run.text||'',note_id:run.note_id??null};
 }
 function summaryText(){return summaryDocument().text;}
 function rememberEditing(){if(editing)store('conference-summary-draft:'+editing.session_id,JSON.stringify({...editing,text:$('native-report-editor').value}));}
 function clearAnalysis(){rememberWorkspaceDrafts();rememberEditing();clearPending();requestError=null;webQueued=null;snapshot=null;report=null;editing=null;saving=null;accepted=null;shown='';sourcesKey='';for(const id of ['native-report','presenter-report','literature-report','meeting-references']){$(id).replaceChildren();delete $(id).dataset.rendered;}$('native-rebase').hidden=true;$('native-save').disabled=false;$('native-report-editor').hidden=true;$('native-report').hidden=false;$('native-save').hidden=true;$('native-cancel').hidden=true;$('native-edit').hidden=false;for(const cfg of Object.values(documentViews)){if($(cfg.editor)){$(cfg.editor).hidden=true;$(cfg.editor).value='';delete $(cfg.editor).dataset.draftSession;}if($(cfg.body))$(cfg.body).hidden=false;if($(cfg.status))$(cfg.status).textContent='';}renderLiveSummary();renderLiveMap();updateButtons();}
 const views=[['timeline','transcript-tab','transcript-pane'],['transcript','full-transcript-tab','full-transcript-pane'],['summary','summary-tab','native-summary-pane'],['profile','presenter-tab','presenter-pane'],['research','literature-tab','literature-pane']];
 function setView(next){view=next;document.body.dataset.meetingView=view;$('personal-notebook').hidden=view!=='timeline';$('reading-resizer').hidden=view!=='timeline';for(const [name,tab,pane] of views){$(pane).hidden=name!==view;$(tab).setAttribute('aria-selected',String(view===name));$(tab).tabIndex=view===name?0:-1;}$('summary-pane').hidden=view!=='summary'||native();document.querySelector('.speaker-tools').hidden=view!=='transcript';$('autoscroll').parentElement.hidden=view!=='transcript';render();if(view==='transcript'&&typeof pinTranscript==='function')pinTranscript();}
 setMeetingTab=summary=>setView(summary?'summary':'transcript');
 for(const [name,id] of views){$(id).onclick=()=>setView(name);$(id).onkeydown=event=>{if(event.isComposing||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const index=views.findIndex(row=>row[0]===name),at=event.key==='Home'?0:event.key==='End'?views.length-1:(index+(event.key==='ArrowRight'?1:-1)+views.length)%views.length;setView(views[at][0]);$(views[at][1]).focus();$(views[at][1]).scrollIntoView?.({block:'nearest',inline:'nearest',container:'nearest'});};}
 const templateSelector=$('summary-template-kind');
 const templateKind=()=>['discussion','auto'].includes(templateSelector.value)?templateSelector.value:'academic_archive';
 const templateLanguage=()=>snapshot?.language==='en'?'en':'zh';
 const templateKey=()=>`conference-summary-graphic-v3:${templateKind()}${templateLanguage()==='en'?':en':''}`;
 function loadTemplate(){
  const language=templateLanguage();
  const common="先根据整场发言的主要目的与实际内容选择模板。以研究问题、方法、实验数据、论文结果和科学讨论为主体用学术；培训演示、项目协调、部署、管理和决策为主体用常规。不要因出现科研术语或高校名称就判断为学术。混合会议按主要目的选一种，另一部分放入专题。手动指定优先。学术卡片突出研究问题、方法与对照、关键数据、证据局限和下一步验证，详录保留实际报告人的工作、文献、未发表提示与待核实项。常规卡片突出场景、方案、限制、决策与执行分工。\n默认生成图文会议纪要，按以下 Markdown 层级输出，正文使用会议指定语言，不写代码围栏。只用本场材料，不虚构发言人、行动、数据或图片。未识别的发言人不猜测身份。\n# 实际会议标题\n发言人：仅列已知身份或稳定的发言标签\n主题摘要：开头直说谁在向谁介绍什么、为什么、怎样做。宣讲示范写产品全名和实际操作顺序。以原始发言为准，不承袭旧稿的分类和措辞。\n## 核心结论\n- 每项写出结论、适用条件和影响，区分建议与决定。\n## 用实际议题命名的章节\n### 具体子主题\n- 每张卡片用二至四条短句提炼关键事实、约束和解决办法；每章按实际内容安排一至三张卡片，可有多个章节。\n## 问答摘要\n| 问题场景 | 核心解答与适用条件 |\n| --- | --- |\n| 按问题归并同类追问 | 保留关键限制，未答或部分回答须标明 |\n## 待办事项\n- [ ] 具体行动、已明确的负责人和期限\n## 详细纪要\n### 一、用实际主题命名\n#### 具体子题\n- **要点** 结合背景、数据、原因、方案和边界展开，避免照抄速览。相关段落下用 ![说明](attachments/实际文件名) 插入本场真实配图，逐张结合画面与发言配图，每张一次。导入时间仅作线索，线上回看前一分钟、线下优先回看前一至五分钟，主题匹配优先，无相关图片就省略。\n### 现场问答详录\n按主题整理提问、答复与追问，保留已知发言人。没有问答或待办时省略对应部分。不要把示例占位文字写入成稿。\n读者版不显示来源编号、时间戳、匿名机器标签、YAML、核查过程或无关板块。标题具体。讲清真实例子和关键步骤，避免保守套话。";
  const kind=templateKind();
  const structure=kind==='auto'?common:(common+'\n'+(kind==='discussion'?'本场指定常规模板。详录保留 ## 讨论要点 和 ## 行动项。':'本场指定学术模板。保留研究问题、方法、数据、局限和已核实文献。'));
  const english='Write illustrated minutes in English. Use # Title, Template, Speakers, Abstract, ## Key conclusions, topic headings with ### cards and bullet points, ## Q&A as a table, ## Action Items, ## Detailed minutes with attributed discussion, figures and limitations. '+(kind==='auto'?'Choose academic for original research or paper presentations, general for training, operations or decisions.':kind==='discussion'?'Use general discussion minutes.':'Use academic minutes. Include methods, evidence, limitations, references and open questions.');
  $('summary-template').value=stored(templateKey(),language==='en'?english:structure);
 }
 const selectionKey=()=> 'conference-summary-layout-v3:'+snapshot?.session_id;
 templateSelector.value='auto';
 templateSelector.onchange=()=>{store(selectionKey(),templateKind());loadTemplate();};
 loadTemplate();$('summary-template').oninput=()=>store(templateKey(),$('summary-template').value);
 function emit(type,data){window.dispatchEvent(new CustomEvent('conference:analysis-request',{detail:{type,session_id:snapshot?.session_id,...data}}));}
 // 0.3.5 saves profiles host-side. This fallback keeps older hosts working and
 // costs nothing when the host already saved (the body stays the same).
 function saveProfileFallback(next){
  const run=next?.run;
  if(!snapshot?.session_id||!run||run.kind!=='profile'||run.state!=='completed')return;
  if(run.saved===true)return; // 0.3.5 host already persisted it
  const text=String(run.text||'').trim();
  if(!text||text===profileSavedText||snapshot.speaker_profile?.bio_md===text)return;
  const sources=(next.retrieved_sources||run.sources||[]).filter(item=>/^https?:\/\//.test(String(item?.url||''))).slice(0,40).map(item=>({title:String(item.title||item.url).slice(0,300),url:String(item.url).slice(0,1000)}));
  profileSavedText=text;
  api('/api/meeting/speaker-profile',{session_id:snapshot.session_id,bio_md:text,sources}).catch(()=>{profileSavedText='';});
 }
 function request(kind,detail={}){if(!snapshot||pending)return false;const web=window.ScientificWebChat?.requestAnalysis;if(!native()&&!web){statusNode(kind).textContent='请在 DSH Meetings 中运行原生 Agent；独立 Web 的纪要功能保持原配置。';return false;}const question=detail.question||(kind==='summary'?'Use this requested Markdown structure for the meeting report:\n'+$('summary-template').value:kind==='profile'?'Manually supplied researcher information: '+snapshot.presenter+'\nVerify a concise public CV and research directions with institutional sources. Do not infer identity from anonymous Speaker labels.':'先根据会议内容辨别类型。学术报告只核实提及的正式发表论文，给出题名、出处和可核对链接。普通会议核实具体说法，引用发言原句、时间戳，或实际查证的文献。无法核对的明确标为待核实。');requestError=null;const request_id='analysis-'+Date.now()+'-'+Math.random().toString(36).slice(2);pending={kind,request_id};setView(kind);if(web&&!(native()&&(kind==='research'||snapshot.use_native_analysis))){const session=snapshot.session_id,target=kind==='research'?'references':kind,document=snapshot.workspace?.documents?.[target];requestTimer=setTimeout(()=>{if(pending?.request_id===request_id){clearPending();requestError={kind,error:'网页助手尚未确认，请查看右侧连接状态。'};render();}},15000);Promise.resolve().then(()=>web.call(window.ScientificWebChat,{kind,question,session_id:session,request_id,template:kind==='summary'?templateKind():undefined})).then(()=>{if(snapshot?.session_id!==session||pending?.request_id!==request_id)return;clearPending();webQueued={kind,session_id:session,target,revision:document?.revision,markdown:document?.markdown};render();}).catch(error=>{if(snapshot?.session_id!==session||pending?.request_id!==request_id)return;clearPending();requestError={kind,error:error.message||'网页助手请求失败'};render();});render();return true;}requestTimer=setTimeout(()=>{if(pending?.request_id!==request_id)return;clearPending();requestError={kind,error:'DSH 插件未确认请求。请重新连接或重启 DSH 以载入配套插件；当前会议和草稿已保留。'};render();},15000);emit('analysis-request',{kind,question,request_id,template:kind==='summary'?templateKind():undefined});render();return true;}
 $('native-generate').onclick=()=>request('summary');$('profile-generate').onclick=()=>request('profile');$('literature-generate').onclick=()=>request('research');
 function updateButtons(){const busy=Boolean(pending)||(!window.ScientificWebChat?.requestAnalysis&&['starting','running','saving','cancelling','verifying'].includes(report?.run?.state));for(const id of ['native-generate','profile-generate','literature-generate'])$(id).disabled=!snapshot||busy;const run=summary();$('native-edit').disabled=!run?.text||busy||Boolean(editing);$('native-download').disabled=!summaryText();}
 function render(){updateButtons();const run=summary();const live=report?.run;const labels={starting:'准备中',running:'正在分析',saving:'正在保存',verifying:'正在核实引用文献',completed:'已完成',failed:'分析失败',stale:'会议已修订，请重新生成',cancelled:'已停止',interrupted:'上次运行中断'};
  for(const kind of ['summary','profile','research']){const current=live?.kind===kind?live:report?.analyses?.[kind];statusNode(kind).textContent=requestError?.kind===kind?requestError.error:pending?.kind===kind?'正在请求 DSH 原生 Agent…':current&&(kind==='summary'||current.state!=='completed')?(labels[current.state]||current.state)+(current.error?' · '+current.error:''):kind==='summary'?'选择会议后，点击上方按钮开始。':'';}
  if(!pending&&requestError?.kind!=='summary'&&!run&&snapshot?.auto_summary){
   if(summaryText())$('native-summary-status').textContent='纪要已保存';
   else if(snapshot.state==='closed')$('native-summary-status').textContent=!snapshot.segments?.length?'录音已结束，没有可用于生成纪要的转录。':
    snapshot.auto_summary_ready?'已满足自动生成条件，等待 DSH 处理。':'当前会议未进入自动生成队列，可点击“按模板生成纪要”。';
   else if(['starting','recording','draining'].includes(snapshot.state))$('native-summary-status').textContent='录音结束、转录处理完成后将自动生成纪要。';
  }
  if(webQueued&&webQueued.session_id===snapshot?.session_id){const current=snapshot.workspace?.documents?.[webQueued.target];if(current&&(current.revision!==webQueued.revision||current.markdown!==webQueued.markdown))webQueued=null;else statusNode(webQueued.kind).textContent='已交给网页助手；在右侧查看进度与结果。';}
  const savedProfile=snapshot?.speaker_profile;
  if(requestError?.kind!=='summary'&&pending?.kind!=='summary'&&live?.kind==='summary'&&['running','saving','verifying'].includes(live.state))$('native-summary-status').textContent='正在生成纪要（可离开此页面，完成后自动保存到会议）';
  if(requestError?.kind!=='profile'&&pending?.kind!=='profile'){
   if(live?.kind==='profile'&&['starting','running','cancelling','saving','verifying'].includes(live.state))$('profile-status').textContent='正在检索公开简介（可离开此页面，完成后自动保存到会议）';
   else if(live?.kind==='profile'&&['interrupted','failed','cancelled'].includes(live.state))$('profile-status').textContent='上次检索被中断，可重试。';
   else $('profile-status').textContent='';
  }
  if(!editing){paint('native-report',summaryText()||'尚无 DSH 纪要。点击“按模板生成纪要”开始。');shown=run?.id||'';}
  paint('presenter-report',report?.analyses?.profile?.text||(live?.kind==='profile'?live.text:'')||savedProfile?.bio_md||'填写发言人信息后，按需检索公开简介。');
  paint('literature-report',report?.analyses?.research?.text||(live?.kind==='research'?live.text:'')||(report?.sources?.length?'以下学术文献已随会议纪要完成书目信息核实。需要追加检索时可点击上方按钮。':'尚无已核实的来源。'));
  for(const [key,id,label] of [['preprints','preprint-references','预印本 · 未经正式同行评审'],['milestones','clinical-references','临床与获批进展 · 非学术论文'],['pending_sources','pending-references','待核实学术线索 · 不计入已核实文献']]){const rows=report?.[key]||[];$(id).hidden=!rows.length;paint(id,rows.length?'### '+label+'\n'+rows.map(row=>'- ['+(row.title||row.doi||row.url)+']('+row.url+')').join('\n'):'');}
  const sources=report?.sources||[],key=JSON.stringify(sources);if(key!==sourcesKey){sourcesKey=key;$('meeting-references').replaceChildren(...sources.map(source=>{const card=document.createElement('article');card.className='reference-card';const a=document.createElement('a');a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=source.title||source.url;const meta=document.createElement('small');meta.textContent=[source.authors,source.year,source.journal,source.status==='metadata'?'书目信息已核实':'待核实学术线索'].filter(Boolean).join(' · ');card.append(a,meta);return card;}));}
  if(webQueued&&webQueued.session_id===snapshot?.session_id)statusNode(webQueued.kind).textContent='已交给网页助手；在右侧查看进度与结果。';
  renderWorkspace();
 }
 $('native-edit').onclick=()=>{const run=summary();if(!snapshot||!run||editing)return;$('native-save').disabled=false;editing={session_id:snapshot.session_id,run_id:run.id,expected_note_id:summaryDocument().note_id,text:summaryDocument().text};let draft;try{draft=JSON.parse(stored('conference-summary-draft:'+snapshot.session_id,'null'));}catch{}if(draft?.run_id===run.id){editing.text=draft.text;editing.expected_note_id=draft.expected_note_id??null;}$('native-report-editor').value=editing.text;$('native-report-editor').hidden=false;$('native-report').hidden=true;$('native-save').hidden=false;$('native-cancel').hidden=false;$('native-edit').hidden=true;$('native-report-editor').focus();};
 $('native-report-editor').oninput=rememberEditing;
 $('native-rebase').onclick=()=>{const run=summary();if(!editing||!snapshot||!run)return;accepted=null;editing.expected_note_id=noteHead();editing.run_id=run.id;rememberEditing();$('native-report').hidden=false;paint('native-report',summaryText());$('native-rebase').hidden=true;$('native-summary-status').textContent='最新稿已在下方展示；草稿仍保留，请对照后保存。来源已变化时须先重新生成纪要。';};
 function exitEditor(){editing=null;$('native-rebase').hidden=true;$('native-save').disabled=false;$('native-report-editor').hidden=true;$('native-report').hidden=false;$('native-save').hidden=true;$('native-cancel').hidden=true;$('native-edit').hidden=false;render();}
 $('native-cancel').onclick=()=>{rememberEditing();exitEditor();};
 $('native-save').onclick=()=>{if(!editing||saving)return;rememberEditing();saving={...editing,text:$('native-report-editor').value,request_id:'save-'+Date.now()};$('native-save').disabled=true;emit('analysis-save',{...saving,markdown:saving.text});};
 $('native-download').onclick=()=>{const text=editing?$('native-report-editor').value:summaryText();const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='meeting_summary.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};

 // All manual documents share the same optimistic transaction service. Drafts are
 // keyed by meeting and target; polling never writes into an active textarea.
 const documentViews={summary:{editor:'native-report-editor',body:'native-report',edit:'native-edit',save:'native-save',cancel:'native-cancel',rebase:'native-rebase',status:'document-summary-status'},profile:{editor:'profile-editor',body:'presenter-report',edit:'profile-edit',save:'profile-save',cancel:'profile-cancel',rebase:'profile-rebase',status:'document-profile-status'},references:{editor:'references-editor',body:'literature-report',edit:'references-edit',save:'references-save',cancel:'references-cancel',rebase:'references-rebase',status:'document-references-status'}};
 const documentDrafts=new Map();
 function element(tag,text){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;}
 function button(text,handler){const node=element('button',text);node.type='button';node.onclick=handler;return node;}
 function rememberWorkspaceDrafts(){if(!snapshot)return;for(const [target,cfg] of Object.entries(documentViews)){const state=draftState(target);if(state?.open){state.text=$(cfg.editor).value;persistDraft(target,state);}}}
 function draftKey(session,target){return 'conference-workspace-draft:'+session+':'+target;}
 function draftState(target){if(!snapshot)return null;const key=draftKey(snapshot.session_id,target);if(!documentDrafts.has(key)){let saved;try{saved=JSON.parse(stored(key,'null'));}catch{}documentDrafts.set(key,saved&&typeof saved.text==='string'?{...saved,busy:false}:null);}return documentDrafts.get(key);}
 function persistDraft(target,state){if(state)store(draftKey(state.session_id,target),JSON.stringify({...state,busy:false}));}
 function workspaceDocument(target){return snapshot?.workspace?.documents?.[target]||{markdown:target==='profile'?(report?.analyses?.profile?.text||snapshot?.speaker_profile?.bio_md||''):target==='references'?(report?.analyses?.research?.text||''):summaryText(),revision:0};}
 function acceptWorkspace(session,next){if(!next||snapshot?.session_id!==session)return;if(Number(next.revision)<Number(snapshot.workspace?.revision??-1))return;snapshot={...snapshot,workspace:next};lastTranscript='';renderWorkspace();}
 async function transact(operations,expected,operationId,session=snapshot?.session_id){const result=await api('/api/workspace/edit',{session_id:session,operation_id:operationId||('edit-'+Date.now()+'-'+Math.random().toString(36).slice(2)),expected_revision:expected,operations});const state=result.workspace||result;acceptWorkspace(session,state);if(session===snapshot?.session_id&&typeof refresh==='function')refresh();return state;}
 function openDocument(target){if(!snapshot)return;const doc=workspaceDocument(target);let state=draftState(target);if(!state){state={session_id:snapshot.session_id,text:String(doc.markdown||''),baseText:String(doc.markdown||''),baseRevision:doc.revision||0};documentDrafts.set(draftKey(snapshot.session_id,target),state);}state.open=true;persistDraft(target,state);renderWorkspace();$(documentViews[target].editor).focus();}
 async function saveDocument(target){const state=draftState(target),cfg=documentViews[target];if(!state||state.busy||!snapshot)return;if(!snapshot.workspace){state.text=$(cfg.editor).value;persistDraft(target,state);$(cfg.status).textContent='当前面板服务尚不支持统一保存；草稿已保留，录音结束后载入新版服务可保存。';return;}const current=workspaceDocument(target),text=$(cfg.editor).value;state.text=text;
  if((current.revision||0)!==state.baseRevision||String(current.markdown||'')!==state.baseText){state.conflict=true;persistDraft(target,state);renderWorkspace();return;}
  const session=state.session_id,expected=snapshot.workspace.revision,requestKey=expected+'\0'+text;
  if(state.requestKey!==requestKey){state.requestKey=requestKey;state.operationId='document-'+Date.now()+'-'+Math.random().toString(36).slice(2);}state.busy=true;persistDraft(target,state);$(cfg.save).disabled=true;$(cfg.status).textContent='正在保存…';
  try{const next=await transact([{type:'document.set',target,markdown:text}],expected,state.operationId,session);state.busy=false;state.baseRevision=next.documents[target].revision||0;state.baseText=next.documents[target].markdown||'';state.conflict=false;
   // The user may keep typing while the submitted version is in flight.
   if(snapshot?.session_id===session&&$(cfg.editor).value!==text)state.text=$(cfg.editor).value;
   if(state.text===text){state.open=false;store(draftKey(session,target),'null');documentDrafts.delete(draftKey(session,target));}else persistDraft(target,state);
   if(snapshot?.session_id===session){renderWorkspace();$(cfg.status).textContent=state.open?'已保存提交版本；之后输入的草稿仍保留。':'已保存 · 第 '+next.revision+' 版';}
  }catch(error){state.busy=false;state.error=error.message;state.conflict=error.status===409;persistDraft(target,state);if(snapshot?.session_id===session){renderWorkspace();$(cfg.status).textContent=(state.conflict?'版本冲突；草稿保留。':'保存失败；草稿保留。')+' '+error.message;}}
 }
 function closeDocument(target){const state=draftState(target);if(state){state.text=$(documentViews[target].editor).value;state.open=false;persistDraft(target,state);}renderWorkspace();}
 function compareDocument(target){const cfg=documentViews[target],state=draftState(target);if(!state)return;const current=workspaceDocument(target);state.text=$(cfg.editor).value;paint(cfg.body,current.markdown);$(cfg.body).hidden=false;state.comparing=true;$(cfg.rebase).hidden=true;const apply=$(cfg.status+'-replace');apply.hidden=false;$(cfg.status).textContent='下方为最新已保存版本。草稿保留在编辑框；确认后可用草稿替换最新稿。';}
 function rebaseDocument(target){const state=draftState(target);if(!state)return;const doc=workspaceDocument(target);state.baseText=String(doc.markdown||'');state.baseRevision=doc.revision||0;state.conflict=false;state.comparing=false;state.error='';persistDraft(target,state);renderWorkspace();$(documentViews[target].status).textContent='已对照最新版本；点击保存提交当前草稿。';}
 for(const [target,cfg] of Object.entries(documentViews)){
  const toolbar=target==='summary'?$('native-edit').parentElement:($(target==='profile'?'presenter-pane':'literature-pane').children[0]||$(target==='profile'?'presenter-pane':'literature-pane'));
  if(target!=='summary'){for(const [key,label,handler] of [['edit','编辑与粘贴',()=>openDocument(target)],['save','保存',()=>saveDocument(target)],['cancel','关闭编辑',()=>closeDocument(target)],['rebase','对照最新稿',()=>compareDocument(target)]]){const node=button(label,handler);node.id=cfg[key];node.hidden=key!=='edit';toolbar.append(node);}const editor=element('textarea');editor.id=cfg.editor;editor.hidden=true;editor.setAttribute('aria-label',target==='profile'?'编辑发言人资料':'编辑相关文献与阅读笔记');$(cfg.body).parentElement.insertBefore(editor,$(cfg.body));}
  const status=element('p');status.id=cfg.status;status.className='hint document-save-status';status.setAttribute('role','status');$(cfg.body).parentElement.insertBefore(status,$(cfg.body));
  const replace=button('确认以草稿替换最新稿',()=>rebaseDocument(target));replace.id=cfg.status+'-replace';replace.hidden=true;status.after?.(replace);
  const history=element('details');history.id=cfg.status+'-history';history.className='workspace-history';const title=element('summary','版本历史与恢复');history.append(title);$(cfg.body).parentElement.append(history);
  const oldEdit=$(cfg.edit).onclick,oldSave=$(cfg.save).onclick,oldCancel=$(cfg.cancel).onclick,oldRebase=$(cfg.rebase).onclick,oldInput=$(cfg.editor).oninput;
  $(cfg.edit).onclick=()=>snapshot?.workspace?openDocument(target):target==='summary'?oldEdit?.():openDocument(target);
  $(cfg.save).onclick=()=>snapshot?.workspace?saveDocument(target):target==='summary'?oldSave?.():saveDocument(target);
  $(cfg.cancel).onclick=()=>snapshot?.workspace?closeDocument(target):target==='summary'?oldCancel?.():closeDocument(target);
  $(cfg.rebase).onclick=()=>snapshot?.workspace?compareDocument(target):oldRebase?.();
  $(cfg.editor).oninput=()=>{if(!snapshot?.workspace&&target==='summary'){oldInput?.();return;}const state=draftState(target);if(!state)return;state.text=$(cfg.editor).value;persistDraft(target,state);$(cfg.status).textContent='未保存草稿 · 已在此浏览器保留';};
 }
 function renderDocuments(){for(const [target,cfg] of Object.entries(documentViews)){
   if(!snapshot?.workspace&&target==='summary')continue;if(!snapshot){$(cfg.edit).disabled=true;continue;}
   const doc=workspaceDocument(target),state=draftState(target),active=!!state?.open;
   $(cfg.edit).disabled=!snapshot;$(cfg.edit).hidden=active;$(cfg.save).hidden=!active;$(cfg.cancel).hidden=!active;$(cfg.save).disabled=!!state?.busy;$(cfg.rebase).hidden=!active||!state?.conflict;$(cfg.status+'-replace').hidden=!state?.comparing;$(cfg.editor).hidden=!active;$(cfg.body).hidden=active&&!state?.comparing;
   if(active){if(state.comparing)paint(cfg.body,doc.markdown);if($(cfg.editor).dataset.draftSession!==state.session_id||$(cfg.editor).dataset.draftTarget!==target){$(cfg.editor).value=state.text;$(cfg.editor).dataset.draftSession=state.session_id;$(cfg.editor).dataset.draftTarget=target;}if((doc.revision||0)!==state.baseRevision||String(doc.markdown||'')!==state.baseText)state.conflict=true;$(cfg.rebase).hidden=!state.conflict;$(cfg.status).textContent=state.busy?'正在保存…':state.conflict?'后台已有新版本；草稿保留，请对照最新稿。':state.error||'编辑中 · 草稿保留在此浏览器';}
   else{delete $(cfg.editor).dataset.draftSession;paint(cfg.body,doc.markdown||({summary:'尚无纪要。可直接编辑或粘贴。',profile:'尚无人物资料。可直接编辑姓名、机构和简介。',references:'尚无文献。可直接粘贴条目与阅读笔记。'})[target]);$(cfg.status).textContent=state&&state.text!==String(doc.markdown||'')?'存在未保存草稿 · 点击编辑继续':'';}
   const history=$(cfg.status+'-history'),changes=(snapshot.workspace?.changes||[]).filter(change=>(change.operations||[]).some(operation=>operation.type==='document.set'&&operation.target===target)).sort((a,b)=>b.revision-a.revision).slice(0,10),key=JSON.stringify(changes);if(history.dataset.revisions!==key){history.dataset.revisions=key;const heading=history.children[0];history.replaceChildren(heading);for(const change of changes){const row=element('div');row.append(element('span','第 '+change.revision+' 版 · '+(change.actor||'')),button('撤销此变更',async()=>{try{await transact([{type:'undo',change_id:change.change_id||change.id}],snapshot.workspace.revision);$(cfg.status).textContent='已恢复；当前草稿保留。';}catch(error){$(cfg.status).textContent=error.message;}}));history.append(row);}if(!changes.length)history.append(element('p','暂无手动版本记录。'));}
  }
 }
 function renderWorkspace(){renderDocuments();renderLiveSummary();renderLiveMap();for(const id of ['diarize-run','speaker-merge','speaker-bulk','diarization-status'])if($(id))$(id).hidden=!!snapshot?.workspace||id==='diarize-run';}

 const transcriptPlayback=button('播放 / 暂停',()=>{if(typeof updatePlaybackButton==='function')$('play-position').click();});transcriptPlayback.className='transcript-playback';document.querySelector('.transcript-options')?.append(transcriptPlayback);
 const roleLabels={host:'主持人',speaker:'报告人',questioner:'提问者',unknown:'待确认'};
 function labeled(label,control){const wrap=element('label',label);wrap.append(control);return wrap;}
 function selectOptions(options,value){const node=element('select');for(const [id,label] of options){const item=element('option',label);item.value=id;node.append(item);}node.value=value;return node;}
 function assignment(anchor,rows){if(!snapshot?.workspace)return;const article=anchor.closest('.segment');if(!article||article.querySelector('[data-assignment-editor]'))return;const session=snapshot.session_id,expected=snapshot.workspace.revision,form=element('form');form.dataset.assignmentEditor='true';form.className='assignment-editor';form.setAttribute('aria-label','发言归属与角色');form.method='POST';form.action='/api/workspace/edit';
  const first=rows[0],people=new Map([['speaker_unknown','身份待确认'],...(snapshot.speakers||[]).map(person=>[person.speaker_id,person.display_name||person.speaker_id]),...(snapshot.workspace.people||[]).map(person=>[person.speaker_id,person.name||person.speaker_id])]),person=selectOptions([...people],first.speaker_id||'speaker_unknown'),role=selectOptions(Object.entries(roleLabels),first.role||'unknown');person.name='speaker_id';role.name='role';
  form.append(labeled('人物',person),labeled('本次发言角色',role));const status=element('p');status.setAttribute('role','status');status.className='hint';
  const save=element('button','保存归属与角色');save.type='submit';form.append(save,button('取消',()=>{form.remove();lastTranscript='';}),button('新建匿名人物',async()=>{try{const result=await api('/api/speakers/new',{session_id:session});const item=element('option',result.speakers?.find(row=>row.speaker_id===result.speaker_id)?.display_name||'新人物');item.value=result.speaker_id;person.append(item);person.value=result.speaker_id;}catch(error){status.textContent=error.message;}}),status);
  form.onsubmit=async event=>{event.preventDefault();if(session!==snapshot?.session_id)return;save.disabled=true;const partial=rows.some(row=>row.partial_range),operation={type:'assignment.set',speaker_id:person.value,role:role.value,...(partial?{start_ms:Math.min(...rows.map(row=>row.start_ms)),end_ms:Math.max(...rows.map(row=>row.end_ms))}:{segment_ids:[...new Set(rows.flatMap(row=>(row.sources||[row]).map(source=>source.segment_id)))]})};try{await transact([operation],expected,undefined,session);if(session===snapshot?.session_id){form.remove();lastTranscript='';if(typeof refresh==='function')refresh();}}catch(error){save.disabled=false;status.textContent=error.status===409?'归属已有变化；已保留选择，请关闭并重新核对。':error.message;}};article.append(form);person.focus();
 }
 function rename(anchor,speakerId){if(!snapshot?.workspace||speakerId==='speaker_unknown')return;const article=anchor.closest('.segment');if(!article||article.querySelector('[data-assignment-editor]'))return;const session=snapshot.session_id,expected=snapshot.workspace.revision,form=element('form'),input=element('input');form.dataset.assignmentEditor='rename';form.className='assignment-editor';input.value=snapshot.workspace.people.find(person=>person.speaker_id===speakerId)?.name||anchor.textContent;input.name='name';input.required=true;input.maxLength=120;const save=element('button','全局保存姓名');save.type='submit';const status=element('p');status.setAttribute('role','status');form.append(labeled('本场会议中的人物姓名',input),save,button('取消',()=>form.remove()),status);form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{await transact([{type:'person.rename',speaker_id:speakerId,name:input.value}],expected,undefined,session);form.remove();lastTranscript='';if(typeof refresh==='function')refresh();}catch(error){status.textContent=error.message;save.disabled=false;}};article.append(form);input.focus();}
 if(typeof speakerName==='function'){const oldSpeakerName=speakerName;speakerName=id=>snapshot?.workspace?.people?.find(person=>person.speaker_id===id)?.name||oldSpeakerName(id);}
 window.WorkspaceEditing={assignment,rename};

 let liveSummarySession='',liveSummaryRecords=new Map(),mapSession='',selectedMapNode=null,mapEditor=null;
 function closeLiveDetail(){const pane=$('live-map-detail');if(pane?.open&&pane.close)pane.close();if(pane)pane.hidden=true;selectedMapNode=null;mapEditor=null;}
 function openLiveDetail(){const pane=$('live-map-detail');pane.hidden=false;if(pane.showModal&&!pane.open)pane.showModal();}
 function showLiveSectionDetail(item){selectedMapNode=null;mapEditor=null;const pane=$('live-map-detail');pane.replaceChildren(element('h3',item?.title||'会议结构编辑'));const nodes=snapshot?.workspace?.mind_map?.nodes||[],ids=item?.node_ids||nodes.map(node=>node.id);for(const id of ids){const node=nodes.find(row=>row.id===id);if(node)pane.append(button('编辑结构 · '+(node.label||node.title||id),()=>editMapNode(id)));}pane.append(button('关闭',closeLiveDetail));openLiveDetail();}
 let summarySession='';
 function keyed(parent,items,create,update){
  const existing=new Map(Array.from(parent.children,n=>[n.dataset.key,n]));
  items.forEach((item,index)=>{
   let node=existing.get(item.id);
   if(!node){node=create(item);node.dataset.key=item.id;}
   existing.delete(item.id);
   if(parent.children[index]!==node)parent.insertBefore(node,parent.children[index]||null);
   update(node,item);
  });
  for(const node of existing.values())node.remove();
 }
 function label(node,text){if(node.textContent!==text)node.textContent=text;}
 async function editSummary(data){
  const session=snapshot.session_id;
  try{const result=await api('/api/live/edit',{session_id:session,...data});acceptWorkspace(session,result.workspace);refresh();}
  catch(e){$('live-map-status').hidden=false;$('live-map-status').textContent=e.message;}
 }
 function editText(item,kind,field){
  const text=window.prompt('编辑'+({fact:'要点',chapter:'章节标题',action:'待办'}[kind]),item[field]);
  if(text?.trim()&&text!==item[field])editSummary({kind,id:item.id,version:item.version,[field]:text});
 }
 function updateFading(node,text){
  if(node.textContent===text)return;
  label(node,text);
  if(!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)node.animate?.([{opacity:.45},{opacity:1}],{duration:180});
 }
 function shortOverview(raw,chapters){
  const original=String(raw||'').trim();
  const intro=original.split(/(?:^|[。；;])\s*[一二三四五六七八九十]+[、，]/u)[0];
  const sentences=(intro.match(/[^。！？!?]+[。！？!?]?/gu)||[]).slice(0,3);
  let text='';
  for(const sentence of sentences){if((text+sentence).length>120)break;text+=sentence;}
  return text;
 }
 function legacyChapters(text){
  return String(text||'').split(/(?:^|(?<=[。；;\n]))\s*(?:[一二三四五六七八九十]+|\d+)[、，)]/u).filter(Boolean).map((part,i)=>{
   const colon=part.search(/[：:]/);
   return {id:'legacy-'+i,title:colon>0&&colon<=36?part.slice(0,colon):'会议记录 '+(i+1),body:colon>0&&colon<=36?part.slice(colon+1):part};
  });
 }
 $('summary-mode').onchange=async e=>{
  const session=snapshot?.session_id;if(!session)return;
  try{const res=await api('/api/live/config',{session_id:session,meetingType:e.target.value});acceptWorkspace(session,res.workspace);refresh();}
  catch(err){$('live-map-status').hidden=false;$('live-map-status').textContent=err.message;}
 };
 function liveFocus(doc,live,snap){
  const facts=doc.factsById,all=Object.values(facts);
  const now=all.reduce((t,f)=>Math.max(t,f.endMs||0),Math.max(snap.live?.clocks?.capture_ms||0,live.through_ms||0,snap.segments?.at(-1)?.end_ms||0));
  const qa=(doc.qa||[]).filter(p=>facts[p.questionId]).map(p=>({...p,q:facts[p.questionId],a:facts[p.answerId]}))
    .sort((a,b)=>(b.a||b.q).startMs-(a.a||a.q).startMs);
  const ended=doc.ended||doc.phase==='finalized'||['closed','failed'].includes(snap.state);
  const pairs=ended&&doc.qaDigest?.length?doc.qaDigest.map(p=>({q:{text:p.question},a:p.answer?{text:p.answer}:null,resolution:p.resolution})):qa.filter(p=>ended||(p.a||p.q).endMs>now-180000).slice(0,6);
  const shown=new Set(qa.flatMap(p=>[p.questionId,p.answerId]));
  const recent=!ended&&snap.state==='recording'?all.filter(f=>f.endMs>now-180000&&!shown.has(f.id))
    .sort((a,b)=>b.endMs-a.endMs).filter((f,i,list)=>i===list.findIndex(t=>t.text===f.text||f.topic&&f.topic===t.topic)).slice(0,3):[];
  return {recent,qa:pairs,ended};
 }
 function renderFocus(box,doc,live){
  let area=$('live-focus');
  if(!area){area=element('section');area.id='live-focus';area.setAttribute('aria-live','polite');}
  const {recent,qa,ended}=liveFocus(doc,live,snapshot);
  const overview=$('live-summary-overview').parentElement;
  const target=$('realtime-actions');
  if(area.nextElementSibling!==target)target.before(area);
  area.hidden=!recent.length&&!qa.length;
  const key=JSON.stringify([snapshot.session_id,recent,qa,ended]);
  if(area.cache===key){area.hidden=!qa.length;if($('meeting-recent'))$('meeting-recent').hidden=!recent.length;return;}
  area.cache=key;area.replaceChildren();
  function line(prefix,f){
   const row=element('p'),text=element('span',f.text);
   if(!ended){
    const time=element('button',f.timestamp);
    time.type='button';time.className='fact-time';time.onclick=()=>seekMeeting(f.startMs);
    row.append(time);text.ondblclick=()=>editText(f,'fact','text');
   }
   if(prefix)row.append(element('strong',prefix));
   row.append(text);area.append(row);
  }
  let recentBox=$('meeting-recent');
  if(!recentBox){recentBox=element('section');recentBox.id='meeting-recent';overview.before(recentBox);}
  recentBox.hidden=!recent.length;recentBox.replaceChildren();
  if(recent.length){
   recentBox.append(element('h4','刚刚讨论 · 近 3 分钟'));
   recent.forEach(f=>{line(f.label?f.label+'　':'',f);recentBox.append(area.lastChild);});
  }
  area.hidden=!qa.length;
  for(const p of qa){
   if(p===qa[0])area.append(element('h4','Q&A 总结'));
   line(p.a?'问　':'待确认　',p.q);
   if(p.a)line(p.resolution==='partial'?'部分答复　':'答　',p.a);
  }
 }
 function renderFacts(doc,live){
  const box=$('realtime-chapters'),actions=$('realtime-actions');
  if(summarySession!==snapshot.session_id){
   summarySession=snapshot.session_id;box.replaceChildren();actions.lastElementChild.replaceChildren();
  }
  const chapters=doc.chapters.filter(c=>c.brief||c.isUserEdited);
  const summary=shortOverview(doc.overview,chapters);
  const overview=$('live-summary-overview');
  updateFading(overview,summary||(!chapters.length&&!Object.keys(doc.factsById).length?'等待有效发言':''));
  overview.parentElement.hidden=!overview.textContent;
  overview.hidden=false;
  renderFocus(box,doc,live);
  keyed(box,chapters,ch=>{
   const node=element('article'),title=element('strong'),digest=element('p');
   node.className='meeting-takeaway';node.append(title,digest);
   title.ondblclick=()=>editText(node.item,'chapter','title');
   return node;
  },(node,ch)=>{
   node.item=ch;
   label(node.firstChild,ch.title);
   updateFading(node.lastChild,ch.brief||'');
  });
  actions.hidden=doc.meetingType!=='general'||!doc.actionItems?.length;
  keyed(actions.lastElementChild,doc.actionItems||[],()=>{
   const row=element('div'),check=element('input'),task=element('span'),meta=element('small'),time=element('button');
   check.type='checkbox';check.onchange=()=>editSummary({kind:'action',id:row.item.id,completed:check.checked});
   task.ondblclick=()=>editText(row.item,'action','task');time.onclick=()=>seekMeeting(row.item.startMs);
   row.append(check,task,meta,time);return row;
  },(row,a)=>{row.item=a;row.firstChild.checked=!!a.completed;row.firstChild.setAttribute('aria-label',a.task);
   label(row.children[1],a.task);label(row.children[2],'@'+a.owner+' '+(a.deadline||''));label(row.lastChild,a.timestamp);});
 }
 const regenerateFinal=$('regenerate-final');
 regenerateFinal.onclick=async()=>{
  regenerateFinal.disabled=true;
  try{await api('/api/live/request',{session_id:snapshot.session_id,kind:'regenerate'});await refresh();}
  catch(e){regenerateFinal.disabled=false;$('live-map-status').hidden=false;$('live-map-status').textContent=e.message;}
 };
 $('regenerate-map').onclick=async()=>{
  const button=$('regenerate-map');button.disabled=true;
  try{await api('/api/live/request',{session_id:snapshot.session_id,kind:'map'});await refresh();}
  catch(e){$('live-map-status').hidden=false;$('live-map-status').textContent=e.message;}
  finally{button.disabled=false;}
 };
 $('summary-roles').onclick=async()=>{
  try{await api('/api/live/request',{session_id:snapshot.session_id,kind:'roles'});refresh();}
  catch(e){$('live-map-status').hidden=false;$('live-map-status').textContent=e.message;}
 };
 function renderLiveSummary(){const container=$('live-summary-sections');if(!container)return;
  const live=snapshot?.workspace?.live||{},doc=live.realtime;
  $('summary-mode').value=live.academic===false?'general':'academic';
  const finalized=doc?.phase==='finalized';
  regenerateFinal.hidden=!finalized;
  regenerateFinal.disabled=!!live.regenerating;
  regenerateFinal.firstChild.textContent=live.regenerating?'重新生成中…':live.regenerateError?'重新生成失败 · 重试':'已定稿';
  regenerateFinal.title=live.regenerateError||'根据已有会议要点重新整理章节与概览';
  $('summary-clock').hidden=finalized;
  const ended=finalized||doc?.ended||['closed','failed'].includes(snapshot?.state);
  $('live-summary')?.classList?.toggle('summary-ended',!!ended);
  $('overview-label').textContent='全局概览';
  $('summary-roles').disabled=!live.enabled;
  $('regenerate-map').hidden=!live.enabled||live.realtime?.phase!=='finalized';
  $('regenerate-map').title=live.auxErrors?.filter(e=>e.kind==='map').at(-1)?.error||'按当前纪要生成会议导图';
  const sources=$('summary-sources'),verification=live.verification;
  sources.hidden=!verification;
  if(verification&&sources.dataset.key!==JSON.stringify(verification)){
   sources.dataset.key=JSON.stringify(verification);label(sources.querySelector('p'),verification.query+' · '+verification.answer);
   const links=sources.lastElementChild;links.replaceChildren();
   for(const src of verification.sources){const a=element('a',src.title);a.href=src.url;a.target='_blank';a.rel='noopener noreferrer';links.append(a);}
  }
  const hasDoc=!!doc&&(doc.hasContent||doc.chapters.length||Object.keys(doc.factsById).length>0||doc.updatedAt);
  if(!hasDoc){for(const id of ['live-focus','meeting-recent'])if($(id))$(id).hidden=true;}
  $('realtime-chapters').hidden=!hasDoc;container.hidden=!!hasDoc;
  $('summary-clock').textContent=live.slowSkipped?(live.slowError||'已跳过该场归并 · 待人工复核'):(live.fastError||live.slowError?'重试中 · 已处理 '+(live.processedCount||0)+' 段':doc?.phase==='finalized'?'已定稿':doc?.updatedAt?(live.enabled?'实时提炼中 · ':'已暂停 · ')+'更新于 '+String(Math.floor((live.through_ms||0)/60000)).padStart(2,'0')+':'+String(Math.floor((live.through_ms||0)/1000)%60).padStart(2,'0'):'');
  $('summary-clock').dataset.live=String(!!live.enabled&&doc?.phase!=='finalized');
  if(hasDoc){renderFacts(doc,live);return;}
  if($('live-summary-overview').parentElement)$('live-summary-overview').parentElement.hidden=false;
  $('realtime-actions').hidden=true;
  const session=snapshot?.session_id||'',summary=snapshot?.workspace?.live?.summary,graph=snapshot?.workspace?.mind_map,composed=window.ScientificWorkbench.composeLiveSections(summary,graph);
  if(session!==liveSummarySession){liveSummarySession=session;liveSummaryRecords=new Map();container.replaceChildren();closeLiveDetail();}
  const legacy=typeof summary==='string'?summary:composed.overview;
  if(!composed.items.length&&legacy){
   const sections=legacyChapters(legacy);
   composed.items=sections.map(c=>({...c,key:c.id,body:c.body.split(/(?<=[。！？])|\n/u).filter(Boolean).map(line=>'- '+line).join('\n')}));
  }
  const overview=shortOverview(legacy,composed.items)||(composed.items.length?'':'等待定稿内容。开启实时总结后，重要内容会持续补充。');if($('live-summary-overview').textContent!==overview)$('live-summary-overview').textContent=overview;$('live-summary-overview').hidden=!overview;
  composed.items=composed.items.slice(0,live.academic===false?10:4);
  const wanted=new Set(composed.items.map(item=>item.key));for(const [id,record] of liveSummaryRecords)if(!wanted.has(id)){record.outer.remove();liveSummaryRecords.delete(id);}
  for(const item of composed.items){let record=liveSummaryRecords.get(item.key);if(!record){const outer=element('details'),heading=element('summary'),title=element('span'),bodyWrap=element('div'),body=element('div'),children=element('div');outer.dataset.liveSummaryId=item.section_id||item.key;outer.className='live-outline-card';outer.open=true;title.className='live-outline-title';heading.append(title);bodyWrap.className='live-outline-body';body.className='meeting-markdown';children.className='live-outline-children';bodyWrap.append(body);const facts=element('div');facts.className='live-outline-facts';outer.append(heading,bodyWrap,children,facts);record={outer,heading:title,body,children,facts};liveSummaryRecords.set(item.key,record);}record.item=item;
   if(record.heading.textContent!==item.title)record.heading.textContent=item.title;const raw=String(item.body||'');const body=raw.length<=100?raw:(raw.match(/^[^。！？\n]{1,99}[。！？]/u)?.[0]||'');if(record.body.dataset.markdown!==body){record.body.dataset.markdown=body;if(renderer)record.body.innerHTML=renderer.render(body,{images:images()});else record.body.textContent=body;}record.body.hidden=!body;
  }
  const positions=new Map();for(const item of composed.items){const parent=item.parent_key&&liveSummaryRecords.get(item.parent_key)?.children||container,index=positions.get(parent)||0,outer=liveSummaryRecords.get(item.key).outer;if(parent.children[index]!==outer)parent.insertBefore(outer,parent.children[index]||null);positions.set(parent,index+1);}
 }
 function showMapDetail(id){openLiveDetail();const graph=snapshot?.workspace?.mind_map,node=graph?.nodes?.find(row=>row.id===id);if(!node){closeLiveDetail();return;}selectedMapNode=id;mapEditor=null;const pane=$('live-map-detail');pane.hidden=false;pane.replaceChildren(element('h3',node.label||node.title||id),element('p',node.detail||''));pane.append(button('编辑节点',()=>editMapNode(id)),button('关闭',closeLiveDetail));const change=[...(snapshot.workspace.changes||[])].sort((a,b)=>b.revision-a.revision).find(item=>(item.operations||[]).some(operation=>operation.type==='map.patch'));if(change)pane.append(button('撤销最近导图修改',async()=>{try{await transact([{type:'undo',change_id:change.change_id||change.id}],snapshot.workspace.revision);showMapDetail(id);}catch(error){pane.append(element('p',error.message));}}));}
 function editMapNode(id){openLiveDetail();const graph=snapshot?.workspace?.mind_map,node=graph?.nodes?.find(row=>row.id===id);if(!node)return;const session=snapshot.session_id,expected=snapshot.workspace.revision,pane=$('live-map-detail'),form=element('form'),label=element('input'),detail=element('textarea'),parent=selectOptions([['','作为根节点'],...graph.nodes.filter(row=>row.id!==id).map(row=>[row.id,row.label||row.id])],node.parent_id||''),merge=selectOptions([['','选择合并目标'],...graph.nodes.filter(row=>row.id!==id).map(row=>[row.id,row.label||row.id])],'');label.value=node.label||'';label.required=true;label.maxLength=300;detail.value=node.detail||'';form.setAttribute('aria-label','编辑导图节点');form.className='map-edit-form';label.name='label';detail.name='detail';parent.name='parent_id';merge.name='merge';const status=element('p');status.setAttribute('role','status');const save=element('button','保存节点');save.type='submit';const mergeButton=button('合并到所选节点',async()=>{const target=graph.nodes.find(row=>row.id===merge.value);if(!target){status.textContent='请先选择合并目标。';return;}const childNodes=graph.nodes.filter(row=>row.parent_id===id&&row.id!==target.id).map(row=>({...row,parent_id:target.id})),next={...target,parent_id:target.parent_id===id?node.parent_id:target.parent_id,detail:[target.detail,node.detail].filter(Boolean).join('\n\n'),source_segment_ids:[...new Set([...(target.source_segment_ids||[]),...(node.source_segment_ids||[])])]};try{await transact([{type:'map.patch',nodes:[next,...childNodes],remove_ids:[id]}],expected,undefined,session);mapEditor=null;showMapDetail(target.id);}catch(error){status.textContent=error.message;}});form.append(labeled('节点标题',label),labeled('节点说明',detail),labeled('上级节点',parent),save,button('取消',()=>showMapDetail(id)),labeled('合并目标',merge),mergeButton,status);form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{await transact([{type:'map.patch',nodes:[{...node,label:label.value,detail:detail.value,parent_id:parent.value||null}]}],expected,undefined,session);mapEditor=null;showMapDetail(id);}catch(error){status.textContent=error.message+'；编辑内容保留。';save.disabled=false;}};mapEditor={session,id};pane.replaceChildren(form);label.focus();}
 function renderLiveMap(){const session=snapshot?.session_id||'',workspace=snapshot?.workspace,live=workspace?.live||{},graph=workspace?.mind_map;
  if(mapSession!==session){mapSession=session;closeLiveDetail();}
  $('live-map-toggle').disabled=!workspace;$('live-map-toggle').textContent=live.enabled?'暂停':'开启实时总结';
  const message=!workspace?'':live.fastError||live.slowError||live.error||(Object.keys(live.reviewSources||{}).length?'待核对转写：'+Object.values(live.reviewSources).map(r=>r.timestamp).join('、'):'');$('live-map-status').textContent=message;$('live-map-status').hidden=!message;$('live-map-title').textContent='AI 会议总结';if(selectedMapNode&&!mapEditor)showMapDetail(selectedMapNode);
 }
 $('live-map-detail').onclose=()=>{selectedMapNode=null;mapEditor=null;$('live-map-detail').hidden=true;};
 if($('live-map-toggle'))$('live-map-toggle').onclick=async()=>{if(!snapshot?.workspace)return;const session=snapshot.session_id,live=snapshot.workspace.live||{},control=$('live-map-toggle');control.disabled=true;try{const result=await api('/api/live/config',{session_id:session,enabled:!live.enabled,interval_seconds:live.interval_seconds||30});if(result.workspace)acceptWorkspace(session,result.workspace);if(typeof refresh==='function')refresh();}catch(error){$('live-map-status').textContent=error.message;}finally{control.disabled=false;}};
 if($('live-map-fullscreen'))$('live-map-fullscreen').onclick=async()=>{const pane=$('live-map');try{if(document.fullscreenElement)await document.exitFullscreen();else if(pane.requestFullscreen)await pane.requestFullscreen();else pane.classList.toggle('map-expanded');}catch{pane.classList.toggle('map-expanded');}};
 window.addEventListener('conference:web-analysis-status',event=>{const data=event.detail;if(data?.session_id!==snapshot?.session_id)return;if(data.state==='failed'){webQueued=null;requestError={kind:data.kind||'summary',error:data.error||'网页助手未完成此请求，请查看右侧详情。'};render();}else if(data.state==='completed'){webQueued=null;render();}});
 window.addEventListener('conference:selection',()=>{clearAnalysis();profileSavedText='';});
 window.addEventListener('conference:snapshot',e=>{let next=e.detail;if(!next?.session_id)return;if(snapshot?.session_id===next.session_id&&snapshot.workspace&&Number(snapshot.workspace.revision)>Number(next.workspace?.revision??-1))next={...next,workspace:snapshot.workspace};const changed=snapshot?.session_id!==next.session_id,languageChanged=snapshot?.language!==next.language;snapshot=next;if(changed)templateSelector.value=stored(selectionKey(),'auto');if(changed||languageChanged)loadTemplate();render();});
 window.addEventListener('conference:native-analysis',e=>{const d=e.detail;if(d.session_id!==snapshot?.session_id)return;if(d.type==='analysis-accepted'&&pending?.request_id===d.request_id){clearPending();report={...report,run:{kind:d.kind,state:'starting'}};render();}if(d.type==='analysis-result'){report=d.report;render();saveProfileFallback(d.report);}if(d.type==='analysis-view')setView(d.kind==='question'?'summary':d.kind);if(d.type==='analysis-error'){if(!pending||!d.request_id||pending.request_id===d.request_id)clearPending();requestError={kind:d.kind,error:d.error||'请求失败'};render();}
  if(d.type==='analysis-saved'&&saving?.request_id===d.request_id){const submitted=saving;saving=null;$('native-save').disabled=false;if(!d.ok){$('native-summary-status').textContent=d.error||'保存失败；草稿保留。';$('native-rebase').hidden=false;return;}accepted={...submitted,note_id:d.note_id};if(editing)editing.expected_note_id=d.note_id||editing.expected_note_id;if(editing?.session_id===submitted.session_id&&$('native-report-editor').value===submitted.text){store('conference-summary-draft:'+submitted.session_id,'null');paint('native-report',submitted.text);exitEditor();}else{$('native-summary-status').textContent='已保存提交版本；之后输入的草稿仍保留。';}}
 });
 window.renderNotebookPreview=state=>{if(!state||state.id!==notebookId)return;paint('personal-preview',state.text);render();};
 function notebookView(preview){$('personal-text').hidden=preview;$('personal-preview').hidden=!preview;$('note-preview-tab').setAttribute('aria-pressed',String(preview));$('note-edit-tab').setAttribute('aria-pressed',String(!preview));const state=notebooks.get(notebookId);if(state)window.renderNotebookPreview(state);}
 $('note-edit-tab').onclick=()=>notebookView(false);$('note-preview-tab').onclick=()=>notebookView(true);
 function splitter(element,{key,property,axis,min,max,initial,measure}){const root=document.documentElement;let size=Math.max(min,Math.min(max,Number(stored(key,initial))||initial));function set(value){size=Math.max(min,Math.min(max,value));element.setAttribute('aria-valuenow',String(size));element.setAttribute('aria-valuemin',String(min));element.setAttribute('aria-valuemax',String(max));root.style.setProperty(property,size+(property.endsWith('-share')?'%':'px'));store(key,String(size));}set(size);element.onpointerdown=e=>{e.preventDefault();element.setPointerCapture(e.pointerId);const start=axis==='x'?e.clientX:e.clientY,old=size;document.body.classList.add('resizing');element.onpointermove=event=>{const delta=(axis==='x'?event.clientX:event.clientY)-start;set(old+(measure?delta/measure()*100:delta));};const stop=()=>{document.body.classList.remove('resizing');element.onpointermove=null;element.onpointerup=null;element.onpointercancel=null;};element.onpointerup=stop;element.onpointercancel=stop;};element.onkeydown=e=>{if(['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(e.key)){e.preventDefault();set(size+(['ArrowLeft','ArrowUp'].includes(e.key)?-1:1)*(property.endsWith('-share')?3:20));}};}
 const listResizer=document.createElement('div');listResizer.className='meeting-list-resizer';listResizer.tabIndex=0;listResizer.role='separator';listResizer.setAttribute('aria-label','调节会议列表宽度');listResizer.setAttribute('aria-orientation','vertical');document.querySelector('.sidebar').append(listResizer);
 splitter(listResizer,{key:'conference-list-width',property:'--meeting-list-width',axis:'x',min:150,max:380,initial:195});
 splitter($('reading-resizer'),{key:'conference-live-share',property:'--live-share',axis:'x',min:30,max:70,initial:55,measure:()=>document.querySelector('.live-workspace').getBoundingClientRect().width});
 splitter($('notebook-column-resizer'),{key:'conference-note-share',property:'--note-share',axis:'y',min:30,max:75,initial:55,measure:()=>document.querySelector('.notebook-layout').getBoundingClientRect().height});
 
 setView('timeline');
})();
