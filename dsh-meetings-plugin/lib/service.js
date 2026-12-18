import {spawn} from 'node:child_process';
import {join} from 'node:path';
import http from 'node:http';

export function validOrigin(value) {
  try {const u=new URL(value);return u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&!!u.port&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash&&u.origin===value;}catch{return false;}
}
function health(info) {
  return new Promise((resolve,reject)=>{
    const req=http.get(info.origin+'/api/health',{headers:{'X-Conference-Token':info.token},timeout:6000},res=>{
      res.resume();res.on('end',()=>res.statusCode===200?resolve():reject(Error('Backend health check failed')));
    });req.on('error',reject);req.on('timeout',()=>req.destroy(Error('Backend health check timed out')));
  });
}
function launch(config,args) {
  return spawn(config.python,args,{cwd:config.projectRoot,windowsHide:true,env:{...process.env,PYTHONPATH:join(config.projectRoot,'src'),PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'},stdio:['pipe','pipe','pipe']});
}

// One outstanding reply per pipe. Never replay a possibly committed job on failure.
export function jobChannel(config, start=launch) {
  let child, current, disposed=false, tail=Promise.resolve();
  function stop(error) {
    const proc=child;
    child=undefined;
    proc?.kill();
    current?.reject(error);
    current=undefined;
  }
  function connect() {
    const proc=start(config,['-m','scientific_conference.dsh_plugin','--jobs',config.configPath]);
    child=proc;
    const fail=error=>{if(child===proc)stop(error);};
    proc.on('error',fail);
    proc.on('close',()=>fail(Error('Meetings worker closed')));
    proc.stdin.on('error',fail);
    proc.stderr.resume();
    proc.stdout.setEncoding('utf8');
    let buffer='';
    proc.stdout.on('data',chunk=>{
      if(child!==proc)return;
      buffer+=chunk;
      if(buffer.length>9*1024*1024)return fail(Error('Worker response too large'));
      if(!buffer.includes('\n'))return;
      try {
        const data=JSON.parse(buffer);
        buffer='';
        if(data.ok===false)current.reject(Error(data.error||'Meeting task failed'));
        else current.resolve(data);
        current=undefined;
      } catch(error){fail(error);}
    });
  }
  function run(command,payload,session) {
    const task=tail.then(()=>{
      if(disposed)throw Error('Meeting worker disposed');
      const line=JSON.stringify({command,payload,session})+'\n';
      if(!child)connect();
      let timer;
      return new Promise((resolve,reject)=>{
        current={resolve,reject};
        timer=setTimeout(()=>stop(Error('Meetings worker timed out')),60000);
        child.stdin.write(line);
      }).finally(()=>clearTimeout(timer));
    });
    tail=task.catch(()=>{});
    return task;
  }
  return {run,get available(){return !!child&&!current&&!disposed;},dispose(){disposed=true;stop(Error('Meeting worker disposed'));}};
}

export function runPython(config,command,payload,session,options={}) {
  return new Promise((resolve,reject)=>{
    const args=['-m','scientific_conference.dsh_plugin',command,'--config',config.configPath];
    if(session)args.push('--session',session);
    if(options.discussion===true)args.push('--discussion');
    const child=launch(config,args);
    let stdout='',stderr='',size=0,done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const timer=setTimeout(()=>{child.kill();finish(Error('Meetings backend operation timed out; recordings continue independently'));},command==='bootstrap'?45000:60000);
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',chunk=>{size+=Buffer.byteLength(chunk,'utf8');if(size>9*1024*1024){child.kill();finish(Error('Backend response exceeded limit'));}else stdout+=chunk.toString('utf8');});
    child.stderr.on('data',chunk=>{stderr=(stderr+chunk.toString('utf8')).slice(-4000);});
    child.on('error',e=>finish(Error('Unable to start external Python: '+e.message)));
    child.on('close',code=>{if(done)return;try {const data=JSON.parse(stdout);if(code!==0||data.ok===false)throw Error(data.error||'Backend operation failed');finish(null,data);}catch(e){finish(Error(e.message+(stdout?'':' '+stderr)));}});
    child.stdin.on('error',()=>{});child.stdin.end(payload===undefined?'':JSON.stringify(payload));
  });
}
export function createBackend(config,dependencies={}) {
  const run=dependencies.run||((command,payload,session,options)=>runPython(config,command,payload,session,options));
  const jobs=jobChannel(config);
  const job=dependencies.run||jobs.run;
  const probe=dependencies.health||health;let info,pending;
  const validSession=id=>{if(typeof id!=='string'||!(/^[A-Za-z0-9_-]{1,100}$/).test(id))throw Error('Invalid session ID');};
  return {
    dispose:jobs.dispose,
    async ensure(){
      if(pending)return pending;
      pending=(async()=>{if(info){
          try{await probe(info);return info;}
          catch{try{await probe(info);return info;}catch{info=undefined;}}
        }
        const next=await (jobs.available ? job : run)('bootstrap');if(!validOrigin(next.origin)||typeof next.token!=='string'||!next.token)throw Error('Backend must return an authenticated loopback origin');
        // bootstrap itself probes readiness; avoid another slow bootstrap when reattaching.
        info=next;return info;
      })();try{return await pending;}finally{pending=undefined;}
    },
    summarySettings:()=>job('summary-settings'),
    saveSettings:data=>run('save-summary-settings',data),
    nextFacts:()=>job('fast-next'),
    finishFacts:(work,result)=>job('fast-result',{id:work.id,...result},work.session_id),
    async context(id,template){validSession(id);return run(template==='meeting-chat'?'chat-context':template==='discussion'?'discussion-context':'context',undefined,id);},
    async transcriptChunk(id,payload){validSession(id);if(!payload||Object.keys(payload).some(key=>!['context_id','chunk_id','discussion'].includes(key)))throw Error('Unexpected transcript chunk field');if(!/^[0-9a-f]{64}$/.test(payload.context_id||''))throw Error('Invalid context_id');if(!/^chunk-[0-9]{4}$/.test(payload.chunk_id||''))throw Error('Invalid chunk_id');if(payload.discussion!==undefined&&typeof payload.discussion!=='boolean')throw Error('Invalid discussion flag');const request={context_id:payload.context_id,chunk_id:payload.chunk_id};return run('transcript-chunk',request,id,{discussion:payload.discussion===true});},
    async pendingSummaries(){const result=await job('pending-summaries');return result.sessions;},
    async save(id,payload){validSession(id);return run('save',payload,id);},
    async saveProfile(id,payload){validSession(id);return run('save-profile',payload,id);},
    async workspace(id){validSession(id);return run('workspace-state',undefined,id);},
    async editWorkspace(id,command){validSession(id);return run('workspace-edit',command,id);},
    async liveContext(id){validSession(id);return run('live-context',undefined,id);},
    async livePending(){const result=await job('live-pending');return result.sessions;},
    async saveLive(id,payload){validSession(id);return run('live-save',payload,id);},
  };
}
