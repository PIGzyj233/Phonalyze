(() => {
  'use strict';

  // Keep timestamps in integer milliseconds. Repeated LRC tags can reuse
  // a phrase, including the relative timing of its individual syllables.
  const stamp = /\[(\d{1,6}:[0-5]?\d(?:[.:,]\d{1,3})?)\]/g;
  const syllable = /<(\d{1,6}:[0-5]?\d(?:[.:,]\d{1,3})?)>/g;
  const metadata = /^\[(?:ar|ti|al|au|by|re|ve|length|id|language|offset):[^\]]*\]$/i;
  const srtTime = /^(\d+:\d\d:\d\d[.,]\d{1,3})\s*-->\s*(\d+:\d\d:\d\d[.,]\d{1,3})/;
  function ms(value) {
    const [min, sec, frac = ''] = value.split(/[:.,]/);
    return (+min * 60 + +sec) * 1000 + Number(frac.padEnd(3, '0'));
  }
  function clock(t) {
    t = Math.max(0, Math.round(t));
    const pad = n => String(n).padStart(2, '0');
    const fraction = String(t % 1000).padStart(3, '0').replace(/0$/, '');
    return pad(Math.floor(t / 60000)) + ':' + pad(Math.floor(t / 1000) % 60) + '.' + fraction;
  }
  const tag = t => '[' + clock(t) + ']';
  const plainText = s => s.replace(stamp, '').replace(syllable, '').trim();
  const clean = s => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  const fileOffset = s => Number(s.match(/\[offset:\s*([+-]?\d{1,9})\s*\]/i)?.[1] || 0);

  function srtToLrc(raw) {
    const rows = clean(raw).split('\n'), result = [];
    const toMs = s => +s.split(':')[0] * 3600000 + ms(s.slice(s.indexOf(':') + 1));
    for (let i = 0; i < rows.length; i++) {
      const range = rows[i].trim().match(srtTime);
      if (!range) continue;
      const start = toMs(range[1]), end = toMs(range[2]);
      if (end <= start || !Number.isFinite(end)) continue;
      const text = [];
      while (i + 1 < rows.length && rows[i + 1].trim()) {
        const next = rows[i + 1].trim();
        if (srtTime.test(next) || (/^\d+$/.test(next) && srtTime.test(rows[i + 2]?.trim()))) break;
        text.push(next.replace(/<\/?(?:i|b|u|font)\b[^>]*>/gi, ''));
        i++;
      }
      if (text.length) result.push({start, end, text:text.join(' / ')});
    }
    return result.map(({start,end,text},i) =>
      tag(start) + text + (end < (result[i + 1]?.start ?? Infinity) ? '\n' + tag(end) : '')
    ).join('\n');
  }
  function splitWords(body, delta) {
    const words = [];
    const markers = [...body.matchAll(syllable)];
    if (!markers.length) return words;
    for (let i = 0; i < markers.length; i++) {
      const mark = markers[i];
      let text = body.slice(mark.index + mark[0].length, markers[i + 1]?.index);
      if (!i) text = body.slice(0, mark.index) + text;
      words.push({start:ms(mark[1]) + delta, text});
    }
    return words;
  }
  function parse(raw) {
    let source = clean(raw);
    if (source.split('\n').some(line => srtTime.test(line.trim()))) source = srtToLrc(source);
    const events = [];
    // Positive LRC offsets advance the lyrics. The user-facing delay is
    // applied separately so that resetting it restores the imported timing.
    const offset = fileOffset(source);
    let expanded = 0;
    for (const row of source.split('\n')) {
      if (!row.trim() || metadata.test(row.trim())) continue;
      const times = [...row.matchAll(stamp)].map(match => ms(match[1]));
      if (!times.length) continue;
      const body = row.replace(stamp, '').trim();
      expanded += body.length * times.length;
      if (expanded > 2000000 || events.length + times.length > 20000) throw new Error('歌词内容过长，请分段导入');
      for (const t of times) {
        const words = splitWords(body, t - times[0] - offset);
        const last = words.at(-1);
        const end = last && !last.text && last.start > t - offset ? words.pop().start : Infinity;
        events.push({start:t - offset, end, text:body.replace(syllable, '').trim(), words});
      }
    }
    events.sort((a, b) => a.start - b.start);
    const lines = [];
    for (let i = 0; i < events.length; i++) {
      const cue = events[i];
      // Group alternate languages at one timestamp. An empty cue marks
      // the start of an instrumental gap and must not create a row.
      while (events[i + 1]?.start === cue.start) {
        const alt = events[++i];
        if (!alt.text || alt.text === cue.text) continue;
        if (!cue.text) Object.assign(cue, alt);
        else {
          cue.text += ' / ' + alt.text;
          if (cue.words.length) cue.words[cue.words.length - 1].text += ' / ' + alt.text;
        }
      }
      if (!cue.text) continue;
      cue.end = Math.min(cue.end, events[i + 1]?.start ?? Infinity);
      lines.push(cue);
    }
    return {source, lines};
  }
  function activeIndex(lines, t) {
    let lo = 0, hi = lines.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (lines[mid].start <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo && t < (lines[lo - 1].end ?? Infinity) ? lo - 1 : -1;
  }
  function exportLrc(lines, delay) {
    return lines.map(({start, end, text, words}, i) => {
      const body = words.length ? words.map(w => '<' + clock(w.start + delay) + '>' + w.text).join('') : text;
      const gap = end < (lines[i + 1]?.start ?? Infinity) ? '\n' + tag(end + delay) : '';
      return tag(start + delay) + body + gap;
    }).join('\n');
  }
  function distribute(text, duration) {
    const rows = clean(text).split('\n').filter(row => !metadata.test(row.trim())).map(plainText).filter(Boolean);
    return rows.map((row,i) => tag(i * duration / rows.length) + row).join('\n');
  }
  function markLine(text, cursor, t) {
    let start = cursor ? text.lastIndexOf('\n', cursor - 1) + 1 : 0;
    while (start < text.length) {
      let end = text.indexOf('\n', start);
      if (end < 0) end = text.length;
      const row = text.slice(start, end);
      if (!metadata.test(row.trim()) && plainText(row)) {
        const target = t + fileOffset(text);
        const previous = [...row.matchAll(stamp)][0];
        const body = previous ? row.replace(stamp, '').trim().replace(syllable,
          (_, time) => '<' + clock(ms(time) + target - ms(previous[1])) + '>') : plainText(row);
        const marked = tag(target) + body;
        const value = text.slice(0, start) + marked + text.slice(end) + (end === text.length ? '\n' : '');
        return {value, cursor:start + marked.length + 1};
      }
      start = end + 1;
    }
    return null;
  }
  function decode(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
    catch { return new TextDecoder('gb18030', {fatal:true}).decode(bytes); }
  }

  // Original practice syllables follow the instrumental demo's note onsets.
  const practice = [
    ['风过长堤',640,1160,1600,2580],
    ['吹薄了晚霞',3200,3800,4220,4940,5400],
    ['我把你的名字',6400,6760,7200,8080,8440,8760],
    ['唱给月亮听',9440,9840,10620,11060,11360],
    ['汽笛响两声',12860,13420,13760,14440,14780],
    ['小船慢慢远行',15600,16000,16760,17180,17820,18260],
    ['对岸有扇窗',19200,19600,20240,20840,21640],
    ['亮到天明',22400,22980,23320,24160],
    ['晚风啊请慢些',25800,26180,26640,27280,27820,28180],
    ['让回声停靠',28800,29440,29840,30640,31020],
    ['在那一座小桥',31760,32140,32460,32860,33860,34380],
    ['等你来听潮',35040,35440,36240,36680,37000],
    ['我把你的名字',38400,38980,39440,40020,40620,41060],
    ['唱给月亮听',41600,42360,42760,43400,44000],
    ['湖面漾起星星',44800,45420,45840,46440,47120,47480],
    ['一闪一明',48000,48600,49020,49500]
  ].map(([line, ...times]) => tag(times[0]) + [...line].map((ch,i) => '<' + clock(times[i]) + '>' + ch).join('')).join('\n') + '\n[00:51.16]';

  if (typeof module !== 'undefined') module.exports = {
    parse, activeIndex, exportLrc, distribute, markLine, decode, practice
  };

  globalThis.createLyrics = function createLyrics({seek, getTime, toast, download, onChange}) {
    const $ = id => document.getElementById(id);
    const strip = $('lyricStrip'), button = $('lyrics'), media = $('media');
    const panel = document.createElement('dialog');
    panel.id = 'lyricsPanel';
    panel.setAttribute('aria-labelledby', 'lyTitle');
    const mac = window.phonalyzeDesktop?.platform === 'macos' || /Mac/i.test(navigator.platform || '');
    panel.innerHTML = `
      <header class="ly-head">
        <div class="ly-name"><h2 id="lyTitle">歌词</h2><div id="lyName"></div></div>
        <button class="btn" id="lyImport"><i data-i="upload"></i>导入</button>
        <input id="lyFile" type="file" accept=".lrc,.srt,.txt" hidden>
        <button class="btn" id="lyEdit">编辑</button>
        <button class="btn" id="lySave" title="导出带时间戳的 LRC 歌词"><i data-i="download"></i>LRC</button>
        <button class="icon-btn" id="lyClose" title="关闭"><i data-i="close"></i></button>
      </header>
      <div id="lyList" aria-label="点击歌词跳转到对应时间"></div>
      <div id="lyEditor" hidden>
        <p>粘贴 LRC 或每行一句的纯文本。播放时按 <kbd>${mac ? '⌘ + Enter' : 'Ctrl + Enter'}</kbd> 标记当前行并移至下一行。</p>
        <textarea id="lyText" aria-label="歌词文本" wrap="off" spellcheck="false" placeholder="在这里输入歌词，或导入 LRC、SRT、TXT 文件"></textarea>
        <div class="ly-tools">
          <button class="btn" id="lyMark" title="给光标所在行标记当前时间">标记时间</button>
          <button class="btn" id="lyDivide" title="按音频时长平均分配各行的开始时间">均分时间</button>
          <button id="lyRemove"></button>
          <button class="btn" id="lyCancel">取消</button>
          <button class="btn primary" id="lyApply">应用</button>
        </div>
      </div>
      <div id="lyStatus" role="status" hidden></div>
      <footer class="ly-player">
        <button id="lyPlay" class="icon-btn"></button>
        <time id="lyClock"></time>
        <input type="range" id="lySeek" min="0" step="0.01" aria-label="播放进度">
        <div class="ly-shift" id="lyShift">
          <span>歌词偏移</span>
          <button id="lyEarlier" title="提前 0.1 秒">−</button>
          <button id="lyDelay" title="重置偏移"></button>
          <button id="lyLater" title="延后 0.1 秒">+</button>
        </div>
      </footer>`;
    drawIcons(panel);
    document.body.append(panel);
    strip.innerHTML = `<button id="lyOpen" aria-haspopup="dialog" aria-controls="lyricsPanel">
      <span class="ly-label">${icon('music')}<span id="lyKind"></span></span>
      <span id="lyCurrent"></span>
      <span class="ly-more">全部歌词${icon('chevron')}</span>
    </button>`;
    const list = $('lyList'), editor = $('lyEditor'), field = $('lyText'), current = $('lyCurrent');
    let track, key, source = '', lines = [], delay = 0, visible = false, original = false;
    let active = -2, lastWord = -2, activeRow, followAfter = 0, importId = 0;
    const now = () => Math.round(getTime() * 1000);
    const storageKey = songKey => 'phonalyze-lyrics:' + songKey;
    function notify(text = '') {
      if (!panel.open) return text && toast(text);
      $('lyStatus').textContent = text;
      $('lyStatus').hidden = !text;
    }
    function persist() {
      onChange?.(track);
      // An open song can be removed from the library while it is playing.
      if (!key || (!track.demo && !track.builtin && !track.saved)) return;
      try {
        if (!source && !track.embedded) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify({source:original || source===track.embedded ? null : source, delay, visible}));
      } catch { notify('本地存储不可用，请导出 LRC 保留修改'); }
    }
    function renderWords(el, line) {
      if (!line?.words.length) { el.textContent = line?.text || '···'; return; }
      el.replaceChildren(...line.words.map(word => {
        const span = document.createElement('span');
        span.textContent = word.text;
        return span;
      }));
    }
    function tick(seconds) {
      const open = panel.open;
      if (!open && !visible) return;
      const t = Math.round(seconds * 1000);
      if (open) {
        $('lyClock').textContent = clock(Math.floor(t / 10) * 10);
        const progress = $('lySeek');
        progress.value = seconds;
        progress.style.setProperty('--percent', Math.min(100, seconds / track.duration * 100) + '%');
      }
      const index = activeIndex(lines, t - delay);
      const line = lines[index];
      if (active !== index) {
        if (activeRow) {
          activeRow.removeAttribute('aria-current');
          activeRow.lastElementChild.textContent = lines[active]?.text || '';
        }
        active = index;
        lastWord = -2;
        renderWords(current, line);
        current.title = line?.text || '查看全部歌词';
        activeRow = open && editor.hidden && list.children[index];
        if (activeRow) {
          activeRow.setAttribute('aria-current', 'true');
          renderWords(activeRow.lastElementChild, line);
          if (Date.now() >= followAfter) {
            const top = activeRow.offsetTop - (list.clientHeight - activeRow.offsetHeight) / 2;
            list.scrollTo({top, behavior:'instant'});
          }
        }
      }
      if (!line?.words.length) return;
      const word = activeIndex(line.words, t - delay);
      if (word === lastWord) return;
      lastWord = word;
      for (const el of [current, activeRow?.lastElementChild]) {
        if (!el) continue;
        for (let i = 0; i < el.children.length; i++) {
          el.children[i].className = i === word ? 'ly-syllable' : i < word ? 'ly-sung' : 'ly-next';
        }
      }
    }
    function setVisible(on) {
      visible = !!on && lines.length > 0;
      strip.hidden = !visible;
      button.title = !lines.length ? '导入或编辑歌词' : visible ? '隐藏歌词' : '显示歌词';
      button.setAttribute('aria-pressed', visible);
      $('lyKind').textContent = original ? '练习词' : source && source===track.embedded ? '内嵌歌词' : '歌词';
      if (visible) tick(getTime());
    }
    function showRows() {
      editor.hidden = true;
      list.hidden = $('lyShift').hidden = $('lyEdit').hidden = $('lySave').hidden = false;
      $('lyTitle').textContent = (original ? '练习词' : '歌词') + ' · ' + lines.length + ' 句';
      $('lyDelay').textContent = (delay > 0 ? '+' : '') + (delay / 1000).toFixed(1) + ' s';
      list.replaceChildren(...lines.map(({start, text}, i) => {
        const row = document.createElement('button');
        const label = document.createElement('time'), lyric = document.createElement('span');
        label.textContent = clock(start + delay);
        lyric.textContent = text;
        row.append(label, lyric);
        row.title = '定位到 ' + label.textContent;
        row.onclick = () => { followAfter = 0; seek((lines[i].start + delay) / 1000); };
        return row;
      }));
      active = -2;
      activeRow = null;
      followAfter = 0;
      tick(getTime());
    }
    function edit(text) {
      list.hidden = $('lyShift').hidden = $('lyEdit').hidden = $('lySave').hidden = true;
      editor.hidden = false;
      $('lyTitle').textContent = '编辑歌词';
      $('lyRemove').textContent = track.demo ? '恢复练习词' : track.embedded && source!==track.embedded ? '恢复内嵌歌词' : '移除歌词';
      $('lyRemove').hidden = (!source && !track.embedded) || original;
      field.value = text;
      field.focus();
      field.setSelectionRange(0,0);
      field.scrollTop = 0;
    }
    function syncPlay() {
      $('lyPlay').innerHTML = icon(media.paused ? 'play' : 'pause');
      $('lyPlay').title = media.paused ? '播放' : '暂停';
    }
    function open(draft) {
      if (!panel.open) panel.showModal();
      notify();
      $('lyName').textContent = track.name;
      $('lySeek').max = track.duration;
      syncPlay();
      if (draft != null || !lines.length) edit(draft ?? source);
      else showRows();
      tick(getTime());
    }
    function apply(parsed, demo = false) {
      ({source, lines} = parsed);
      delay = 0;
      original = demo || (track.demo && source === practice);
      active = -2;
      activeRow = null;
      setVisible(true);
      if (panel.open) { notify(); showRows(); }
      else notify('已载入 ' + lines.length + ' 句歌词');
      persist();
    }
    function load(song) {
      if (panel.open) panel.close();
      ++importId;
      track = song;
      // Microphone recordings and temporary imports keep lyrics in memory only.
      key = song.demo ? storageKey('demo') : song.builtin ? storageKey('demo-tao') : song.saved && song.key ? storageKey(song.key) : null;
      let saved;
      try { if (key) saved = JSON.parse(localStorage.getItem(key)); } catch { /* private browsing */ }
      original = !!song.demo && !saved?.source;
      const text = original ? practice : typeof saved?.source === 'string' ? saved.source : song.embedded || '';
      try { ({source, lines} = parse(text)); }
      catch { source = ''; lines = []; }
      active = -2;
      activeRow = null;
      delay = Number.isFinite(saved?.delay) ? saved.delay : 0;
      setVisible(saved?.visible !== false);
      if (source && !lines.length) toast((song.embedded?'已读取内嵌歌词，':'')+'没有时间戳，点击「词」查看或标记时间');
    }
    async function readLyrics(file) {
      if (file.size > 2 * 1024 * 1024) throw new Error('请选择不超过 2 MB 的歌词文件');
      const raw = decode(await file.arrayBuffer());
      if (!raw.trim() || raw.includes('\0')) throw new Error('未读取到有效歌词，请检查文件内容');
      return raw;
    }
    const fileError = error => error.name === 'Error' ? error.message : '读取失败，请使用 UTF-8 或 GBK 编码的歌词文件';
    // Queue imports have independent keys. They must not cancel the active
    // track's file reader, change the visible strip, or open the editor.
    async function attachFile(songKey, file) {
      if (!songKey || !file) return false;
      const dest = storageKey(songKey);
      let parsed;
      try {
        parsed = parse(await readLyrics(file));
      } catch (error) {
        toast((file.name || '歌词文件') + ' · ' + fileError(error));
        return false;
      }
      try {
        const timed = !!parsed.lines.length;
        if (!timed && (!parsed.source || localStorage.getItem(dest))) {
          toast((file.name || '歌词文件') + ' 没有时间戳，请切换到对应歌曲后手动导入');
          return false;
        }
        localStorage.setItem(dest, JSON.stringify({source:parsed.source, delay:0, visible:timed}));
        return true;
      } catch {
        toast('本地存储不可用，未能保存 ' + (file.name || '队列歌词'));
        return false;
      }
    }
    async function importFile(file) {
      if (!file || !track) return false;
      const id = ++importId;
      try {
        const raw = await readLyrics(file);
        if (id !== importId) return false;
        const parsed = parse(raw);
        if (!parsed.lines.length) {
          open(raw);
          notify('没有找到时间戳，请逐行标记或按时长均分');
        } else apply(parsed);
        return true;
      } catch (error) {
        if (id === importId) notify(fileError(error));
        return false;
      }
    }
    function hide() {
      if (panel.open) panel.close();
      setVisible(false);
    }
    function toggle() {
      if (!track) return;
      if (!lines.length) return open();
      setVisible(!visible);
      persist();
    }
    function shift(ms) {
      delay = ms;
      showRows();
      persist();
    }
    function mark() {
      const result = markLine(field.value, field.selectionStart, now());
      if (!result) return notify('请将光标放在要标记的歌词行');
      notify();
      field.value = result.value;
      field.focus();
      field.setSelectionRange(result.cursor, result.cursor);
      const row = result.value.slice(0,result.cursor).split('\n').length - 1;
      field.scrollTop = row * parseFloat(getComputedStyle(field).lineHeight) - field.clientHeight / 2;
    }

    button.onclick = toggle;
    $('lyOpen').onclick = () => open();
    $('lyEarlier').onclick = () => shift(delay - 100);
    $('lyLater').onclick = () => shift(delay + 100);
    $('lyDelay').onclick = () => shift(0);
    $('lyPlay').onclick = () => $('play').click();
    media.addEventListener('play', syncPlay);
    media.addEventListener('pause', syncPlay);
    $('lySeek').oninput = e => seek(+e.target.value);
    $('lyClose').onclick = () => panel.close();
    $('lyImport').onclick = () => $('lyFile').click();
    $('lyFile').onchange = e => { importFile(e.target.files[0]); e.target.value = ''; };
    $('lyEdit').onclick = () => { notify(); edit(exportLrc(lines, delay)); };
    $('lyCancel').onclick = () => { notify(); if (lines.length) showRows(); else panel.close(); };
    $('lyMark').onclick = mark;
    $('lyDivide').onclick = () => {
      const value = distribute(field.value, track.duration * 1000);
      if (!value) return notify('请先输入歌词');
      edit(value);
      notify('已按音频时长均分，请试听后调整时间');
    };
    $('lyApply').onclick = () => {
      try {
        const parsed = parse(field.value);
        if (!parsed.lines.length) return notify('请先标记时间，或点击「均分时间」');
        const untimed = parsed.source.split('\n').some(row => row.trim() && !metadata.test(row.trim()) && !row.match(stamp));
        if (untimed) return notify('还有歌词没标记时间，请补全后再应用');
        apply(parsed);
      } catch (error) { notify(error.message); }
    };
    $('lyRemove').onclick = () => {
      if(track.embedded && source!==track.embedded){
        const parsed=parse(track.embedded);
        if(parsed.lines.length) return apply(parsed);
        source=parsed.source; lines=[]; delay=0; active=-2; activeRow=null;
        setVisible(false); persist(); edit(source); notify('已恢复内嵌歌词，可逐行标记时间'); return;
      }
      if ($('lyRemove').textContent !== '确认移除') {
        $('lyRemove').textContent = '确认移除';
        return notify('这会移除当前歌曲的本地歌词，原文件保持不变');
      }
      if (track.demo) return apply(parse(practice), true);
      source = ''; lines = []; delay = 0;
      hide();
      persist();
      toast('已移除当前歌曲的歌词');
    };
    $('lySave').onclick = () => {
      const blob = new Blob([exportLrc(lines, delay)], {type:'text/plain;charset=utf-8'});
      if (download) return download(blob, 'lrc');
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.download = track.name + '.lrc';
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    };
    for (const type of ['wheel','touchmove','pointerdown']) {
      list.addEventListener(type, () => { followAfter = Date.now() + 4500; }, {passive:true});
    }
    panel.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !editor.hidden) {
        e.preventDefault();
        if (!e.repeat) mark();
      }
    };
    panel.onclick = e => {
      if (e.target !== panel) return;
      const r = panel.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) panel.close();
    };
    return {load, tick, importFile, attachFile, toggle, hide,
      snapshot:()=>({lines,delay,visible})};
  };
})();
