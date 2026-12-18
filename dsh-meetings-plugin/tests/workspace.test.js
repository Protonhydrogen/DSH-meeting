import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../src/scientific_conference/workspace.js',import.meta.url),'utf8');
function harness(){
 const elements=new Map(),storage=new Map(),sent=[],timers=new Map();let timerId=0;
 function node(){const parent={hidden:false,append(){},insertBefore(){}};const value={dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},toggle(){},contains:v=>v==='is-embedded'},value:'',textContent:'',hidden:false,disabled:false,parentElement:parent,children:[],append(...items){for(const item of items){item.parentElement=this;this.children.push(item);}},insertBefore(item,before){if(item.parentElement?.children)item.parentElement.children=item.parentElement.children.filter(child=>child!==item);item.parentElement=this;const index=this.children.indexOf(before);if(index<0)this.children.push(item);else this.children.splice(index,0,item);},after(item){this.parentElement.append(item);},replaceChildren(...items){this.children=[];this.append(...items);this.innerHTML='';},setAttribute(k,v){this[k]=v;},getAttribute(k){return this[k]??null;},querySelector(){return null;},remove(){if(this.parentElement?.children)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);},getBoundingClientRect:()=>({width:900}),focus(){},click(){return this.onclick?.();}};Object.defineProperty(value,'id',{set(id){this._id=id;elements.set(id,this);},get(){return this._id;}});return value;}
 const $=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
 $('regenerate-final').firstChild=node();
 const win=new EventTarget();win.ScientificMarkdown={css:'',render:text=>String(text)};
 const document={createElement:node,head:node(),body:node(),documentElement:node(),querySelector:selector=>$(selector)};
 win.addEventListener('conference:analysis-request',e=>sent.push(e.detail));
 vm.runInNewContext(readFileSync(new URL('../../src/scientific_conference/meeting-template.js',import.meta.url),'utf8'),{window:win});
 const scope={window:win,document,$,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},notebooks:new Map(),notebookId:'',setMeetingTab(){},CustomEvent,URL,Blob,setTimeout(fn){timers.set(++timerId,fn);return timerId;},clearTimeout(id){timers.delete(id);}};
 const workbench=readFileSync(new URL('../../src/scientific_conference/workbench.js',import.meta.url),'utf8');vm.runInNewContext(workbench.slice(workbench.indexOf('// BEGIN meeting presentation helpers'),workbench.indexOf('// END meeting presentation helpers')),scope);
 vm.runInNewContext(source,scope);
 const emit=(type,detail)=>win.dispatchEvent(new CustomEvent(type,{detail}));
 function select(id){emit('conference:selection',{session_id:id});emit('conference:snapshot',{session_id:id,presenter:'Test',review_epoch:1,notes:[]});emit('conference:native-analysis',{type:'analysis-result',session_id:id,report:{session_id:id,run:{id:'run-'+id,kind:'summary',state:'completed',text:'# '+id,review_epoch:1,evidence:{}},analyses:{}}});}
 return {$,select,emit,sent,scope,storage,expire(){const callbacks=[...timers.values()];timers.clear();for(const callback of callbacks)callback();}};
}
test('slow save in A cannot disable saving the next meeting B',()=>{
 const f=harness();f.select('A');f.$('native-edit').click();f.$('native-save').click();assert.equal(f.$('native-save').disabled,true);
 f.select('B');f.$('native-edit').click();assert.equal(f.$('native-save').disabled,false);f.$('native-save').click();assert.equal(f.sent.at(-1).session_id,'B');
});
test('typing after save submission preserves later draft on acknowledgement',()=>{
 const f=harness();f.select('A');f.$('native-edit').click();f.$('native-report-editor').value='# submitted';f.$('native-save').click();const request=f.sent.at(-1);
 f.$('native-report-editor').value='# later unsaved';f.emit('conference:native-analysis',{type:'analysis-saved',session_id:'A',request_id:request.request_id,run_id:'run-A',ok:true});assert.equal(f.$('native-report-editor').hidden,false);assert.equal(f.$('native-report-editor').value,'# later unsaved');assert.equal(f.$('native-save').disabled,false);
});
test('saved report remains visible when an older poll packet arrives',()=>{
 const f=harness();f.select('A');f.$('native-edit').click();f.$('native-report-editor').value='# accepted edit';f.$('native-save').click();const request=f.sent.at(-1);
 f.emit('conference:native-analysis',{type:'analysis-saved',session_id:'A',request_id:request.request_id,run_id:'run-A',ok:true});
 f.emit('conference:native-analysis',{type:'analysis-result',session_id:'A',report:{session_id:'A',run:{id:'run-A',kind:'summary',state:'completed',text:'# stale',review_epoch:1},analyses:{}}});assert.equal(f.$('native-report').innerHTML,'# accepted edit');
});
test('old meeting result and save acknowledgements cannot expose A in B',()=>{
 const f=harness();f.select('A');f.$('native-edit').click();f.$('native-save').click();const request=f.sent.at(-1);f.select('B');
 f.emit('conference:native-analysis',{type:'analysis-result',session_id:'A',report:{run:{kind:'summary',text:'SECRET_A'}}});f.emit('conference:native-analysis',{type:'analysis-saved',session_id:'A',request_id:request.request_id,ok:true});assert(!f.$('native-report').innerHTML.includes('SECRET_A'));assert.equal(f.$('native-save').disabled,false);
});

