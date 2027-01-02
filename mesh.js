'use strict';
(() => {
  window.opener = null;
  const $ = id => document.getElementById(id);
  const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), b => b.toString(16).padStart(2,'0')).join('');
  const valid = id => typeof id === 'string' && /^[a-f0-9]{20}$/.test(id);
  const alias = name => typeof name === 'string' && name.trim() && name.length <= 16 && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(name);
  const me = nonce(), links = new Map(), pending = new Map(), blocked = new Set(), seen = new Set();
  const maxHops = 5, maxLinks = 5, maxRoutes = 16;
  let name, bus, ticket, active = true, count = 0, glow = [], pulse, lastScene;
  let paths = new Map(), names = new Map();
  const tabRoom = location.hash.slice(1);
  const channel = valid(tabRoom) ? tabRoom : nonce();
  if (location.hash) history.replaceState(null,'',location.pathname);
  const title = id => id === me ? 'You' : names.get(id) || 'Left lab';
  const describe = path => path.map(title).join(' → ');
  const open = id => links.get(id)?.dc?.readyState === 'open';
  const direct = id => open(id) && !blocked.has(id) && !links.get(id).remote;
  function log(s) {
    const li = document.createElement('li');
    li.textContent = new Date().toLocaleTimeString('en-GB')+'   '+s;
    $('events').prepend(li);
    if ($('events').children.length > 60) $('events').lastChild.remove();
  }
  function send(id, data) {
    const dc = links.get(id)?.dc;
    if (!open(id) || dc.bufferedAmount > 64000) return false;
    try { dc.send(JSON.stringify(data)); return true; } catch { return false; }
  }

  // Every neighbour advertises its shortest simple paths. Only send a
  // changed table and never advertise a route back into its own path.
  function update() {
    paths = new Map();
    names = new Map([[me,name]]);
    const add = route => {
      const dest = route.at(-1);
      if (!paths.has(dest)) paths.set(dest, []);
      paths.get(dest).push(route);
    };
    for (const [id,l] of links) if (open(id)) {
      names.set(id,l.name);
      if (direct(id)) add([me,id]);
    }
    for (const [id,l] of links) if (direct(id)) {
      for (const r of l.routes) {
        if (r.some(([node]) => node === me)) continue;
        if (names.size + r.filter(([node]) => !names.has(node)).length > maxRoutes) continue;
        for (const [node,n] of r) if (!names.has(node)) names.set(node,n);
        add([me,...r.map(v => v[0])]);
      }
    }
    for (const choices of paths.values()) choices.sort((a,b) => a.length-b.length || a.join().localeCompare(b.join()));
    for (const [id,l] of links) if (open(id)) {
      const routes = [];
      if (direct(id)) for (const choices of paths.values()) {
        const path = choices[0];
        if (!path.includes(id) && path.length <= maxHops) routes.push(path.map(n => [n,names.get(n)]));
      }
      const packet = {kind:'routes',block:blocked.has(id),routes};
      const stamp = JSON.stringify(packet);
      if (stamp !== l.sent && send(id,packet)) l.sent = stamp;
    }
    render();
  }
  function validRoute(r,id) {
    return Array.isArray(r) && r.length >= 2 && r.length <= maxHops &&
      r.every(v => Array.isArray(v) && v.length === 2 && valid(v[0]) && alias(v[1])) &&
      r[0][0] === id && new Set(r.map(v => v[0])).size === r.length;
  }
  function receive(id,p) {
    const l = links.get(id);
    if (p.kind === 'routes') {
      if (!Array.isArray(p.routes) || p.routes.length > maxRoutes || !p.routes.every(r => validRoute(r,id)) ||
          typeof p.block !== 'boolean') return;
      l.remote = p.block;
      l.routes = p.routes;
      update();
      return;
    }
    const {path,kind,key,text} = p;
    if (!direct(id) || !valid(key) || !['ping','chat','ack'].includes(kind) || !Array.isArray(path) ||
        path.length < 2 || path.length > maxHops+1 || new Set(path).size !== path.length ||
        !path.every(valid) || typeof text !== 'string' || text.length > 240) return;
    const i = path.indexOf(me);
    if (i < 1 || path[i-1] !== id || seen.has(kind+key)) return;
    seen.add(kind+key);
    if (seen.size > 256) seen.delete(seen.values().next().value);
    if (i < path.length-1) {
      const next = path[i+1];
      if (direct(next) && send(next,{kind,key,path,text}) && kind !== 'ack') {
        $('forwarded').textContent = ++count;
        log('Forwarded '+kind+' · '+describe(path));
        flash(path);
      }
    } else if (kind === 'ack') {
      const job = pending.get(key);
      if (!job || job.path.join() !== [...path].reverse().join()) return;
      pending.delete(key);
      const time = Math.round(performance.now()-job.start)+' ms';
      $('lag').textContent = time;
      log((job.kind === 'ping' ? 'Pong' : 'Delivered')+' · '+describe(job.path)+' · '+time);
      flash(job.path);
    } else {
      log((kind === 'ping' ? 'Incoming ping' : 'Received “'+text+'”')+' · '+describe(path));
      flash(path);
      send(id,{kind:'ack',key,path:[...path].reverse(),text:''});
    }
  }
  function chosen() {
    const choices = paths.get($('dest').value) || [];
    return choices.find(p => !$('via').value || p.join() === $('via').value);
  }
  function transmit(text) {
    const path = chosen(), key = nonce(), kind = text ? 'chat' : 'ping';
    if (!path || !direct(path[1]) || !send(path[1],{kind,key,text,path})) { log('No available route.'); return false; }
    pending.set(key,{kind,path,start:performance.now()});
    setTimeout(() => { if (pending.delete(key)) log('No reply · '+describe(path)); },8000);
    log((text ? 'Sent “'+text+'”' : 'Ping sent')+' · '+describe(path));
    flash(path);
    return true;
  }

  // Make a single offer or answer containing local candidates. No STUN,
  // TURN, XT login, server-side room service or persisted session.
  function validSignal(v) {
    return v && valid(v.id) && v.id !== me && alias(v.name) && valid(v.tag) &&
      ['offer','answer'].includes(v.type) && typeof v.sdp === 'string' && v.sdp.length <= 14000 &&
      v.sdp.startsWith('v=0') && v.sdp.includes('m=application') && !/^m=(audio|video)/m.test(v.sdp);
  }
  function drop(l) {
    if (!l || l.done) return;
    l.done = true;
    clearTimeout(l.timer);
    if (links.get(l.id) === l) {
      links.delete(l.id);
      blocked.delete(l.id);
      if (l.live) log(l.name+' disconnected.');
    }
    if (ticket === l) reset('Pairing ended. Make a new invitation to retry.');
    l.pc.close();
    if (active) update();
  }
  function wire(l,dc) {
    if (l.done || l.dc || dc.label !== 'xt-mesh-1') { dc.close(); return; }
    l.dc = dc;
    dc.onopen = () => {
      if (!active || l.done || links.get(l.id) !== l) return drop(l);
      clearTimeout(l.timer);
      l.live = true;
      if (ticket === l) {
        reset('Paired with '+l.name+'.');
        $('setup').open = false;
      }
      log('Connected to '+l.name+'.');
      update();
    };
    dc.onclose = () => drop(l);
    dc.onmessage = e => {
      if (!active || l.done || !l.live || typeof e.data !== 'string' || e.data.length > 12000) return;
      let p;
      try { p = JSON.parse(e.data); } catch { return; }
      if (p && typeof p === 'object') receive(l.id,p);
    };
  }
  function identify(l,v) {
    if (links.has(v.id) || links.size >= maxLinks) throw Error('Already paired or no space.');
    l.id = v.id; l.name = v.name;
    links.set(l.id,l);
  }
  function prepare(v,automatic) {
    if (links.size >= maxLinks || (v && links.has(v.id))) throw Error('Already connected or five direct peers reached.');
    const pc = new RTCPeerConnection({iceServers:[]});
    const l = {pc, tag:v?.tag || nonce(), routes:[]};
    l.timer = setTimeout(() => drop(l),automatic ? 25000 : 180000);
    pc.onconnectionstatechange = () => {
      if (['closed','failed'].includes(pc.connectionState)) drop(l);
    };
    if (v) identify(l,v);
    return l;
  }
  async function describePeer(l,v) {
    const pc = l.pc;
    if (v) {
      pc.ondatachannel = e => wire(l,e.channel);
      await pc.setRemoteDescription({type:'offer',sdp:v.sdp});
    } else wire(l,pc.createDataChannel('xt-mesh-1'));
    await pc.setLocalDescription(v ? await pc.createAnswer() : await pc.createOffer());
    if (pc.iceGatheringState !== 'complete') await new Promise(resolve => {
      const timeout = setTimeout(resolve,4500);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') { clearTimeout(timeout); resolve(); }
      };
    });
    if (l.done) throw Error('Cancelled.');
    const {sdp,type} = pc.localDescription;
    return {id:me,name,tag:l.tag,sdp,type};
  }
  async function answer(l,v) {
    if (v.type !== 'answer' || v.tag !== l.tag || l.pc.signalingState !== 'have-local-offer') throw Error('Use the reply to this invitation.');
    if (!l.id) identify(l,v);
    if (v.id !== l.id) throw Error('Wrong device.');
    await l.pc.setRemoteDescription({type:'answer',sdp:v.sdp});
  }

  // An opt-in test tab uses only same-browser signalling. All pings,
  // chat and routing still travel through WebRTC data channels.
  async function localTab(p) {
    if (!active || !p || p.id === me || !valid(p.id) || !alias(p.name)) return;
    let l;
    try {
      if (p.type === 'hello' && !links.has(p.id)) {
        l = prepare(null,true);
        identify(l,p);
        bus.postMessage({...await describePeer(l),to:p.id});
      } else if (p.to === me && validSignal(p)) {
        if (p.type === 'offer') {
          l = prepare(p,true);
          bus.postMessage({...await describePeer(l,p),to:p.id});
        } else {
          l = links.get(p.id);
          if (!l || l.live || l.tag !== p.tag) return;
          await answer(l,p);
        }
      }
    } catch { if (l) drop(l); log('Tab pairing failed. Check your local network.'); }
  }

  function reset(info) {
    ticket = null;
    $('code').value = $('paste').value = '';
    $('output').hidden = $('cancel').hidden = true;
    $('create').disabled = $('apply').disabled = $('accept').hidden = false;
    $('pasteLabel').textContent = 'Or paste an invitation here';
    $('apply').textContent = 'Make reply';
    $('pairInfo').textContent = info;
  }
  async function encode(v) {
    const bytes = new TextEncoder().encode(JSON.stringify(v));
    if (window.CompressionStream) {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
      return 'XT1Z'+btoa(String.fromCharCode(...compressed));
    }
    return 'XT1B'+btoa(String.fromCharCode(...bytes));
  }
  async function decode(value) {
    const code = value.replace(/\s+/g,'');
    if (!/^XT1[BZ]/.test(code) || code.length > 24000) return null;
    const raw = Uint8Array.from(atob(code.slice(4)),x => x.charCodeAt(0));
    let bytes = raw;
    if (code[3] === 'Z') {
      const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      const out = new Uint8Array(18000);
      let offset = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        if (offset+part.value.length > out.length) { await reader.cancel(); return null; }
        out.set(part.value,offset);
        offset += part.value.length;
      }
      bytes = out.slice(0,offset);
    }
    const v = JSON.parse(new TextDecoder().decode(bytes));
    return validSignal(v) ? v : null;
  }
  function showQR(value) {
    const canvas = $('qr');
    canvas.hidden = true;
    if (value.length > 2900) return;
    try {
      const qr = new window.XTQR(0,1);
      qr.addData(value); qr.make();
      const n = qr.getModuleCount();
      canvas.width = canvas.height = 6*(n+8);
      const c = canvas.getContext('2d');
      c.fillStyle = 'white'; c.fillRect(0,0,canvas.width,canvas.height);
      c.fillStyle = 'black';
      for (let r=0;r<n;r++) for (let col=0;col<n;col++) {
        if (qr.isDark(r,col)) c.fillRect((col+4)*6,(r+4)*6,6,6);
      }
      canvas.hidden = false;
    } catch { /* the text remains available */ }
  }
  async function manual(v) {
    let l;
    try {
      l = prepare(v,false);
      ticket = l;
      $('create').disabled = $('apply').disabled = true;
      $('cancel').hidden = false;
      $('pairInfo').textContent = 'Gathering local addresses…';
      const code = await encode(await describePeer(l,v));
      if (ticket !== l) return;
      $('code').value = code;
      $('codeLabel').textContent = v ? 'Your reply' : 'Your invitation';
      $('output').hidden = false;
      showQR(code);
      $('accept').hidden = !!v;
      $('paste').value = '';
      $('pasteLabel').textContent = 'Paste the reply here';
      $('apply').disabled = false;
      $('apply').textContent = 'Connect';
      $('pairInfo').textContent = v ? 'Return your reply to the first device. Keep this page open.' :
        'Share this invitation privately. Paste the reply below within three minutes.';
    } catch { drop(l); reset('Could not start. Check for an existing link or a full lab.'); }
  }
  $('create').onclick = () => manual(null);
  $('cancel').onclick = () => drop(ticket);
  $('copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('code').value); $('pairInfo').textContent = 'Copied. Share privately with your test partner.'; }
    catch { $('code').select(); $('pairInfo').textContent = 'Copy the selected code.'; }
  };
  $('accept').onsubmit = async e => {
    e.preventDefault();
    const l = ticket;
    $('apply').disabled = true;
    try {
      const v = await decode($('paste').value);
      if (l !== ticket) return;
      if (!v || v.type !== (l ? 'answer' : 'offer') || (l && l.tag !== v.tag)) throw Error();
      if (!l) return manual(v);
      $('pairInfo').textContent = 'Connecting… If this stalls, check Wi-Fi and make a fresh invitation.';
      await answer(l,v);
    } catch {
      if (l?.id) drop(l);
      $('apply').disabled = false;
      $('pairInfo').textContent = 'That code did not match. Check the device and copy the whole code.';
    }
  };

  function options(el,items) {
    const key = JSON.stringify(items);
    if (key === el.dataset.key) return;
    const old = el.value;
    el.replaceChildren(...items.map(([id,n]) => new Option(n,id)));
    if (items.some(([id]) => id === old)) el.value = old;
    el.dataset.key = key;
  }
  function flash(path) {
    glow = path; draw(); clearTimeout(pulse);
    pulse = setTimeout(() => { glow = []; draw(); },3000);
  }
  function draw() {
    const state = JSON.stringify([[...names],[...paths],glow]);
    if (state === lastScene) return;
    lastScene = state;
    const map = $('map'), pos = new Map(), edges = new Set();
    map.replaceChildren();
    function svg(tag,attrs,s) {
      const el = document.createElementNS('http://www.w3.org/2000/svg',tag);
      for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
      if (s) el.textContent = s;
      map.append(el);
    }
    const n = names.size;
    [...names.keys()].forEach((id,i) => {
      const angle = 2*Math.PI*i/n + (n===2 ? Math.PI : -Math.PI/2);
      pos.set(id,n===1 ? [180,108] : [180+126*Math.cos(angle),108+82*Math.sin(angle)]);
    });
    function line(a,b,cls) {
      if (!pos.has(a) || !pos.has(b)) return;
      const key = [a,b].sort().join();
      if (!cls && edges.has(key)) return;
      edges.add(key);
      const [x1,y1] = pos.get(a), [x2,y2] = pos.get(b);
      svg('line',{x1,y1,x2,y2,class:cls});
    }
    for (const list of paths.values()) for (const path of list) {
      path.slice(1).forEach((v,i) => line(path[i],v,''));
    }
    glow.slice(1).forEach((id,i) => line(glow[i],id,'flow'));
    for (const [id,[x,y]] of pos) {
      const s = title(id);
      svg('circle',{cx:x,cy:y,r:18});
      svg('text',{x,y:y+5},Array.from(s)[0].toUpperCase());
      svg('text',{x,y:y+34},s.length > 9 ? s.slice(0,7)+'…' : s);
    }
  }
  function render() {
    const others = [...names].filter(([id]) => id!==me);
    options($('dest'), others.map(([id,n]) => [id,others.filter(([,a])=>a===n).length>1 ? n+' · '+id.slice(-4) : n]));
    const id = $('dest').value;
    const routes = (paths.get(id)||[]).filter(p=>p.length>2);
    options($('via'),[['','Automatic'],...routes.map(p => [p.join(),'Via '+describe(p.slice(1,-1))])]);
    $('tools').disabled = !id;
    $('hint').hidden = !!id;
    $('block').disabled = !open(id);
    $('block').textContent = blocked.has(id) ? 'Restore direct' : 'Block direct';
    $('direct').textContent = [...links.keys()].filter(direct).length;
    const path = chosen();
    $('path').textContent = path ? describe(path) : id ? 'No route. Restore the direct link or pair another device.' : '';
    $('ping').disabled = $('submit').disabled = !path;
    draw();
  }
  $('dest').onchange = () => { $('via').value = ''; render(); };
  $('via').onchange = render;
  $('block').onclick = () => {
    const id = $('dest').value;
    if (blocked.has(id)) blocked.delete(id); else blocked.add(id);
    $('via').value = '';
    log((blocked.has(id) ? 'Blocked' : 'Restored')+' direct traffic with '+title(id)+'.');
    update();
  };
  $('ping').onclick = () => transmit('');
  $('send').onsubmit = e => {
    e.preventDefault();
    const text = $('message').value.trim();
    if (text && transmit(text)) $('message').value = '';
  };
  $('clear').onclick = () => $('events').replaceChildren();
  $('tab').onclick = () => window.open('mesh.html#'+channel,'_blank','noopener,noreferrer');
  $('enter').onsubmit = e => {
    e.preventDefault();
    if (!window.RTCPeerConnection || !alias($('alias').value)) {
      $('error').textContent = 'Enter a short name and use a browser with WebRTC.'; return;
    }
    name = $('alias').value.trim();
    $('me').textContent = name;
    $('room').hidden = $('leave').hidden = false;
    $('start').hidden = $('beta').hidden = true;
    if (window.BroadcastChannel) {
      bus = new BroadcastChannel('xt-lab-'+channel);
      bus.onmessage = e => localTab(e.data);
      bus.postMessage({type:'hello',id:me,name});
    } else $('tab').hidden = true;
    log('Joined as '+name+'.');
    update();
  };
  function closeLab() {
    active = false;
    bus?.close();
    drop(ticket);
    for (const l of links.values()) drop(l);
    pending.clear();
    $('events').replaceChildren();
    $('message').value = $('paste').value = $('code').value = '';
  }
  $('leave').onclick = () => { closeLab(); location.replace('mesh.html'); };
  window.addEventListener('pagehide',closeLab);
  window.addEventListener('pageshow',e => { if (e.persisted && !active) location.reload(); });
})();
