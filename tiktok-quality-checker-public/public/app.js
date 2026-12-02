const $ = id => document.getElementById(id);
let lastReport = null;
let checking = false;
const stages = {resolve:18,inspect:62,report:88,done:100};
const fmt = {
  bytes(n) { if (!Number.isFinite(n) || n <= 0) return 'Not exposed'; return n < 1048576 ? `${(n/1024).toFixed(0)} KB` : `${(n/1048576).toFixed(2)} MB`; },
  rate(n) { return Number.isFinite(n) && n > 0 ? `${Number.isInteger(n) ? n : n.toFixed(2)} fps` : 'Not exposed'; },
  bitrate(n) { return Number.isFinite(n) && n > 0 ? (n >= 1e6 ? `${(n/1e6).toFixed(2)} Mbps` : `${(n/1000).toFixed(0)} Kbps`) : 'Not exposed'; },
  duration(n) { if (!Number.isFinite(n) || n <= 0) return 'Not exposed'; const s=Math.round(n),m=Math.floor(s/60),r=s%60; return m ? `${m}m ${String(r).padStart(2,'0')}s` : `${r}s`; }
};
function metric(label,value,detail='') { const d=document.createElement('div');d.className='metric';const l=document.createElement('div');l.className='label';l.textContent=label;const v=document.createElement('div');v.className='value';v.textContent=value;d.append(l,v);if(detail){const x=document.createElement('div');x.className='detail';x.textContent=detail;d.append(x);}return d; }
function setProgress(stage,title,message){
  $('progressPanel').hidden=false;$('progressTitle').textContent=title;$('progressMessage').textContent=message;$('progressBar').style.width=`${stages[stage]||18}%`;
  const order=['resolve','inspect','report'];const at=order.indexOf(stage);
  document.querySelectorAll('[data-step]').forEach(el=>{const i=order.indexOf(el.dataset.step);el.classList.toggle('active',i===at);el.classList.toggle('done',i>=0&&i<at);});
  $('status').textContent=message;
}
function error(message){ lastReport=null;$('reportPanel').hidden=true;$('progressPanel').hidden=true;$('errorBox').hidden=false;$('errorText').textContent=message;$('status').textContent='Check failed';$('headline').textContent='No verified report was produced.';$('subhead').textContent='Try another public video link or retry later.';$('metrics').replaceChildren(); }
function render(r){
  lastReport=r;$('reportPanel').hidden=false;$('progressPanel').hidden=true;$('errorBox').hidden=true;$('metrics').replaceChildren();
  const res=r.width&&r.height?`${Math.min(r.width,r.height)}p`:'Not exposed';
  const dims=r.width&&r.height?`${r.width}×${r.height}`:'Not exposed';
  const shortSide=r.width&&r.height?Math.min(r.width,r.height):null;
  const viewerNote=$('viewerNote');
  viewerNote.classList.remove('quality-low','quality-hd','quality-full','quality-unknown');
  if(shortSide!==null && shortSide<720){
    viewerNote.classList.add('quality-low');
    $('viewerNoteTitle').textContent='Viewers are getting a heavily compressed version.';
    $('viewerExplanation').textContent='';
    $('viewerNoteIcon').textContent='!';
  } else if(shortSide!==null && shortSide>=1080){
    viewerNote.classList.add('quality-full');
    $('viewerNoteTitle').textContent='Viewers are getting the full-quality version. TikTok did not compress this video.';
    $('viewerExplanation').textContent='';
    $('viewerNoteIcon').textContent='✓';
  } else if(shortSide!==null){
    viewerNote.classList.add('quality-hd');
    $('viewerNoteTitle').textContent='Viewers are getting an HD version.';
    $('viewerExplanation').textContent='';
    $('viewerNoteIcon').textContent='HD';
  } else {
    viewerNote.classList.add('quality-unknown');
    $('viewerNoteTitle').textContent='What TikTok viewers are actually getting';
    $('viewerExplanation').textContent='The resolution was not exposed, so the checker cannot determine the quality level.';
    $('viewerNoteIcon').textContent='i';
  }
  const fps=fmt.rate(r.fps),vcodec=r.videoCodec||'Not exposed',br=fmt.bitrate(r.bitrate),size=fmt.bytes(r.size),dur=fmt.duration(r.duration);
  $('headline').textContent=r.width&&r.height?`This media rendition is ${res} (${dims}).`:'Media was resolved, but resolution was not exposed in its MP4 header.';
  $('subhead').textContent=`${fps} · ${vcodec} · ${br}. These measurements describe the resolved file, not a comparison with your original upload.`;
  $('status').textContent=`Analysis complete · ${r.sourceLabel} · ${new Date().toLocaleTimeString()}`;
  $('metrics').append(metric('Resolution',res,dims),metric('Frame rate',fps),metric('Video',vcodec),metric('Bitrate',br,r.bitrateMethod||''),metric('File size',size),metric('Duration',dur),metric('Audio',r.audioCodec||'Not exposed',r.sampleRate?`${(r.sampleRate/1000).toFixed(1)} kHz`:''),metric('HDR / Dolby Vision',r.hdrDolbyVision||'Not exposed'));


}
function validTikTokUrl(s){try{const u=new URL(s);return u.protocol==='https:'&&/(^|\.)tiktok\.com$/i.test(u.hostname);}catch{return false;}}
$('clearBtn').addEventListener('click',()=>{
  if(checking)return;$('videoUrl').value='';$('videoUrl').focus();lastReport=null;$('errorBox').hidden=true;$('reportPanel').hidden=true;$('progressPanel').hidden=true;$('metrics').replaceChildren();$('status').textContent='Link cleared. Paste another TikTok link.';$('headline').textContent='Ready to inspect a TikTok video.';$('subhead').textContent='Your report will show the technical properties of the resolved media file.';
});
$('checkBtn').addEventListener('click',async()=>{
  if(checking)return;const url=$('videoUrl').value.trim();if(!validTikTokUrl(url)){error('Enter a valid HTTPS TikTok video URL, including a vt.tiktok.com or vm.tiktok.com share link.');return;}
  checking=true;$('checkBtn').disabled=true;$('clearBtn').disabled=true;$('checkBtn').textContent='Please wait…';$('errorBox').hidden=true;$('reportPanel').hidden=true;$('metrics').replaceChildren();$('subhead').textContent='The checker is resolving the link and reading media metadata. No playback is started.';setProgress('resolve','Please wait…','Resolving the TikTok link and inspecting the video metadata on the server…');
  try{const response=await fetch('/api/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url})});const r=await response.json();if(!response.ok||!r?.ok)throw new Error(r?.error||'Unknown server error');render(r.report);}catch(e){error(e.message||String(e));}finally{checking=false;$('checkBtn').disabled=false;$('clearBtn').disabled=false;$('checkBtn').textContent='Check video';}
});

$('videoUrl').addEventListener('keydown',e=>{if(e.key==='Enter')$('checkBtn').click();});
