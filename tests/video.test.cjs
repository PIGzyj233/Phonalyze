const test=require('node:test');
const assert=require('node:assert/strict');
const mux=require('../mp4.js');
const project=require('../video.js');
const audio=require('../video-worker.js');
const {readMovieTime,movieRange}=require('../video-studio.js');
require('../music.js');
require('../insights.js');

function song(){
  const left=Float32Array.of(.1,.4,.5,.1,-.25,.25);
  const right=Float32Array.of(.2,-.2,.3,.4,.125,-.5);
  return {
    name:'artist - title',title:'曲名',artist:'歌手',duration:6/44100,sampleRate:44100,
    samples:left.map((x,i)=>(x+right[i])/2),voice:Float32Array.of(.05,.1,.25,.05,-.125,0),
    frames:[{time:0,hz:440,value:69,y:69}],low:69,high:69,hop:.016,
    notes:[{start:0,end:6/44100,n:69,confidence:.92}],keys:[{start:0,name:'C 大调'}],
    buffer:{numberOfChannels:2,getChannelData:c=>[left,right][c]},
  };
}
const opts={title:'',artist:' 歌手 ',layout:'wide',size:1080,fps:30,source:'original',lyrics:true,spectrum:true};
const lyric={lines:[{start:0,end:100,text:'一',words:[]}],delay:110};
const selected=source=>project(song(),{},lyric,{...opts,source,clip:[1/44100,3/44100]});
function close(x,y){assert.ok(Math.abs(x-y)<1e-6,x+' ≠ '+y)}

test('independent video timeline accepts timestamps and seconds, including Chinese punctuation',()=>{
  for(const entry of ['01:07.40','1：07,4','67.4',' 67.400 '])close(readMovieTime(entry),67.4);
  assert.equal(readMovieTime('02:04.40'),124.4);
  for(const entry of ['','1:60','-1','NaN','00:00:1','2.4s'])assert.ok(Number.isNaN(readMovieTime(entry)));
});
test('video trim validates endpoints without changing the practice selection',()=>{
  const loop=[1,5];
  assert.deepEqual(movieRange(12,loop,0,4.9),[4.9,5]);
  assert.deepEqual(movieRange(11.999,loop,1,12),[1,11.999]);
  assert.deepEqual(loop,[1,5]);
  for(const t of [NaN,-1,4.91,5,10])assert.equal(movieRange(12,loop,0,t),null);
  assert.equal(movieRange(12,loop,1,12.2),null);
});

test('movie snapshot freezes the displayed pitch and uses MP3 tags, timing and chosen layers',()=>{
  const s=song(),prefs={notation:'sharp',showConfidence:true};
  const data=project(s,prefs,lyric,opts);
  s.frames[0].y=s.frames[0].value=0;
  s.notes[0].n=48;
  prefs.showConfidence=false;
  assert.deepEqual([data.width,data.height,data.fps,data.start,data.end],[1920,1080,30,0,s.duration]);
  assert.deepEqual([data.title,data.artist,data.lines[0].text,data.delay],['曲名','歌手','一',110]);
  assert.deepEqual([data.track.frames[0].value,data.track.frames[0].y,data.track.notes[0].n],[69,69,69]);
  assert.equal(data.stats.ranked[0].n,69);
  assert.equal(data.prefs.showConfidence,true);
  const alternate=project(s,prefs,lyric,{...opts,layout:'tall',size:720,fps:60,title:' 片段 ',lyrics:false,spectrum:false,confidence:true});
  assert.deepEqual([alternate.width,alternate.height,alternate.fps,alternate.title],[720,1280,60,'片段']);
  assert.deepEqual(alternate.lines,[]);
  assert.equal(alternate.showSpectrum,false);
  assert.equal(alternate.prefs.showConfidence,true);
  delete s.voice;
  assert.throws(()=>project(s,prefs,lyric,{...opts,source:'backing'}),/分离/);
  assert.throws(()=>project(s,prefs,lyric,{...opts,clip:[4,3]}),/A–B/);
});

