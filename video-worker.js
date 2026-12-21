// One shared gain for both channels and the entire selection. Leave 1 dB of
// headroom for AAC reconstruction without compressing or boosting quiet tracks.
function movieAudio({sampleRate,start,end,mix,vocal,source,stereo}){
  const rate=sampleRate===44100?44100:48000;
  const samples=Math.max(1,Math.round((end-start)*rate));
  const planes=source==='voice'?[vocal,vocal]:stereo||[mix,mix];
  const subtract=source==='backing'?vocal:null;
  const origin=start*sampleRate;
  const last=Math.min(mix.length-1,Math.ceil(origin+(samples-1)*sampleRate/rate));
  let peak=0;
  for(let i=Math.floor(origin);i<=last;i++){
    const sub=subtract?subtract[i]:0;
    peak=Math.max(peak,Math.abs(planes[0][i]-sub),Math.abs(planes[1][i]-sub));
  }
  const gain=Math.min(1,10**(-1/20)/(peak||1));
  function packet(index){
    const data=new Float32Array(2048);
    const count=Math.min(1024,samples-index);
    for(let j=0;j<count;j++){
      const pos=origin+(index+j)*sampleRate/rate;
      const p=Math.min(last,Math.floor(pos)),q=Math.min(last,p+1),frac=pos-p;
      const sub=subtract?subtract[p]+frac*(subtract[q]-subtract[p]):0;
      for(let ch=0;ch<2;ch++){
        const s=planes[ch];
        data[ch*1024+j]=(s[p]+frac*(s[q]-s[p])-sub)*gain;
      }
    }
    return data;
  }
  return {rate,samples,packet};
}

