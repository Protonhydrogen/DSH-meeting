window.__ModuleLoader__.load({id:'dsh-meetings',factory:(require)=>{
 const React=require('react'),h=React.createElement,{useState,useEffect,useRef}=React;
 const inject=['slots','layout','sessions','uiConversation','configForms','locale','uiWorkspace','sidebarRight'];
 const LIVE_RUN=new Set(['starting','running','cancelling','saving','verifying']);
 const {resolveSlotLabel}=require('@deepseek-ai/dsh-client-ui-slots');
 const css=`.dsh-meetings{height:100%;width:100%;min-width:0;min-height:0;display:flex;flex:1;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#243047);padding-top:0}.dsh-meetings>header{display:flex;gap:8px;align-items:center;width:100%;box-sizing:border-box;padding:0 14px;min-height:30px;border-bottom:1px solid var(--dsw-alias-border-l2,#edf0f4);flex-shrink:0}.dsh-meetings>header strong{flex:1 1 0;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:15px;line-height:1.3;font-weight:600}.dsh-meetings-body{position:relative;display:flex;flex:1;min-height:0;min-width:0;overflow:hidden}.dsh-meetings-body>iframe{border:0;flex:1 1 auto;min-width:300px;height:100%;background:var(--dsw-alias-bg-base,#fff)}.meeting-rail-toggle{position:absolute;top:22px;z-index:8;width:22px;height:22px;display:inline-grid;place-items:center;padding:0;border:1px solid var(--dsw-alias-border-l3,#e4e8f0);border-radius:999px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-tertiary,#838b9a);box-shadow:0 1px 4px rgba(24,29,44,.12);cursor:pointer;transition:color .14s ease,border-color .14s ease,background .14s ease}.meeting-rail-toggle:hover{color:var(--dsw-alias-brand-primary,#4476e8);border-color:var(--dsw-alias-interactive-bg-hover-accent,#c8c4ed);background:var(--dsw-alias-bg-layer-2,#f7f9fd)}.meeting-rail-toggle svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;transition:transform .16s ease}.meeting-rail-toggle[aria-expanded=false] svg{transform:rotate(180deg)}.meeting-chat-resizer{position:relative;width:6px;flex:0 0 6px;cursor:col-resize;background:transparent;touch-action:none;z-index:6}.meeting-chat-resizer::after{content:'';position:absolute;inset:0;margin:auto;width:1px;height:100%;background:var(--dsw-alias-border-l2,#edf0f4);transition:width .12s ease,background .12s ease}.meeting-chat-resizer:hover::after,.meeting-chat-resizer:focus-visible::after{width:2px;background:var(--dsw-alias-interactive-bg-hover-accent,#c8c4ed)}.meeting-chat-resizer:focus{outline:0}.dsh-meetings-native-chat[hidden],.meeting-chat-resizer[hidden]{display:none}.dsh-meetings-native-chat{width:var(--meeting-chat-width,480px);flex:0 0 var(--meeting-chat-width,480px);height:100%;min-height:0;min-width:0;display:flex;flex-direction:column;overflow:hidden;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#243047)}.meeting-connection-error{padding:8px 16px;color:var(--dsw-alias-state-error-primary,#a53434);white-space:pre-wrap}.meeting-native-tabs{display:flex;align-items:stretch;gap:18px;min-height:44px;padding:0 16px 0 38px;flex-shrink:0;border-bottom:1px solid var(--dsw-alias-border-l2,#edf0f4)}.meeting-native-tabs>button{background:transparent;border:0;border-bottom:2px solid transparent;border-radius:0;padding:0 2px;color:var(--dsw-alias-label-tertiary,#838b9a);font:inherit;font-size:13.5px;white-space:nowrap;cursor:pointer}.meeting-native-tabs>button:hover{color:var(--dsw-alias-label-primary,#243047)}.meeting-native-tabs>button[aria-selected=true]{color:var(--dsw-alias-brand-primary,#4476e8);border-bottom-color:var(--dsw-alias-brand-primary,#4476e8);font-weight:600}.meeting-chat-empty,.meeting-empty{padding:20px;color:var(--dsw-alias-label-tertiary,#7a8494);font:14px/1.7 system-ui,sans-serif}.meeting-chat-notice{display:flex;gap:8px;align-items:center;flex-shrink:0;padding:7px 14px;border-bottom:1px solid var(--dsw-alias-border-l2,#edf0f4);background:var(--dsw-alias-state-warn-tertiary,#fff6e8);color:var(--dsw-alias-label-secondary,#35425b);font:12px/1.5 system-ui,sans-serif}.meeting-chat-notice>span{margin-right:auto}.meeting-chat-notice button{border:1px solid var(--dsw-alias-border-l3,#e4e8f0);border-radius:999px;background:var(--dsw-alias-bg-layer-1,#fff);padding:3px 10px;color:var(--dsw-alias-label-secondary,#35425b);cursor:pointer;font:inherit}.dsh-meetings ::-webkit-scrollbar{width:6px;height:6px}.dsh-meetings ::-webkit-scrollbar-track{background:transparent}.dsh-meetings ::-webkit-scrollbar-thumb{background:rgba(120,128,150,.38);border-radius:999px}.dsh-meetings ::-webkit-scrollbar-thumb:hover{background:rgba(120,128,150,.62)}`;
 async function api(path,data){const response=await fetch('meetings-api'+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:data===undefined?undefined:JSON.stringify(data)});const value=await response.json();if(!response.ok||value.ok===false)throw Error(value.error||'Meetings request failed');return value;}
 const preferenceStyles=`
.meeting-prefs{container-type:inline-size;width:100%;max-height:100%;min-height:0;overflow:auto;color:#24262a;font:14px/1.55 system-ui,sans-serif}
.meeting-prefs *{box-sizing:border-box}.meeting-prefs form{width:min(100%,840px);margin:auto;padding:clamp(12px,4%,36px);display:grid;gap:18px}
.meeting-prefs header,.meeting-prefs .pref-row,.meeting-prefs .template-nav{display:flex;align-items:center;justify-content:space-between;gap:16px}
.meeting-prefs h2,.meeting-prefs h3,.meeting-prefs p{margin:0}.meeting-prefs h2{font-size:26px;letter-spacing:-.035em}.meeting-prefs h3{font-size:16px;margin-bottom:6px}
.meeting-prefs p{color:#69707b;font-size:13px}.meeting-prefs section{min-width:0;border:1px solid #e5e7eb;background:#fff;border-radius:12px;padding:18px}
.meeting-prefs .pref-row{padding:13px 0;border-bottom:1px solid #edf0f2}.meeting-prefs .pref-row:last-child{border:0;padding-bottom:0}
.meeting-prefs button,.meeting-prefs summary,.meeting-prefs input,.meeting-prefs textarea{font:inherit;color:inherit}
.meeting-prefs button{cursor:pointer;border:0;background:transparent;border-radius:10px;padding:6px 11px}.meeting-prefs button:disabled{cursor:default;opacity:.55}
.meeting-prefs .pref-save{background:#25272b;color:white;font-weight:600;padding:9px 16px;white-space:nowrap}
.meeting-prefs .segmented{display:inline-flex;flex-wrap:wrap;gap:3px;background:#f3f4f5;border-radius:11px;padding:3px}
.meeting-prefs .segmented button[aria-pressed=true]{background:#fff;box-shadow:0 1px 4px #0002}
.meeting-prefs .choice{position:relative;width:min(100%,245px);min-width:0}
.meeting-prefs summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;border:1px solid #e5e7eb;border-radius:10px;padding:7px 12px;background:#fafafa;overflow-wrap:anywhere}
.meeting-prefs summary::-webkit-details-marker{display:none}.meeting-prefs summary::after{content:'⌄'}.meeting-prefs .options{position:absolute;z-index:2;right:0;top:100%;width:100%;max-height:220px;overflow:auto;background:white;padding:4px;border:1px solid #e5e7eb;border-radius:10px;box-shadow:0 5px 16px #0001}
.meeting-prefs .options button{display:block;text-align:left;width:100%;overflow-wrap:anywhere}.meeting-prefs .options button:hover,.meeting-prefs .options button[aria-pressed=true]{background:#f1f2f3}
.meeting-prefs .switch{width:40px;height:24px;padding:3px;background:#ced2d6;border-radius:99px;flex:none}.meeting-prefs .switch::before{content:'';display:block;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .16s ease}
.meeting-prefs .switch[aria-checked=true]{background:#31353b}.meeting-prefs .switch[aria-checked=true]::before{transform:translateX(16px)}
.meeting-prefs textarea,.meeting-prefs input{width:100%;min-width:0;border:1px solid #e5e7eb;border-radius:10px;background:#fafafa;padding:10px 12px}.meeting-prefs input{max-width:300px}
.meeting-prefs textarea{resize:vertical;min-height:155px;line-height:1.65;display:block;margin:12px 0}
.meeting-prefs :focus-visible{outline:2px solid #64748b;outline-offset:2px}.meeting-prefs .template-nav,.meeting-prefs .variables{flex-wrap:wrap}.meeting-prefs .variables{display:flex;gap:6px;align-items:center;color:#646a73;font-size:12px}.meeting-prefs .variables button{background:#f2f3f4;border-radius:20px;font-family:monospace}
.meeting-prefs .toast{position:sticky;bottom:10px;justify-self:center;background:#27292d;color:#fff;padding:8px 15px;border-radius:10px}
.meeting-prefs .translation-target{animation:pref-reveal .15s ease-out}@keyframes pref-reveal{from{opacity:0;transform:translateY(-3px)}}
@container(max-width:530px){.meeting-prefs .pref-row{align-items:flex-start;flex-direction:column;gap:6px}.meeting-prefs section{padding:12px}.meeting-prefs .choice,.meeting-prefs input{width:100%;max-width:none}.meeting-prefs header,.meeting-prefs .template-nav{flex-wrap:wrap;gap:8px}.meeting-prefs .options{position:static}}
@media(prefers-reduced-motion:reduce){.meeting-prefs *{animation:none!important;transition:none!important}}
`;
 const templateNames={realtimeSummary:'实时总结',meetingMinutes:'会议纪要',speakerSummary:'发言人总结',sourceVerify:'核实来源'};
 function MeetingsIcon(){return h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.5,'aria-hidden':true},h('rect',{x:4,y:3,width:16,height:18,rx:3}),h('path',{d:'M8 8h8M8 12h8M8 16h5'}));}
 function MeetingSettings(){
  const [prefs,setPrefs]=useState(null),[baseline,setBaseline]=useState(null),[catalog,setCatalog]=useState([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [active,setActive]=useState('realtimeSummary'),editor=useRef(null);
  useEffect(()=>{
   let live=true;
   api('/settings').then(({catalog,prefs})=>{if(live){setCatalog(catalog);setPrefs(prefs);setBaseline(prefs);}}).catch(e=>{if(live)setMessage(e.message);});
   return ()=>{live=false;};
  },[]);
  useEffect(()=>{if(message==='已保存'){const timeout=setTimeout(()=>setMessage(''),2600);return ()=>clearTimeout(timeout);}},[message]);
  const [efforts,setEfforts]=useState({});
  const liveRef=prefs?.realtimeModel,minutesRef=prefs?.minutesModel==='follow_realtime'?liveRef:prefs?.minutesModel;
  useEffect(()=>{
   let alive=true;
   for(const ref of new Set([liveRef,minutesRef]))if(ref&&ref!=='direct'){
    api('/efforts',{ref}).then(r=>{if(alive)setEfforts(old=>({...old,[ref]:r.efforts}));}).catch(e=>{if(alive)setMessage(e.message);});
   }
   return ()=>{alive=false;};
  },[liveRef,minutesRef]);
  if(!prefs)return h('p',{role:'status'},message||'正在读取会议设置…');
  const change=patch=>{setPrefs(old=>({...old,...patch}));setMessage('');};
  const row=(label,control,hint)=>h('div',{className:'pref-row'},h('div',null,h('strong',null,label),hint&&h('p',null,hint)),control);
  const button=(props,...children)=>h('button',{type:'button',disabled:busy,...props},...children);
  function choice(key,label,options){
   const value=prefs[key],selected=options.find(([id])=>value===id);
   return h('details',{className:'choice',onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;},onKeyDown:e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary').focus();}}},
    h('summary',{'aria-label':label},selected?.[1]||'已选模型暂不可用'),
    h('div',{className:'options'},options.map(([id,name])=>button({key:id,'aria-pressed':value===id,onClick:e=>{const details=e.currentTarget.closest('details');details.open=false;details.querySelector('summary').focus();change(key==='realtimeModel'?{realtimeModel:id,realtimeEffort:'default',...(prefs.minutesModel==='follow_realtime'?{minutesEffort:'default'}:{})}:key==='minutesModel'?{minutesModel:id,minutesEffort:'default'}:{[key]:id});}},name))));
  }
  const toggle=(key,label)=>button({className:'switch',role:'switch','aria-label':label,'aria-checked':prefs[key],onClick:()=>change({[key]:!prefs[key]})});
  const segmented=(options,value,onSelect)=>h('div',{className:'segmented'},options.map(([id,name])=>button({key:id,'aria-pressed':value===id,onClick:()=>onSelect(id)},name)));
  const strength=(key,ref,name)=>{
   const options=efforts[ref],labels={off:'关闭',none:'关闭',minimal:'极低',low:'低',medium:'中',high:'高',max:'最高',xhigh:'极高'};
   if(!ref||ref==='direct')return row(name,h('span',null,'由独立接口控制'));
   return row(name,choice(key,name,[['default','模型默认'],...(options||[]).map(id=>[id,labels[id]||id])]),options?.length===0?'此模型未提供可选档位':undefined);
  };
  const models=catalog.flatMap(p=>p.models.map(m=>[JSON.stringify([p.id,m.id]),p.name+' · '+m.name]));
  const routes=[...models,['direct','独立 API 配置']];
  const directInput=(key,label,secret=false)=>row(label,h('input',{'aria-label':label,type:secret?'password':'text',required:!secret,autoComplete:'off',disabled:busy,value:prefs[key]||'',placeholder:secret?'留空沿用已有凭据':'',onChange:e=>change({[key]:e.target.value})}));
  const defaults=prefs.templateDefaults||{},custom=prefs.templates||{},template=custom[active]||defaults[active]||'';
  const writeTemplate=value=>change({templates:{...custom,[active]:value===defaults[active]?'':value}});
  function insert(variable){
   const area=editor.current,start=area.selectionStart,end=area.selectionEnd;
   writeTemplate(template.slice(0,start)+variable+template.slice(end));
   requestAnimationFrame(()=>{area.focus();area.setSelectionRange(start+variable.length,start+variable.length);});
  }
  async function save(e){
   e.preventDefault();if(busy)return;setBusy(true);
   try{const {templateDefaults,asrOptions,...settings}=prefs;const saved=await api('/settings',settings);setPrefs(saved);setBaseline(saved);setMessage('已保存');}
   catch(e){setMessage(e.message);}finally{setBusy(false);}
  }
  const dirty=JSON.stringify(prefs)!==JSON.stringify(baseline);
  return h('div',{className:'meeting-prefs'},h('form',{onSubmit:save},
   h('header',null,h('div',null,h('h2',null,'Meetings'),h('p',null,'默认偏好与提示词模板，单次会议可在工作台临时覆盖')),h('button',{type:'submit',className:'pref-save',disabled:busy||!dirty},busy?'保存中…':dirty?'保存设置':'已保存')),
   h('section',null,h('h3',null,'基础与转录偏好'),
    row('默认会议类型',segmented([['academic','学术会议'],['general','普通会议']],prefs.defaultMeetingType,id=>change({defaultMeetingType:id})),'普通会议默认提取待办，学术会议默认关闭。'),
    row('默认转录语言',choice('defaultTranscriptLanguage','默认转录语言',[['auto','自动识别 (中/英)'],['zh','中文'],['en','英文'],['zh-en','中英混合']])),
    row('默认转写模型',choice('defaultAsrModel','默认转写模型',(prefs.asrOptions||[]).map(o=>[o.id,o.name]))),
    row('默认开启实时翻译',toggle('defaultEnableTranslation','默认开启实时翻译')),
    prefs.defaultEnableTranslation&&h('div',{className:'translation-target'},row('默认翻译目标语言',choice('defaultTranslationTarget','默认翻译目标语言',[['zh','译为中文'],['en','译为英文']])))),
   h('section',null,h('h3',null,'模型与核实策略'),
    row('实时总结模型',choice('realtimeModel','实时总结模型',routes),'使用 DSH「模型」中已配置的提供商和凭据'),
    strength('realtimeEffort',liveRef,'实时总结思考强度'),
    row('纪要与追问模型',choice('minutesModel','纪要与追问模型',[['follow_realtime','跟随实时模型'],...models])),
    (prefs.realtimeModel==='direct'||prefs.minutesModel==='direct')&&h(React.Fragment,null,directInput('endpoint','API 基础地址'),directInput('model','模型 ID'),directInput('key','自定义接口密钥',true)),
    strength('minutesEffort',minutesRef,'纪要与追问思考强度'),
    row('核实来源允许联网检索',toggle('allowWebSearchForVerification','核实来源允许联网检索'),'仅用于「核实来源」与追问，实时总结默认只使用会内证据')),
   h('section',null,h('h3',null,'提示词模板'),h('div',{className:'template-nav'},segmented(Object.entries(templateNames),active,setActive),
    button({disabled:busy||!custom[active],onClick:()=>{if(window.confirm('恢复「'+templateNames[active]+'」的默认模板？'))writeTemplate('');}},'恢复默认')),
    h('textarea',{ref:editor,disabled:busy,'aria-label':templateNames[active]+'模板',value:template,onChange:e=>writeTemplate(e.target.value)}),
    h('div',{className:'variables'},'插入变量',['{{meeting_type}}','{{language}}'].map(v=>button({key:v,onClick:()=>insert(v)},v)))),
   message&&h('div',{role:'status',className:'toast'},message)));
 }

 // Only DSH's main session owns the right dock. Keep the host's resource
 // address and options intact, including line numbers and destination.
 const navStyle={whiteSpace:'nowrap',background:'transparent',border:'1px solid var(--dsw-alias-border-l2,#ddd)',borderRadius:8,padding:'4px 10px',cursor:'pointer',color:'inherit',fontSize:13};
 function fileLink(event,id,ctx,setError){
  if(!id||event.defaultPrevented||event.ctrlKey||event.altKey||event.shiftKey||event.metaKey||event.button>0)return;
  const href=event.target.closest?.('a[href]')?.getAttribute('href');
  if(!/^file:\/\/\/[a-z]:\//i.test(href||''))return;
  event.preventDefault();event.stopPropagation();
  try{
   const url=new URL(href);
   const path=url.pathname.slice(1).split('/').map(s=>encodeURIComponent(decodeURIComponent(s)).replace(/%3A/gi,':')).join('/');
   const line=/^#L(\d+)$/.exec(url.hash);
   ctx.sidebarRight.openResource('dsh-resource://file/session/'+encodeURIComponent(id).replace(/%3A/gi,':')+'/'+path,line?{params:{line:Number(line[1])}}:{});
  }catch(e){setError(e.message);}
 }
 // Keep the meeting iframe in the same DOM parent across main-panel changes.
 // DSH still owns the complete right column, layout, tabs and their lifecycle.
 let portal,reviewId;
 try{portal=require('react-dom').createPortal;}catch{}
 function MeetingSeat({ctx,renderSlot,SessionProvider}){
  const panels=ctx.layout.panelInfo,selection=ctx.uiWorkspace.selection;
  const panel=React.useSyncExternalStore(panels.subscribe,()=>panels.getSnapshot().activePanelId);
  const current=React.useSyncExternalStore(selection.subscribe,()=>selection.getSnapshot().sessionId);
  const [host,setHost]=useState(null);
  const docked=panel===null&&!!reviewId&&reviewId===current;
  React.useLayoutEffect(()=>{
   if(panel==='meetings'){
    const node=document.querySelector('[data-meetings-anchor]')?.closest('[data-global-panel]');
    if(node)setHost(node);
   }else if(!docked){reviewId=undefined;setHost(null);}
  },[panel,current,docked]);
  if(!host||(!docked&&panel!=='meetings'))return null;
  return portal(h(Workspace,{ctx,renderSlot,SessionProvider,docked}),host);
 }
 function showNative(ctx,id,open){
  const dock=ctx.sidebarRight,nav=ctx.uiWorkspace;
  reviewId=id;
  nav.openSession(id);
  const deadline=Date.now()+5000;
  function ready(){
   if(ctx.layout.panelInfo.getSnapshot().activePanelId!==null)return;
   const current=nav.selection?.getSnapshot()?.sessionId;
   if(current!==undefined&&current!==id)return;
   if(dock.mounted.getSnapshot()===id&&dock.mountedSurface()){
    open();
    const stale=document.querySelector?.('[data-lab-collab-runtime-error]');
    if(stale?.textContent?.endsWith('sidebarRight: no session surface is mounted'))stale.remove();
    return;
   }
   if(Date.now()<deadline)setTimeout(ready,32);
   else console.warn('Meetings: native sidebar unavailable',id);
  }
  ready();
 }
 function bindMeetingFiles(ctx,id,setError){
  const dock=ctx.sidebarRight;
  if(!id||!dock||!ctx.uiWorkspace)return;
  const original=dock.openResource;
  const own=Object.getOwnPropertyDescriptor(dock,'openResource');
  const prefix='dsh-resource://file/session/'+encodeURIComponent(id).replace(/%3A/gi,':')+'/';
  const review='dsh-resource://changes-review/session/'+encodeURIComponent(id)+'/';
  function route(address,...rest){
   if(typeof address!=='string'||(!address.startsWith(prefix)&&!address.startsWith(review))||ctx.layout.panelInfo.getSnapshot().activePanelId!=='meetings')
    return original.call(dock,address,...rest);
   try{showNative(ctx,id,()=>original.call(dock,address,...rest));}
   catch(e){setError(e.message);}
  }
  dock.openResource=route;
  return ()=>{
   if(dock.openResource!==route)return;
   if(own)Object.defineProperty(dock,'openResource',own);
   else delete dock.openResource;
  };
 }
 function Workspace({ctx,renderSlot,SessionProvider,docked=false}){
  const [backend,setBackend]=useState(null),[error,setError]=useState(''),[meeting,setMeeting]=useState(null),[report,setReport]=useState(null),[chatBinding,setChatBinding]=useState(null),[width,setWidth]=useState(480),[preferredChat,setChatOpen]=useState(false);
  const chatOpen=preferredChat&&!docked;
  const [connectionError,setConnectionError]=useState('');
  const pendingReconnect=useRef(null);
  const frame=useRef(null),body=useRef(null),customWidth=useRef(false),selected=useRef(null),backendRef=useRef(null),reportRef=useRef(null),notified=useRef('');
  // Keep the last report belonging to the rendered meeting: selecting another
  // meeting clears ``report`` before effect cleanup, which must still know
  // whether the previous meeting owns a running analysis.
  if(report?.session_id===meeting?.session_id)reportRef.current=report;
  const themeProbe=useRef(null),pushTheme=useRef(()=>{});
  useEffect(()=>{try{const saved=Number(localStorage.getItem('dsh-meetings.chat-width'));if(saved>=360&&saved<=1100){customWidth.current=true;setWidth(saved);}setChatOpen(localStorage.getItem('dsh-meetings.chat-open')==='true');}catch{}},[]);
  useEffect(()=>{if(chatOpen&&!customWidth.current&&body.current)setWidth(Math.max(360,Math.min(1100,Math.round(body.current.clientWidth/2))));},[chatOpen]);
  useEffect(()=>{const probe=document.createElement('span');probe.setAttribute('aria-hidden','true');probe.style.cssText='position:absolute;left:-9999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none';document.body.append(probe);themeProbe.current=probe;return()=>{themeProbe.current=null;probe.remove();};},[]);
  useEffect(()=>{let last='';
   const push=force=>{const b=backendRef.current,f=frame.current;if(!b||!f||!f.contentWindow)return;const payload=readThemeTokens();if(!payload)return;const key=JSON.stringify(payload);if(!force&&key===last)return;last=key;f.contentWindow.postMessage({channel:'dsh-meetings',type:'theme',nonce:b.nonce,...payload},b.origin);};
   pushTheme.current=()=>{last='';push(true);};
   const observer=new MutationObserver(()=>push(false));
   observer.observe(document.documentElement,{attributes:true,attributeFilter:['class','style','data-ds-dark-theme','data-platform']});
   observer.observe(document.body,{attributes:true,attributeFilter:['class','style','data-ds-dark-theme','data-platform']});
   const timer=setInterval(()=>push(false),2000);const onFocus=()=>push(false),onVisibility=()=>{if(!document.hidden)push(false);};
   window.addEventListener('focus',onFocus);document.addEventListener('visibilitychange',onVisibility);push(true);
   return()=>{observer.disconnect();clearInterval(timer);window.removeEventListener('focus',onFocus);document.removeEventListener('visibilitychange',onVisibility);pushTheme.current=()=>{};};},[]);
  function post(type,fields={}){const b=backendRef.current;if(b&&frame.current)frame.current.contentWindow.postMessage({channel:'dsh-meetings',type,nonce:b.nonce,session_id:selected.current?.session_id,...fields},b.origin);}
  function readThemeTokens(){const probe=themeProbe.current;if(!probe)return null;
   const read=name=>{probe.style.color="var("+name+", rgba(0,0,0,0))";const value=getComputedStyle(probe).color;return value&&value!=="rgba(0, 0, 0, 0)"?value:null;};
   const pick=(name,fallback)=>read(name)||fallback;
   const dark=document.body.hasAttribute('data-ds-dark-theme')||document.body.classList.contains('dark')||document.documentElement.classList.contains('dark');
   const bg=pick('--dsw-alias-bg-base','#fff'),text=pick('--dsw-alias-label-primary','#243047'),accent=pick('--dsw-alias-brand-primary','#5b5bd6');
   return {dark,tokens:{
    '--wb-bg':bg,
    '--wb-bg-raised':pick('--dsw-alias-bg-layer-1',bg),
    '--wb-bg-sunken':pick('--dsw-alias-bg-layer-2',bg),
    '--wb-bg-hover':pick('--dsw-alias-interactive-bg-hover',dark?'rgba(255,255,255,.08)':'rgba(38,49,72,.06)'),
    '--wb-bg-active':pick('--dsw-alias-bg-layer-3',bg),
    '--wb-text':text,
    '--wb-text-secondary':pick('--dsw-alias-label-secondary',text),
    '--wb-text-muted':pick('--dsw-alias-label-tertiary',text),
    '--wb-text-faint':pick('--dsw-alias-label-caption',text),
    '--wb-border':pick('--dsw-alias-border-l2',dark?'rgba(255,255,255,.12)':'#eeeff2'),
    '--wb-border-strong':pick('--dsw-alias-border-l3',dark?'rgba(255,255,255,.18)':'#e2e3e9'),
    '--wb-accent':accent,
    '--wb-accent-strong':"color-mix(in srgb, "+accent+" 85%, "+text+")",
    '--wb-accent-weak':"color-mix(in srgb, "+accent+" 12%, "+bg+")",
    '--wb-accent-text':pick('--dsw-alias-link',accent),
    '--wb-on-accent':pick('--dsw-alias-label-primary-inverted','#fff'),
    '--wb-focus-ring':"color-mix(in srgb, "+accent+" 50%, "+bg+")",
    '--wb-link':pick('--dsw-alias-link',accent),
    '--wb-danger':pick('--dsw-alias-state-error-primary','#b44545'),
    '--wb-success':pick('--dsw-alias-state-success-primary','#2f8f6b'),
    '--wb-warn':pick('--dsw-alias-state-warn-primary','#b06b18'),
    '--wb-warn-weak':pick('--dsw-alias-state-warn-secondary','#e7bd75'),
    '--wb-notice-bg':pick('--dsw-alias-state-warn-tertiary',dark?'#3a2a12':'#fff6e8'),
    '--wb-shadow':dark?'rgba(0,0,0,.45)':'rgba(24,29,44,.12)',
    '--wb-shadow-strong':dark?'rgba(0,0,0,.6)':'rgba(24,29,44,.22)'
   }};}

  useEffect(()=>{if(meeting?.session_id&&report?.session_id===meeting.session_id)post('analysis-result',{report});},[report,meeting?.session_id,backend]);
  function toggleChat(){const next=!chatOpen;setChatOpen(next);try{localStorage.setItem('dsh-meetings.chat-open',String(next));}catch{}}
  function resize(value){const next=Math.max(360,Math.min(1100,value));customWidth.current=true;setWidth(next);try{localStorage.setItem('dsh-meetings.chat-width',String(next));}catch{}}
  function move(e){const handle=e.currentTarget;if(!handle.setPointerCapture)return;handle.setPointerCapture(e.pointerId);const x=e.clientX,start=width;handle.onpointermove=event=>resize(start+x-event.clientX);const stop=()=>{handle.onpointermove=null;handle.onpointerup=null;handle.onpointercancel=null;};handle.onpointerup=stop;handle.onpointercancel=stop;}
  function attach(b){const u=new URL(b.origin);u.searchParams.set('embed','dsh');u.searchParams.set('parent',location.origin);u.searchParams.set('nonce',b.nonce);const hash=new URLSearchParams({token:b.token});try{const id=localStorage.getItem('dsh-meetings.selected');if(id&&/^[A-Za-z0-9_-]{1,100}$/.test(id))hash.set('session',id);}catch{}u.hash=hash.toString();b.frame_url=u.toString();pendingReconnect.current=null;backendRef.current=b;setBackend(b);setConnectionError('');}
  async function boot(){try{attach(await api('/bootstrap',{}));}catch(e){setConnectionError(e.message);}}
  useEffect(()=>{boot();return()=>{backendRef.current=null;};},[]);
  useEffect(()=>{
   let stopped=false,checking=false,failures=0;
   async function check(){
    if(checking)return;checking=true;
    try{
     const info=await api('/health');
     if(stopped)return;
     failures=0;
     if(!backendRef.current){await boot();}
     else if(info.backend_origin&&info.backend_origin!==backendRef.current.origin){
      if(pendingReconnect.current?.origin!==info.backend_origin){
       const replacement=await api('/bootstrap',{});
       if(stopped || replacement.origin===backendRef.current?.origin)return;
       pendingReconnect.current=replacement;
      }
      post('reconnect-check',{ticket:pendingReconnect.current.nonce});
      setConnectionError('会议后台地址已变更。若有草稿，请保存后重新连接。');
     }else {pendingReconnect.current=null;setConnectionError('');}
    }catch(e){if(!stopped&&++failures>=3)setConnectionError('会议后台连续未响应，将自动重试。');}
    finally{checking=false;}
   }
   const timer=setInterval(check,10000);return()=>{stopped=true;clearInterval(timer);};
  },[]);
  // Closing/switching the Meetings panel must not dispose a native session that
  // still owns a running analysis: a released session makes the host reconcile
  // the run as interrupted and a completed answer is lost.
  function holdRetainedUntilIdle(reference,id){
   let attempts=0;
   const check=async()=>{
    attempts++;
    if(attempts>600){try{reference.release();}catch{}return;}
    try{
     const status=await api('/agent/status?session_id='+encodeURIComponent(id));
     if(!LIVE_RUN.has(status?.run?.state)){reference.release();return;}
    }catch{try{reference.release();}catch{}return;}
    const timer=setTimeout(check,1500);timer?.unref?.();
   };
   const timer=setTimeout(check,1200);timer?.unref?.();
  }
  useEffect(()=>{
   if(!meeting?.session_id)return;let live=true,reference;const id=meeting.session_id;setChatBinding(null);
   (async()=>{try{const linked=await api('/agent/bind',{session_id:id});if(!live||selected.current?.session_id!==id)return;
    if(typeof ctx.sessions?.retain!=='function'||!SessionProvider||!renderSlot)throw Error('当前 DSH 未提供原生对话插槽或会话绑定接口');
    reference=ctx.sessions.retain(linked.agent_session_id,{source:'sidebarView',facets:{conversation:true}});await reference.ready;if(live&&selected.current?.session_id===id){setChatBinding({meeting_id:id,reference});setReport(linked);}
   }catch(e){if(live&&selected.current?.session_id===id)setError(e.message);}})();
   return()=>{
    live=false;
    if(!reference)return;
    if(LIVE_RUN.has(reportRef.current?.run?.state))holdRetainedUntilIdle(reference,id);
    else reference.release();
   };
  },[meeting?.session_id]);
  async function start(kind,payload){const id=selected.current?.session_id;if(!id)return;setError('');if(payload?.request_id)post('analysis-accepted',{request_id:payload.request_id,kind});try{const response=await api('/agent/start',{session_id:id,kind,question:payload?.question||'',template:payload?.template});if(selected.current?.session_id===id)setReport(response);}catch(e){if(selected.current?.session_id===id){setError(e.message);post('analysis-error',{request_id:payload?.request_id,kind,error:e.message});}}}
  async function saveEmbedded(data){const id=selected.current?.session_id,summary=reportRef.current?.analyses?.summary||(reportRef.current?.run?.kind==='summary'?reportRef.current.run:null);if(!id||data.session_id!==id)return;if(data.run_id!==summary?.id){post('analysis-saved',{request_id:data.request_id,run_id:data.run_id,ok:false,error:'已生成新的纪要；当前草稿保留，请对照最新版本后保存。'});return;}try{const saved=await api('/report/save',{session_id:id,markdown:data.markdown,review_epoch:summary.review_epoch,evidence:summary.evidence,expected_note_id:data.expected_note_id});if(selected.current?.session_id===id){post('analysis-saved',{request_id:data.request_id,run_id:summary.id,ok:true,note_id:saved.note_id});post('refresh');}}catch(e){if(selected.current?.session_id===id)post('analysis-saved',{request_id:data.request_id,run_id:summary.id,ok:false,error:e.message});}}
  // A summary typed into the embedded DSH conversation is saved by the host;
  // when it could not decide that itself, the draft stays here for one click.
  useEffect(()=>{const listener=e=>{const b=backendRef.current;if(!b||e.source!==frame.current?.contentWindow||e.origin!==b.origin||e.data?.nonce!==b.nonce||e.data?.channel!=='dsh-meetings')return;const d=e.data;
   if(d.type==='reconnect-ready' && pendingReconnect.current && d.ticket===pendingReconnect.current.nonce){
    attach(pendingReconnect.current);return;
   }
   if(d.type==='selection-clear'){selected.current=null;setMeeting(null);setReport(null);setChatBinding(null);try{localStorage.removeItem('dsh-meetings.selected');}catch{}}
   if(d.type==='selection'&&/^[A-Za-z0-9_-]{1,100}$/.test(d.session_id)){const next={session_id:d.session_id,title:String(d.title||d.session_id),review_epoch:d.review_epoch,note_head:d.note_head??null,note_text:typeof d.note_text==='string'?d.note_text:null};if(selected.current?.session_id!==next.session_id){setReport(null);setChatBinding(null);}selected.current=next;setMeeting(next);try{localStorage.setItem('dsh-meetings.selected',next.session_id);}catch{}}
   if(d.type==='summary')return start('summary',{question:d.question||''});
   if(d.type==='analysis-request'&&['summary','profile','research'].includes(d.kind)&&typeof d.question==='string'&&d.question.length<=12000&&d.session_id===selected.current?.session_id)return start(d.kind,{question:d.question,request_id:d.request_id,template:d.template});
   if(d.type==='analysis-save')return saveEmbedded(d);
  };window.addEventListener('message',listener);return()=>window.removeEventListener('message',listener);},[]);
  useEffect(()=>{if(!meeting?.session_id)return;let live=true,polling=false;const id=meeting.session_id;async function poll(){if(polling)return;polling=true;try{const status=await api('/agent/status?session_id='+encodeURIComponent(id));if(live&&selected.current?.session_id===id){setReport(status);if(status.run?.state==='completed'&&status.run.saved&&notified.current!==status.run.id){notified.current=status.run.id;post('refresh');}}}catch(e){if(live&&selected.current?.session_id===id&&!(e instanceof TypeError))setError(e.message);}finally{polling=false;}}poll();const timer=setInterval(poll,1800);return()=>{live=false;clearInterval(timer);};},[meeting?.session_id]);
  const bound=chatBinding?.meeting_id===meeting?.session_id?chatBinding:null;
  const nativeId=bound?.reference.sessionId;
  useEffect(()=>bindMeetingFiles(ctx,nativeId,setError),[ctx,nativeId]);
  useEffect(()=>{
   if(!docked)return;
   const back=()=>{if(ctx.layout.panelInfo.getSnapshot().activePanelId===null&&ctx.uiWorkspace.selection.getSnapshot().sessionId===reviewId)ctx.layout.selectPanel('meetings');};
   if(!nativeId||nativeId!==reviewId){back();return;}
   const layout=body.current?.closest('[data-rightbar-collapsed], [data-dragging]')||document.querySelector('[data-rightbar-col]')?.parentElement;
   if(!layout)return;
   let expanded=!layout.hasAttribute('data-rightbar-collapsed');
   const observer=new MutationObserver(()=>{
    if(!layout.hasAttribute('data-rightbar-collapsed'))expanded=true;
    else if(expanded&&!ctx.sidebarRight.isExpanded())back();
   });
   observer.observe(layout,{attributes:true,attributeFilter:['data-rightbar-collapsed']});
   return ()=>observer.disconnect();
  },[docked,nativeId]);
  return h('section',{className:'dsh-meetings','aria-label':'Meetings 工作区',style:{'--meeting-chat-width':width+'px'}},
   h('header',null,h('strong',{title:meeting?.title||''},meeting?.title||''),docked&&h('button',{type:'button',style:navStyle,onClick:()=>ctx.layout.selectPanel('meetings')},'返回会议对话')),
   error&&h('div',{className:'meeting-connection-error',role:'status'},error,' ',h('button',{onClick:()=>setError('')},'关闭')),
   connectionError&&h('div',{className:'meeting-connection-error',role:'alert'},connectionError,' ',h('button',{onClick:boot},'重新连接')),
   h('div',{className:'dsh-meetings-body',ref:body},h('button',{className:'meeting-rail-toggle',hidden:docked,'aria-expanded':chatOpen,'aria-controls':'dsh-meetings-native-chat','aria-label':chatOpen?'收起 DSH 对话栏':'展开 DSH 对话栏',title:chatOpen?'收起 DSH 对话栏':'展开 DSH 对话栏',style:{right:chatOpen?'calc(var(--meeting-chat-width) - 22px)':'4px',transform:'translate(0,-50%)'},onClick:toggleChat},h('svg',{viewBox:'0 0 24 24','aria-hidden':'true'},h('path',{d:'M9.5 6l6 6-6 6'}))),backend?h('iframe',{ref:frame,src:backend.frame_url,title:'科研会议工作区',onLoad:()=>pushTheme.current(),sandbox:'allow-scripts allow-same-origin allow-forms allow-downloads',referrerPolicy:'no-referrer'}):h('div',{className:'meeting-empty'},'正在连接会议服务…'),
    h('div',{className:'meeting-chat-resizer',hidden:!chatOpen,role:'separator',tabIndex:0,'aria-label':'调节 DSH 对话宽度','aria-orientation':'vertical','aria-valuenow':width,'aria-valuemin':360,'aria-valuemax':1100,onPointerDown:move,onKeyDown:e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();resize(width+(e.key==='ArrowLeft'?20:-20));}}}),
    h('aside',{className:'dsh-meetings-native-chat',id:'dsh-meetings-native-chat',onClickCapture:e=>fileLink(e,nativeId,ctx,setError),hidden:!chatOpen,'aria-label':'DSH 原生对话'},
     report?.session_id===meeting?.session_id&&report?.chat?.error&&h('div',{className:'meeting-chat-notice',role:'alert'},(report.chat.state==='failed'?'':'纪要未保存 · ')+report.chat.error),
     docked?null:bound?h(SessionProvider,{session:bound.reference},renderSlot('meetings.conversation',{})):h('div',{className:'meeting-chat-empty',role:'status'},meeting?'正在打开本场会议的 DSH 对话…':'选择会议后，在此使用完整 DSH 对话。'))));
 }
 function NativeConversation({ctx,sessionId,renderFactorySlot,useStore,actions}){
  const view=useStore(s=>s.view),[revision,update]=useState(0);
  useEffect(()=>{const refresh=()=>update(n=>n+1),off=ctx.slots.subscribe('conversation.view',refresh),locale=ctx.locale.subscribe(refresh),settings=ctx.configForms.developerTools.enabled.subscribe(refresh);return()=>{off();locale();settings();};},[]);
  const tabs=ctx.slots.entries('conversation.view').filter(e=>e.options.id&&(e.options.id!=='trajectory'||ctx.configForms.developerTools.enabled.getSnapshot())).map(e=>({id:e.options.id,label:resolveSlotLabel(e.options.label)||e.options.id}));
  const current=tabs.some(t=>t.id===view)?view:'chat';
  useEffect(()=>{ctx.uiConversation.binding(sessionId).activate(current);},[sessionId,current,revision]);
  return h(React.Fragment,null,h('nav',{className:'meeting-native-tabs',role:'tablist','aria-label':'DSH 对话视图'},tabs.map(tab=>h('button',{key:tab.id,role:'tab','aria-selected':tab.id===current,onClick:()=>{ctx.uiConversation.binding(sessionId).activate(tab.id);actions.setView(tab.id);}},tab.label))),renderFactorySlot('conversation.content',{variant:'embedded',phase:'active',hero:false}));
 }
 function apply(ctx){
  ctx.slots.inject('conversation.session.header.utilities',()=>ctx.slots.register({
   name:'conversation.session.header.utilities',id:'meetings.return',order:1,
   inject:id=>({isMeeting:id?.startsWith('meetings-'),back:()=>ctx.layout.selectPanel('meetings')})
  },({isMeeting,back})=>isMeeting?h('button',{type:'button',onClick:back,style:navStyle},'返回会议'):null));
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'dsh-meetings',order:46,label:'Meetings',icon:MeetingsIcon,inject:()=>({})},MeetingSettings));ctx.effect(()=>{const style=document.createElement('style');style.textContent=css+preferenceStyles+`
  div:has(> .dsh-meetings) > :not(.dsh-meetings){display:none!important}
  .dsh-meetings .meeting-rail-toggle[hidden]{display:none}
  .dsh-meetings-body{container-type:inline-size}
  .dsh-meetings-body>.dsh-meetings-native-chat{flex-basis:min(var(--meeting-chat-width),max(300px,100cqw - 306px))}
  .dsh-meetings-body>.meeting-rail-toggle[aria-expanded=true]{right:calc(min(var(--meeting-chat-width),max(300px,100cqw - 306px)) - 22px)!important}
  @container (max-width:606px){
   .dsh-meetings-body>.dsh-meetings-native-chat:not([hidden]){position:absolute;inset:0 0 0 auto;width:min(var(--meeting-chat-width),100%);z-index:7}
   .dsh-meetings-body>.meeting-rail-toggle[aria-expanded=true]{right:calc(min(var(--meeting-chat-width),100%) - 28px)!important;z-index:9}
  }`;document.head.append(style);return()=>style.remove();},'dsh-meetings: workspace styles');const seat={children:{'meetings.conversation':{kind:'single',scope:'session'}},inject:()=>({ctx})};
  if(portal&&ctx.uiWorkspace?.selection&&ctx.slots.spec?.('shell.overlay')){
   ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'meetings'},()=>h('span',{'data-meetings-anchor':'',hidden:true})));
   ctx.slots.inject('shell.overlay',()=>ctx.slots.register({name:'shell.overlay',id:'meetings.seat',order:25,...seat},MeetingSeat));
  }else ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'meetings',...seat},Workspace));
  ctx.slots.inject('meetings.conversation',()=>{
  let mounted,held;const sync=()=>{const store=ctx.slots.entries('conversation.session')[0]?.store;if(store===held)return;mounted?.();held=store;mounted=store?ctx.slots.register({name:'meetings.conversation',store,inject:()=>({ctx})},NativeConversation):undefined;};
  const off=ctx.slots.subscribe('conversation.session',sync);sync();return()=>{off();mounted?.();};
 });ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'meetings',order:5,label:'Meetings'},()=>h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.5},h('rect',{x:4,y:3,width:16,height:18,rx:3}),h('path',{d:'M8 8h8M8 12h8M8 16h5'}))));}
 return {inject,apply};
}});
