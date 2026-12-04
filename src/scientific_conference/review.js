"use strict";
let reviewSession='',reviewIds=[],reviewData=null,reviewDirty=false,reviewBusy=false,speakerRegistry=[],latestSnapshotSegments=[],speakerBulkFrom=null,speakerBulkBusy=false;
let reviewConflict=null,reviewConflictDialog=null,reviewWindowId='';
function newReviewWindowId(){return typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);}
try{const key='conference-review-window-id';reviewWindowId=sessionStorage.getItem(key)||'';if(!reviewWindowId){reviewWindowId=newReviewWindowId();sessionStorage.setItem(key,reviewWindowId);}}catch{reviewWindowId=newReviewWindowId();}
const speakerColors=['#7962b1','#43847e','#b27840','#587bc2','#ad637d','#6a8550'];
function speakerName(id){return id&&id!=='speaker_unknown'?(speakerRegistry.find(s=>s.speaker_id===id)?.display_name||'Speaker'):'Unknown';}
function speakerColor(id){if(!id||id==='speaker_unknown')return '#9298a3';let n=0;for(const c of id)n=(n*31+c.charCodeAt(0))>>>0;return speakerColors[n%speakerColors.length];}
function updateReviewState(d){speakerRegistry=d.speakers||[];latestSnapshotSegments=d.segments||[];for(const label of document.querySelectorAll('.speaker-pill[data-speaker-id]'))label.textContent=speakerName(label.dataset.speakerId);const status=d.diarization||{};$('diarize-run').disabled=!['closed','failed'].includes(d.state)||!status.ready||['running','starting'].includes(status.state);$('diarization-status').textContent=status.message||'';}
function lockReview(busy){reviewBusy=busy;for(const el of $('review-editor').querySelectorAll('button,input,select,textarea')){if(busy){el.dataset.previousDisabled=el.disabled?'1':'0';el.disabled=true;}else{if(el.dataset.previousDisabled!==undefined)el.disabled=el.dataset.previousDisabled==='1';delete el.dataset.previousDisabled;}}}
function reviewGroupId(ids=reviewIds){return ids.length>1?'group:'+ids.join(','):'';}
function currentReviewField(){return $('review-field').value==='translation'?'translation:'+$('review-language').value.trim().toLowerCase():$('review-field').value;}
function reviewDraftKey(id,field,session=reviewSession){return 'conference-review:'+reviewWindowId+':'+session+':'+id+':'+field;}
function discardReviewDrafts(field=currentReviewField()){for(const id of [...reviewIds,reviewGroupId()].filter(Boolean))try{localStorage.removeItem(reviewDraftKey(id,field));}catch{}}
function clearReviewDraftValue(session,id,field,value){try{const key=reviewDraftKey(id,field,session),draft=JSON.parse(localStorage.getItem(key)||'null');if(draft?.value===value)localStorage.removeItem(key);}catch{}}
function preserveReviewDrafts(){if(!reviewSession)return;for(const node of $('review-fields').querySelectorAll('[data-edit-segment],[data-edit-group]'))try{const id=node.dataset.editSegment||node.dataset.editGroup,payload={value:node.value,revision:Number(node.dataset.revision)};if(node.dataset.revisions)payload.revisions=JSON.parse(node.dataset.revisions);localStorage.setItem(reviewDraftKey(id,node.dataset.field),JSON.stringify(payload));}catch{}}
function reviewServerValue(segment,field){if(field==='speaker')return segment.speaker_id||'speaker_unknown';return field.startsWith('translation:')?(segment.translations?.find(t=>t.target_lang===field.split(':')[1])?.text||''):segment.text;}
function showReviewConflict(){
  if(!reviewConflict)return;
  if(!reviewConflictDialog){
    const dialog=document.createElement('dialog');dialog.setAttribute('aria-labelledby','review-conflict-title');
    const title=document.createElement('h2');title.id='review-conflict-title';title.textContent='服务器已有最新稿';
    const help=document.createElement('p');help.className='hint';help.textContent='请对照最新稿与本机草稿。默认保留原保存基线；只有明确选择后才会以最新 revision 保存。';
    const fields=document.createElement('div');fields.dataset.reviewConflictFields='1';
    const footer=document.createElement('div');footer.className='review-footer';
    for(const [choice,label] of [['latest','使用最新稿（放弃本机草稿）'],['keep','保留本机稿并确认覆盖'],['merge','使用合并稿并确认覆盖']]){const button=document.createElement('button');button.textContent=label;if(choice!=='latest')button.className='primary';button.onclick=()=>applyReviewConflict(choice);footer.append(button);}
    const cancel=document.createElement('button');cancel.textContent='暂不处理';cancel.autofocus=true;cancel.onclick=()=>dialog.close();footer.append(cancel);
    dialog.append(title,help,fields,footer);dialog.addEventListener('close',()=>{if(reviewConflict)$('review-status').textContent='冲突尚未处理：仍保留原保存基线，不会自动覆盖最新稿。';});document.body.append(dialog);reviewConflictDialog=dialog;
  }
  const fields=reviewConflictDialog.querySelector('[data-review-conflict-fields]');fields.replaceChildren();
  for(const entry of reviewConflict.entries){
    const section=document.createElement('section');section.className='review-item';
    for(const [kind,labelText,value] of [['latest','最新稿',entry.latest],['local','本机草稿',entry.local],['merge','合并稿（可编辑）',entry.local]]){const label=document.createElement('label');label.textContent=labelText;const input=document.createElement('textarea');input.value=value;input.readOnly=kind!=='merge';label.append(input);section.append(label);if(kind==='merge')entry.merge=input;}
    fields.append(section);
  }
  $('review-status').textContent='发现最新稿：请选择使用最新稿、确认以本机稿覆盖，或编辑合并稿。未选择前不会更新保存基线。';
  if(!reviewConflictDialog.open)reviewConflictDialog.showModal();
}
function applyReviewConflict(choice){
  const conflict=reviewConflict;if(!conflict||!['latest','keep','merge'].includes(choice)||conflict.session!==reviewSession||conflict.field!==currentReviewField())return;
  for(const entry of conflict.entries){const input=entry.input;if(choice==='latest')input.value=entry.latest;else if(choice==='merge')input.value=entry.merge.value;if(entry.group)input.dataset.revisions=JSON.stringify(entry.revisions);else input.dataset.revision=entry.revision;}
  reviewConflict=null;reviewConflictDialog?.close();$('review-reload').hidden=true;
  if(choice==='latest'){discardReviewDrafts(conflict.field);reviewDirty=false;$('review-status').textContent='已使用最新稿；本字段的本机草稿已放弃。';}
  else{reviewDirty=true;preserveReviewDrafts();$('review-status').textContent=choice==='merge'?'已采用合并稿并确认最新基线；请检查后保存。':'已确认保留本机稿并覆盖最新版本；请保存以完成操作。';}
}
function hideReview(){
  reviewConflict=null;if(reviewConflictDialog?.open)reviewConflictDialog.close();
  const editor=$('review-editor'),article=editor.closest('.segment');
  if(article){article.classList.remove('review-active');for(const el of article.querySelectorAll('[data-review-hidden]')){el.hidden=false;delete el.dataset.reviewHidden;}}
  editor.hidden=true;$('review-parking').append(editor);reviewDirty=false;reviewSession='';reviewIds=[];reviewData=null;lastTranscript='';
  if(typeof resumeFollowAfterEdit==='function')resumeFollowAfterEdit();
}
function clearReview(){closeSpeakerMenu();preserveSpeakerName();cancelSpeakerRename();preserveReviewDrafts();hideReview();$('speaker-dialog').close();}
async function openReview(sources,field='transcript',anchor){
  if(!sid||reviewBusy||!anchor)return;
  closeSpeakerMenu();if(speakerRename)return;
  preserveReviewDrafts();hideReview();reviewSession=sid;reviewIds=[...new Set(sources.map(x=>x.segment_id))];
  $('review-field').value=field;$('review-title').textContent=field==='translation'?'编辑译文':field==='speaker'?'修改 Speaker':'编辑转录';
  $('review-fields').textContent='正在加载…';$('review-status').textContent='';$('review-reload').hidden=true;
  const article=anchor.closest('.segment');article.classList.add('review-active');article.append($('review-editor'));$('review-editor').hidden=false;
  if(anchor.matches('p')){anchor.hidden=true;anchor.dataset.reviewHidden='1';}
  if(typeof pauseFollowForEdit==='function')pauseFollowForEdit();else $('autoscroll').checked=false;
  await reloadReview(false);
  $('review-fields').querySelector('textarea,select')?.focus();
}
async function reloadReview(keep){
  if(!reviewSession||reviewBusy)return;lockReview(true);if(keep)preserveReviewDrafts();const session=reviewSession;
  try{const d=await api('/api/review/read',{session_id:session,segment_ids:reviewIds});if(session!==reviewSession||sid!==session)return;reviewData=d;renderReviewFields();if(keep){const field=currentReviewField(),entries=[...$('review-fields').querySelectorAll('[data-edit-segment],[data-edit-group]')].map(input=>{const group=input.dataset.editGroup;if(group){return {input,group:true,local:input.value,latest:reviewData.segments.map(s=>reviewServerValue(s,field)).filter(Boolean).join(field==='translation:zh'?'':' '),revisions:Object.fromEntries(reviewData.segments.map(s=>[s.segment_id,s.heads[field]?.revision||0]))};}const segment=reviewData.segments.find(s=>s.segment_id===input.dataset.editSegment),head=segment?.heads[field]||{revision:0};return {input,group:false,local:input.value,latest:segment?reviewServerValue(segment,field):'',revision:head.revision};});reviewConflict={session,field,entries};showReviewConflict();}}
  catch(e){$('review-status').textContent=e.message;}finally{lockReview(false);}
}
function renderReviewFields(){
  if(!reviewData)return;const field=currentReviewField(),translation=field.startsWith('translation:'),grouped=(field==='transcript'||translation)&&reviewData.segments.length>1;
  $('review-lang-label').hidden=!translation;$('review-help').hidden=true;$('review-new-speaker').hidden=field!=='speaker';
  let nodes;
  if(grouped){
    const section=document.createElement('section');section.className='review-item review-item-continuous';const label=document.createElement('label'),input=document.createElement('textarea'),groupId=reviewGroupId(),revisions=Object.fromEntries(reviewData.segments.map(s=>[s.segment_id,s.heads[field]?.revision||0]));
    input.value=reviewData.segments.map(s=>reviewServerValue(s,field)).filter(Boolean).join(field==='translation:zh'?'':' ');input.maxLength=300000;input.rows=Math.max(4,Math.min(12,Math.ceil(input.value.length/75)));input.setAttribute('aria-label',(translation?'人工译文':'人工转录')+' 连续发言正文');input.dataset.editGroup=groupId;input.dataset.field=field;input.dataset.revisions=JSON.stringify(revisions);
    let draft;try{draft=JSON.parse(localStorage.getItem(reviewDraftKey(groupId,field))||'null');}catch{}
    if(draft){input.value=draft.value;input.dataset.revisions=JSON.stringify(draft.revisions||revisions);reviewDirty=true;}
    input.oninput=()=>{reviewDirty=true;preserveReviewDrafts();};label.append(input);section.append(label);nodes=[section];
  }else nodes=reviewData.segments.map(s=>{
    const section=document.createElement('section');section.className='review-item';const label=document.createElement('label');label.textContent=reviewData.segments.length>1?clock(s.start_ms)+'–'+clock(s.end_ms):'';
    const h=s.heads[field]||{revision:0,value:null};let input;
    if(field==='speaker'){input=document.createElement('select');input.add(new Option('Unknown','speaker_unknown'));for(const speaker of speakerRegistry)input.add(new Option(speaker.display_name||'Speaker',speaker.speaker_id));input.value=s.speaker_id||'speaker_unknown';}
    else {input=document.createElement('textarea');input.value=translation?(s.translations?.find(t=>t.target_lang===field.split(':')[1])?.text||''):s.text;input.maxLength=30000;input.rows=Math.max(2,Math.min(9,Math.ceil(input.value.length/65)));}
    input.setAttribute('aria-label',(translation?'人工译文':field==='speaker'?'Speaker 归属':'人工转录')+' '+clock(s.start_ms));input.dataset.editSegment=s.segment_id;input.dataset.field=field;input.dataset.revision=h.revision;
    let draft;try{draft=JSON.parse(localStorage.getItem(reviewDraftKey(s.segment_id,field))||'null');}catch{}
    if(draft){input.value=draft.value;input.dataset.revision=draft.revision;reviewDirty=true;}
    input.oninput=()=>{reviewDirty=true;preserveReviewDrafts();};label.append(input);section.append(label);
    return section;
  });$('review-fields').replaceChildren(...nodes);for(const el of $('review-fields').querySelectorAll('button,input,select,textarea')){if(reviewBusy){el.dataset.previousDisabled=el.disabled?'1':'0';el.disabled=true;}}$('review-save').disabled=reviewBusy;
}
$('review-field').onchange=()=>{preserveReviewDrafts();renderReviewFields();};
$('review-language').onchange=()=>{preserveReviewDrafts();renderReviewFields();};
$('review-reload').onclick=()=>reloadReview(true);
$('review-save').onclick=async()=>{
  if(reviewBusy||!reviewData)return;if(reviewConflict){showReviewConflict();return;}const session=reviewSession;
  const nodes=[...$('review-fields').querySelectorAll('[data-edit-segment],[data-edit-group]')],submittedGroups=nodes.filter(el=>el.dataset.editGroup).map(el=>({id:el.dataset.editGroup,field:el.dataset.field,value:el.value}));
  const edits=nodes.flatMap(el=>{
    if(el.dataset.editGroup){const sources=el.dataset.field.startsWith('translation:')?reviewData.segments.map(segment=>({...segment,text:reviewServerValue(segment,el.dataset.field)})):reviewData.segments,parts=window.ScientificWorkbench.distributeContinuousText(el.value,sources),revisions=JSON.parse(el.dataset.revisions||'{}');return reviewData.segments.map((segment,index)=>({segment_id:segment.segment_id,field:el.dataset.field,value:parts[index],revision:Number(revisions[segment.segment_id])}));}
    return [{segment_id:el.dataset.editSegment,field:el.dataset.field,value:el.value,revision:Number(el.dataset.revision)}];
  });
  lockReview(true);
  try{await api('/api/review/save',{session_id:session,edits});for(const e of edits)clearReviewDraftValue(session,e.segment_id,e.field,e.value);for(const draft of submittedGroups)clearReviewDraftValue(session,draft.id,draft.field,draft.value);if(session!==sid||session!==reviewSession)return;hideReview();lastNotes='';await refresh();}
  catch(e){preserveReviewDrafts();$('review-status').textContent=e.message;$('review-reload').hidden=false;}finally{lockReview(false);$('review-save').disabled=false;}
};
$('review-cancel').onclick=()=>{if(reviewBusy)return;discardReviewDrafts();hideReview();refresh();};
$('review-editor').addEventListener('keydown',e=>{if(e.key==='Escape'&&!reviewBusy){preserveReviewDrafts();hideReview();refresh();}});
$('review-new-speaker').onclick=async()=>{if(reviewBusy)return;const session=reviewSession;preserveReviewDrafts();lockReview(true);try{const d=await api('/api/speakers/new',{session_id:session});if(session!==reviewSession||sid!==session)return;speakerRegistry=d.speakers;renderReviewFields();$('review-status').textContent='新建 '+speakerName(d.speaker_id)+'；选择相应时间段并保存，即可拆分 Speaker 归属。';}catch(e){$('review-status').textContent=e.message;}finally{lockReview(false);}};
$('speaker-merge').onclick=()=>{if(!sid)return;for(const id of ['speaker-from','speaker-to']){$(id).replaceChildren();for(const s of speakerRegistry)$(id).add(new Option(s.display_name||'Speaker',s.speaker_id));}$('speaker-merge-status').textContent='';$('speaker-dialog').showModal();};
$('speaker-merge-cancel').onclick=()=>$('speaker-dialog').close();
$('speaker-merge-save').onclick=async()=>{if(!sid)return;try{await api('/api/speakers/merge',{session_id:sid,source:$('speaker-from').value,target:$('speaker-to').value});$('speaker-dialog').close();lastTranscript='';await refresh();}catch(e){$('speaker-merge-status').textContent=e.message;}};
$('diarize-run').onclick=async()=>{if(!sid)return;try{const d=await api('/api/speakers/run',{session_id:sid});$('diarization-status').textContent=d.message||'会后分离已启动';}catch(e){$('diarization-status').textContent=e.message;}};
window.addEventListener('beforeunload',e=>{if(reviewDirty){preserveReviewDrafts();e.preventDefault();e.returnValue='';}});

