"use strict";
// BEGIN meeting presentation helpers
// Pure reading-layer state; source segment IDs and recording coordinates stay intact.
function captionState(previous,data){
  const same=previous?.session===data.session_id;
  const state=same?{...previous}:{session:data.session_id,final:'',finalId:'',finalEnd:-1,draft:'',utterance:'',revision:-1,retired:[]};
  const rows=data.segments||[],last=rows.reduce((a,b)=>!a||Number(b.end_ms)>=Number(a.end_ms)?b:a,null);
  const changed=last&&Number(last.end_ms)>=state.finalEnd&&last.segment_id!==state.finalId;
  if(changed){state.final=last.text||last.raw_text||'';state.finalId=last.segment_id;state.finalEnd=Number(last.end_ms);if(!last.utterance_id||!state.utterance||last.utterance_id===state.utterance||state.draft===state.final)state.draft='';if(last.utterance_id)state.retired=[...(state.retired||[]),last.utterance_id].slice(-32);}
  if(last?.segment_id===state.finalId&&Number(last.end_ms)>=state.finalEnd)state.final=last.text||last.raw_text||'';
  const partial=data.live?.asr_partial,object=partial&&typeof partial==='object'?partial:null;
  const text=String(object?object.text||'':partial||'');
  const utterance=String(object?.utterance_id??data.live?.asr_utterance_id??'');
  const revision=Number(object?.revision??data.live?.asr_partial_revision??0);
  if(text&&(!utterance||!(state.retired||[]).includes(utterance))&&(!utterance||utterance!==state.utterance||revision>=state.revision)){
    // A matching final is already visible; never repeat a delayed partial packet.
    if(!(last?.utterance_id&&last.utterance_id===utterance)&&!((!utterance||utterance===last?.utterance_id)&&text===state.final))state.draft=text;
    if(utterance&&state.utterance&&utterance!==state.utterance)state.retired=[...(state.retired||[]),state.utterance].slice(-32);state.utterance=utterance;state.revision=revision;
  }
  return state;
}
function presentationRows(data,raw){
  const rows=data.segments||[],lookup=new Map(rows.map(row=>[row.segment_id,row]));
  const expanded=rows.some(row=>row.assignment_ranges?.length>1);
  const input=raw||expanded?rows:(data.reading_blocks||rows);
  return input.flatMap(row=>{
    const sources=row.sources||[row],base=lookup.get(sources[0]?.segment_id)||row;
    // A reading sentence may cross manually assigned speakers; use source windows
    // in that case rather than attributing the entire sentence to its first source.
    const identities=new Set(sources.map(source=>{const s=lookup.get(source.segment_id)||row;return (s.effective_speaker_id||s.speaker_id)+'/'+(s.effective_role||s.role||'unknown');}));
    const parts=identities.size>1?sources.map(source=>{const original=lookup.get(source.segment_id);return original?{...original,text:original.text?.slice(source.char_start??0,source.char_end??original.text.length),sources:[source],block_id:(row.block_id||row.segment_id)+':source:'+source.segment_id+':'+(source.char_start||0)}:null;}).filter(Boolean):[row];
    return parts.flatMap(part=>{
      const original=lookup.get((part.sources||[part])[0]?.segment_id)||base;
      const ranges=original.assignment_ranges?.length>1?original.assignment_ranges:[null];
      return ranges.map((range,index)=>({...part,...(range?{start_ms:range.start_ms,end_ms:range.end_ms}:{}),
        block_id:range?original.segment_id+':range:'+index:part.block_id,
        speaker_id:range?.speaker_id||original.effective_speaker_id||part.speaker_id||original.speaker_id||'speaker_unknown',
        speaker_name:range?.speaker_name||original.effective_speaker_name,
        role:range?.role||original.effective_role||part.role||'unknown',
        partial_range:!!range,sources:part.sources||[{...original}]}));
    });
  });
}
function groupTurns(rows){
  const groups=[];
  for(const row of rows){const person=row.speaker_id||'speaker_unknown',role=row.role||row.effective_role||'unknown',previous=groups.at(-1);
    if(previous&&previous.speaker_id===person&&previous.role===role&&!row.manual_boundary&&!row.turn_boundary&&previous.talk_id===row.talk_id){previous.rows.push(row);previous.end_ms=row.end_ms;}
    else groups.push({key:row.block_id||row.segment_id,speaker_id:person,role,talk_id:row.talk_id,start_ms:row.start_ms,end_ms:row.end_ms,rows:[row]});
  }return groups;
}
function distributeContinuousText(value,segments){
  const rows=Array.isArray(segments)?segments:[],chars=Array.from(String(value??'').trim().replace(/\s+/g,' '));
  if(rows.length<2)return [chars.join('')];
  const weights=rows.map(row=>Math.max(1,Array.from(String(row.text||'').trim()).length));
  const output=[];let offset=0,remainingWeight=weights.reduce((sum,weight)=>sum+weight,0);
  for(let index=0;index<rows.length-1;index++){
    const remaining=chars.length-offset,weight=weights[index],target=Math.round(remaining*weight/remainingWeight);
    let cut=Math.max(0,Math.min(remaining,target));
    for(let distance=0;distance<=40&&cut>0&&cut<remaining;distance++){
      const right=offset+cut+distance,left=offset+cut-distance;
      if(right<chars.length&&/\s/.test(chars[right])){cut+=distance;break;}
      if(left>offset&&/\s/.test(chars[left])){cut-=distance;break;}
    }
    output.push(chars.slice(offset,offset+cut).join('').trim());offset+=cut;
    while(offset<chars.length&&/\s/.test(chars[offset]))offset++;
    remainingWeight-=weight;
  }
  output.push(chars.slice(offset).join('').trim());
  return output;
}
function translationFor(source,data){
  const target=transcriptLanguages(data).target,manual=source.confirmed_translations?.[target],entry=data.translations?.[source.segment_id];
  const result={source_id:source.segment_id,target,text:'',state:'pending',manual:false,error:''};
  if(typeof manual==='string'&&manual.trim())return {...result,text:manual,state:'ready',manual:true};
  const actual=String(entry?.target_lang||entry?.target_language||data.translation_target||data.translation?.target_language||'').toLowerCase().split('-')[0];
  if(entry&&actual===target){result.text=String(entry.text||'');result.error=entry.error||'';result.state=entry.stale_source?'stale':entry.error||['error','failed'].includes(entry.state)?'error':result.text?'ready':'pending';}
  if(!result.text&&result.state==='pending'&&data.translation?.error){result.error=data.translation.error;result.state='error';}
  return result;
}
function languageOfText(value,fallback='en'){
  const text=String(value||''),cjk=(text.match(/[㐀-鿿]/g)||[]).length,latin=(text.match(/[A-Za-z]/g)||[]).length;
  if(cjk&&cjk*4>=latin)return 'zh';if(latin)return 'en';if(cjk)return 'zh';return fallback;
}
function transcriptLanguages(data){
  const configured=String(data.language||'en').toLowerCase().startsWith('zh')?'zh':'en';
  const source=languageOfText((data.segments||[]).map(segment=>segment.text||'').join(' '),configured);
  return {source,target:source==='zh'?'en':'zh'};
}
function composeLiveSections(summary,graph){
  const normal=value=>String(value||'').replace(/\s+/g,' ').trim(),overview=String(summary?.overview||''),sections=Array.isArray(summary?.sections)?summary.sections:[],nodes=Array.isArray(graph?.nodes)?graph.nodes:[],items=[],byNode=new Map(),nodeMap=new Map(nodes.map(node=>[node.id,node])),seenBodies=new Set(overview?[normal(overview)]:[]);
  for(const [index,section] of sections.entries()){const body=String(section.body||''),key='section:'+String(section.id||index);items.push({key,section_id:String(section.id||index),title:String(section.title||''),body:seenBodies.has(normal(body))?'':body,source_segment_ids:[...new Set(section.source_segment_ids||[])],node_ids:[],parent_key:null});if(body)seenBodies.add(normal(body));}
  for(const node of nodes){let best=null,score=0;for(const item of items.filter(item=>item.section_id!==undefined)){let value=0;if(node.id===item.section_id)value=10;else if(normal(node.label||node.title)===normal(item.title))value=8;else if(node.detail&&normal(node.detail)===normal(item.body))value=7;else if(node.parent_id!=null){const source=new Set(node.source_segment_ids||[]),shared=item.source_segment_ids.filter(id=>source.has(id)).length;if(shared)value=shared/new Set([...source,...item.source_segment_ids]).size;}if(value>score){score=value;best=item;}}
    if(!best&&node.detail)best=items.find(item=>normal(item.body)===normal(node.detail));
    if(best){best.node_ids.push(node.id);best.source_segment_ids=[...new Set([...best.source_segment_ids,...(node.source_segment_ids||[])])];byNode.set(node.id,best.key);continue;}
    // The graph root names the meeting already shown above the outline.
    if(sections.length&&node.parent_id==null)continue;
    const body=String(node.detail||''),item={key:'node:'+node.id,title:String(node.label||node.title||node.id),body:seenBodies.has(normal(body))?'':body,source_segment_ids:[...new Set(node.source_segment_ids||[])],node_ids:[node.id],parent_key:null};if(body)seenBodies.add(normal(body));items.push(item);byNode.set(node.id,item.key);
  }
  for(const item of items){for(const nodeId of item.node_ids){let parent=nodeMap.get(nodeId)?.parent_id,seen=new Set([nodeId]);while(parent&&!seen.has(parent)){seen.add(parent);const key=byNode.get(parent);if(key&&key!==item.key){item.parent_key=key;break;}parent=nodeMap.get(parent)?.parent_id;}if(item.parent_key)break;}}
  const byKey=new Map(items.map(item=>[item.key,item]));for(const item of items){let parent=item.parent_key,seen=new Set([item.key]);while(parent&&!seen.has(parent)){seen.add(parent);parent=byKey.get(parent)?.parent_key;}if(parent)item.parent_key=null;}
  return {overview,items};
}
window.ScientificWorkbench={captionState,presentationRows,groupTurns,distributeContinuousText,translationFor,languageOfText,transcriptLanguages,composeLiveSections};
// END meeting presentation helpers
// Display-only components; API/storage identifiers remain the source of truth.
let playbackUrl='',playbackOffset=0,playbackSession='',playbackSequence=0,playbackPosition=0,playbackLoading=false,playbackAutoplay=false,meetingDuration=0,currentMeeting=null;
// Meeting time follows started_utc > scheduled_for > created_utc, never a session-id guess.
function meetingStamp(value,withTime){
  if(!value)return '';
  const text=String(value),match=/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(text),zoned=/(?:Z|[+-]\d{2}:?\d{2})$/.test(text);
  if(match&&!zoned)return match[1]+'-'+match[2]+'-'+match[3]+(withTime&&match[4]?' '+match[4]+':'+match[5]:'');
  const date=new Date(text);
  if(Number.isNaN(date.getTime()))return text.slice(0,16).replace('T',' ');
  const pad=number=>String(number).padStart(2,'0'),day=date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate());
  return withTime?day+' '+pad(date.getHours())+':'+pad(date.getMinutes()):day;
}
function meetingTimeOf(row){
  const value=row?.meeting_time;if(!value)return '';
  if(row.meeting_time_source==='recording_start')return '录音开始 · '+meetingStamp(value,true);
  if(row.meeting_time_source==='scheduled')return '计划 · '+meetingStamp(value,true);
  return '创建 · '+meetingStamp(value,false);
}
function renderMeetingList(){
  const query=$('meeting-search').value.trim().toLocaleLowerCase();
  const buttons=[...historySessions.values()].filter(s=>[s.title,s.presenter,s.report_title,s.original_title].join(' ').toLocaleLowerCase().includes(query)).map(s=>{
    const b=document.createElement('button');b.type='button';b.setAttribute('aria-current',String(s.session_id===sid));
    const title=document.createElement('span');const primary=s.title||(s.report_title&&s.report_title!=='none'?s.report_title:(s.presenter&&s.presenter!=='none'?s.presenter:s.session_id));title.textContent=primary;
    // Do not echo the report title when the meeting name already contains it.
    const report=(s.report_title&&s.report_title!=='none'&&!String(primary).includes(s.report_title))?s.report_title:'';
    const meta=document.createElement('small');meta.textContent=[report,s.presenter&&s.presenter!=='none'?s.presenter:'',meetingTimeOf(s),stateNames[s.state]||s.state].filter(Boolean).join(' · ');b.append(title,meta);
    b.onclick=()=>{selectSession(s.session_id);setHistoryOpen(false);$('history').value=s.session_id;updateDeleteButton();renderMeetingList();refresh();};return b;
  });$('meeting-list').replaceChildren(...buttons);
}
function setMeetingTab(summary){
  $('transcript-pane').hidden=summary;$('summary-pane').hidden=!summary;
  $('transcript-tab').setAttribute('aria-selected',String(!summary));$('summary-tab').setAttribute('aria-selected',String(summary));
}
$('transcript-tab').onclick=()=>setMeetingTab(false);$('summary-tab').onclick=()=>setMeetingTab(true);
$('meeting-search').oninput=renderMeetingList;
$('new-meeting').onclick=()=>{if(typeof openNewMeetingDialog==='function')openNewMeetingDialog();else{selectSession('');$('meeting-heading').textContent='新的科研会议';$('title').focus();renderMeetingList();refresh();}};
function playbackClock(ms){return clock(ms);}
function setPlaybackPosition(ms){
  playbackPosition=ms;$('timeline').value=ms;$('playback-position').textContent=playbackClock(ms);
  $('timeline').setAttribute('aria-valuetext',playbackClock(ms));
}
function updatePlaybackButton(){
  const playing=playbackLoading?playbackAutoplay:!$('meeting-audio').paused,button=$('play-position');button.textContent=playing?'Ⅱ':'▶';
  button.setAttribute('aria-label',playing?'暂停':'播放');button.title=playing?'暂停':'播放';
}
function resetPlayback(){
  playbackSequence++;playbackLoading=false;playbackAutoplay=false;$('meeting-audio').pause();$('meeting-audio').removeAttribute('src');$('meeting-audio').load();
  if(playbackUrl)URL.revokeObjectURL(playbackUrl);playbackUrl='';playbackSession='';meetingDuration=0;currentMeeting=null;
  $('timeline').max=0;setPlaybackPosition(0);updatePlaybackButton();$('playback-duration').textContent='00:00';$('playback-status').textContent='';
}
function updateTimeline(d){
  // A live meeting follows the newest line by default; opening a finished meeting
  // starts at its beginning. State transitions (recording started) re-arm following.
  const live=LIVE_MEETING_STATES.includes(d.state),changed=currentMeeting?.session_id!==d.session_id,
        started=currentMeeting&&!LIVE_MEETING_STATES.includes(currentMeeting.state)&&live;
  if(changed){newSincePause=0;setFollowLatest(live);if(!live)$('transcript').scrollTop=0;}
  else if(started){newSincePause=0;setFollowLatest(true);}
  currentMeeting=d;meetingDuration=Math.max(d.live?.clocks?.capture_ms||0,...d.segments.map(s=>s.end_ms),0);$('timeline').max=meetingDuration;$('playback-duration').textContent=clock(meetingDuration);
  if(followLatest)pinTranscript();
}
async function seekMeeting(ms,play=true){
  if(!sid||!meetingDuration)return;const session=sid,sequence=++playbackSequence;
  ms=Math.max(0,Math.min(Number(ms),Math.max(0,meetingDuration-1)));$('meeting-audio').pause();playbackLoading=true;playbackAutoplay=play;playbackSession='';updatePlaybackButton();$('playback-status').textContent='加载音频…';
  $('notebook-time').value=clock(ms);notebookTimeEdited=true;setPlaybackPosition(ms);
  try{
    const response=await fetch('/api/audio?session_id='+encodeURIComponent(session)+'&start_ms='+Math.floor(ms)+'&end_ms='+Math.min(Math.floor(ms)+60000,meetingDuration),{headers:{'X-Conference-Token':token},signal:AbortSignal.timeout(15000)});
    if(!response.ok){const e=await response.json();throw Error(e.error||'音频不可用');}const blob=await response.blob();if(session!==sid||sequence!==playbackSequence)return;
    playbackLoading=false;if(playbackUrl)URL.revokeObjectURL(playbackUrl);playbackUrl=URL.createObjectURL(blob);playbackOffset=ms;playbackSession=session;$('meeting-audio').src=playbackUrl;
    $('playback-status').textContent='';updatePlaybackButton();if(playbackAutoplay)await $('meeting-audio').play();
  }catch(e){if(session===sid&&sequence===playbackSequence){playbackLoading=false;updatePlaybackButton();$('playback-status').textContent=e.message;}}
}
$('play-position').onclick=async()=>{
  const audio=$('meeting-audio');
  if(playbackLoading){playbackAutoplay=!playbackAutoplay;updatePlaybackButton();return;}
  if(!audio.paused){audio.pause();return;}
  if(playbackSession===sid&&audio.src&&!audio.ended){try{await audio.play();}catch(e){$('playback-status').textContent=e.message;}}
  else await seekMeeting(playbackPosition);
};
$('timeline').oninput=()=>{playbackSequence++;playbackLoading=false;playbackAutoplay=false;$('meeting-audio').pause();$('playback-status').textContent='';playbackSession='';setPlaybackPosition(Number($('timeline').value));};
$('timeline').onchange=()=>seekMeeting(playbackPosition);
$('timeline').onkeydown=e=>{
  if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;e.preventDefault();
  seekMeeting(playbackPosition+(e.key==='ArrowRight'?1:-1)*1000,playbackLoading?playbackAutoplay:!$('meeting-audio').paused);
};
$('meeting-audio').onplay=updatePlaybackButton;$('meeting-audio').onpause=updatePlaybackButton;
$('meeting-audio').ontimeupdate=()=>{if(playbackSession!==sid)return;setPlaybackPosition(playbackOffset+$('meeting-audio').currentTime*1000);};
$('meeting-audio').onended=()=>{updatePlaybackButton();const at=Math.round(playbackOffset+$('meeting-audio').duration*1000);if(playbackSession===sid&&at<meetingDuration-100)seekMeeting(at);};
// Following the newest transcript is an explicit state with its own affordance.
// It is never inferred from a bare scroll event: our own pinning, filtering,
// scroll anchoring, the pane resizer and inline editing all move the box without
// meaning "stop following". Only recent user input (wheel/touch/keys) may pause
// it, and returning to the bottom always resumes.
const LIVE_MEETING_STATES=['starting','recording','draining'];
let followLatest=true,followBeforeEdit=false,lastUserScrollAt=0,autoScrollAt=0,newSincePause=0,pinToken=0;
function atTranscriptBottom(){const box=$('transcript');return box.scrollHeight-box.clientHeight-box.scrollTop<=24;}
function syncFollowUi(){
  const toggle=$('autoscroll');if(toggle)toggle.checked=followLatest;
  const pill=$('follow-latest');
  if(pill){pill.hidden=followLatest;pill.textContent=newSincePause?'↓ 回到最新 · '+newSincePause+' 段新内容':'↓ 回到最新';}
  const pane=$('transcript-pane');if(pane)pane.dataset.follow=followLatest?'on':'off';
}
function setFollowLatest(value){
  followLatest=Boolean(value);if(followLatest)newSincePause=0;
  syncFollowUi();
  return followLatest;
}
// Pin now and once more after layout, without depending on a composited frame: a
// throttled or offscreen iframe must not leave the transcript above the newest line.
function pinTranscript(){
  if(!followLatest)return;const box=$('transcript');if(!box)return;
  const token=++pinToken,again=()=>{if(followLatest&&token===pinToken)box.scrollTop=box.scrollHeight;};
  box.scrollTop=box.scrollHeight;
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(again);
  setTimeout(again,0);
}
function noteUserScrollIntent(){lastUserScrollAt=Date.now();}
// Inline editing pauses following so polling cannot move the text being edited;
// the previous state returns when the editor closes.
function pauseFollowForEdit(){followBeforeEdit=followLatest;if(followLatest)setFollowLatest(false);}
function resumeFollowAfterEdit(){if(followBeforeEdit){followBeforeEdit=false;setFollowLatest(true);pinTranscript();}}
for(const type of ['wheel','touchstart','touchmove','pointerdown','mousedown'])$('transcript').addEventListener(type,noteUserScrollIntent,{passive:true});
$('transcript').addEventListener('keydown',e=>{if(['ArrowUp','PageUp','Home','ArrowDown','PageDown','End',' '].includes(e.key))noteUserScrollIntent();});
$('transcript').addEventListener('scroll',()=>{
  const box=$('transcript');
  // Landing at the bottom (by any means) always means "follow again".
  if(atTranscriptBottom()){if(!followLatest)setFollowLatest(true);return;}
  // Away from the bottom without recent user input is our own layout work:
  // pinning, filtering, scroll anchoring or a resized pane must not pause.
  if(Date.now()-lastUserScrollAt>900)return;
  setFollowLatest(false);
},{passive:true});

