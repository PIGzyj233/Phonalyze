// Draw against song time, never wall-clock time. The preview, offline worker
// and frame tests use this same renderer at every output resolution.
function createVideoScene(canvas,project,art,cache={}){
  const {track,prefs,mix,sampleRate,stats,lines,delay,title,artist,bpm,source,start,end}=project;
  const {at,lower,clamp,note,time}=Music;
  const {notes,frames,keys,low,high,duration}=track;
  const portrait=canvas.height>canvas.width;
  const W=portrait?1080:1920,H=portrait?1920:1080,scale=canvas.width/W;
  const c=canvas.getContext('2d',{alpha:false});
  const bg='#0b101d',white='#f5f5ff',ink='#111727',muted='#a4afc9';
  const mint='#64f8db',violet='#b9a3ff',gold='#ffcb85',line='#30394e';
  const axis=portrait?{x:48,y:308,w:984,h:828}:{x:60,y:192,w:1360,h:606};
  const rail=portrait?{x:48,y:1160,w:984,h:322}:{x:1442,y:192,w:418,h:606};
  const nx=n=>note(n,prefs);
  const range=Number.isFinite(low)?nx(low)+(low===high?'':' – '+nx(high)):'—';
  const vocalName=project.melody?'主旋律':'人声';
  const label=source==='voice'?vocalName:source==='backing'?'伴奏':'原曲';
  const ease=n=>.5-.5*Math.cos(Math.PI*clamp(n,0,1));
  const shade=(x,y,x2,y2,a,b)=>{
    const g=c.createLinearGradient(x,y,x2,y2);g.addColorStop(0,a);g.addColorStop(1,b);return g;
  };
  const curve=(x,y,w,h,r)=>{
    c.beginPath();c.roundRect(x,y,w,h,r);
  };
  function box(x,y,w,h,r,color,edge){
    curve(x,y,w,h,r);c.fillStyle=color;c.fill();
    if(edge){c.strokeStyle=edge;c.lineWidth=1.5;c.stroke()}
  }
  function fill(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
  function circle(x,y,r,color){c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill()}
  function clip(x,y,w,h,r=0){c.save();curve(x,y,w,h,r);c.clip()}
  function text(str,x,y,size,color=white,weight=600,align='left',limit=Infinity,mono=false){
    c.textAlign=align;c.textBaseline='middle';c.fillStyle=color;
    c.font=weight+' '+size+'px '+(mono?'Consolas,"SF Mono",Menlo,':'')+'"Segoe UI","Microsoft YaHei UI","Microsoft YaHei",-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif';
    if(isFinite(limit))c.fillText(str,x,y,limit);
    else c.fillText(str,x,y);
  }
  function logo(x,y,k=1){
    c.save();c.translate(x,y);c.scale(k,k);c.transform(1,0,-.17,1,0,0);
    [15,34,48,29,13].forEach((h,i)=>box(10*i,-h/2,6,h,3,i<2?mint:violet));
    c.restore();
    text('Phonalyze',x+62*k,y-1,38*k,white,720);
  }
  function cover(x,y,size,r){
    clip(x,y,size,size,r);
    if(art)c.drawImage(art,x,y,size,size);
    else{
      fill(x,y,size,size,shade(x,y,x+size,y+size,'#5d448f','#114858'));
      for(let i=0;i<30;i++){
        const h=size*(.1+.64*(Math.sin(.44*i)**2)*Math.sin(i*Math.PI/30));
        fill(x+i*size/30,y+size/2-h/2,size*.018,h,i%3?'#c3b6ff':'#87ffe9');
      }
    }
    c.restore();box(x,y,size,size,r,'#0000','#ffffff33');
  }
  function card({x,y,w,h}){
    box(x,y,w,h,25,shade(x,y,x+w,y+h,'#181f32','#101624'),line);
  }
  const field=c.createRadialGradient(0,0,0,0,0,W*.87);
  field.addColorStop(0,'#272344');field.addColorStop(.52,'#121728');field.addColorStop(1,bg);
  const glow=c.createRadialGradient(W,H,0,W,H,W*.55);
  glow.addColorStop(0,'#09333e88');glow.addColorStop(1,'#06282a00');
  const keyAt=t=>keys?.findLast(k=>k.start<=t)?.name||'—';
  const metrics=t=>[['当前调性',keyAt(t)],['速度 · BPM',bpm?String(bpm):'—'],['全曲音域',range]];
  function header(t){
    const margin=portrait?48:60;
    cover(margin,40,112,18);
    text(title,margin+140,72,48,white,700,'left',portrait?545:530);
    text(artist||'音乐分析',margin+142,129,27,'#c4c7df',500,'left',portrait?550:530);
    logo(W-margin-233,79,.93);
    text('音高分析    /    '+label,W-margin-5,131,22,muted,500,'right');
    const widths=portrait?[345,286,350]:[246,228,293];
    const x0=portrait?margin:782;
    let x=x0;
    metrics(t).forEach(([name,value],i)=>{
      const top=portrait?198:66;
      if(!portrait||i>0)fill(x-32,top-9,1.5,74,'#41455c');
      text(name,x,top,22,muted,500);
      text(value,x,top+48,36,i===0?violet:white,640,'left',widths[i]-56);
      x+=widths[i];
    });
  }

  // Cache waveform peaks. A seek, render speed change or slow encoder has
  // no influence on the position of this playhead.
  const waveWidth=W-(portrait?362:400),bars=Math.floor(waveWidth/5);
  const sample=source==='voice'?i=>project.vocal[i]:source==='backing'?i=>mix[i]-project.vocal[i]:i=>mix[i];
  // The preview cache belongs to one open dialog and one song. Editing a
  // single character in the title shouldn't scan millions of samples again.
  const waveKey=[start,end,bars,source].join('/');
  if(cache.waveKey!==waveKey){
    cache.waveKey=waveKey;
    cache.peaks=new Float32Array(bars);
    cache.max=0;
    for(let i=0;i<bars;i++){
      const l=Math.floor((start+(end-start)*i/bars)*sampleRate);
      const r=Math.min(mix.length,Math.ceil((start+(end-start)*(i+1)/bars)*sampleRate));
      let p=0;
      for(let j=l;j<r;j++)p=Math.max(p,Math.abs(sample(j)));
      cache.peaks[i]=p;cache.max=Math.max(cache.max,p);
    }
  }
  const {peaks,max}=cache;
  function footer(t){
    const cy=H-(portrait?96:68),x=(W-waveWidth)/2,ratio=(t-start)/(end-start);
    text(time(t-start,false),portrait?48:60,cy,30,mint,600,'left',110,true);
    text(time(end-start,false),W-(portrait?48:60),cy,30,muted,600,'right',110,true);
    for(let i=0;i<bars;i++){
      const h=3+50*(peaks[i]/(max||1))**.8;
      fill(x+i*waveWidth/bars,cy-h/2,3,h,i/bars<=ratio?mint:'#434e68');
    }
    box(x+waveWidth*ratio-2,cy-34,4,68,2,white);
    for(const k of keys||[]){
      if(!k.start||k.start<=start||k.start>=end)continue;
      circle(x+waveWidth*(k.start-start)/(end-start),cy-35,4,gold);
    }
  }

  // Centered onsets from real PCM, with a logarithmic frequency scale.
  const bands=cache.bands??=Array.from({length:56},(_,i)=>{
    const hz=65*132**(i/55),step=2*Math.PI*hz/sampleRate;
    const len=2*Math.round(sampleRate*clamp(3/hz,.008,.031));
    const re=new Float32Array(len),im=new Float32Array(len);
    for(let j=0;j<len;j++){
      const window=(1-Math.cos(2*Math.PI*j/len))*2/len;
      re[j]=Math.cos(step*j)*window;im[j]=Math.sin(step*j)*window;
    }
    return {re,im,len};
  });
  function equalizer(t,x,y,w,h){
    const dx=w/bands.length,mid=Math.round(t*sampleRate);
    for(let i=0;i<bands.length;i++){
      const {re,im,len}=bands[i],a=mid-len/2;
      let u=0,v=0;
      for(let j=Math.max(0,-a);j<Math.min(len,mix.length-a);j++){
        const value=sample(a+j);u+=value*re[j];v+=value*im[j];
      }
      const size=4+(h-4)*clamp((10*Math.log10(u*u+v*v+1e-9)+72)/65,0,1)**1.4;
      box(x+i*dx,y-size,dx*.64,size,dx*.3,i<19?mint:i<38?'#92c9fc':violet);
    }
  }
  const peakNote=stats?.ranked[0];
  function columns(t,x,y,w,h,compact){
    if(!stats)return;
    const pitch=Math.round(at(track,t)?.value||0);
    const width=w/Math.max(high-low+1,1);
    for(const b of stats.notes){
      const l=x+(b.n-low)*width,th=Math.max(2,(h-6)*b.seconds/peakNote.seconds);
      const active=b.n===pitch;
      const color=active?mint:b.n===peakNote.n?violet:'#796ab5';
      const bw=Math.max(1,Math.min(width*.74,compact?19:55));
      box(l+width/2-bw/2,y+h-th,bw,th,Math.min(4,bw/3),color);
      if(!compact && b.seconds>peakNote.seconds*.3 && width>25)
        text(nx(b.n),l+width/2,y+h-th-21,20,active?mint:white,600,'center',width-1);
    }
    fill(x,y+h+5,w,1.5,line);
    for(let i=low;i<=high;i++){
      if(i!==low&&i!==high&&(i%12!==0||i-low<4||high-i<4))continue;
      text(nx(i),i===low?x:i===high?x+w:x+(i-low+.5)*width,y+h+27,compact?18:22,muted,500,i===low?'left':i===high?'right':'center');
    }
  }
  function railPanel(t,f,overview,next,prev){
    const {x,y,w,h}=rail;
    card(rail);
    const mid=x+(portrait?216:w/2),value=f?.value;
    const db=value?Math.round((value-Math.round(value))*100):0;
    if(overview && stats){
      const items=[['主要音域',nx(stats.mainLow)+' – '+nx(stats.mainHigh)],['最常出现',nx(peakNote.n)],['最长持续音',nx(stats.longest.n)+'  /  '+stats.longest.longest.toFixed(2)+' s']];
      items.forEach(([name,val],i)=>{
        const cx=portrait?x+162+i*320:x+w/2,cy=portrait?y+110:y+61+191*i;
        if(i)fill(portrait?cx-160:x+38,portrait?y+69:cy-48,portrait?1.5:w-76,portrait?h-138:1.5,line);
        text(name,cx,cy,25,muted,500,'center');
        text(val,cx,cy+70,portrait?38:45,i===1?mint:white,650,'center',portrait?285:w-60);
      });
      return;
    }
    const top=portrait?y+40:y+49;
    const upcoming=!value&&next&&next.start>t&&next.start-(prev?.end??start)>1.1;
    text(value?'当前音高':upcoming?'即将进入':'当前音高',mid,top,23,muted,500,'center');
    text(value?nx(value):upcoming?nx(next.n):'—',mid,top+(portrait?75:87),portrait?88:104,value?mint:upcoming?violet:muted,720,'center',340);
    text(value?f.hz.toFixed(1)+' Hz':upcoming?'还有 '+(next.start-t).toFixed(1)+' 秒':'',mid,top+(portrait?144:165),31,white,600,'center');
    const gy=top+(portrait?193:233);
    for(let i=-10;i<=10;i++){
      const len=i===0?25:i%5===0?17:10;
      fill(mid+i*15-1,gy-len/2,2,len,i===0?'#99d7d4':'#606881');
    }
    if(value)circle(mid+db*3,gy,8,Math.abs(db)>30?gold:mint);
    text(value?((db>0?'+':'')+db+' ct'):'—',mid,gy+42,25,white,600,'center');
    text('−50',mid-150,gy+40,18,muted,500,'center');
    text('+50',mid+150,gy+40,18,muted,500,'center');
    const sx=portrait?x+471:x+35,sy=portrait?y+47:y+376,sw=portrait?w-512:w-70;
    if(portrait)fill(x+425,y+37,1.5,h-74,line);
    else fill(x+35,y+350,w-70,1.5,line);
    if(stats){
      text('音高分布',sx,sy+17,23,white);
      text('全曲',sx+sw,sy+17,20,muted,500,'right');
      columns(t,sx,sy+50,sw,portrait?138:112,true);
    }else equalizer(t,sx,sy+166,sw,110);
  }

  const spec=project.showSpectrum?(cache.spec??=createSpectrogram(project.vocal||mix,sampleRate)):null;
  const sharp=n=>[1,3,6,8,10].includes(n%12);
  const span=Math.min(end-start,portrait?6:8);
  const min=Number.isFinite(low)?low:53,maxNote=Number.isFinite(high)?high:67;
  let rows=Math.max(20,maxNote-min+6);
  const base=Math.floor((min+maxNote-rows+1)/2);
  // Label positions are decided in song coordinates, not re-flowed as notes
  // cross the edge of the screen.
  const pad=portrait?112:118,gridLeft=axis.x+pad,gridWidth=axis.w-pad;
  const pixels=gridWidth/span,gridTop=axis.y+48;
  const spectralHeight=spec?(portrait?151:110):0;
  const floor=axis.y+axis.h-spectralHeight;
  const size=portrait?24:21;
  const stacked=prefs.showConfidence&&prefs.labels;
  const tall=stacked?size*2+3:size+3;
  const offset=size*.75+(stacked?size:0);
  // Reserve pixel space above the highest block even when a wide vocal
  // range or the spectrogram makes each semitone row very short.
  if(prefs.labels||prefs.showConfidence){
    const usable=floor-gridTop-offset-tall/2-4;
    rows=Math.max(rows,Math.ceil((maxNote-base+.95)*(floor-gridTop)/usable));
  }
  const step=(floor-gridTop)/rows;
  const yy=n=>floor-(n-base+.5)*step;
  const blocks=notes.filter(b=>b.end>start && b.start<end).map(b=>({
    ...b,start:Math.max(start,b.start),end:Math.min(end,b.end)
  }));
  const half=size*1.36;
  if(prefs.labels||prefs.showConfidence){
    placeLabels(blocks,start,end,pixels,half,yy,step,offset,gridTop,floor,tall);
  }
  function pianoRoll(t,f){
    const {x,y,w,h}=axis;
    const left=clamp(t-span/2,start,Math.max(start,end-span)),right=left+span;
    const xx=sec=>gridLeft+(sec-left)*pixels;
    const cursor=xx(t),current=f?.value?Math.round(f.value):null;
    const interval=span<=2?.25:span<5?.5:1;
    card(axis);
    clip(x,y,w,h,25);
    fill(x,gridTop,w,floor-gridTop,'#131a2b');
    for(let n=base;n<base+rows;n++){
      const center=yy(n),top=center-step/2,dark=sharp(n),active=n===current;
      if(dark||active)fill(gridLeft,top,gridWidth,step,active?'#73f6df17':'#0e1423');
      if(n%12===0)fill(x,top+step,w,1,'#c4b9ff3e');
      const keyW=portrait?47:54;
      fill(x,top,keyW,step+.6,'#bbc5de');
      if(!dark)fill(x,top,keyW,1,'#53607c');
      if(dark||active)box(x,top,dark?keyW*.72:keyW,step-1,2,active?mint:'#1d263b');
      if(active||!dark && step>16||n%12===0 || (!dark&&n%12===7 && step>10)){
        const name=nx(n),sz=clamp(step*.92,16,21);
        if(active || !current || Math.abs(n-current)*step>sz)
          text(name,x+keyW+(pad-keyW)/2,center,sz,active?mint:n%12===0?white:muted,active?700:500,'center',pad-keyW-4);
      }
    }
    text('音名',x+pad/2,y+24,19,muted,550,'center');
    fill(x,gridTop-1,w,1,line);
    if(spec){
      spec.draw(c,gridLeft,floor,gridWidth,spectralHeight,left,right);
      fill(x,floor,w,1.5,line);
      text('频谱',x+pad/2,floor+spectralHeight/2-13,19,muted,500,'center');
      text(project.vocal?vocalName:'原音',x+pad/2,floor+spectralHeight/2+15,16,'#727d9b',500,'center');
    }
    clip(gridLeft,y,gridWidth,h);
    for(let i=Math.floor(left/interval);i<=Math.ceil(right/interval);i++){
      const pos=xx(i*interval);
      fill(Math.round(pos),gridTop,1.5,y+h-gridTop,'#e0e8ff17');
      if(pos>gridLeft+41&&pos<x+w-41&&Math.abs(pos-cursor)>128)
        text(time(i*interval,interval<1),pos,y+21,21,muted,500,'center',101,true);
      for(let j=0;j<10;j++)fill(Math.round(pos+j*pixels*interval/10),gridTop-(j?5:10),1.5,j?5:10,'#5c6580');
    }
    for(const k of keys||[]){
      if(!k.start||k.start<left||k.start>right)continue;
      const q=xx(k.start);
      fill(q,gridTop,2,h-48,'#f0bf7999');
      const tag=clamp(q+6,gridLeft,x+w-150);
      box(tag,gridTop+6,144,32,8,'#563d29');
      text('转调  '+k.name,tag+72,gridTop+21,18,gold,600,'center',133);
    }
    clip(gridLeft,gridTop,gridWidth,floor-gridTop);
    for(const b of blocks){
      if(b.end<left)continue;
      if(b.start>right)break;
      const pos=xx(b.start),bw=Math.max(2,(b.end-b.start)*pixels-2),cy=yy(b.n);
      const on=t>=b.start&&t<b.end;
      box(pos+1,cy-step*.415,bw,step*.83,Math.min(5,step/4),on?'#9171f3':'#7454d185',on?'#efe8ff':'#b89dff9c');
      if(b.labelY){
        const center=xx(b.labelTime),sz=portrait?23:20;
        if(center<gridLeft-half || center>x+w+half)continue;
        if(Math.abs(b.labelY-cy)>step*.45+offset+1 || b.labelY>cy){
          const dir=Math.sign(b.labelY-cy);
          c.beginPath();c.moveTo(pos+bw/2,cy+dir*step*.42);
          c.lineTo(center,b.labelY-dir*tall/2);
          c.strokeStyle='#b9a3ff99';c.lineWidth=1.5;c.stroke();
        }
        if(prefs.showConfidence)text(Music.percent(b.confidence)+'%',center,b.labelY-(prefs.labels?sz*.5:0),sz-2,mint,620,'center',half*2-4);
        if(prefs.labels)text(nx(b.n),center,b.labelY+(prefs.showConfidence?sz*.5:0),sz,on?white:'#c7baff',620,'center',half*2-4);
      }
    }
    let prev;
    c.beginPath();
    const a=Math.max(0,lower(frames,left)-1),b=Math.min(frames.length,lower(frames,right)+1);
    for(let i=a;i<b;i++){
      const p=frames[i];
      if(p.y){
        const px=xx(p.time),py=yy(p.y);
        if(!prev?.y||Math.abs(p.y-prev.y)>2.5||p.time-prev.time>.08)c.moveTo(px,py);
        else c.lineTo(px,py);
      }
      prev=p;
    }
    c.lineJoin='round';c.lineCap='round';
    for(const [size,color] of [[15,'#4bffe511'],[8,'#54ffe72b'],[3.8,mint]]){
      c.lineWidth=size;c.strokeStyle=color;c.stroke();
    }
    c.restore();
    fill(cursor-9,gridTop,18,h,'#d8faff0d');
    fill(cursor-1,gridTop,2.5,h,white);
    if(current && f.y && yy(f.y)>gridTop && yy(f.y)<floor){
      circle(cursor,yy(f.y),17,'#78ffe838');
      circle(cursor,yy(f.y),10,white);
      circle(cursor,yy(f.y),6,'#16ddbf');
    }
    const stamp=clamp(cursor,gridLeft+74,x+w-79);
    box(stamp-68,y+6,136,34,10,'#d6c9ff');
    text(time(t),stamp,y+23,23,'#211638',700,'center',123,true);
    c.restore();c.restore();
  }

  function songMap(t,next,last){
    const {x,y,w,h}=axis;
    const ix=x+48,iw=w-96;
    card(axis);
    const title=!stats?'音频频谱':last?'全曲音高分布':'全曲旋律';
    text(title,ix,y+55,32,white,640);
    const info=next?'下一段音高  '+time(next.start,false):'';
    text(info,x+w-48,y+55,23,mint,540,'right');
    const top=y+124,hh=h-(portrait?403:337);
    if(stats && last)columns(t,ix,top,iw,hh,false);
    else if(stats){
      const xx=s=>ix+74+(iw-74)*s/duration;
      const ty=n=>top+hh-8-(hh-16)*(n-low)/Math.max(1,high-low);
      const inc=high-low>25?7:4;
      for(let n=low;n<=high;n+=inc){
        const py=ty(n);
        fill(ix+74,py,iw-74,1,'#48577670');
        text(nx(n),ix,py,21,muted);
      }
      for(const b of notes){
        const a=xx(b.start),dy=ty(b.n);
        const sz=Math.max(2,xx(b.end)-a);
        box(a,dy-4,sz,8,2,b.start<=t?mint:'#aa91ff');
      }
      for(const k of keys||[]){
        if(!k.start)continue;
        fill(xx(k.start),top-14,1.5,hh+24,'#ffcd8880');
        text(k.name,clamp(xx(k.start),ix+135,ix+iw-57),top-26,19,gold,500,'center');
      }
      fill(xx(t)-1,top-8,2,hh+16,white);
      circle(xx(t),top-8,5,mint);
      for(let i=0;i<=4;i++)text(time(i*duration/4,false),clamp(xx(i*duration/4),ix+50,ix+iw-36),top+hh+38,20,muted,500,'center',80,true);
    }
    if(stats)fill(ix,y+h-(portrait?211:148),iw,1.5,line);
    equalizer(t,ix,y+h-30,iw,stats?(portrait?155:101):h-146);
  }
  // Long LRC gaps usually mean an instrumental break. Extend a long lyric
  // through a sustained note, but don't toggle it on isolated voiced frames.
  let blockIndex=0;
  const captionEnds=lines.map(cue=>{
    if(cue.end-cue.start<=10000)return cue.end;
    let until=cue.start+10000;
    while(blockIndex<notes.length && notes[blockIndex].end*1000-delay<until-700)blockIndex++;
    for(let i=blockIndex;i<notes.length&&notes[i].start*1000-delay<=until;i++)
      until=Math.max(until,notes[i].end*1000-delay+700);
    return Math.min(until,cue.end);
  });
  function lyrics(t){
    const ms=Math.round(t*1000)-delay;
    let i=0,j=lines.length;
    while(i<j){
      const m=(i+j)>>1;
      if(lines[m].start<=ms)i=m+1;else j=m;
    }
    const cue=lines[i-1];
    const valid=cue && ms<captionEnds[i-1];
    const before=lines[i];
    const soon=before && before.start+delay<end*1000 && before.start-ms<6500;
    const top=portrait?1586:873;
    if(!valid&&!soon){
      const next=blocks.find(b=>b.start>t);
      const msg=!stats?'音频分析':!next?'尾奏':t<blocks[0]?.start?'前奏':'间奏';
      if(!lines.length){
        text(title,W/2,top+30,portrait?52:42,white,640,'center',W-180);
        return;
      }
      text(msg,W/2,top+23,portrait?47:38,muted,580,'center');
      return;
    }
    const caption=valid?cue.text:before.text;
    const fontSize=portrait?52:48;
    const limit=W-(portrait?124:228);
    const size=clamp(Math.floor(limit/Math.max(1,Array.from(caption).reduce((n,ch)=>n+(/[^\x00-\x7f]/.test(ch)?1:.57),0))),portrait?28:31,fontSize);
    c.font='650 '+size+'px "Segoe UI","Microsoft YaHei UI",-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif';
    const long=c.measureText(caption).width>limit;
    const parts=[];
    if(long){
      let line='';
      for(const ch of caption){
        if(line && c.measureText(line+ch).width>limit){
          parts.push(line);line='';
          if(parts.length===2)break;
        }
        line+=ch;
      }
      if(line)parts.push(line);
      else parts[1]=parts[1].slice(0,-1)+'…';
    }else parts.push(caption);
    const dy=portrait?67:47;
    const cy=top+(valid?0:14);
    for(let n=0;n<parts.length;n++)
      text(parts[n],W/2,cy+n*dy,size,valid?white:muted,650,'center',limit);
    if(parts.length===1 && valid && soon)
      text(before.text,W/2,top+(portrait?84:63),portrait?32:27,muted,460,'center',limit*.95);
    if(parts.length===1 && valid && cue.words.length){
      // Enhanced LRC already supplies the syllable boundaries.
      let sung='';
      for(const word of cue.words)if(word.start<=ms)sung+=word.text;
      c.font='650 '+size+'px "Segoe UI","Microsoft YaHei UI",-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif';
      const left=(W-c.measureText(caption).width)/2;
      clip(left,cy-size,c.measureText(sung).width,size*2);
      text(caption,W/2,cy,size,mint,650,'center',limit);c.restore();
    }
  }
  function opening(t){
    const wide=!portrait;
    const side=wide?610:660,dx=wide?128:210,dy=wide?180:217;
    const left=wide?842:92,ty=wide?352:1018,lim=wide?975:896;
    logo(wide?136:92,wide?93:109,1.03);
    text('音高分析    /    '+label,W-(wide?136:92),wide?92:109,27,muted,520,'right');
    c.save();
    c.shadowColor='#0009';c.shadowBlur=45;c.shadowOffsetY=22;
    box(dx,dy,side,side,35,ink);c.restore();
    cover(dx,dy,side,35);
    const rise=13*(1-ease((t-start)*1.8));
    text(title,left,ty+rise,wide?112:104,white,760,'left',lim);
    text(artist||'音乐分析',left+4,ty+118+rise,wide?50:48,'#c5c3e0',500,'left',lim);
    fill(left+4,ty+207,lim-32,1.5,'#48516d');
    metrics(t).forEach(([name,value],i)=>{
      const x=left+5+i*(lim/3);
      text(name,x,ty+279,27,muted,480);
      text(value,x,ty+346,46,i===0?violet:mint,650,'left',lim/3-24);
    });
    equalizer(t,wide?132:96,H-(wide?163:199),W-(wide?264:192),wide?101:206);
  }
  const intro=start===0 && end>=12?Math.min(4,Math.max(0,(blocks[0]?.start??4)-.45)):0;
  return function draw(t){
    c.setTransform(scale,0,0,scale,0,0);
    fill(0,0,W,H,field);fill(0,0,W,H,glow);
    const introAlpha=intro>=1.5?1-ease((t-start-intro+.55)/.55):0;
    if(introAlpha<1){
      header(t);
      const f=at(track,t);
      let i=0,j=blocks.length;
      while(i<j){
        const m=(i+j)>>1;
        if(blocks[m].end<t)i=m+1;else j=m;
      }
      const next=blocks[i],prev=blocks[i-1];
      // Require a usable gap, with enough time for both transitions. Brief
      // breaths and isolated frames must not flash a page of statistics.
      const from=prev?prev.end+span/2:start-.4,to=next?next.start-span/2:end+.4;
      const overview=!blocks.length?1:to-from<2?0:ease(Math.min(t-from,to-t)/.4);
      if(overview<1){
        pianoRoll(t,f);
        railPanel(t,f,false,next,prev);
      }
      if(overview>0){
        c.globalAlpha=overview;
        songMap(t,next,!next);
        railPanel(t,f,true,next,prev);
        c.globalAlpha=1;
      }
      lyrics(t);
    }
    if(introAlpha>0){
      if(introAlpha<1){
        c.globalAlpha=introAlpha;
        fill(0,0,W,H,field);fill(0,0,W,H,glow);
      }
      opening(t);c.globalAlpha=1;
    }
    footer(t);
  };
}
if(typeof module!=='undefined')module.exports=createVideoScene;

function placeLabels(blocks,start,end,pixels,half,yy,step,offset,gridTop,floor,tall){
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const active=[];
  let first=0;
  for(const b of blocks){
    const cx=clamp(((b.start+b.end)/2-start)*pixels,half,(end-start)*pixels-half);
    b.labelTime=start+cx/pixels;
    while(active.length && active[0].right<=cx-half)active.shift();
    const cy=yy(b.n),gap=step*.45+offset;
    // Prefer the space above, then alternate sides in dense runs.
    // Check actual occupied intervals so even sub-100 ms notes get a slot.
    const slots=[gridTop+tall/2,floor-tall/2,cy-gap,cy+gap];
    for(const r of active)slots.push(r.y-tall-3,r.y+tall+3);
    while(first<blocks.length && (blocks[first].end-start)*pixels<cx-half)first++;
    const nearby=[];
    for(let i=first;i<blocks.length && (blocks[i].start-start)*pixels<=cx+half;i++){
      const y=yy(blocks[i].n);
      nearby.push(y);
      slots.push(y-gap,y+gap);
    }
    const cost=y=>Math.abs(y-cy)+(y>cy?tall*.6:0);
    const fits=y=>y>=gridTop+tall/2 && y<=floor-tall/2 &&
      Math.abs(y-cy)>=gap-.01 && active.every(r=>Math.abs(y-r.y)>=tall+2);
    const free=slots.filter(fits).sort((a,b)=>cost(a)-cost(b));
    b.labelY=free.find(y=>nearby.every(n=>Math.abs(n-y)>=gap-.01)) ?? free[0] ??
      clamp(cy-gap,gridTop+tall/2,floor-tall/2);
    active.push({right:cx+half,y:b.labelY});
  }
}
if(typeof module!=='undefined')module.exports.placeLabels=placeLabels;