// Speaker selection is anchored to the label; double-click edits the shared label.
let speakerMenu=null,speakerRename=null,speakerChoiceTimer=null;
function closeSpeakerMenu(){clearTimeout(speakerChoiceTimer);speakerChoiceTimer=null;if(speakerMenu){speakerMenu.anchor.setAttribute('aria-expanded','false');speakerMenu.node.remove();speakerMenu=null;}}
function speakerUiActive(article){return !!article&&((speakerMenu&&article.contains(speakerMenu.node))||(speakerRename&&article.contains(speakerRename.input)));}
function reconcileSpeakerUi(keys){
  if(speakerMenu&&!keys.has(speakerMenu.article.dataset.key))closeSpeakerMenu();
  if(speakerRename&&!keys.has(speakerRename.article.dataset.key)){preserveSpeakerName();cancelSpeakerRename();}
}
function openSpeakerMenu(anchor,sources,current){
  if(reviewBusy||speakerRename)return;
  if(speakerMenu?.anchor===anchor){closeSpeakerMenu();return;}
  closeSpeakerMenu();const session=sid,article=anchor.closest('.segment'),node=document.createElement('div');
  node.className='speaker-menu';node.setAttribute('role','listbox');node.setAttribute('aria-label','选择 Speaker');
  speakerMenu={session,article,anchor,sources,current,node};anchor.setAttribute('aria-expanded','true');
  const options=[...speakerRegistry.filter(x=>x.speaker_id!=='speaker_unknown').sort((a,b)=>(a.display_name||'').localeCompare(b.display_name||'',undefined,{numeric:true})),{speaker_id:'speaker_unknown',display_name:'Unknown'}];
  for(const speaker of options){
    const button=document.createElement('button');button.type='button';button.setAttribute('role','option');button.setAttribute('aria-selected',String(speaker.speaker_id===current));button.textContent=speaker.display_name;button.title=speaker.speaker_id==='speaker_unknown'?'未确定说话人':'双击修改该 Speaker 名称';
    button.onclick=e=>{if(e.detail>1)return;clearTimeout(speakerChoiceTimer);speakerChoiceTimer=setTimeout(()=>assignSpeaker(speaker.speaker_id),500);};
    button.ondblclick=e=>{e.preventDefault();clearTimeout(speakerChoiceTimer);if(speaker.speaker_id!=='speaker_unknown')beginSpeakerRename(anchor,speaker.speaker_id);};
    node.append(button);
  }
  node.onkeydown=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const items=[...node.querySelectorAll('button:not(:disabled)')],index=items.indexOf(document.activeElement),next=(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;items[next]?.focus();}};
  const add=document.createElement('button');add.className='speaker-add';add.textContent='＋ 新 Speaker';add.onclick=async()=>{
    if(!speakerMenu)return;const saved=speakerMenu;for(const b of node.querySelectorAll('button'))b.disabled=true;
    try{const d=await api('/api/speakers/new',{session_id:session});if(sid!==session||speakerMenu!==saved)return;speakerRegistry=d.speakers;await assignSpeaker(d.speaker_id);}
    catch(e){showSpeakerError(article,e.message);for(const b of node.querySelectorAll('button'))b.disabled=false;}
  };node.append(add);
  // The pain point is mass labelling: one click opens a scoped bulk assignment
  // starting at this paragraph, instead of relabelling every Unknown pill.
  const bulk=document.createElement('button');bulk.className='speaker-add';bulk.textContent='↳ 批量归属范围内的段落…';
  bulk.onclick=()=>{const opened=speakerMenu;if(!opened)return;const anchorRow=opened.sources[0]||{};closeSpeakerMenu();openSpeakerBulkDialog({segment_id:anchorRow.segment_id,start_ms:anchorRow.start_ms,current:opened.current});};
  node.append(bulk);
  anchor.parentElement.append(node);
  const parent=anchor.parentElement;parent.classList.add('speaker-anchor');node.style.left=Math.max(0,Math.min(anchor.offsetLeft,parent.clientWidth-210))+'px';const viewport=article.closest('#transcript').getBoundingClientRect(),at=parent.getBoundingClientRect(),below=viewport.bottom-at.bottom,above=at.top-viewport.top;if(node.getBoundingClientRect().height>below&&above>below){node.style.top='auto';node.style.bottom='calc(100% + 5px)';node.style.maxHeight=Math.max(90,Math.min(270,above-8))+'px';}else node.style.maxHeight=Math.max(90,Math.min(270,below-8))+'px';
}
function showSpeakerError(article,message){let status=article.querySelector('.speaker-message');if(!status){status=document.createElement('small');status.className='speaker-message';status.setAttribute('role','status');article.append(status);}status.textContent=message;}
async function assignSpeaker(speakerId){
  const selected=speakerMenu;if(!selected||selected.saving||sid!==selected.session)return;
  if(speakerId===selected.current){closeSpeakerMenu();return;}
  selected.saving=true;for(const b of selected.node.querySelectorAll('button'))b.disabled=true;
  try{
    const read=await api('/api/review/read',{session_id:selected.session,segment_ids:[...new Set(selected.sources.map(s=>s.segment_id))]});
    if(sid!==selected.session||speakerMenu!==selected)return;
    await api('/api/review/save',{session_id:selected.session,edits:read.segments.map(s=>({segment_id:s.segment_id,field:'speaker',value:speakerId,revision:s.heads.speaker?.revision||0}))});
    if(sid!==selected.session)return;closeSpeakerMenu();lastTranscript='';await refresh();
  }catch(e){showSpeakerError(selected.article,e.message);selected.saving=false;for(const b of selected.node.querySelectorAll('button'))b.disabled=false;}
}
function preserveSpeakerName(){if(speakerRename)try{localStorage.setItem('conference-speaker-name:'+speakerRename.session+':'+speakerRename.speakerId,speakerRename.input.value);}catch{}}
function cancelSpeakerRename(){if(!speakerRename)return;const item=speakerRename;speakerRename=null;item.input.remove();item.anchor.hidden=false;}
function beginSpeakerRename(anchor,speakerId){
  if(reviewBusy||speakerMenu?.saving||speakerRename?.saving)return;closeSpeakerMenu();
  if(speakerId==='speaker_unknown'){showSpeakerError(anchor.closest('.segment'),'Unknown 不能改名，请先选择 Speaker。');return;}
  if(speakerRename){preserveSpeakerName();cancelSpeakerRename();}
  const speaker=speakerRegistry.find(s=>s.speaker_id===speakerId);if(!speaker)return;
  const input=document.createElement('input');input.className='speaker-name-input';input.maxLength=120;input.setAttribute('aria-label','修改 Speaker 名称');input.value=speaker.display_name||'';
  try{input.value=localStorage.getItem('conference-speaker-name:'+sid+':'+speakerId)??input.value;}catch{}
  const state={session:sid,speakerId,expected:speaker.updated_utc,article:anchor.closest('.segment'),anchor,input,saving:false};speakerRename=state;
  input.oninput=preserveSpeakerName;anchor.hidden=true;anchor.after(input);input.focus();input.select();
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();saveSpeakerRename(state);}if(e.key==='Escape'&&!state.saving){e.preventDefault();localStorage.removeItem('conference-speaker-name:'+state.session+':'+speakerId);cancelSpeakerRename();lastTranscript='';refresh();}};
  input.onblur=()=>{if(speakerRename===state&&!state.saving)saveSpeakerRename(state);};
}
async function saveSpeakerRename(state){
  if(state.saving||speakerRename!==state)return;const name=state.input.value.trim();
  if(!name){showSpeakerError(state.article,'名称不能为空；按 Esc 取消。');return;}
  state.submittedValue=state.input.value;state.saving=true;state.input.disabled=true;preserveSpeakerName();
  try{const d=await api('/api/speakers/rename',{session_id:state.session,speaker_id:state.speakerId,display_name:name,expected_updated_utc:state.expected});const key='conference-speaker-name:'+state.session+':'+state.speakerId;if(localStorage.getItem(key)===state.submittedValue)localStorage.removeItem(key);if(sid!==state.session||speakerRename!==state)return;speakerRegistry=d.speakers;cancelSpeakerRename();lastTranscript='';lastNotes='';await refresh();}
  catch(e){showSpeakerError(state.article,e.message);state.saving=false;state.input.disabled=false;}
}
document.addEventListener('click',e=>{if(speakerMenu&&!speakerMenu.node.contains(e.target)&&!speakerMenu.anchor.contains(e.target))closeSpeakerMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&speakerMenu)closeSpeakerMenu();});

