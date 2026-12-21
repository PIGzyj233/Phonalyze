(() => {
  const {at,clamp,note,time,midi}=Music;
  // Positive offsets move the take right on the reference timeline.
  // Score coarse shifts, then refine around the best one without stretching notes.
  function align(ref,take) {
    const step=Math.max(.08,Math.max(ref.duration,take.duration)/3500);
    function sample(t,hop) {
      return Float32Array.from({length:Math.ceil(t.duration/hop)},(_,i)=>at(t,i*hop)?.value||0);
    }
    function search(hop,from,to) {
      const a=sample(ref,hop), b=sample(take,hop);
      const possible=Math.min(a.filter(Boolean).length,b.filter(Boolean).length);
      if(possible*hop<.6)return null;
      let best=null;
      for(let d=from;d<=to;d++){
        let score=0, overlap=0;
        const end=Math.min(a.length-d,b.length);
        for(let i=Math.max(0,-d);i<end;i++){
          if(!b[i]||!a[i+d])continue;
          const delta=Math.abs(a[i+d]-b[i]);
          const err=Math.min(delta,Math.abs(delta-12)+.3);
          score+=1/(1+err*err)-.24;
          overlap++;
        }
        const quality=score/possible;
        if(overlap<.18*possible || quality<.1)continue;
        if(!best || quality>best.quality+1e-7 || (Math.abs(quality-best.quality)<1e-7 && Math.abs(d*hop)<Math.abs(best.offset)))
          best={offset:d*hop,quality};
      }
      return best;
    }
    const base=search(step,-Math.ceil(take.duration/step),Math.ceil(ref.duration/step));
    if(!base)return null;
    const fine=Math.max(.01,step/12);
    return (search(fine,Math.floor((base.offset-step*2)/fine),Math.ceil((base.offset+step*2)/fine))||base).offset;
  }
  function measure(ref,take) {
    let sum=0,hits=0,count=0;
    for(const f of take.frames) {
      if(!f.value)continue;
      const target=at(ref,take.offset+f.time)?.value;
      if(!target)continue;
      const err=Math.abs(f.value-target)*100;
      sum+=err;
      if(err<=50)hits++;
      count++;
    }
    return {count,seconds:count*take.hop,mean:count?sum/count:null,match:count?100*hits/count:null};
  }
  // Boost only the listening copy of a quiet vocal. Keep original WAV exports
  // untouched, leave headroom and cap gain to avoid amplifying background noise.
  function vocalPreview(samples,rate,original) {
    let peak=0;
    for(let i=0;i<samples.length;i++)peak=Math.max(peak,Math.abs(samples[i]));
    const gain=peak>.001?clamp(.92/peak,1,6):1;
    return gain===1 && original?original:Music.wave(samples,rate,null,null,gain);
  }
  globalThis.Duet={align,measure,vocalPreview};

  globalThis.createPractice=function({s,audio,studio,showDialog,toast,seek,play,render,showPitch,soundContext,download}){
    const $=id=>document.getElementById(id), dialog=$('dialog'), player=$('takeAudio');
    let keyWorker=null, mic=null, url=null, ctl=null, recordingRate=1, anchor=null, autoOffset=null;
    let listening='ref', keys=null, lastKey;
    function updateKey(){
      const seg=Tonality.at(keys,s.t);
      if(seg===lastKey)return;
      lastKey=seg;
      $('keyName').textContent=seg?seg.name:keys?'调性不明确':'分析中…';
      $('keyCount').textContent=keys?.length>1?'转调 '+(keys.length-1):'';
    }
    function load(track){
      clear();
      ctl?.abort();
      keyWorker?.terminate();
      keyWorker=null;
      keys=null; lastKey=null;
      updateKey();
      const finish=rows=>{
        track.chroma=rows;
        keys=Tonality.identify(rows);
        track.keys=keys;
        lastKey=null;
        updateKey();render();
      };
      if(track.chroma) {finish(track.chroma);return}
      // Built-in demos, older cache entries and browser imports.
      const script='('+initPitchEngine.toString()+')();onmessage=e=>postMessage(PitchEngine.chroma(e.data.samples,e.data.rate))';
      const workerUrl=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
      try{
        const worker=new Worker(workerUrl);
        keyWorker=worker;
        worker.onmessage=e=>{worker.terminate();if(keyWorker===worker)finish(e.data)};
        worker.onerror=()=>{worker.terminate();if(keyWorker===worker)finish([])};
        worker.postMessage({samples:track.samples,rate:track.sampleRate});
      }catch{finish([])}finally{URL.revokeObjectURL(workerUrl)}
    }
    $('keys').onclick=()=>{
      if(!keys)return toast('正在分析原曲调性');
      showDialog('调性与转调', '<p>按原曲和声估算大小调。位置精确到秒，短暂借用和弦可能不会标为转调。</p><div id="keyList"></div>');
      if(!keys.length)$('keyList').textContent='有效和声不足，暂时无法判断调性。';
      keys.forEach((seg,i)=>{
        const b=document.createElement('button');
        b.className='key-row';
        b.setAttribute('aria-current',seg===lastKey);
        b.innerHTML='<span>'+time(seg.start,false)+'</span><strong>'+seg.name+'</strong><small>'+(i?'转调':'起始调')+'</small>'+icon('play');
        b.onclick=()=>{dialog.close();showPitch();seek(seg.start)};
        $('keyList').append(b);
      });
    };

    function sync(force=false) {
      const take=s.take;
      if(!take||!url||audio.paused||audio.seeking) {player.pause();return}
      const t=(audio.currentTime-take.offset)/take.rate;
      if(t<0||t>=take.duration/take.rate){
        player.pause();
        if(listening==='take' && t>=take.duration/take.rate)audio.pause();
        return;
      }
      // Keep both clocks running during A/B switches. Repeated seeks before
      // metadata or during buffering can prevent a large imported WAV starting.
      if(!player.readyState)return;
      const rate=audio.playbackRate/take.rate;
      if(player.playbackRate!==rate)player.playbackRate=rate;
      if(force || (!player.seeking && (player.paused || Math.abs(player.currentTime-t)>.08)))player.currentTime=t;
      if(player.paused)player.play().catch(e=>{
        if(e.name!=='AbortError' && take===s.take){audio.pause();toast('无法播放对比录音，请检查音源')}
      });
    }
    function referenceLabel(){
      // The bottom stem selector can also be used while listening to the reference.
      const name=listening==='ref'?$('stems').querySelector('[aria-pressed=true]').textContent:'原曲';
      $('soloRef').textContent='只听'+name;
      $('soloRef').title='只播放参考歌曲的'+name;
    }
    function listen(mode){
      listening=mode;
      const reference=mode==='both'?+$('refVolume').value/100:mode==='ref'?1:0;
      studio.monitor.mix(reference,mode==='ref'?0:1);
      for(const b of $('listenModes').children)b.setAttribute('aria-pressed',b.dataset.listen===mode);
      referenceLabel();
    }
    function cueTake(){
      const take=s.take;
      if(!url||!take)return;
      const end=Math.min(s.track.duration,take.offset+take.duration);
      if(s.t<take.offset || s.t>=end-(audio.paused ? .05 : 0))seek(take.offset);
    }
    function changeSource(){
      const take=s.take;
      player.pause();
      if(url)URL.revokeObjectURL(url);
      const source=$('takeSource').value==='original'?take.original:take.preview;
      url=URL.createObjectURL(source);
      player.src=url;
    }
    function clear(){
      mic?.cancel();mic=null;anchor=null;
      listen('ref');
      player.pause();
      player.removeAttribute('src');player.load();
      if(url)URL.revokeObjectURL(url);
      url=null;s.take=null;
      document.body.classList.remove('singing');
      $('takePanel').hidden=true;
      $('duetStart').hidden=false;
      $('live').disabled=false;
      $('statsView').disabled=false;
    }
    function report(){
      const take=s.take;
      if(!take || mic)return;
      const stats=measure(s.track,take);
      $('duetStats').textContent=stats.count?'±50 ct 内 '+Math.round(stats.match)+'% · 平均偏差 '+Math.round(stats.mean)+' ct':'暂无重合音高';
      $('duetStats').title='仅统计两轨同时有音高的片段 · '+stats.seconds.toFixed(1)+' 秒';
    }
    function move(offset){
      const take=s.take;
      take.offset=clamp(Math.round(offset*1000)/1000,-take.duration,s.track.duration);
      $('duetOffset').value=take.offset.toFixed(3);
      report();sync(true);render();
    }
    function panel(take){
      s.take=take;
      $('takePanel').hidden=false;
      $('duetStart').hidden=true;
      $('takeName').textContent=take.name;
      $('takeName').title=take.name;
      $('duetStats').textContent='';
      $('duetStats').title='';
      $('live').disabled=true;
      if(!s.curve)$('curve').click();
      showPitch();
    }
    function review(preview,original){
      s.take.preview=preview;
      s.take.original=original;
      $('takeSource').hidden=!original;
      $('takeSource').value='voice';
      listen('take');
      changeSource();
      $('saveTake').hidden=!s.take.recorded;
      $('realign').disabled=autoOffset==null;
      move(s.take.offset);
    }
    function tick(){
      if(s.live)return;
      updateKey();
      const take=s.take;
      if(!take)return;
      const f=mic?take.frames.at(-1):at(take,s.t-take.offset);
      const target=at(s.track,mic&&f?take.offset+f.time:s.t);
      const delta=f?.value && target?.value?Math.round((f.value-target.value)*100):null;
      $('takePitch').textContent=note(f?.value,s.prefs);
      $('takeDelta').textContent=delta==null?'—':(delta>0?'+':'')+delta+' ct';
      $('takeDelta').classList.toggle('off',delta!=null && Math.abs(delta)>50);
      if(url)sync();
    }

    $('addTake').onclick=()=>{
      if(studio.isBusy()||!s.track)return toast('请等待当前导入完成');
      showDialog('导入演唱录音','<p>选取与当前歌曲同一版本的录音，按旋律自动对齐。清唱建议选原音，含伴奏时可先分离人声。</p><label class="pref">分析方式<select id="takeMode"><option value="dry">原音 · 清唱</option></select></label><div class="dialog-buttons"><button class="btn primary" id="pickTake">选择音频</button></div>');
      if(window.phonalyzeDesktop){
        $('takeMode').add(new Option('快速分离','dsp'));
        if(studio.modelReady())$('takeMode').add(new Option('AI 人声分离','mdx'));
      }
      $('pickTake').onclick=()=>$('takeFile').click();
    };
    $('takeFile').onchange=async e=>{
      const file=e.target.files[0],mode=$('takeMode')?.value;
      e.target.value='';
      if(!file||!mode||!dialog.open)return;
      const ref=s.track,job=new AbortController();
      ctl=job;
      const cancel=()=>{if(!dialog.open) job.abort()};
      audio.pause();
      showDialog('分析演唱录音','<p id="takeProgress">正在解码…</p><progress max="1"></progress><div class="dialog-buttons"><button id="abortTake" class="btn">取消</button></div>');
      $('abortTake').onclick=()=>dialog.close();
      dialog.addEventListener('close',cancel);
      try{
        const data=await studio.decode(file);
        job.signal.throwIfAborted();
        const info=await studio.run(data,mode,job.signal,p=>{
          if(!$('takeProgress'))return;
          $('takeProgress').textContent='分析中 '+Math.round(100*p)+'%';
          dialog.querySelector('progress').value=p;
        });
        if(job.signal.aborted||ref!==s.track||!dialog.open||!$('takeProgress'))return;
        const take={name:file.name,duration:data.duration,frames:info.frames,hop:info.hop,rate:1};
        Music.prepare(take,{...s.prefs,energy:false,minConfidence:0,cutoff:0});
        const pitched=take.frames.some(f=>f.value);
        if(!pitched && !info.voice)throw Error('未检测到演唱音高，请检查录音或更换分析方式');
        autoOffset=pitched?align(ref,take):null;
        take.offset=autoOffset??0;
        const source=info.voice?vocalPreview(info.voice,data.sampleRate):file;
        dialog.close();panel(take);review(source,info.voice?file:null);
        cueTake();
        if(!pitched)toast('分离后未识别出稳定音高，可切换到「导入原音」试听',5000);
        else toast(autoOffset==null?'未找到可靠匹配，请手动调整偏移':'已按旋律对齐，可微调偏移');
      }catch(err){
        if(!job.signal.aborted)showDialog('无法导入录音','<p id="takeError"></p>');
        if($('takeError'))$('takeError').textContent=err.message;
      }finally{dialog.removeEventListener('close',cancel);ctl=null}
    };

    function receive(f){
      if(!mic||audio.paused||audio.seeking)return;
      const take=s.take;
      if(anchor==null){
        anchor=f.time;
        take.offset=audio.currentTime;
      }
      const elapsed=f.time-anchor;
      take.hop=elapsed && take.frames.length===1?elapsed*recordingRate:take.hop;
      take.duration=elapsed*recordingRate;
      f.time=Math.max(0,take.duration-.03*recordingRate);
      f.value=f.y=midi(f.hz,s.prefs.tuning);
      if(f.value && f.confidence>.55) {
        take.low=Math.min(take.low??Infinity,Math.round(f.value));
        take.high=Math.max(take.high??-Infinity,Math.round(f.value));
      }
      take.frames.push(f);
      $('duetStats').textContent='录制中  '+time(elapsed,false)+' / 05:00';
      if(elapsed>=300)finish();
    }
    function finish(){
      if(!mic)return;
      const take=s.take, rate=soundContext().sampleRate;
      const samples=mic.finish().subarray(Math.round((anchor??0)*rate));
      mic=null;anchor=null;
      audio.pause();
      document.body.classList.remove('singing');
      $('statsView').disabled=false;
      if(take.duration<.1){clear();render();toast('录音过短');return}
      take.duration=samples.length/rate*take.rate;
      take.blob=Music.wave(samples,rate);
      autoOffset=take.offset;
      review(vocalPreview(samples,rate,take.blob));
      toast('已结束跟唱，可回放对比或保存干声');
    }
    $('sing').onclick=()=>{
      if(studio.isBusy()||!s.track)return toast('请等待当前导入完成');
      audio.pause();
      showDialog('实时跟唱','<p>从当前播放位置开始。建议戴耳机，有分轨时可先切到伴奏。麦克风不会回放到扬声器。</p><label class="pref">回声消除（外放时推荐，戴耳机可关闭）<input type="checkbox" id="cancelEcho" checked></label><p>暂停、跳转或变速会结束本次跟唱。最长 5 分钟，录音仅暂存在内存，关闭对比或切歌前可保存 WAV。</p><div class="dialog-buttons"><button class="btn primary" id="startSing">开启麦克风并播放</button></div>');
      $('startSing').onclick=async e=>{
        const button=e.currentTarget,ref=s.track;
        button.disabled=true;
        try{
          const cancelEcho=$('cancelEcho').checked;
          const ctx=soundContext();
          await ctx.resume();
          const input=await openMic(ctx,receive,finish,cancelEcho);
          if(!dialog.open||button!==$('startSing')||ref!==s.track){input.cancel();return}
          dialog.close();
          if(s.t>=ref.duration-.005 || s.b!=null && s.t>=s.b)seek(s.a??0);
          recordingRate=audio.playbackRate;
          panel({name:'实时跟唱',recorded:true,rate:recordingRate,frames:[],duration:0,hop:.02,offset:s.t});
          mic=input;anchor=null;
          $('statsView').disabled=true;
          document.body.classList.add('singing');
          await play();
          if(audio.paused)finish();
        }catch{
          if(mic)clear();
          const mac=window.phonalyzeDesktop?.platform==='macos';
          if(button===$('startSing'))showDialog('无法开启麦克风',mac?
            '<p>请在「系统设置 → 隐私与安全性 → 麦克风」中允许 Phonalyze，并检查输入设备。</p>':
            '<p>请检查系统麦克风权限和输入设备。</p>');
        }
      };
    };
    $('endSing').onclick=finish;
    $('saveTake').onclick=()=>download(s.take.blob,'wav','跟唱 - '+s.track.name);
    $('listenModes').onclick=e=>{
      const mode=e.target.dataset.listen;
      if(!mode || !url)return;
      if(mode==='ref' && listening!=='ref')studio.monitor.switchTo('mix');
      if(mode!=='ref' || audio.paused)cueTake();
      listen(mode);
      if(audio.paused)play();
    };
    $('stems').addEventListener('click',e=>{
      if(!url || !e.target.dataset.stem)return;
      referenceLabel();
      if(listening==='take')toast('当前只听自己，点击「合听」可同时听到'+e.target.textContent);
    });
    $('takeSource').onchange=()=>{
      changeSource();
      if(listening==='ref')listen('take');
      cueTake();
    };
    $('refVolume').oninput=e=>{
      const value=e.target.value+'%';
      e.target.style.setProperty('--percent',value);
      $('refPercent').textContent=value;
      listen(listening);
    };
    $('closeTake').onclick=()=>{clear();render()};
    $('duetOffset').onchange=e=>move(+e.target.value||0);
    $('earlier').onclick=()=>move(s.take.offset-.05);
    $('later').onclick=()=>move(s.take.offset+.05);
    $('realign').onclick=()=>move(autoOffset);
    $('takeName').onclick=()=>seek(s.take.offset);
    for(const event of ['pause','seeking','ratechange','ended','waiting']){
      audio.addEventListener(event,()=>{
        player.pause();
        if(mic && (event==='pause'||event==='ended'||anchor!=null))finish();
      });
    }
    audio.addEventListener('playing',()=>sync(true));
    audio.addEventListener('seeked',()=>sync(true));
    audio.addEventListener('timeupdate',()=>{if(url)sync()});
    player.addEventListener('loadedmetadata',()=>sync(true));
    player.addEventListener('error',()=>{
      if(!url || !player.error)return;
      audio.pause();
      toast('演唱音源无法播放，请更换音源或重新导入');
    });
    window.addEventListener('pagehide',()=>{mic?.cancel();mic=null;player.pause()});
    return {load,tick,finish,beforePlay(){if(listening==='take')cueTake()},refresh(){
      if(!s.take||mic)return;
      if(s.take.recorded){
        for(const f of s.take.frames)f.value=f.y=midi(f.hz,s.prefs.tuning);
      } else Music.prepare(s.take,{...s.prefs,energy:false,minConfidence:0,cutoff:0});
      report();
    }};
  };
})();
