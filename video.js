// Snapshot just the analysis and selected sound. No DOM, playback speed,
// monitor gain, microphone stream or metronome is captured.
function filmProject(song,settings,lyrics,options,preview=false){
  const {duration,frames,notes,low,high,hop,keys}=song;
  const {clip,layout,size,fps,source}=options;
  const wide=layout==='wide',long=size===1080?1920:1280;
  const {buffer}=song;
  if(source!=='original'&&!song.voice)throw Error('请先分离人声和伴奏');
  if(clip && !(clip[0]>=0 && clip[1]>clip[0] && clip[1]<=duration))throw Error('A–B 片段超出歌曲范围');
  const track={duration,frames,notes,low,high,hop,keys:keys||[]};
  // Filter changes mutate frames in place. Freeze them before the first await,
  // retaining only the fields that will actually be drawn by the worker.
  if(!preview){
    track.frames=frames.map(({time,value,y,hz})=>({time,value,y,hz}));
    track.notes=notes.map(({start,end,n,confidence})=>({start,end,n,confidence}));
  }
  return {
    track,prefs:{...settings,showConfidence:options.confidence??settings.showConfidence},stats:summarizePitch(track),
    title:options.title.trim()||song.title||song.name,artist:options.artist.trim(),
    bpm:song.bpm,lines:options.lyrics?lyrics.lines:[],delay:lyrics.delay,
    showSpectrum:options.spectrum,melody:!!song.demo,
    mix:song.samples,vocal:song.voice,sampleRate:song.sampleRate,
    stereo:source!=='voice' && buffer?.numberOfChannels===2?
      [buffer.getChannelData(0),buffer.getChannelData(1)]:null,
    start:clip?clip[0]:0,end:clip?clip[1]:duration,
    width:wide?long:size,height:wide?size:long,fps,source
  };
}