// Bulk speaker assignment. One academic report is usually dominated by a single
// speaker, so scoped mass assignment replaces relabelling every Unknown pill; the
// backend still records one manual revision per segment, so any part can be undone.
function bulkScopeRows(scope,target){
  const unknown=row=>(row.speaker_id||'speaker_unknown')==='speaker_unknown',from=speakerBulkFrom?Number(speakerBulkFrom.start_ms):null;
  return latestSnapshotSegments.filter(row=>{
    if(scope==='all')return true;
    if(scope==='all_from')return from===null||Number(row.start_ms)>=from;
    if(scope==='unknown_from')return unknown(row)&&(from===null||Number(row.start_ms)>=from);
    return unknown(row);
  }).filter(row=>target===null||(row.speaker_id||'speaker_unknown')!==target);
}
function updateSpeakerBulkPreview(){
  const scope=$('speaker-bulk-scope').value,target=$('speaker-bulk-target').value,needsFrom=scope==='unknown_from'||scope==='all_from';
  const preview=$('speaker-bulk-preview');
  if(needsFrom&&!speakerBulkFrom){preview.textContent='先在转录中点击一段（或从该段的 Speaker 菜单进入），再回来选择“从所选段落起”。';return;}
  const count=bulkScopeRows(scope,target==='__new__'?null:target).length;
  preview.textContent='将归属 '+count+' 段（本场共 '+latestSnapshotSegments.length+' 段）'+(needsFrom?'，起自 '+clock(Number(speakerBulkFrom.start_ms)):'')+'；已是该 Speaker 的段落会跳过。';
}
function openSpeakerBulkDialog(from){
  if(!sid)return;
  if(from&&from.segment_id)speakerBulkFrom={segment_id:from.segment_id,start_ms:Number(from.start_ms)||0};
  const target=$('speaker-bulk-target'),previous=target.value;
  target.replaceChildren();
  const named=speakerRegistry.filter(speaker=>speaker.speaker_id!=='speaker_unknown');
  for(const speaker of named)target.add(new Option(speaker.display_name||'Speaker',speaker.speaker_id));
  target.add(new Option('＋ 新 Speaker（自动命名）','__new__'));
  if(previous&&[...target.options].some(option=>option.value===previous))target.value=previous;
  else if(from?.current&&named.some(speaker=>speaker.speaker_id===from.current))target.value=from.current;
  $('speaker-bulk-scope').value=from?.segment_id?'unknown_from':'unknown_all';
  $('speaker-bulk-status').textContent='';
  updateSpeakerBulkPreview();
  if(!$('speaker-bulk-dialog').open)$('speaker-bulk-dialog').showModal();
}
$('speaker-bulk').onclick=()=>openSpeakerBulkDialog(null);
$('speaker-bulk-cancel').onclick=()=>$('speaker-bulk-dialog').close();
$('speaker-bulk-target').onchange=updateSpeakerBulkPreview;
$('speaker-bulk-scope').onchange=updateSpeakerBulkPreview;
$('speaker-bulk-apply').onclick=async()=>{
  if(!sid||speakerBulkBusy)return;
  const session=sid,scope=$('speaker-bulk-scope').value;let target=$('speaker-bulk-target').value,created=false;
  if((scope==='unknown_from'||scope==='all_from')&&!speakerBulkFrom){$('speaker-bulk-status').textContent='请先在转录中点击作为起点的段落。';return;}
  speakerBulkBusy=true;const button=$('speaker-bulk-apply');button.disabled=true;$('speaker-bulk-status').textContent='正在归属…';
  try{
    if(target==='__new__'){const made=await api('/api/speakers/new',{session_id:session});if(sid!==session)return;target=made.speaker_id;created=true;speakerRegistry=made.speakers||speakerRegistry;}
    const result=await api('/api/speakers/bulk',{session_id:session,speaker_id:target,scope,from_segment_id:speakerBulkFrom?.segment_id});
    if(sid!==session)return;
    speakerRegistry=result.speakers||speakerRegistry;
    $('speaker-bulk-status').textContent='已把 '+result.affected_count+' 段归属到 '+speakerName(target)+'。';
    lastTranscript='';lastNotes='';await refresh();
  }catch(e){$('speaker-bulk-status').textContent=/not found/i.test(e.message||'')?'当前面板是旧进程，没有批量归属接口；请重新打开 Meetings 面板（或重启 DSH）后重试。':e.message;if(created)lastTranscript='';}
  finally{speakerBulkBusy=false;button.disabled=false;}
};