test('A–B cuts to sample boundaries. Stereo original, isolated voice and backing have separate routing',()=>{
  for(const [source,expected] of [
    ['original',[.4,.5,-.2,.3]],['voice',[.1,.25,.1,.25]],['backing',[.3,.25,-.3,.05]]
  ]){
    const {samples,rate,packet}=audio(selected(source));
    assert.equal(samples,2);
    assert.equal(rate,44100);
    const a=packet(0);
    [0,1,1024,1025].forEach((index,i)=>close(a[index],expected[i]));
    assert.ok(a.slice(2,1024).every(x=>x===0) && a.slice(1026).every(x=>x===0));
  }
});

test('one consistent gain handles overs and subtraction without clipping or boosting quiet audio',()=>{
  const source=selected('backing');
  source.stereo[0][1]=1.8;
  const a=audio(source).packet(0);
  close(a[0],10**(-1/20));
  close(a[1]/a[0],.25/1.7);
  close(a[1024]/a[0],-.3/1.7);
  source.stereo[0][1]=.4;
  source.stereo[0][4]=2.2; // outside the selected region
  close(audio(source).packet(0)[0],.3);
});

test('a mono 24 kHz demo is resampled to 48 kHz and padded only at the last AAC packet',()=>{
  const mix=Float32Array.from({length:514},(_,i)=>i/1024);
  const {rate,samples,packet}=audio({sampleRate:24000,mix,start:0,end:mix.length/24000,source:'original'});
  assert.equal(rate,48000);
  assert.equal(samples,1028);
  const start=packet(0),end=packet(1024);
  close(start[1],1/2048);close(start[1024+1],1/2048);
  close(end[0],.5);close(end[3],513/1024);close(end[4],0);
});

// Read the ISO BMFF box sizes independently of the writer. Fake encoder chunks
// let us exercise reordered frames and invalid output on Node without WebCodecs.
function boxes(data){
  const result=[];
  for(let i=0;i<data.length;){
    const n=data.readUInt32BE(i);
    assert.ok(n>=8 && i+n<=data.length);
    result.push({type:data.toString('ascii',i+4,i+8),body:data.subarray(i+8,i+n)});
    i+=n;
  }
  return result;
}
function child(data,...names){
  return names.reduce((node,name)=>boxes(node).find(b=>b.type===name).body,data);
}
function ints(data){return Array.from({length:data.length/4},(_,i)=>data.readUInt32BE(4*i))}
const settings={width:1920,height:1080,fps:30,rate:44100,samples:4410};
function fake(order=[0,1,2]){
  const m=mux(settings);
  for(let i=0;i<m.packets;i++){
    if(i<order.length)m.add(true,{type:i?'delta':'key',timestamp:Math.round(order[i]*1e6/30),byteLength:7},{description:Uint8Array.of(1,100,0,42)});
    m.add(false,{byteLength:4},{description:Uint8Array.of(18,16)});
  }
  return m;
}
test('fast-start MP4 indexes interleaved H.264/AAC samples and trims packet padding',()=>{
  const m=fake();
  assert.deepEqual([m.frames,m.packets],[3,5]);
  const header=Buffer.from(m.finish());
  assert.equal(header.length,m.reserve);
  const top=boxes(Buffer.concat([header,Buffer.alloc(41)]));
  assert.deepEqual(top.map(b=>b.type),['ftyp','moov','free','mdat']);
  const moov=top[1].body;
  const [video,sound]=boxes(moov).filter(b=>b.type==='trak').map(b=>b.body);
  const vs=child(video,'mdia','minf','stbl'),as=child(sound,'mdia','minf','stbl');
  assert.deepEqual(ints(child(moov,'mvhd')).slice(3,5),[44100,4410]);
  assert.deepEqual(ints(child(vs,'stco')).slice(2).map(n=>n-m.reserve),[0,11,22]);
  assert.deepEqual(ints(child(as,'stco')).slice(2).map(n=>n-m.reserve),[7,18,29,33,37]);
  assert.deepEqual(ints(child(vs,'stts')),[0,1,3,3000]);
  assert.deepEqual(ints(child(as,'stts')),[0,1,5,1024]);
  assert.deepEqual(ints(child(sound,'edts','elst')),[0,1,4410,0,65536]);
  assert.equal(boxes(vs).some(b=>b.type==='ctts'),false);
});
test('B-frames use composition offsets and an edit to preserve original timestamps',()=>{
  const header=Buffer.from(fake([0,2,1]).finish());
  const video=child(header.subarray(0,-8),'moov','trak');
  assert.deepEqual(ints(child(video,'edts','elst')),[0,1,4410,3000,65536]);
  assert.deepEqual(ints(child(video,'mdia','minf','stbl','ctts')),[0,3,1,3000,1,6000,1,0]);
});
test('AAC priming delay extends packet count and trims leading silence via elst',()=>{
  const m=mux({...settings,priming:2112});
  assert.deepEqual([m.frames,m.packets],[3,7]);
  for(let i=0;i<m.packets;i++){
    if(i<m.frames)m.add(true,{type:i?'delta':'key',timestamp:Math.round(i*1e6/30),byteLength:7},{description:Uint8Array.of(1,100,0,42)});
    m.add(false,{byteLength:4},{description:Uint8Array.of(18,16)});
  }
  const header=Buffer.from(m.finish());
  const [,sound]=boxes(child(header.subarray(0,-8),'moov')).filter(b=>b.type==='trak').map(b=>b.body);
  assert.deepEqual(ints(child(sound,'mdia','minf','stbl','stts')),[0,1,7,1024]);
  assert.deepEqual(ints(child(sound,'edts','elst')),[0,1,4410,2112,65536]);
});
test('mux rejects incomplete, duplicate or out-of-range frames and excessive files',()=>{
  for(const order of [[0],[0,2,2],[0,1,3]])assert.throws(()=>fake(order).finish(),/帧数/);
  assert.throws(()=>mux(settings).finish(),/编码信息/);
  assert.throws(()=>mux({...settings,samples:2**32}),/过长/);
  assert.throws(()=>mux(settings).add(true,{byteLength:2**32,timestamp:0}),/4 GB/);
  assert.throws(()=>fake().add(false,{byteLength:4},{description:Uint8Array.of(1)}),/参数/);
});

