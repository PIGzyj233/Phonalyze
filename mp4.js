// Non-fragmented H.264 + AAC MP4. Keep only the sample tables in memory.
// Each encoded packet is a chunk, so the two encoders may finish in any order.
function createMovieMux({width,height,fps,rate,samples,priming=0}) {
  const frames=Math.ceil(samples*fps/rate), packets=Math.ceil((samples+priming)/1024);
  const reserve=Math.ceil((8192+frames*20+packets*8)/4096)*4096;
  if(reserve>32*1024*1024 || samples>0xffffffff || priming<0 || priming>0xffffffff)throw Error('视频过长，请选择 A–B 片段');
  const bytes=(...xs)=>Uint8Array.from(xs);
  const u16=x=>bytes(x>>>8,x);
  const u32=x=>bytes(x>>>24,x>>>16,x>>>8,x);
  const ascii=t=>Uint8Array.from(t,c=>c.charCodeAt(0));
  const zeros=n=>new Uint8Array(n);
  const join=(...parts)=>{
    const data=zeros(parts.reduce((n,p)=>n+p.length,0));
    let i=0;
    for(const p of parts){data.set(p,i);i+=p.length}
    return data;
  };
  const box=(name,...parts)=>join(u32(8+parts.reduce((n,p)=>n+p.length,0)),ascii(name),...parts);
  const full=(name,flags,...p)=>box(name,u32(flags),...p);
  const ints=values=>{
    const data=zeros(values.length*4),view=new DataView(data.buffer);
    for(let i=0;i<values.length;i++)view.setUint32(i*4,values[i]);
    return data;
  };
  const matrix=ints([65536,0,0,0,65536,0,0,0,0x40000000]);
  const ftyp=box('ftyp',ascii('isom'),u32(512),ascii('isomiso2avc1mp41'));
  const track=()=>({sizes:[],offsets:[],keys:[],order:[],description:null});
  const v=track(),a=track();
  let pos=reserve;
  function add(video,chunk,config){
    const tr=video?v:a,desc=config?.description;
    if(desc){
      const info=new Uint8Array(desc);
      if(tr.description && (tr.description.length!==info.length || info.some((x,i)=>x!==tr.description[i])))
        throw Error('编码器参数发生变化，请重试或选择 720p');
      tr.description=info;
      if(video)tr.colors=config.colorSpace;
    }
    if(video){
      if(chunk.type==='key')v.keys.push(v.sizes.length+1);
      v.order.push(Math.round(chunk.timestamp*fps/1e6));
    }
    tr.offsets.push(pos);
    tr.sizes.push(chunk.byteLength);
    pos+=chunk.byteLength;
    if(pos>0xffffffff)throw Error('输出超过 4 GB，请降低分辨率或分段导出');
  }
  function avc(){
    const color=v.colors;
    const colr=color?.matrix==='bt709' ? box('colr',ascii('nclx'),u16(1),
      u16(color.transfer==='iec61966-2-1'?13:1),u16(1),bytes(color.fullRange?128:0)):zeros(0);
    return box('avc1',zeros(6),u16(1),zeros(16),u16(width),u16(height),
      u32(0x480000),u32(0x480000),u32(0),u16(1),zeros(32),u16(24),u16(65535),
      box('avcC',v.description),colr);
  }
  function aac(){
    const desc=(id,...parts)=>{
      const data=join(...parts);
      if(data.length>127)throw Error('AAC 配置过长');
      return join(bytes(id,data.length),data);
    };
    const asc=raw=>{
      if(!raw?.length || raw[0]!==3)return raw;
      // Unwrap AudioSpecificConfig (tag 0x05) when WebKit supplies a full ES_Descriptor (tag 0x03).
      let i=0;
      const size=()=>{
        let n=0;
        for(let k=0;k<4;k++){
          if(i>=raw.length)return -1;
          const b=raw[i++];
          n=(n<<7)|(b&127);
          if(!(b&128))return n;
        }
        return -1;
      };
      while(i<raw.length){
        const tag=raw[i++],len=size(),end=i+len;
        if(len<0||end>raw.length)throw Error('AAC 编码配置不完整');
        if(tag===3){
          if(i+3>end)throw Error('AAC 编码配置不完整');
          const flags=raw[i+2];i+=3;
          if(flags&0x80)i+=2;
          if(flags&0x40){if(i>=end)throw Error('AAC 编码配置不完整');i+=1+raw[i]}
          if(flags&0x20)i+=2;
          if(i>end)throw Error('AAC 编码配置不完整');
        }else if(tag===4){
          if(i+13>end)throw Error('AAC 编码配置不完整');
          i+=13;
        }else if(tag===5){
          if(!len||len>32)throw Error('AAC 编码配置无效');
          return raw.subarray(i,end);
        }else i=end;
      }
      throw Error('AAC 编码配置缺少音频参数');
    };
    const config=desc(4,bytes(0x40,0x15,0,0,0),u32(192000),u32(192000),desc(5,asc(a.description)));
    const esds=full('esds',0,desc(3,u16(2),bytes(0),config,desc(6,bytes(2))));
    return box('mp4a',zeros(6),u16(1),zeros(8),u16(2),u16(16),zeros(4),u32(rate*65536),esds);
  }
  function trak(video){
    const tr=video?v:a,id=video?1:2,step=video?90000/fps:1024,count=tr.sizes.length;
    // If an encoder uses B-frames, the sample table is in decoding order.
    // Make composition offsets non-negative, then trim that delay with an edit.
    const shift=video?v.order.reduce((max,p,i)=>Math.max(max,i-p),0):0;
    const offsets=[];
    if(shift)for(let i=0;i<count;i++){
      const delta=(v.order[i]+shift-i)*step;
      if(offsets.at(-1)===delta)offsets[offsets.length-2]++;
      else offsets.push(1,delta);
    }
    const tkhd=full('tkhd',7,zeros(8),u32(id),u32(0),u32(samples),zeros(12),
      u16(video?0:256),u16(0),matrix,u32(video?width*65536:0),u32(video?height*65536:0));
    const edts=box('edts',full('elst',0,u32(1),u32(samples),u32(video?shift*step:priming),u32(65536)));
    const mdhd=full('mdhd',0,zeros(8),u32(video?90000:rate),u32(count*step),u16(0x55c4),u16(0));
    const hdlr=full('hdlr',0,u32(0),ascii(video?'vide':'soun'),zeros(12),ascii(video?'Phonalyze Video':'Phonalyze Audio'),bytes(0));
    const dinf=box('dinf',full('dref',0,u32(1),full('url ',1)));
    const stbl=box('stbl',
      full('stsd',0,u32(1),video?avc():aac()),
      full('stts',0,u32(1),u32(count),u32(step)),
      shift?full('ctts',0,u32(offsets.length/2),ints(offsets)):zeros(0),
      video?full('stss',0,u32(v.keys.length),ints(v.keys)):zeros(0),
      full('stsc',0,ints([1,1,1,1])),
      full('stsz',0,u32(0),u32(count),ints(tr.sizes)),
      full('stco',0,u32(count),ints(tr.offsets)));
    const minf=box('minf',video?full('vmhd',1,zeros(8)):full('smhd',0,u32(0)),dinf,stbl);
    return box('trak',tkhd,edts,box('mdia',mdhd,hdlr,minf));
  }
  function finish(){
    if(v.description?.[0]!==1 || !a.description?.length || v.keys[0]!==1)throw Error('缺少 H.264 或 AAC 编码信息');
    if(v.sizes.length!==frames || a.sizes.length!==packets || new Set(v.order).size!==frames ||
      v.order.some(i=>i<0||i>=frames))throw Error('编码帧数不完整，请降低帧率重试');
    const mvhd=full('mvhd',0,zeros(8),u32(rate),u32(samples),u32(65536),u16(256),zeros(10),matrix,zeros(24),u32(3));
    const moov=box('moov',mvhd,trak(true),trak(false));
    const pad=reserve-ftyp.length-moov.length-16;
    if(pad<0)throw Error('视频索引超出预留空间');
    return join(ftyp,moov,box('free',zeros(pad)),u32(pos-reserve+8),ascii('mdat'));
  }
  return {reserve,frames,packets,add,finish};
}
if(typeof module!=='undefined')module.exports=createMovieMux;