function createVideoExporter({s,lyrics,toast,hideMenus,soundContext,pauseReference}){
  const $=id=>document.getElementById(id),card=$('renderJob');
  const native=!!window.phonalyzeDesktop;
  const mac=window.phonalyzeDesktop?.platform==='macos'||/Mac/i.test(navigator.platform||'');
  let active=null,renderedPath='';
  function defaults(song,lyric){
    return {title:song.title||song.name,artist:song.artist||'',layout:'wide',size:1080,fps:30,
      source:'original',spectrum:s.spectrum,lyrics:lyric.visible,cover:!!song.cover,confidence:s.prefs.showConfidence};
  }
  async function artwork(song){
    if(!song.cover)return null;
    const image=new Image();
    image.src=song.cover;
    try{await image.decode();return image}catch{return null}
  }
  function available(){
    if(active){toast('视频正在生成中');return false}
    if(!s.track||s.live||document.body.classList.contains('singing')){
      toast('请先结束录音并载入歌曲');return false;
    }
    return true;
  }
  const workspace=createVideoWorkspace({s,lyrics,toast,hideMenus,soundContext,pauseReference,
    defaults,artwork,exportMovie(song,lyric,opts){
      if(available())start(song,lyric,opts);
    }});

  async function command(job,action,n,data){
    const response=await fetch('/engine/movie/'+job.id+'/'+action+'/'+n,
      {method:'POST',headers:{'X-Phonalyze':'1'},body:data});
    const result=await response.text();
    if(!response.ok)throw Error(result);
    return result;
  }
  async function aacCommand(job,action,n,data){
    const response=await fetch('/engine/movie/'+job.id+'/'+action+'/'+n,
      {method:'POST',headers:{'X-Phonalyze':'1'},body:data});
    if(!response.ok)throw Error(await response.text());
    return action==='aac-begin'?response.json():response.arrayBuffer();
  }
  function status(kind,title,detail){
    card.hidden=false;
    card.dataset.state=kind;
    $('videoView').classList.toggle('exporting',kind==='rendering');
    $('filmStart').disabled=kind==='rendering';
    $('filmState').textContent=title;
    $('filmDetail').textContent=detail;
    $('filmCancel').textContent=kind==='rendering'?'取消':'关闭';
    $('filmCancel').disabled=false;
    $('filmCopy').hidden=$('filmShow').hidden=kind!=='done'||!native;
    $('filmProgress').hidden=kind!=='rendering';
  }
  function webSave(data,name){
    const url=URL.createObjectURL(new Blob(data,{type:'video/mp4'}));
    const link=document.createElement('a');
    link.download=name+'.mp4';link.href=url;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  async function dispose(job,error){
    if(job!==active||job.closing)return;
    job.closing=true;
    job.worker?.terminate();
    $('filmCancel').disabled=true;
    if(native && (job.started||job.aacStarted)){
      // Wait for an in-flight begin/append before dropping the temporary file.
      await job.pending?.catch(()=>{});
      if(job.started)await command(job,'cancel',0).catch(()=>{});
      if(job.aacStarted)await command(job,'aac-cancel',0).catch(()=>{});
    }
    active=null;
    if(error)status('error','视频生成失败',error.message||String(error));
    else status('cancelled','已取消视频生成',job.name);
  }
  $('filmCancel').onclick=()=>{
    if(active){if(!active.finishing)dispose(active);return}
    card.hidden=true;
  };
  $('filmShow').onclick=async()=>{
    try{
      const response=await fetch('/engine/movie/reveal',{method:'POST',headers:{'X-Phonalyze':'1'}});
      if(!response.ok)throw Error(await response.text());
    }catch(e){toast(e.message||'请复制视频路径后打开')}
  };
  $('filmCopy').onclick=async()=>{
    try{await navigator.clipboard.writeText(renderedPath);toast('已复制视频路径')}
    catch{
      const range=document.createRange();range.selectNodeContents($('filmDetail'));
      const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
      toast('已选中路径，请按 '+(mac?'⌘+C':'Ctrl+C')+' 复制');
    }
  };
  async function process(job,message){
    if(active!==job||job.closing)return;
    const {type,data}=message;
    if(type==='error')throw Error(message.message);
    if(type==='progress'){
      const {count,total}=message,p=count/total;
      const elapsed=(performance.now()-job.time)/1000;
      $('filmProgress').value=p;
      $('filmState').textContent=p>=1?'正在写入视频索引…':'生成视频  '+Math.floor(p*100)+'%';
      const eta=count>30&&p<1?' · 预计剩余 '+Music.time(elapsed*(1/p-1),false):'';
      $('filmDetail').textContent=job.name+' · '+count+' / '+total+' 帧'+eta;
      return;
    }
    let reply,transfer=[];
    if(type==='aac-begin'){
      job.aacStarted=true;
      const meta=await (job.pending=aacCommand(job,'aac-begin',data));
      const desc=new Uint8Array(meta.description);
      reply={description:desc,priming:meta.priming||0};
      transfer=[desc.buffer];
    }else if(type==='aac-chunk'){
      const buf=await (job.pending=aacCommand(job,'aac-chunk',job.aacSeq++,data));
      reply=new Uint8Array(buf);
      transfer=[buf];
    }else if(type==='aac-flush'){
      const buf=await (job.pending=aacCommand(job,'aac-flush',job.aacSeq));
      job.aacStarted=false;
      reply=new Uint8Array(buf);
      transfer=[buf];
    }else if(type==='begin'){
      job.started=true;
      if(native)await (job.pending=command(job,type,data,job.name));
    }else if(type==='append'){
      if(native)await (job.pending=command(job,type,job.seq++,data));
      else job.parts.push(new Blob([data]));
    }else if(type==='finish'){
      job.finishing=true;$('filmCancel').disabled=true;
      if(native)renderedPath=await command(job,type,job.seq,data);
      else webSave([data,...job.parts],job.name);
      job.worker.terminate();
      active=null;
      status('done',native?'分析视频已保存':'分析视频已生成',native?renderedPath:job.name+'.mp4');
      return;
    }
    if(!job.closing)job.worker.postMessage({type:'ack',data:reply},transfer);
  }
  async function start(song,lyric,opts){
    const id=crypto.getRandomValues(new Uint32Array(2));
    const job={id:(BigInt(id[0])<<32n|BigInt(id[1])).toString(),seq:0,aacSeq:0,parts:[],time:performance.now(),
      name:(opts.title.trim()||song.name).slice(0,62)+' - 音乐分析'+(opts.layout==='tall'?' 竖屏':'')+(opts.clip?' 片段':'')};
    active=job;
    status('rendering','正在准备分析视频…',job.name);
    $('filmProgress').value=0;
    try{
      const data=filmProject(song,s.prefs,lyric,opts);
      data.platform=window.phonalyzeDesktop?.platform||'';
      data.aacFallback=!!window.phonalyzeDesktop?.aacFallback;
      const art=opts.cover?await artwork(song):null;
      // Built-in and previously cached tracks can still be computing key/tempo.
      while((!song.keys||!song.tempoReady)&&performance.now()-job.time<10000&&active===job&&song===s.track)
        await new Promise(resolve=>setTimeout(resolve,50));
      if(active!==job)return;
      data.track.keys=song.keys||[];
      data.bpm??=song.bpm;
      if(art)data.art=await createImageBitmap(art);
      if(active!==job){data.art?.close();return}
      const code=[initMusic,initSpectrogram,createMovieMux,placeLabels,createVideoScene,movieAudio,encodeMovie,runMovieWorker]
        .map(fn=>fn.toString()).join('\n')+'\ninitMusic();initSpectrogram();runMovieWorker();';
      const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
      try{job.worker=new Worker(url)}finally{URL.revokeObjectURL(url)}
      job.worker.onmessage=e=>process(job,e.data).catch(err=>dispose(job,err));
      job.worker.onerror=e=>dispose(job,Error(e.message||'后台视频编码器停止工作'));
      job.worker.onmessageerror=()=>dispose(job,Error('视频任务数据传输失败'));
      job.worker.postMessage(data,data.art?[data.art]:[]);
    }catch(e){dispose(job,e)}
  }
  return {workspace,quick(){
    if(!available())return;
    const lyric=lyrics.snapshot();
    return start(s.track,lyric,defaults(s.track,lyric));
  }};
}
if(typeof module!=='undefined')module.exports=filmProject;