test('mux unwraps ES_Descriptor audio descriptions to raw AudioSpecificConfig',()=>{
  const appleEsds=Uint8Array.of(
    0x03,0x80,0x80,0x80,0x22,0x00,0x00,0x00,
    0x04,0x80,0x80,0x80,0x14,0x40,0x15,0x00,0x00,0x00,0x00,0x02,0xee,0x00,0x00,0x02,0xee,0x00,
    0x05,0x80,0x80,0x80,0x02,0x12,0x10,
    0x06,0x80,0x80,0x80,0x01,0x02
  );
  const compactEsds=Uint8Array.of(
    0x03,0x19,0x00,0x02,0x00,0x04,0x11,0x40,0x15,0x00,0x00,0x00,0x00,0x02,0xee,0x00,0x00,0x02,0xee,0x00,
    0x05,0x02,0x12,0x10,0x06,0x01,0x02
  );
  const build=desc=>{
    const m=mux(settings);
    for(let i=0;i<m.packets;i++){
      if(i<m.frames)m.add(true,{type:i?'delta':'key',timestamp:Math.round(i*1e6/30),byteLength:7},{description:Uint8Array.of(1,100,0,42)});
      m.add(false,{byteLength:4},{description:desc});
    }
    return Buffer.from(m.finish());
  };
  const expected=build(Uint8Array.of(0x12,0x10));
  assert.deepEqual(build(appleEsds),expected);
  assert.deepEqual(build(compactEsds),expected);
  assert.throws(()=>build(appleEsds.subarray(0,20)),/AAC 编码配置/);
});