// External links must reach the real browser. The DSH panel frames this page in a
// sandbox without ``allow-popups``, so Chromium drops every ``target=_blank`` link
// ("Blocked opening ... in a sandboxed frame"). Only in embedded mode the click is
// handed to the local service, which asks the operating system for the default
// browser; a normal browser tab keeps its native link behaviour.
let meetingToastTimer=0;
function meetingToast(text){
  let node=$('meeting-toast');
  if(!node){node=document.createElement('div');node.id='meeting-toast';node.className='meeting-toast';node.setAttribute('role','status');document.body.append(node);}
  node.textContent=text;node.classList.add('show');
  clearTimeout(meetingToastTimer);meetingToastTimer=setTimeout(()=>node.classList.remove('show'),4600);
}
async function openExternalLink(href){
  try{await api('/api/open-external',{url:href});return true;}
  catch(error){
    // Tell the reader first; the clipboard write is best effort and must never
    // hold the message back (a permission prompt can leave it pending for long).
    const stale=/not found/i.test(error.message||'');
    meetingToast(stale?'当前面板是旧进程，还不能打开浏览器；链接已复制，请重开 Meetings 面板后重试。':'无法打开浏览器；链接已复制，可粘贴到地址栏。');
    try{if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(href).catch(()=>{});}catch{}
    return false;
  }
}
document.addEventListener('click',event=>{
  if(!document.body.classList.contains('is-embedded')||event.defaultPrevented)return;
  if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const target=event.target,link=target&&target.closest?target.closest('a[href]'):null;
  if(!link)return;
  const href=link.getAttribute('href')||'';
  if(!/^https?:\/\//i.test(href))return;
  event.preventDefault();event.stopPropagation();
  openExternalLink(href);
},true);
$('autoscroll').onchange=()=>{setFollowLatest($('autoscroll').checked);if(followLatest)pinTranscript();};
$('follow-latest').onclick=()=>{setFollowLatest(true);pinTranscript();};
syncFollowUi();
/* 文字记录：一个语义段落一个框，中英同框同高。
   后端（reading_pages）负责语义分段、ASR 纠错与整段翻译；这里只做阅读与就地编辑，
   不再出现来源工具条、幻觉标记、翻译状态等防御性信息。段落来源 id 只读。 */
let paragraphByKey=new Map(),paragraphEditing=null;
function paragraphPages(d){
  const pages=d&&d.reading_pages&&d.reading_pages.paragraphs;
  return Array.isArray(pages)&&pages.length?pages:null;
}
function paragraphSpeaker(page,d){
  const id=page.speaker_id||'speaker_unknown',person=d&&d.workspace&&d.workspace.people?d.workspace.people.find(entry=>entry.speaker_id===id):null;
  return (person&&person.name)||speakerName(id);
}
function paragraphBox(page,field,lang,text){
  const box=document.createElement('div');box.className='paragraph-box';box.dataset.field=field;box.dataset.lang=lang||'';
  box.dataset.paragraph=page.id;box.tabIndex=0;box.setAttribute('role','textbox');
  box.setAttribute('aria-label',field==='text'?'编辑本段原文':'编辑本段译文');
  if(typeof text==='string'&&text.trim())box.textContent=text;
  else{box.textContent='…';box.dataset.placeholder='1';box.classList.add('is-empty');}
  return box;
}
function renderParagraphTranscript(d,pages){
  const box=$('transcript'),{source,target}=transcriptLanguages(d);
  box.classList.add('is-bilingual');
  if($('transcript-language-labels')){$('transcript-language-labels').hidden=false;$('transcript-source-label').textContent=(source==='zh'?'中文':'English')+' · 原文';$('transcript-target-label').textContent=(target==='zh'?'中文':'English')+' · 译文';}
  const mixed=pages.some(page=>languageOfText(page.text,source)!==source);
  if(mixed&&$('transcript-language-labels')){
    $('transcript-source-label').textContent='原文';
    $('transcript-target-label').textContent='中英对照译文';
  }
  const signature=JSON.stringify([pages,source,target,d.workspace&&d.workspace.revision]);
  if(signature===lastTranscript)return;lastTranscript=signature;
  paragraphByKey=new Map(pages.map(page=>[page.id,page]));
  const oldPosition=box.scrollTop,anchor=[...box.children].find(el=>el.offsetTop-box.offsetTop+el.offsetHeight>oldPosition);
  const anchorKey=anchor&&anchor.dataset.key,anchorOffset=anchor?anchor.getBoundingClientRect().top-box.getBoundingClientRect().top:0;
  const old=new Map([...box.children].map(el=>[el.dataset.key,el]));
  const nodes=pages.map((page,index)=>{
    const previous=pages[index-1],speaker=paragraphSpeaker(page,d);
    const turnStart=!previous||previous.speaker_id!==page.speaker_id||previous.talk_id!==page.talk_id;
    const content=JSON.stringify([page.text,page.translation,page.revision,page.text_state,turnStart,speaker]);
    let el=old.get(page.id);
    if(el&&el.dataset.editing==='1')return el;
    if(el&&el.querySelector&&el.querySelector('[data-assignment-editor]'))return el;
    if(el&&el.dataset.content===content)return el;
    el=el||document.createElement('article');el.className='segment paragraph';
    el.dataset.key=page.id;el.dataset.turnKey=(page.talk_id||'')+':'+(page.speaker_id||'');
    el.dataset.turnHeader=String(turnStart);el.dataset.speakerId=page.speaker_id||'speaker_unknown';el.dataset.content=content;
    el.dataset.paragraphStyle='true';
    el.dataset.sourceIds=(page.sources||[]).join(' ');
    const meta=document.createElement('div');meta.className='segment-meta';
    const time=document.createElement('button');time.type='button';time.className='timestamp';time.textContent=clock(page.start_ms)+' – '+clock(page.end_ms);time.title='回听这一段';time.onclick=()=>seekMeeting(page.start_ms);meta.append(time);
    const sources=(page.sources||[]).map(id=>({segment_id:id}));
    const pill=document.createElement('button');pill.type='button';pill.className='speaker-pill';pill.dataset.speakerId=page.speaker_id||'speaker_unknown';pill.textContent=speaker;pill.style.setProperty('--speaker-color',speakerColor(page.speaker_id));pill.title='单击切换 Speaker，双击修改名称';
    pill.onclick=()=>{const rows=[{segment_id:(page.sources||[])[0],sources,start_ms:page.start_ms,end_ms:page.end_ms,speaker_id:page.speaker_id,role:'unknown'}];if(d.workspace&&window.WorkspaceEditing)window.WorkspaceEditing.assignment(pill,rows);else openSpeakerMenu(pill,sources,page.speaker_id);};
    pill.ondblclick=event=>{event.preventDefault();if(d.workspace&&window.WorkspaceEditing)window.WorkspaceEditing.rename(pill,page.speaker_id);else beginSpeakerRename(pill,page.speaker_id);};
    meta.append(pill);
    const row=document.createElement('div');row.className='paragraph-row';
    const spoken=languageOfText(page.text,source);
    row.append(paragraphBox(page,'text',spoken,page.text),paragraphBox(page,'translation',spoken==='zh'?'en':'zh',page.translation));
    el.replaceChildren(meta,row);
    return el;
  });
  const wanted=new Set(nodes);let fresh=0;
  for(const child of [...box.children])if(!wanted.has(child))child.remove();
  nodes.forEach((node,index)=>{if(!old.has(node.dataset.key))fresh++;if(box.children[index]!==node)box.insertBefore(node,box.children[index]||null);});
  if(followLatest)pinTranscript();
  else{if(fresh&&old.size>1&&fresh<nodes.length)newSincePause+=fresh;const kept=nodes.find(node=>node.dataset.key===anchorKey);box.scrollTop=oldPosition;if(kept)box.scrollTop+=kept.getBoundingClientRect().top-box.getBoundingClientRect().top-anchorOffset;syncFollowUi();}
  if(typeof updateTranscriptFilters==='function')updateTranscriptFilters(Object.assign({},d,{segments:pages.map(page=>Object.assign({},page,{speaker_id:page.speaker_id,effective_speaker_id:page.speaker_id}))}));
}
function placeParagraphCaret(box,x,y){
  try{
    const range=(typeof x==='number'&&document.caretRangeFromPoint)?document.caretRangeFromPoint(x,y):null;
    const selection=getSelection();if(!selection)return;
    selection.removeAllRanges();
    if(range&&box.contains(range.startContainer)){selection.addRange(range);return;}
    const all=document.createRange();all.selectNodeContents(box);all.collapse(false);selection.addRange(all);
  }catch{box.focus();}
}
function startParagraphEdit(box,x,y){
  if(!box||paragraphEditing||box.isContentEditable)return;
  const article=box.closest('.segment'),page=article&&paragraphByKey.get(article.dataset.key);
  if(!page)return;
  box.dataset.before=box.textContent;
  if(box.dataset.placeholder==='1'){box.textContent='';box.classList.remove('is-empty');}
  box.setAttribute('contenteditable','true');box.classList.add('is-editing');article.dataset.editing='1';
  paragraphEditing={box,key:page.id,field:box.dataset.field,page,typed:false};
  pauseFollowForEdit();box.focus({preventScroll:true});placeParagraphCaret(box,x,y);
}
function paragraphValue(box){
  return String(box.innerText||box.textContent||'').replace(/\u00a0/g,' ').replace(/[ \t]+$/gm,'').replace(/\n{3,}/g,'\n\n').trim();
}
function endParagraphEdit(commit){
  const current=paragraphEditing;if(!current)return;
  paragraphEditing=null;
  const {box,page,field}=current,article=box.closest('.segment');
  box.removeAttribute('contenteditable');box.classList.remove('is-editing');
  if(article){delete article.dataset.editing;delete article.dataset.content;}
  const value=paragraphValue(box);
  const before=String(field==='text'?page.text:(page.translation||''));
  if(!commit||value===before){
    box.textContent=before||'…';if(!before){box.dataset.placeholder='1';box.classList.add('is-empty');}
    resumeFollowAfterEdit();return;
  }
  box.textContent=value;delete box.dataset.placeholder;box.classList.remove('is-empty');
  page[field]=value;
  saveParagraphEdit(page,field,value,box,before);
}
async function saveParagraphEdit(page,field,value,box,before){
  const session=sid;
  try{
    const result=await api('/api/reading/save',{session_id:session,paragraph_id:page.id,sources:page.sources||[],
      revision:Number(page.revision||0),field,value,text:page.text,translation:page.translation});
    if(session!==sid)return;
    if(currentMeeting&&Array.isArray(result.paragraphs)){
      currentMeeting.reading_pages=Object.assign({},currentMeeting.reading_pages,{paragraphs:result.paragraphs});
      lastTranscript='';renderTranscript(currentMeeting);
    }
    resumeFollowAfterEdit();
  }catch(error){
    box.textContent=before||'…';if(!before){box.dataset.placeholder='1';box.classList.add('is-empty');}
    resumeFollowAfterEdit();meetingToast(error.message||'保存失败');lastTranscript='';refresh();
  }
}
$('transcript').addEventListener('pointerdown',event=>{
  const box=event.target.closest&&event.target.closest('.paragraph-box');
  if(!box||box.isContentEditable)return;
  if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  // Clicking another paragraph commits the open one and starts the new one.
  if(paragraphEditing)endParagraphEdit(true);
  startParagraphEdit(box,event.clientX,event.clientY);
},true);
$('transcript').addEventListener('click',event=>{
  const box=event.target.closest&&event.target.closest('.paragraph-box');
  if(!box||paragraphEditing||box.isContentEditable)return;
  startParagraphEdit(box);
});
$('transcript').addEventListener('keydown',event=>{
  const box=event.target.closest&&event.target.closest('.paragraph-box');if(!box)return;
  if(!box.isContentEditable){
    if(event.key==='Enter'||event.key==='F2'){event.preventDefault();startParagraphEdit(box);}
    return;
  }
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();endParagraphEdit(false);}
  else if(event.key==='Enter'&&(event.metaKey||event.ctrlKey||!event.shiftKey)){event.preventDefault();endParagraphEdit(true);}
});
$('transcript').addEventListener('focusout',event=>{
  const box=event.target.closest&&event.target.closest('.paragraph-box');
  if(box&&paragraphEditing&&paragraphEditing.box===box)endParagraphEdit(true);
});
$('transcript').addEventListener('paste',event=>{
  const box=event.target.closest&&event.target.closest('.paragraph-box');
  if(!box||!box.isContentEditable)return;
  const data=event.clipboardData||window.clipboardData,text=data?data.getData('text/plain'):'';
  if(!text)return;event.preventDefault();
  try{document.execCommand('insertText',false,text);}catch{box.textContent=paragraphValue(box)+text;}
});
function renderTranscript(d){
  const pages=paragraphPages(d);
  if(pages)return renderParagraphTranscript(d,pages);
  return renderLegacyTranscript(d);
}
function renderLegacyTranscript(d){
  const raw=Boolean($('raw-view')&&$('raw-view').checked),box=$('transcript'),{source,target}=transcriptLanguages(d);
  box.classList.add('is-bilingual');if($('transcript-language-labels')){$('transcript-language-labels').hidden=false;$('transcript-source-label').textContent=(source==='zh'?'中文':'English')+' · 原文';$('transcript-target-label').textContent=(target==='zh'?'中文':'English')+' · 译文';}
  const signature=JSON.stringify([d.reading_blocks,d.segments,d.translations,d.translation?.enabled,d.speakers,d.workspace?.revision,d.language,d.translation,raw]);if(signature===lastTranscript)return;lastTranscript=signature;
  const oldPosition=box.scrollTop;const anchor=[...box.children].find(el=>el.offsetTop-box.offsetTop+el.offsetHeight>oldPosition);const anchorKey=anchor?.dataset.key;const anchorOffset=anchor?anchor.getBoundingClientRect().top-box.getBoundingClientRect().top:0;
  const segmentMap=new Map(d.segments.map(s=>[s.segment_id,s]));
  const suspectIds=new Set((d.reading_blocks||[]).filter(b=>b.anomalous).flatMap(b=>b.sources.map(x=>x.segment_id)));
  const old=new Map([...box.children].map(el=>[el.dataset.key,el]));const data=presentationRows(d,raw),groups=groupTurns(data);
  const activeEditor=$('review-editor'),editingArticle=activeEditor?.closest('.segment');
  if(activeEditor&&!activeEditor.hidden&&editingArticle&&!groups.some(group=>group.key===editingArticle.dataset.key)){preserveReviewDrafts();hideReview();}
  reconcileSpeakerUi(new Set(data.map(s=>s.block_id||s.segment_id)));
  const nodes=groups.map(group=>{
    const rows=group.rows,first=rows[0],speaker=first.speaker_name||d.workspace?.people?.find(person=>person.speaker_id===first.speaker_id)?.name||speakerName(first.speaker_id);
    const wholeSources=rows.flatMap(row=>row.sources||[row]),uniqueSources=[...new Map(wholeSources.map(source=>[source.segment_id,segmentMap.get(source.segment_id)||source])).values()];
    const anomalous=rows.some(row=>row.anomalous||suspectIds.has(row.segment_id)),key=group.key;
    const content=JSON.stringify([rows,speaker,uniqueSources.map(source=>[source.segment_id,source.confirmed_translations,d.translations?.[source.segment_id]]),d.translation,d.language,raw]);let el=old.get(key);
    if((el?.contains($('review-editor'))&&!$('review-editor').hidden)||speakerUiActive(el)||el?.querySelector('[data-assignment-editor]'))return el;
    if(el?.dataset.content===content)return el;
    el=el||document.createElement('article');el.dataset.key=key;el.dataset.turnKey=group.key;el.dataset.turnHeader='true';el.dataset.content=content;el.dataset.speakerId=first.speaker_id||'speaker_unknown';el.className='segment turn-start';
    const time=document.createElement('button');time.className='timestamp';time.textContent=clock(group.start_ms)+' – '+clock(group.end_ms);time.title='按连续发言的完整录音区间回听';time.onclick=()=>seekMeeting(group.start_ms);
    const meta=document.createElement('div');meta.className='segment-meta';const avatar=document.createElement('span');avatar.className='speaker-avatar';avatar.setAttribute('aria-hidden','true');avatar.textContent=speaker==='Unknown'?'?':speaker.replace(/^Speaker\s*/,'S').slice(0,2);avatar.style.setProperty('--speaker-color',speakerColor(first.speaker_id));meta.append(time,avatar);
    const name=document.createElement('button');name.className='speaker-pill';name.dataset.speakerId=first.speaker_id||'speaker_unknown';name.textContent=speaker;name.style.setProperty('--speaker-color',speakerColor(first.speaker_id));name.title='单击切换 Speaker，双击修改名称';name.setAttribute('aria-haspopup','listbox');name.onclick=()=>{if(d.workspace&&window.WorkspaceEditing)window.WorkspaceEditing.assignment(name,rows);else openSpeakerMenu(name,wholeSources,first.speaker_id);};name.ondblclick=e=>{e.preventDefault();if(d.workspace&&window.WorkspaceEditing)window.WorkspaceEditing.rename(name,first.speaker_id);else beginSpeakerRename(name,first.speaker_id);};meta.append(name);
    const role=document.createElement('span');role.className='turn-role';const roleText=({host:'主持人',speaker:'报告人',questioner:'提问者'})[first.role];if(roleText){role.textContent=roleText;meta.append(role);}else role.remove();if(rows.some(row=>row.state==='Draft')){const draft=document.createElement('span');draft.className='draft';draft.textContent='正在接续…';meta.append(draft);}
    const p=document.createElement('p');p.textContent=rows.map(row=>raw?(row.raw_text||row.text):row.text).filter(Boolean).join(' ');p.className='editable-transcript';p.lang=languageOfText(rows.map(row=>raw?(row.raw_text||row.text):row.text).filter(Boolean).join(' '),source);p.tabIndex=0;p.setAttribute('role','button');p.setAttribute('aria-label','编辑连续发言正文');p.onclick=()=>openReview(wholeSources,'transcript',p);p.onkeydown=e=>{if(!e.isComposing&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openReview(wholeSources,'transcript',p);}};
    const sourceCell=document.createElement('div');sourceCell.className='transcript-original';sourceCell.append(p);const row=document.createElement('div');row.className='transcript-text-row';row.append(sourceCell);const parts=[meta,row];
    el.dataset.sourceIds=uniqueSources.map(source=>source.segment_id).join(' ');
    const cell=document.createElement('div');cell.className='transcript-translation';row.append(cell);const values=uniqueSources.map(source=>translationFor(source,d));
    // A reading paragraph can cross ASR windows; translate each original source once.
    const line=document.createElement('p');line.className='translation';line.lang=target;line.dataset.sourceId=uniqueSources.map(source=>source.segment_id).join(' ');
    const failed=values.find(value=>value.state==='error'),translated=values.map(value=>value.text.trim()).filter(Boolean);line.textContent=translated.length?values.map(value=>value.text).filter(value=>value.trim()).join(target==='zh'?'':' '):failed?'翻译失败 · '+(failed.error||'请稍后重试'):d.translation?.enabled?'正在自动翻译…':'自动翻译未开启';line.lang=translated.length?target:'zh';
    if(!translated.length)line.classList.add('translation-placeholder');if(values.some(value=>value.state==='stale')){line.classList.add('stale-translation');line.title='部分原文已修改；保留上一版译文，等待更新。';}
    if(translated.length){line.tabIndex=0;line.setAttribute('role','button');line.setAttribute('aria-label','编辑连续发言译文');const edit=()=>{$('review-language').value=target;openReview(uniqueSources,'translation',line);};line.onclick=edit;line.onkeydown=event=>{if(!event.isComposing&&(event.key==='Enter'||event.key===' ')){event.preventDefault();edit();}};}
    if(values.some(value=>value.text&&value.state!=='ready')){const status=document.createElement('small');status.className='translation-status '+(failed?'error':values.some(value=>value.state==='stale')?'stale':'');status.textContent=failed?'部分来源翻译失败 · '+(failed.error||'请稍后重试'):values.some(value=>value.state==='stale')?'部分原文已变更 · 译文待更新':'部分译文尚未完成';cell.append(status);}cell.append(line);
    el.replaceChildren(...parts);return el;
  });
  if(!nodes.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='等待语音转录…';nodes.push(empty);}
  const wanted=new Set(nodes);let fresh=0;
  for(const child of [...box.children])if(!wanted.has(child))child.remove();
  nodes.forEach((node,i)=>{if(!old.has(node.dataset.key))fresh++;if(box.children[i]!==node)box.insertBefore(node,box.children[i]||null);});
  if(followLatest)pinTranscript();else{if(fresh)newSincePause+=fresh;const kept=nodes.find(n=>n.dataset.key===anchorKey);box.scrollTop=oldPosition;if(kept)box.scrollTop+=kept.getBoundingClientRect().top-box.getBoundingClientRect().top-anchorOffset;syncFollowUi();}
  if(typeof updateTranscriptFilters==='function')updateTranscriptFilters({...d,segments:data});
}

