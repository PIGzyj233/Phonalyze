(() => {
  const {clamp, note, time, at, lower} = Music;
  const black = n => [1,3,6,8,10].includes(n % 12);
  const ink = '#161721';
  const mint = '#66ffe0';
  const lavender = '#bda6ff';
  function surface(el) {
    const w = el.clientWidth, h = el.clientHeight;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    if (el.width !== Math.round(w * scale) || el.height !== Math.round(h * scale)) {
      el.width = Math.round(w * scale);
      el.height = Math.round(h * scale);
    }
    const c = el.getContext('2d');
    c.setTransform(scale,0,0,scale,0,0);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    return {c, w, h};
  }
  function rect(c,x,y,w,h,r,color) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x,y,w,h,r);
    c.fill();
  }
  function text(c,str,x,y,color,size=12,weight=500) {
    c.fillStyle = color;
    c.font = weight + ' ' + size + 'px "Segoe UI", -apple-system, "PingFang SC", Arial, "Microsoft Yahei", sans-serif';
    c.fillText(str,x,y);
  }
  function clip(c,x,y,w,h) {
    c.save();
    c.beginPath(); c.rect(x,y,w,h); c.clip();
  }
  function camera(s,w,h) {
    const {t,track,live,prefs} = s;
    const small = w < 660;
    const keyboard = small ? 28 : 51;
    const left = small ? 61 : 98;
    const ruler = small ? 29 : 34;
    const spectrum = s.spectrum && !live ? Math.round(clamp((h-ruler)*.245, 66, 170)) : 0;
    const level = prefs.energy && !live ? Math.round(clamp(h*.14,43,84)) : 0;
    const bottom = h-spectrum-level;
    const width = w-left;
    const span = s.overview ? track.duration :
      Math.min(live ? 30 : track.duration, clamp(width/123,4.5,12) * 2 ** ((45-s.zoom)/24));
    const start = live ? t-span*.89 : clamp(t-span/2,0,track.duration-span);
    const end = start + span, px = width/span;
    const x = sec => left + (sec-start)*px;
    const first = Math.max(0,lower(track.frames,start)-1), last = Math.min(track.frames.length,lower(track.frames,end)+1);
    let l=track.fullLow ?? track.low, u=track.fullHigh ?? track.high;
    if(s.take) {
      l=Math.min(l,s.take.low??Infinity);
      u=Math.max(u,s.take.high??-Infinity);
    }
    if (l>u) { l=53; u=65; }
    const rows=Math.max(17,u-l+5);
    const lo=Math.floor((l+u-rows+1)/2);
    // Reserve headroom for two lines above the highest note, even when
    // labels are off, so toggling confidence never shifts the keyboard.
    const height=bottom-ruler;
    const headroom=Math.min(36,height*.3);
    const hi=Math.max(lo+rows-1,u+Math.ceil((u-lo+1)*headroom/(height-headroom)));
    const row = (bottom-ruler)/(hi-lo+1);
    const y = n => ruler + (hi-n+.5)*row;
    return {w,h,left,keyboard,ruler,small,bottom,level,spectrum,px,span,start,end,first,last,lo,hi,x,y,row,t,track};
  }

  function piano(c,g,prefs,active) {
    const {lo,hi,y,left,row,ruler,w,bottom,keyboard:k,small} = g;
    clip(c,0,ruler,w,bottom-ruler);
    c.fillStyle='#1c1d25'; c.fillRect(0,ruler,left,bottom);
    for (let n=lo; n<=hi; n++) {
      const top = Math.round(y(n)-row*.5);
      c.fillStyle=black(n)?'#12131d':'#191b27';
      c.fillRect(left,top,w,Math.ceil(row));
      c.fillStyle=n%12===11?'#343541':'#ffffff07';
      c.fillRect(left,top,w,1);
      if (n===active) {
        const glow=c.createLinearGradient(left,0,w,0);
        glow.addColorStop(0,'#ae8aff2c'); glow.addColorStop(.52,'#ac87ff1c'); glow.addColorStop(1,'#ac87ff0f');
        c.fillStyle=glow; c.fillRect(left,top,w,Math.ceil(row));
        c.fillStyle='#49386c'; c.fillRect(0,top,left,Math.ceil(row));
      }
      if ((n===active || !black(n)) && (row>=9 || n%12===0 || n===active || (row>=6 && n%12===7))) {
        text(c,note(n,prefs),k+(left-k)/2,y(n),n===active?'#decfff':n%12===0?'#e0dfec':'#a8a9ba',small?10:row<10?10:12,n===active?700:500);
      }
    }
    // Natural keys meet midway between their semitone positions. Accidentals
    // are overlaid so that the keyboard remains playable across the full width.
    for (let n=lo-1; n<=hi+1; n++) {
      if (black(n)) continue;
      const t = Math.round(y(n)-row*(black(n+1)?1:.5));
      const b = Math.round(y(n)+row*(black(n-1)?1:.5));
      const gr = c.createLinearGradient(0,t,k,b);
      gr.addColorStop(0,n===active?'#9a76ed':'#bfc1cf');
      gr.addColorStop(1,n===active?'#cfbaff':'#edeef7');
      rect(c,-1,t,k+1,b-t-1.1,[0,2,2,0],gr);
    }
    for (let n=lo; n<=hi; n++) if (black(n)) {
      const kh = row*.91;
      rect(c,-2,y(n)-kh/2,k*.64+2,kh,[0,3,3,0],n===active?lavender:'#111218');
      rect(c,-2,y(n)-kh/2+1,k*.64,kh*.64,2,n===active?'#d5bcff':'#252632');
    }
    c.restore();
  }

  function grid(c,g) {
    const {w,left,start,end,ruler,x,px,bottom,h,spectrum,small,level} = g;
    c.fillStyle=ink; c.fillRect(0,0,w,ruler);
    c.fillStyle='#1c1d25'; c.fillRect(0,0,left,ruler);
    text(c, '音名',left/2,ruler/2, '#9c9dae',small?10:12);
    if (spectrum||level) {
      c.fillStyle='#171821'; c.fillRect(0,bottom,left,h-bottom);
    }
    if (level) {
      text(c,'电平',left/2,bottom+level/2-8,'#bcbdcb',small?10:12);
      text(c,'dBFS',left/2,bottom+level/2+8,'#989aae',small?9:10);
      c.fillStyle='#30313a'; c.fillRect(0,bottom+level,w,1);
    }
    if (spectrum) {
      for (const f of [4096,1024,256,65]) {
        const y=clamp(h-spectrum+spectrum*Math.log(4096/f)/Math.log(4096/65),h-spectrum+10,h-11);
        text(c, f>1000?f/1024+' kHz':f+' Hz',left/2,y,'#989aae',small?10:11);
      }
    }
    const step = [.01,.02,.05,.1,.2,.5,1,2,5,10,15,30,60].find(dt=>dt*px>=(small?57:78)) || 120;
    const half=small?32:39;
    const stamp=clamp(x(g.t),left+half+2,w-half-2);
    const labelHalf=step<1?26:17;
    clip(c,left,0,w-left,h);
    for (let i=Math.floor(start/step);i<=Math.ceil(end/step);i++) {
      const t=i*step;
      const xx=Math.round(x(t));
      c.fillStyle='#ffffff10'; c.fillRect(xx,ruler,1,bottom-ruler);
      c.fillStyle='#ffffff09'; c.fillRect(xx,bottom,1,h-bottom);
      if (t>=0 && xx>left+labelHalf && xx<w-labelHalf && Math.abs(xx-stamp)>half+labelHalf+4)
        text(c,time(t,step<1),xx,ruler*.4,'#aaabbc',small?10:12);
      for(let k=0; k<10;k++) {
        const len=k===0?7:k===5?5:3;
        c.fillStyle=k===0?'#646570':'#383944';
        c.fillRect(Math.round(x(t+k*step/10)),ruler-len,1,len);
      }
    }
    c.restore();
    c.fillStyle='#30313a'; c.fillRect(0,ruler-1,w,1);
    c.fillRect(left-1,0,1,h); c.fillRect(0,bottom,w,1);
  }

  function levelGraph(c,g) {
    const {left,w,bottom,level,first,last,x,track}=g;
    clip(c,left,bottom,w-left,level);
    const y=db=>bottom+3+clamp(-db/60,0,1)*(level-3);
    const shade=c.createLinearGradient(0,bottom,0,bottom+level);
    shade.addColorStop(0,'#ffbf943f'); shade.addColorStop(1,'#ffbf9400');
    c.fillStyle='#ffffff0c';
    for(const db of [-12,-24,-36,-48]) c.fillRect(left,y(db),w,1);
    c.beginPath();
    for(let i=first;i<last;i++) c.lineTo(x(track.frames[i].time),y(track.levels[i]));
    c.strokeStyle='#ffbc92'; c.lineWidth=1.7; c.stroke();
    c.lineTo(w,bottom+level); c.lineTo(left,bottom+level);
    c.fillStyle=shade; c.fill();
    c.restore();
  }

  function melody(c,s,g) {
    const {row,x,y,left,w,ruler,bottom,start,end,first,last,small} = g;
    const {notes,frames} = s.track;
    clip(c,left,ruler,w-left,bottom-ruler);
    if (s.blocks || (s.curve && s.prefs.showConfidence)) {
      const bh = Math.max(4,row*.92);
      const placed=[];
      for (const block of notes) {
        if (block.end<start) continue;
        if (block.start>end) break;
        const l=x(block.start)+.7, bw=Math.max(1.5,x(block.end)-l-.7), cy=y(block.n);
        const on = !s.overview && block.start <= s.t && block.end >= s.t;
        if (s.blocks) {
          const gradient = c.createLinearGradient(0,cy-bh/2,0,cy+bh/2);
          gradient.addColorStop(0,on?'#c4a2fff2':'#b694ffad');
          gradient.addColorStop(.4,on?'#a275fcf0':'#9764fba6');
          gradient.addColorStop(1,on?'#8754f3df':'#6946cc78');
          rect(c,l,cy-bh/2,bw,bh,Math.min(4,row/4),gradient);
          c.strokeStyle=on?'#ebdbff':'#c9abffad'; c.lineWidth=1; c.stroke();
        }
        const visibleL=Math.max(left,l),visibleR=Math.min(w,l+bw);
        const center = (visibleL+visibleR)/2;
        const show=s.prefs.showConfidence;
        const name=s.blocks && s.prefs.labels ? note(block.n,s.prefs) : '';
        const percent=show ? Music.percent(block.confidence)+'%' : '';
        if ((!name && !percent) || visibleR-visibleL < (show ? 6 : small?20:26)) continue;
        const dense=small || row<=10;
        const line=dense?12:14, height=(name && percent ? 2 : 1)*line+3;
        const half=Math.max(name.length,percent.length)*(dense?3.3:3.9)+4;
        const cx=clamp(center,left+half,w-half);
        const base=cy-bh/2-4;
        let top=base-height;
        while(placed.length && placed[0].right<cx-half-12) placed.shift();
        for(const p of placed) {
          if(p.right>cx-half && p.top<top+height+2 && p.top+height+2>top)
            top=p.top-height-2;
        }
        if(top<ruler || base-height-top>height+3) continue;
        if(show) rect(c,cx-half,top,half*2,height,4,on?'#41375c':'#161721e8');
        if(percent) text(c,percent,cx,top+(line+3)/2,mint,line-2,600);
        if(name) text(c,name,cx,top+height-(line+3)/2,on?'#e2d6ff':'#c3acf9',line-2,600);
        placed.push({right:cx+half+3,top});
      }
    }
    if (s.curve) {
      let prev;
      c.beginPath();
      for (let i=first;i<last;i++) {
        const f=frames[i];
        if (f.y) {
          if (!prev?.y || Math.abs(f.y-prev.y)>2.5 || f.time-prev.time>.08) c.moveTo(x(f.time),y(f.y));
          else c.lineTo(x(f.time),y(f.y));
        }
        prev=f;
      }
      c.lineJoin='round'; c.lineCap='round';
      const thin=g.px<30;
      if(!thin){
        c.strokeStyle='#4af7d613'; c.lineWidth=9; c.stroke();
        c.strokeStyle='#57fce033'; c.lineWidth=small?4:5; c.stroke();
      }
      c.strokeStyle=mint; c.lineWidth=thin?1.3:small?1.9:2.45; c.stroke();
    }
    c.restore();
  }
  function practiceLayer(c,s,g) {
    const {left,ruler,w,bottom,x,y,start,end}=g;
    clip(c,left,ruler,w-left,bottom-ruler);
    for(const seg of s.track.keys||[]) {
      if(!seg.start || seg.start<start || seg.start>end) continue;
      const xx=x(seg.start);
      c.fillStyle='#ffcf8977';c.fillRect(xx,ruler,1,bottom-ruler);
      const mid=clamp(xx+40,left+39,w-39);
      rect(c,mid-39,ruler+2,78,18,5,'#433427');
      text(c,seg.name,mid,ruler+11,'#ffce97',11,600);
    }
    const take=s.take;
    if(take) {
      const first=Math.max(0,lower(take.frames,start-take.offset)-1);
      const stop=Math.min(take.frames.length,lower(take.frames,end-take.offset)+1);
      let prev;
      c.beginPath();
      for(let i=first;i<stop;i++){
        const f=take.frames[i];
        if(f.y){
          const xx=x(f.time+take.offset), yy=y(f.y);
          if(!prev?.y || Math.abs(prev.y-f.y)>2.5 || f.time-prev.time>.1)c.moveTo(xx,yy);
          else c.lineTo(xx,yy);
        }
        prev=f;
      }
      c.lineCap='round'; c.lineJoin='round';
      c.strokeStyle='#ffac7040'; c.lineWidth=5;c.stroke();
      c.strokeStyle='#ffb174'; c.lineWidth=2;c.stroke();
      const cur=at(take,s.t-take.offset);
      if(cur?.y){
        c.beginPath();c.arc(x(s.t),y(cur.y),5,0,Math.PI*2);
        c.strokeStyle='#ffbd89';c.lineWidth=2.5;c.stroke();
      }
    }
    c.restore();
  }
  function markers(c,s,g,current) {
    const {left,w,h,ruler,x,y,bottom,small}=g;
    if (s.a!=null) {
      clip(c,left,0,w-left,h);
      c.fillStyle='#ffcb7e0f';
      if (s.b!=null) c.fillRect(x(s.a),ruler,x(s.b)-x(s.a),h);
      for (const [label,t] of [['A',s.a],['B',s.b]]) if (t!=null) {
        c.fillStyle='#ffc885'; c.fillRect(x(t),0,1.5,h);
        rect(c,x(t)-9,bottom-23,18,18,4,'#ffc885');
        text(c,label,x(t),bottom-14,'#302033',11,700);
      }
      c.restore();
    }
    const xx=clamp(x(s.t),left+1,w-1);
    const bw=small?64:78;
    const mid=clamp(xx,left+bw/2+2,w-bw/2-2);
    c.shadowColor='#e6dfff90'; c.shadowBlur=6;
    c.fillStyle='#eee9ff'; c.fillRect(xx-.85,ruler-7,1.7,h);
    c.shadowBlur=0;
    rect(c,mid-bw/2,3,bw,ruler-10,5,'#d5c4ff');
    c.beginPath();
    c.moveTo(xx-5,ruler-8); c.lineTo(xx,ruler); c.lineTo(xx+5,ruler-8); c.fill();
    text(c,time(s.t),mid,ruler/2-1.5,'#211639',small?11:13,700);
    if(current?.y && y(current.y)>=ruler && y(current.y)<bottom) {
      const yy=y(current.y);
      c.shadowColor=mint; c.shadowBlur=12;
      c.fillStyle='#ebfffc'; c.beginPath(); c.arc(xx,yy,5.1,0,Math.PI*2); c.fill();
      c.shadowBlur=0; c.lineWidth=2; c.strokeStyle='#49d8bf'; c.stroke();
    }
  }
  // At song scale, reusing one transparent layer keeps per-frame work
  // independent of the number of pitch samples in the recording.
  let overviewCache;
  function draw(el,s) {
    const {c,w,h}=surface(el);
    const g=camera(s,w,h);
    s.camera=g;
    const {left,ruler,bottom,spectrum,start,end}=g;
    const current=at(s.track,s.t);
    c.fillStyle=ink; c.fillRect(0,0,w,h);
    if (spectrum) s.track.spec.draw(c,left,h-spectrum,w-left,spectrum,start,end);
    if (g.level) levelGraph(c,g);
    piano(c,g,s.prefs,Math.round(current?.value));
    grid(c,g);
    if (s.overview) {
      const key=[el.width,el.height,w,h,g.lo,g.hi,spectrum,g.level,s.curve,s.blocks].join(':');
      if(overviewCache?.key!==key || overviewCache.track!==s.track || overviewCache.prefs!==s.prefs) {
        const layer=document.createElement('canvas');
        layer.width=el.width; layer.height=el.height;
        const ctx=layer.getContext('2d');
        ctx.setTransform(c.getTransform());ctx.textAlign='center';ctx.textBaseline='middle';
        melody(ctx,s,g);
        overviewCache={key,layer,track:s.track,prefs:s.prefs};
      }
      c.drawImage(overviewCache.layer,0,0,w,h);
    } else {
      overviewCache=null;
      melody(c,s,g);
    }
    markers(c,s,g,current);
    if(s.take || s.track.keys?.length>1)practiceLayer(c,s,g);
    return current;
  }
  function waveform(el,s,stats) {
    const {c,w,h}=surface(el);
    if (w===0) return;
    const track=s.track;
    const n=Math.floor(w/(w<640?3:3.7)), pitch=w/n;
    if (track.peaks?.length!==n) {
      const data=track.samples, bin=data.length/n;
      const bins=new Float32Array(n);
      let peak=.001;
      for (let i=0; i<n; i++) {
        const start=Math.floor(i*bin), end=Math.floor((i+1)*bin);
        let sum=0, max=0, count=0;
        for (let j=start; j<end; j+=Math.max(1,Math.floor(bin/512))) {
          const v=Math.abs(data[j]);
          sum+=v*v; max=Math.max(max,v); count++;
        }
        const rms = Math.sqrt(sum / Math.max(1,count));
        peak=Math.max(peak,bins[i]=rms*1.7+max*.46);
      }
      track.peaks=bins.map(x=>x/peak);
      track.waveCache=null;
    }
    c.clearRect(0,0,w,h);
    const x=t=>w*t/track.duration, pos=x(s.t);
    // Rasterize the peaks only once per layout. Clip the played section
    // instead of stroking hundreds of rounded bars on every animation frame.
    const key=el.width+':'+el.height;
    if(track.waveCache?.key!==key) {
      const layers=['#555769','#bb9aff'].map(color=>{
        const layer=document.createElement('canvas');
        layer.width=el.width; layer.height=el.height;
        const ctx=layer.getContext('2d');
        ctx.scale(el.width/w,el.height/h);
        for(let i=0;i<n;i++) {
          const amp=Math.max(2,Math.pow(track.peaks[i],1.27)*(h-6));
          rect(ctx,i*pitch,h/2-amp/2,pitch*.62,amp,1.2,color);
        }
        return layer;
      });
      track.waveCache={key,layers};
    }
    if(!stats && s.camera && s.camera.span<track.duration) {
      const l=x(s.camera.start),width=x(s.camera.span);
      rect(c,l,.5,width,h-1,Math.min(6,width/2),'#b59bff10');
      c.lineWidth=1; c.strokeStyle='#baa3ff50'; c.stroke();
    }
    c.drawImage(track.waveCache.layers[0],0,0,w,h);
    clip(c,0,0,pos,h);
    c.drawImage(track.waveCache.layers[1],0,0,w,h);
    c.restore();
    for(const seg of track.keys||[]) if(seg.start){
      c.fillStyle='#ffcd89';c.fillRect(x(seg.start),0,1.5,h);
    }
    for(const boundary of [s.a,s.b]) if(boundary!=null) {
      c.fillStyle='#ffcc85'; c.fillRect(x(boundary)-1,0,2,h);
    }
    rect(c,clamp(pos-1,0,w-2),1,2,h-2,1,'#e9deff');
    c.fillStyle='#eee7ff'; c.beginPath(); c.arc(clamp(pos,4,w-4),4,4,0,Math.PI*2); c.fill();
  }
  globalThis.Roll = {draw,waveform,black};
})();