test('a newer manual note body is always paired with its own edit head after an accepted save',()=>{
 const f=harness();f.select('A');f.$('native-edit').click();f.$('native-report-editor').value='A old accepted';f.$('native-save').click();const request=f.sent.at(-1);
 f.emit('conference:native-analysis',{type:'analysis-saved',session_id:'A',request_id:request.request_id,run_id:'run-A',note_id:'note_A',ok:true});
 f.emit('conference:snapshot',{session_id:'A',presenter:'Test',review_epoch:1,notes:[{note_id:'note_B',mode:'session',agent:'dsh_native',content_md:'B newer confirmed',updated_utc:'2026-10-18T00:00:00Z',content_json:'{}'}]});
 f.$('native-edit').click();f.$('native-save').click();assert.equal(f.sent.at(-1).markdown,'B newer confirmed');assert.equal(f.sent.at(-1).expected_note_id,'note_B');
});


test('template button sends the automatic illustrated structure and reports acceptance',()=>{
 const f=harness();f.select('A');f.$('native-generate').click();const request=f.sent.at(-1);
 assert.equal(request.kind,'summary');assert.equal(request.template,'auto');assert.match(request.question,/核心结论/);assert.match(request.question,/实验数据/);
 assert.equal(f.$('profile-generate').disabled,true);assert.match(f.$('native-summary-status').textContent,/正在请求/);
 f.emit('conference:native-analysis',{type:'analysis-accepted',session_id:'A',kind:'summary',request_id:request.request_id});
 assert.match(f.$('native-summary-status').textContent,/准备中/);
});