let metadataDirty=false,metadataSaving=false;
function clearMeetingMetadata(){metadataDirty=false;$('presenter').value='';$('title').value='';$('save-metadata').disabled=true;$('metadata-status').textContent='';}
function updateMeetingMetadata(d){
  // A planned meeting shows its explicit name; a recorded report keeps the
  // historical reporter/report heading.
  const heading=d.state==='planned'&&d.title?d.title:(d.report_title&&d.report_title!=='none'?d.report_title:(d.presenter&&d.presenter!=='none'?d.presenter:d.title||'未命名报告'));
  $('meeting-heading').textContent=heading;
  const time=meetingTimeOf(d);
  document.querySelector('.subtitle').textContent='报告人：'+(d.presenter||'none')+(time?' · '+time:'');
  if(!metadataDirty&&![ $('presenter'),$('title') ].includes(document.activeElement)){
    $('presenter').value=d.presenter||'none';$('title').value=d.report_title||'none';
  }
  $('save-metadata').disabled=metadataSaving||!sid;
  if(!metadataDirty)$('metadata-status').textContent=d.metadata_inferred?'按原始名称识别，可修改；缺失题目为 none':'报告信息已保存';
}
for(const id of ['presenter','title'])$(id).addEventListener('input',()=>{metadataDirty=true;$('save-metadata').disabled=metadataSaving||!sid;$('metadata-status').textContent=sid?'有未保存修改':'未选择会议，开始录音时保存';});
$('save-metadata').onclick=async()=>{
  if(!sid||metadataSaving)return;const session=sid,presenter=$('presenter').value,report_title=$('title').value;metadataSaving=true;$('save-metadata').disabled=true;
  $('metadata-status').textContent='保存中…';
  try{
    const saved=await api('/api/meeting/metadata',{session_id:session,presenter,report_title});
    if(saved.session_id!==session||saved.presenter!==(presenter.trim()||'none')||saved.report_title!==(report_title.trim()||'none'))throw Error('保存结果与输入不一致，请重试。');
    if(sid===session){
      snapshotGeneration++;
      metadataDirty=$('presenter').value!==presenter||$('title').value!==report_title;
      $('metadata-status').textContent=metadataDirty?'有新修改，需再次保存':'已保存';
      const row=historySessions.get(session);if(row)Object.assign(row,{presenter:saved.presenter,report_title:saved.report_title});
      info().catch(e=>error('报告已保存，刷新列表失败：'+e.message));
    }
  }catch(e){if(sid===session)$('metadata-status').textContent=e.message;}
  finally{metadataSaving=false;$('save-metadata').disabled=!sid;}
};