// A deterministic offline export. Render one video frame per output time and
// feed the AAC encoder complete 1024-sample packets on the same audio clock.
async function encodeMovie(project,sink,progress){
  const {width,height,fps,start,platform,aacFallback}=project;
  const mac=platform==='macos';
  const {rate,samples,packet}=movieAudio(project);
  const audioConfig={codec:'mp4a.40.2',sampleRate:rate,numberOfChannels:2,bitrate:192000,aac:{format:'aac'}};
  const bitrate=Math.round((height*width/2073600)*(fps===60?15:10)*1e6);
  let videoConfig;
  if(typeof VideoEncoder==='undefined'||typeof OffscreenCanvas==='undefined')
    throw Error(mac?'当前系统缺少视频离线编码支持，请确认系统为 macOS 14 或更高版本':
      '当前环境缺少离线编码支持，请更新 WebView2 或使用新版 Edge / Chrome');
  for(const codec of ['avc1.64002a','avc1.4d002a','avc1.42002a']){
    const config={codec,width,height,framerate:fps,bitrate,latencyMode:'quality',avc:{format:'avc'}};
    if((await VideoEncoder.isConfigSupported(config)).supported){videoConfig=config;break}
  }
  if(!videoConfig)throw Error(mac?'当前设备不支持此 H.264 规格，请尝试 720p、30 帧':
    '当前设备不支持此 H.264 规格，请尝试 720p、30 帧或更新 WebView2');
  // On macOS desktop, always encode AAC via native AudioToolbox so priming delay
  // and AudioSpecificConfig stay consistent across macOS 14–27+ WebKit versions.
  const useNativeAac=!!aacFallback;
  const webAudio=!useNativeAac&&typeof AudioEncoder!=='undefined'&&(await AudioEncoder.isConfigSupported(audioConfig)).supported;
  if(!useNativeAac&&!webAudio)
    throw Error(mac?'当前系统未提供 WebCodecs AAC 编码器，请使用 macOS 桌面版 Phonalyze':
      '系统未提供 AAC 编码器，请检查 Windows 媒体组件并更新 WebView2');
  const nativeAac=useNativeAac?await sink('aac-begin',rate):null;
  const mux=createMovieMux({width,height,fps,rate,samples,priming:nativeAac?.priming||0});
  const canvas=new OffscreenCanvas(width,height);
  const draw=createVideoScene(canvas,project,project.art);
  let parts=[],size=0,error,videoCount=0;
  function fail(e){error??=e}
  function output(video){
    return (chunk,metadata)=>{
      if(error)return;
      try{
        mux.add(video,chunk,metadata?.decoderConfig);
        const bytes=new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);parts.push(bytes);size+=bytes.length;
        if(video)videoCount++;
      }catch(e){fail(e)}
    };
  }
  function consumeNativeAac(packed){
    if(!packed?.byteLength)return;
    const view=new DataView(packed.buffer,packed.byteOffset,packed.byteLength);
    for(let off=0;off<packed.byteLength;){
      const len=view.getUint32(off,true);off+=4;
      const chunk=packed.subarray(off,off+len);off+=len;
      mux.add(false,{byteLength:len},{description:nativeAac.description});
      parts.push(chunk);size+=len;
    }
  }
  async function write(){
    if(!size)return;
    const data=new Uint8Array(size);
    let offset=0;
    for(const p of parts){data.set(p,offset);offset+=p.length}
    parts=[];size=0;
    await sink('append',data);
  }
  const video=new VideoEncoder({output:output(true),error:fail});
  const audio=webAudio?new AudioEncoder({output:output(false),error:fail}):null;
  // Waiting for dequeue rather than a display refresh also works minimized.
  async function space(encoder,max){
    while(encoder.encodeQueueSize>max && !error){
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timeout);encoder.removeEventListener('dequeue',done);resolve()};
        const timeout=setTimeout(done,500);
        encoder.addEventListener('dequeue',done,{once:true});
      });
    }
    if(error)throw error;
  }
  // Batch stereo f32 frames (~0.75 s) per AudioToolbox IPC call on macOS desktop.
  const aacBatchCap=32768;
  let aacBatch=nativeAac?new Float32Array(aacBatchCap*2):null,aacFill=0;
  async function sendAacBatch(){
    if(!aacFill)return;
    const slice=new Uint8Array(aacBatch.buffer,0,aacFill*8).slice();
    aacFill=0;
    consumeNativeAac(await sink('aac-chunk',slice));
  }
  try{
    video.configure(videoConfig);
    if(audio)audio.configure(audioConfig);
    await sink('begin',mux.reserve);
    let pcm=0,last=-Infinity;
    for(let i=0;i<mux.frames;i++){
      await space(video,6);
      if(size>1024*1024)await write();
      while(pcm<samples && pcm<(i+1)*rate/fps){
        const data=packet(pcm);
        if(audio){
          await space(audio,12);
          const block=new AudioData({format:'f32-planar',sampleRate:rate,numberOfFrames:1024,numberOfChannels:2,
            timestamp:Math.round(pcm*1e6/rate),data,transfer:[data.buffer]});
          try{audio.encode(block)}finally{block.close()}
        }else{
          const count=Math.min(1024,samples-pcm);
          for(let j=0;j<count;j++){
            aacBatch[aacFill*2]=data[j];
            aacBatch[aacFill*2+1]=data[1024+j];
            aacFill++;
            if(aacFill===aacBatchCap)await sendAacBatch();
          }
        }
        pcm+=1024;
      }
      const us=Math.round(i*1e6/fps);
      draw(start+i/fps);
      const frame=new VideoFrame(canvas,{timestamp:us,duration:Math.round((i+1)*1e6/fps)-us});
      try{video.encode(frame,{keyFrame:i%(fps*2)===0})}finally{frame.close()}
      if(performance.now()-last>240){
        last=performance.now();progress(videoCount,mux.frames);
      }
    }
    if(audio)await Promise.all([audio.flush(),video.flush()]);
    else{
      await sendAacBatch();
      const [tail]=await Promise.all([sink('aac-flush',new Uint8Array(0)),video.flush()]);
      consumeNativeAac(tail);
    }
    if(error)throw error;
    await write();
    const header=mux.finish();
    progress(mux.frames,mux.frames);
    await sink('finish',header);
  }catch(e){throw error||e}
  finally{
    if(video.state!=='closed')video.close();
    if(audio&&audio.state!=='closed')audio.close();
    project.art?.close();
  }
}

function runMovieWorker(){
  let ack;
  function sink(type,data){
    return new Promise(resolve=>{
      ack=resolve;
      const transfer=data?.buffer?[data.buffer]:[];
      postMessage({type,data},transfer);
    });
  }
  onmessage=async e=>{
    if(e.data==='ack'){ack?.();ack=null;return}
    if(e.data?.type==='ack'){ack?.(e.data.data);ack=null;return}
    try{
      await encodeMovie(e.data,sink,(count,total)=>postMessage({type:'progress',count,total}));
    }catch(err){
      postMessage({type:'error',message:err.message||String(err)});
    }
  };
}
if(typeof module!=='undefined')module.exports=movieAudio;