test('macOS desktop always prefers native AudioToolbox AAC even when WebCodecs AudioEncoder is available',async()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const vm=require('node:vm');
  const runEncode=async aacFallback=>{
    let webAudioChecked=false,webAudioCreated=false;
    const calls=[];
    const pack=n=>{
      const buf=new Uint8Array(n*8),view=new DataView(buf.buffer);
      for(let i=0;i<n;i++){view.setUint32(i*8,4,true);buf.set([1,2,3,4],i*8+4)}
      return buf;
    };
    const sandbox={
      Float32Array,Uint8Array,DataView,Promise,Math,Error,Set,Array,Number,Object,performance,setTimeout,clearTimeout,
      OffscreenCanvas:class{constructor(w,h){this.width=w;this.height=h}},
      VideoFrame:class{constructor(_c,{timestamp}){this.timestamp=timestamp}close(){}},
      AudioData:class{constructor(init){this.init=init}close(){}},
      VideoEncoder:class{
        static async isConfigSupported(){return {supported:true}}
        constructor({output}){this._output=output;this.encodeQueueSize=0;this.state='unconfigured'}
        configure(){this.state='configured'}
        encode(frame,{keyFrame}){
          this._output({type:keyFrame?'key':'delta',timestamp:frame.timestamp,byteLength:7,copyTo:b=>b.fill(9)},
            {decoderConfig:{description:Uint8Array.of(1,100,0,42)}});
        }
        async flush(){}
        close(){this.state='closed'}
      },
      AudioEncoder:class{
        static async isConfigSupported(){webAudioChecked=true;return {supported:true}}
        constructor({output}){webAudioCreated=true;this._output=output;this.encodeQueueSize=0;this.state='unconfigured'}
        configure(){this.state='configured'}
        encode(){
          this._output({byteLength:4,copyTo:b=>b.fill(5)},{decoderConfig:{description:Uint8Array.of(0x12,0x10)}});
        }
        async flush(){}
        close(){this.state='closed'}
      },
      createVideoScene:()=>()=>{},
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../mp4.js'),'utf8'),sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../video-worker.js'),'utf8'),sandbox);
    const mix=new Float32Array(4410);
    let header;
    await sandbox.encodeMovie(
      {width:1280,height:720,fps:30,start:0,end:0.1,sampleRate:44100,mix,source:'original',platform:'macos',aacFallback},
      async(type,data)=>{
        calls.push(type);
        if(type==='aac-begin')return {description:Uint8Array.of(0x12,0x10),priming:2112};
        if(type==='aac-chunk')return new Uint8Array(0);
        if(type==='aac-flush')return pack(Math.ceil((4410+2112)/1024));
        if(type==='finish')header=Buffer.from(data);
      },
      ()=>{}
    );
    return {webAudioChecked,webAudioCreated,calls,header};
  };

  const native=await runEncode(true);
  assert.equal(native.webAudioChecked,false);
  assert.equal(native.webAudioCreated,false);
  assert.ok(native.calls.includes('aac-begin') && native.calls.includes('aac-flush'));
  const [,sound]=boxes(child(native.header.subarray(0,-8),'moov')).filter(b=>b.type==='trak').map(b=>b.body);
  assert.deepEqual(ints(child(sound,'edts','elst')),[0,1,4410,2112,65536]);

  const web=await runEncode(false);
  assert.equal(web.webAudioChecked,true);
  assert.equal(web.webAudioCreated,true);
  assert.equal(web.calls.includes('aac-begin'),false);
});

test('short, dense and top-row video notes retain distinct two-line labels',()=>{
  const {placeLabels}=require('../video-scene.js');
  for(const pixels of [155,145]){
    const blocks=[69,71,72,71,72,74,72,69].map((n,i)=>({n,start:i*.08,end:(i+1)*.08}));
    placeLabels(blocks,0,8,pixels,29,n=>310+(74-n)*10,10,37,240,688,45);
    for(const [i,b] of blocks.entries()){
      assert.ok(b.labelY>=262.5 && b.labelY<=665.5);
      for(const other of blocks.slice(0,i)){
        assert.ok((b.labelTime-other.labelTime)*pixels>=57.99 || Math.abs(b.labelY-other.labelY)>=45);
      }
    }
  }
});
