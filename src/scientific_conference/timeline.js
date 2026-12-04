"use strict";
let speakerFilterSignature='';
function applyTranscriptFilters(){
 const query=$('transcript-search').value.trim().toLocaleLowerCase(),speaker=$('transcript-speaker').value;let total=0,shown=0;
 const firstVisible=new Set();
 for(const row of $('transcript').children){if(!row.classList.contains('segment'))continue;total++;const editing=!!row.querySelector('.paragraph-box.is-editing')||(row.contains($('review-editor'))&&!$('review-editor').hidden)||!!row.querySelector('[data-assignment-editor]');const match=(!speaker||row.dataset.speakerId===speaker)&&(!query||[...row.querySelectorAll('p,.paragraph-box')].some(p=>p.textContent.toLocaleLowerCase().includes(query)));row.hidden=!(editing||match);if(!row.hidden)shown++;
  const turn=row.dataset.turnKey||row.dataset.key,heading=row.querySelector('.segment-meta'),first=!row.hidden&&!firstVisible.has(turn);if(first)firstVisible.add(turn);if(heading)heading.hidden=row.dataset.paragraphStyle==='true'?false:!first;row.classList.toggle('filtered-turn-start',first&&row.dataset.turnHeader==='false');
 }
 $('transcript-results').textContent=(query||speaker)?shown+' / '+total+' 段':total+' 段';
}
function updateTranscriptFilters(d){
 const entries=[...new Set(d.segments.map(s=>s.effective_speaker_id||s.speaker_id||'speaker_unknown'))].map(id=>[id,speakerName(id)]),signature=JSON.stringify([d.session_id,entries]);
 if(signature!==speakerFilterSignature){const old=$('transcript-speaker').value;$('transcript-speaker').replaceChildren(new Option('全部 Speaker',''),...entries.map(([id,name])=>new Option(name,id)));$('transcript-speaker').value=entries.some(([id])=>id===old)?old:'';speakerFilterSignature=signature;}
 applyTranscriptFilters();
}
$('transcript-search').addEventListener('input',applyTranscriptFilters);$('transcript-speaker').addEventListener('change',applyTranscriptFilters);
function clearMeetingTimeline(){speakerFilterSignature='';$('transcript-search').value='';$('transcript-speaker').replaceChildren(new Option('全部 Speaker',''));$('transcript-results').textContent='';}