/* ============================================================================
   Workspace layout chrome (display only)
   ----------------------------------------------------------------------------
   Owns everything that is pure presentation: moving each view's action strip
   into the tab bar, the left rail collapse preference, the two fullscreen
   toggles, Ctrl+S forwarding to the existing note saver and the display-only
   speaker card. It never reads, writes or reshapes meeting data, and it does
   not replace any handler defined above.
   ========================================================================== */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const RAIL_KEY = 'conference-history-open';

  function readRail() {
    try { const value = localStorage.getItem(RAIL_KEY); return value === null ? true : value === '1'; } catch { return true; }
  }

  function writeRail(open) {
    try { localStorage.setItem(RAIL_KEY, open ? '1' : '0'); } catch {}
  }

  // 1. 把每个视图自己的操作条搬到 Tab 栏右侧（加载完成后执行一次）。
  function moveToolbar(paneId, view) {
    const pane = $(paneId);
    const bar = pane && pane.querySelector(':scope > .analysis-toolbar');
    const host = document.querySelector('.tab-actions');
    if (!bar || !host || host.contains(bar)) return;
    let group = host.querySelector(':scope > [data-for="' + view + '"]');
    if (!group) {
      group = document.createElement('div');
      group.className = 'tab-action';
      group.dataset.for = view;
      host.append(group);
    }
    group.append(bar);
  }

  function installTabActions() {
    moveToolbar('native-summary-pane', 'summary');
    moveToolbar('presenter-pane', 'profile');
    moveToolbar('literature-pane', 'research');
    // 播放控制已统一到顶部播放条，文字记录工具栏不再保留重复入口。
    for (const extra of document.querySelectorAll('.transcript-playback')) extra.remove();
  }

  // 2. 左栏收折偏好：默认展开，并把「选中会议后自动收起」还原为用户意图。
  function installRail() {
    const toggle = $('history-toggle');
    if (!toggle) return;
    const sidebar = $('history-sidebar');
    const toolbar = toggle.parentElement;
    if (sidebar && toolbar && window.matchMedia) {
      const narrow = window.matchMedia('(max-width: 760px)');
      const placeToggle = () => {
        const expanded = toggle.getAttribute('aria-expanded') === 'true';
        const overlay = expanded && narrow.matches && document.body.classList.contains('is-embedded');
        const parent = overlay ? sidebar : toolbar;
        if (toggle.parentElement !== parent) {
          const focused = document.activeElement === toggle;
          parent.prepend(toggle);
          if (focused) toggle.focus({preventScroll:true});
        }
        const label = expanded ? '收起会议历史' : '展开会议历史';
        toggle.setAttribute('aria-label', label);
        toggle.title = label;
      };
      new MutationObserver(placeToggle).observe(toggle, {attributes:true, attributeFilter:['aria-expanded']});
      new MutationObserver(placeToggle).observe(document.body, {attributes:true, attributeFilter:['class']});
      narrow.addEventListener('change', placeToggle);
      placeToggle();
    }
    if (typeof window.setHistoryOpen === 'function') window.setHistoryOpen(readRail());
    toggle.addEventListener('click', () => writeRail(document.body.classList.contains('history-open')));
    window.addEventListener('conference:selection', () => {
      if (!readRail()) return;
      setTimeout(() => { if (typeof window.setHistoryOpen === 'function') window.setHistoryOpen(true); }, 0);
    });
  }

  // 3. 笔记栏全屏 + Esc 退出（同时兜住实时总结的非全屏 API 回退态）。
  function installFullscreen() {
    const panel = $('personal-notebook');
    const button = $('notebook-fullscreen');
    if (panel && button) {
      const apply = open => {
        panel.classList.toggle('is-fullscreen', open);
        button.setAttribute('aria-label', open ? '退出全屏' : '全屏展开');
        button.setAttribute('title', open ? '退出全屏' : '全屏展开');
      };
      button.addEventListener('click', () => apply(!panel.classList.contains('is-fullscreen')));
    }
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (panel?.classList.contains('is-fullscreen')) panel.classList.remove('is-fullscreen');
      const map = $('live-map');
      if (map?.classList.contains('map-expanded')) map.classList.remove('map-expanded');
    });
  }

  // 4. Ctrl/Cmd+S 沿用既有保存流程（按钮自身已隐藏，处理逻辑未变）。
  function installSaveShortcut() {
    document.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (String(event.key).toLowerCase() !== 's') return;
      const save = $('notebook-save');
      if (!save || save.disabled) return;
      event.preventDefault();
      save.click();
    });
  }

  // 5. 纪要状态徽章：把运行状态映射成颜色，并让省略的文字可悬停查看。
  function installStatusBadge() {
    const badge = $('native-summary-status');
    if (!badge) return;
    const mark = () => {
      const text = badge.textContent || '';
      const state = /失败|错误|损坏|中断|无法|冲突/.test(text) ? 'error'
        : /已完成|已保存|完成/.test(text) ? 'done'
          : /准备|正在|运行|处理|分析/.test(text) ? 'busy' : '';
      if (state) badge.dataset.state = state; else delete badge.dataset.state;
      badge.setAttribute('title', text);
    };
    new MutationObserver(mark).observe(badge, { childList: true, characterData: true, subtree: true });
    mark();
  }

  // 6. 发言人名片头：只读取快照里已经存在的展示字段。
  //    事件监听在脚本求值时就挂上，避免错过宿主更早广播的快照。
  function installSpeakerCard() {
    const paint = detail => {
      const card = $('presenter-card');
      if (!card) return;
      if (!detail || !detail.session_id) {
        card.hidden = true;
        card.replaceChildren();
        delete card.dataset.signature;
        return;
      }
      const name = typeof detail.presenter === 'string' && detail.presenter && detail.presenter !== 'none' ? detail.presenter : '';
      const when = typeof detail.meeting_time === 'string' && detail.meeting_time.length < 48 ? detail.meeting_time : '';
      const people = [...new Set((Array.isArray(detail.speakers) ? detail.speakers : [])
        .map(person => person && (person.display_name || person.speaker_id))
        .filter(value => typeof value === 'string' && value && value !== 'speaker_unknown'))]
        .filter(value => value !== name)
        .slice(0, 6);
      const signature = JSON.stringify([name, when, people]);
      if (card.dataset.signature === signature) return;
      card.dataset.signature = signature;
      const parts = document.createDocumentFragment();
      if (name) { const strong = document.createElement('strong'); strong.textContent = name; parts.append(strong); }
      const role = document.createElement('em');
      role.textContent = name ? '报告人' : '本场讲者';
      parts.append(role);
      if (when) { const stamp = document.createElement('span'); stamp.textContent = when; parts.append(stamp); }
      for (const person of people) { const chip = document.createElement('span'); chip.textContent = person; parts.append(chip); }
      card.replaceChildren(parts);
      card.hidden = !(name || people.length || when);
    };
    window.addEventListener('conference:snapshot', event => paint(event.detail));
    window.addEventListener('conference:selection', event => { if (!event.detail?.session_id) paint(null); });
  }

  // 7. 「核验状态说明」默认折叠成一条紧凑提示条（纯展示包装，正文不动）。
  function installVerificationNote() {
    const article = $('presenter-report');
    if (!article) return;
    const apply = () => {
      if (article.querySelector('.verify-note')) return;
      const heading = [...article.querySelectorAll('h1,h2,h3,h4')].find(node => /核验状态|核验说明|核实说明/.test(node.textContent));
      if (!heading) return;
      const details = document.createElement('details');
      details.className = 'verify-note';
      const summary = document.createElement('summary');
      summary.textContent = heading.textContent.trim();
      const body = document.createElement('div');
      body.className = 'verify-note-body';
      details.append(summary, body);
      let node = heading.nextElementSibling;
      while (node && !/^H[12]$/.test(node.tagName)) {
        const next = node.nextElementSibling;
        body.append(node);
        node = next;
      }
      heading.replaceWith(details);
    };
    new MutationObserver(apply).observe(article, { childList: true });
    apply();
  }

  // 事件型钩子在脚本求值时就挂上，不依赖 DOMContentLoaded 的先后顺序。
  installSpeakerCard();

  function boot() {
    installTabActions();
    installRail();
    installFullscreen();
    installSaveShortcut();
    installStatusBadge();
    installVerificationNote();
  }

  // Deferred scripts run while readyState is already "interactive", so bind to
  // DOMContentLoaded unless the document has fully finished loading. Each view
  // appends its own toolbar buttons to the pane it owns; the move must happen
  // after those buttons exist, never before.
  if (document.readyState === 'complete') boot();
  else document.addEventListener('DOMContentLoaded', boot, { once: true });
})();