test('discussion selection keeps its own editable structure and sends an explicit template',()=>{
 const f=harness();f.select('A');const selector=f.$('summary-template-kind'),editor=f.$('summary-template');
 selector.value='academic_archive';selector.onchange();const academic=editor.value;
 selector.value='discussion';selector.onchange();
 assert.match(editor.value,/## 讨论要点/);assert.match(editor.value,/## 行动项/);
 assert.equal(f.sent.length,0);
 editor.value='## 本组讨论';editor.oninput();
 selector.value='academic_archive';selector.onchange();assert.equal(editor.value,academic);
 selector.value='discussion';selector.onchange();assert.equal(editor.value,'## 本组讨论');
 f.$('native-generate').click();assert.equal(f.sent.at(-1).template,'discussion');assert.match(f.sent.at(-1).question,/本组讨论/);
});

test('discussion template uses English for an English meeting',()=>{
 const f=harness();f.select('A');const selector=f.$('summary-template-kind');
 selector.value='discussion';selector.onchange();
 f.emit('conference:snapshot',{session_id:'A',language:'en',presenter:'Test',notes:[]});
 assert.match(f.$('summary-template').value,/## Action Items/);
 assert.doesNotMatch(f.$('summary-template').value,/行动项/);
});

test('profile and literature failures appear in their own visible tab',()=>{
 for(const [kind,button,status] of [['profile','profile-generate','profile-status'],['research','literature-generate','literature-status']]){
  const f=harness();f.select('A');f.$(button).click();const request=f.sent.at(-1);assert.equal(request.kind,kind);assert.match(f.$(status).textContent,/正在请求/);
  f.emit('conference:native-analysis',{type:'analysis-error',session_id:'A',kind,request_id:request.request_id,error:'Visible native error'});
  assert.equal(f.$(status).textContent,'Visible native error');assert.equal(f.$(button).disabled,false);
 }
});


test('an old host that never acknowledges shows a visible recoverable error',()=>{
 const f=harness();f.select('A');f.$('profile-generate').click();f.expire();
 assert.match(f.$('profile-status').textContent,/DSH 插件未确认请求/);assert.equal(f.$('profile-generate').disabled,false);
 assert.equal(f.sent.length,1,'timeout must not submit another native run');
});

test('acknowledged long research has no request confirmation timeout',()=>{
 const f=harness();f.select('A');f.$('literature-generate').click();const request=f.sent.at(-1);
 f.emit('conference:native-analysis',{type:'analysis-accepted',session_id:'A',kind:'research',request_id:request.request_id});f.expire();
 assert.match(f.$('literature-status').textContent,/准备中/);assert.equal(f.$('literature-generate').disabled,true);
});

test('browser and native host share the same template structures',()=>{
 const f=harness(),native=JSON.parse(readFileSync(new URL('../lib/academic-template.json',import.meta.url),'utf8'));
 assert.equal(f.scope.window.ScientificMeetingTemplate.instructions,native.instructions);assert.ok(readFileSync(new URL('../lib/agent.js',import.meta.url),'utf8').includes(JSON.stringify(f.$('summary-template').value)));
 const discussion=JSON.parse(readFileSync(new URL('../lib/discussion-template.json',import.meta.url),'utf8'));
 for(const language of ['zh','en'])assert.equal(f.scope.window.ScientificDiscussionTemplate[language],discussion[language].markdown_structure);
});


test('timeline-only notebook and splitter survive tab switches with the note draft intact',()=>{
 const f=harness();f.select('A');f.$('personal-text').value='[07:20] unsaved note draft';
 for(const button of ['summary-tab','presenter-tab','literature-tab']){
  f.$(button).click();assert.equal(f.$('personal-notebook').hidden,true);
  assert.equal(f.$('reading-resizer').hidden,true);
  f.$('transcript-tab').click();assert.equal(f.$('personal-notebook').hidden,false);
  assert.equal(f.$('reading-resizer').hidden,false);
  assert.equal(f.$('personal-text').value,'[07:20] unsaved note draft');
 }
});

function workspacePacket(id='A',revision=0,text='saved'){return {session_id:id,presenter:'Test',notes:[],segments:[],workspace:{revision,documents:Object.fromEntries(['summary','profile','references'].map(target=>[target,{markdown:text+' '+target,revision}])),people:[],changes:[],mind_map:null}};}
for(const [target,edit,editor,save,status] of [['summary','native-edit','native-report-editor','native-save','document-summary-status'],['profile','profile-edit','profile-editor','profile-save','document-profile-status'],['references','references-edit','references-editor','references-save','document-references-status']]){
 test(target+' draft survives polls, tabs and switching meetings',()=>{const f=harness();f.emit('conference:snapshot',workspacePacket());f.$(edit).click();f.$(editor).value='unsaved '+target;f.$(editor).oninput();f.emit('conference:snapshot',workspacePacket());assert.equal(f.$(editor).value,'unsaved '+target);f.$('full-transcript-tab').click();f.emit('conference:selection',{session_id:'B'});f.emit('conference:snapshot',workspacePacket('B'));assert(!f.$(editor).value.includes('unsaved'),'other meeting text is isolated');f.emit('conference:selection',{session_id:'A'});f.emit('conference:snapshot',workspacePacket());assert.equal(f.$(editor).value,'unsaved '+target);assert.equal(f.$(editor).hidden,false);});
 test(target+' concurrent update retains draft and blocks a silent overwrite',async()=>{const f=harness();let writes=0;f.scope.api=async()=>{writes++;throw Error('unexpected write');};f.emit('conference:snapshot',workspacePacket());f.$(edit).click();f.$(editor).value='human draft';f.$(editor).oninput();f.emit('conference:snapshot',workspacePacket('A',1,'new remote'));await f.$(save).click();assert.equal(writes,0);assert.equal(f.$(editor).value,'human draft');assert.match(f.$(status).textContent,/新版本/);});
 test(target+' save acknowledgement keeps text typed after submission',async()=>{const f=harness();let resolve;f.scope.api=()=>new Promise(done=>{resolve=done;});f.emit('conference:snapshot',workspacePacket());f.$(edit).click();f.$(editor).value='submitted';f.$(editor).oninput();const saving=f.$(save).click();f.$(editor).value='later draft';f.$(editor).oninput();const packet=workspacePacket('A',1);packet.workspace.documents[target].markdown='submitted';resolve({workspace:packet.workspace});await saving;assert.equal(f.$(editor).value,'later draft');assert.equal(f.$(editor).hidden,false);assert.equal(f.$(save).disabled,false);});
}

test('live summary updates stable sections without exposing evidence sources',()=>{const f=harness(),packet=workspacePacket();packet.segments=[{segment_id:'a',text:'source claim',start_ms:100,end_ms:200}];packet.workspace.live={summary:{overview:'Current overview',sections:[{id:'methods',title:'Methods',body:'First method',source_segment_ids:['a']}]}};f.emit('conference:snapshot',packet);const container=f.$('live-summary-sections'),card=container.children[0];assert.equal(f.$('live-summary-overview').textContent,'Current overview');assert.equal(card.children[0].children[0].textContent,'Methods');assert.equal(card.children[1].children.length,1);const body=card.children[1].children[0];packet.workspace.live.summary.sections[0].body='Revised method';f.emit('conference:snapshot',packet);assert.equal(container.children[0],card);assert.equal(card.children[1].children[0],body);assert.equal(body.innerHTML,'Revised method');assert.equal(card.open,true);card.open=false;f.emit('conference:snapshot',packet);assert.equal(container.children[0],card);assert.equal(card.open,false,'poll retains chapter collapse state');});
test('live summary cannot expose previous meeting content when selection changes',()=>{const f=harness(),packet=workspacePacket();packet.workspace.live={summary:{overview:'A private overview',sections:[{id:'one',title:'A private section',body:'body'}]}};f.emit('conference:snapshot',packet);f.emit('conference:selection',{session_id:'B'});assert(!f.$('live-summary-overview').textContent.includes('private'));assert.equal(f.$('live-summary-sections').children.length,0);});
for(const [kind,button,status] of [['summary','native-generate','native-summary-status'],['profile','profile-generate','profile-status'],['research','literature-generate','literature-status']])test(kind+' generation prefers the webpage assistant without emitting a native request',async()=>{const f=harness(),calls=[];f.scope.window.ScientificWebChat={requestAnalysis:async request=>{calls.push(request);return {queued:true};}};f.select('A');f.$(button).click();await new Promise(resolve=>setImmediate(resolve));if(kind==='research'){assert.equal(calls.length,0);assert.equal(f.sent.at(-1).kind,'research');return;}assert.equal(calls.length,1);assert.equal(calls[0].kind,kind);assert.equal(calls[0].session_id,'A');assert.equal(f.sent.length,0);assert.match(f.$(status).textContent,/网页助手/);});
test('webpage generation failure stays in the matching document status',async()=>{const f=harness();f.scope.window.ScientificWebChat={requestAnalysis:async()=>{throw Error('web queue rejected');}};f.select('A');f.$('profile-generate').click();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.$('profile-status').textContent,'web queue rejected');assert.equal(f.sent.length,0);assert.equal(f.$('profile-generate').disabled,false);});

test('manual layout selection stays with that meeting',()=>{
 const f=harness();f.select('A');const select=f.$('summary-template-kind');
 select.value='academic_archive';select.onchange();
 f.select('B');assert.equal(select.value,'auto');
});

test('closed merged meetings do not claim automatic minutes are scheduled',()=>{
 const {$,emit}=harness(),session_id='merged';
 emit('conference:selection',{session_id});
 const snapshot={session_id,state:'closed',segments:[{}],notes:[],auto_summary:true};
 emit('conference:snapshot',{...snapshot,auto_summary_ready:false});
 assert.match($('native-summary-status').textContent,/未进入自动生成队列/);
 emit('conference:snapshot',{...snapshot,auto_summary_ready:true});
 assert.match($('native-summary-status').textContent,/等待 DSH/);
});
