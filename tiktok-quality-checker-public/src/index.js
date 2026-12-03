
const TIKWM_ENDPOINT = 'https://www.tikwm.com/api/';
const MAX_HEADER_BYTES = 1024 * 1024; // Keep metadata reads small; retry at the tail only when needed.

function progress(stage,title,message){ /* Progress is displayed by the website while the server analyzes. */ }

function asText(u8, start, length) { return new TextDecoder().decode(u8.subarray(start, start + length)); }
function u32(v, p) { return v.getUint32(p, false); }
function u16(v, p) { return v.getUint16(p, false); }
function u64(v, p) { const hi=v.getUint32(p,false),lo=v.getUint32(p+4,false); return hi*4294967296+lo; }
function boxes(bytes, start=0, end=bytes.length) {
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength), out=[];let p=start;
  while(p+8<=end){let size=u32(v,p),head=8;const type=asText(bytes,p+4,4);if(size===1){if(p+16>end)break;size=u64(v,p+8);head=16;}else if(size===0)size=end-p;
    if(size<head||p+size>end)break;out.push({type,start:p,data:p+head,end:p+size,size});p+=size;
  }return out;
}
function child(list,type){return list.find(x=>x.type===type);}
function parseTrack(moovBytes, trak) {
  const root=boxes(moovBytes,trak.data,trak.end), tkhd=child(root,'tkhd'), mdia=child(root,'mdia');if(!mdia)return null;
  const md=boxes(moovBytes,mdia.data,mdia.end), mdhd=child(md,'mdhd'), hdlr=child(md,'hdlr'), minf=child(md,'minf');
  if(!minf)return null;
  const mi=boxes(moovBytes,minf.data,minf.end), stbl=child(mi,'stbl');if(!stbl)return null;
  const sb=boxes(moovBytes,stbl.data,stbl.end), stsd=child(sb,'stsd'), stts=child(sb,'stts');
  let handler='';if(hdlr)handler=asText(moovBytes,hdlr.data+8,4);
  let timescale=0,duration=0;
  if(mdhd){const p=mdhd.data,version=moovBytes[p];if(version===1){timescale=u32(new DataView(moovBytes.buffer),p+20);duration=u64(new DataView(moovBytes.buffer),p+24);}else{timescale=u32(new DataView(moovBytes.buffer),p+12);duration=u32(new DataView(moovBytes.buffer),p+16);}}
  let codec='',sampleRate=0,width=0,height=0,hdrDolbyVision='Not exposed';
  if(stsd){const p=stsd.data+8;if(p+8<=stsd.end){const entrySize=u32(new DataView(moovBytes.buffer),p),entryType=asText(moovBytes,p+4,4);codec=entryType;
      if(handler==='vide'&&p+entrySize<=stsd.end){
        width=u16(new DataView(moovBytes.buffer),p+32);height=u16(new DataView(moovBytes.buffer),p+34);
        // VisualSampleEntry child boxes begin after the fixed 78-byte sample-entry fields.
        const childStart=p+8+78, childEnd=p+entrySize;
        const entryChildren=childStart<=childEnd?boxes(moovBytes,childStart,childEnd):[];
        const dv=entryChildren.some(x=>x.type==='dvcC'||x.type==='dvvC');
        const colr=child(entryChildren,'colr'); let transfer=0,primaries=0;
        if(colr&&colr.end-colr.data>=10&&asText(moovBytes,colr.data,4)==='nclx'){
          const cv=new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength);
          primaries=u16(cv,colr.data+4);transfer=u16(cv,colr.data+6);
        }
        const hasHdrMetadata=!!child(entryChildren,'mdcv')||!!child(entryChildren,'clli');
        if(dv)hdrDolbyVision='Dolby Vision detected';
        else if((primaries===9&&(transfer===16||transfer===18))||hasHdrMetadata)hdrDolbyVision='HDR detected';
        else if(colr&&asText(moovBytes,colr.data,4)==='nclx')hdrDolbyVision='Not detected';
      }
      if(handler==='soun'&&p+entrySize<=stsd.end){sampleRate=u32(new DataView(moovBytes.buffer),p+32)/65536;}
    }}
  let fps=0;
  if(stts&&timescale){const p=stts.data+8,count=u32(new DataView(moovBytes.buffer),stts.data+4);let samples=0,ticks=0,off=p;for(let i=0;i<count&&off+8<=stts.end;i++,off+=8){const n=u32(new DataView(moovBytes.buffer),off),delta=u32(new DataView(moovBytes.buffer),off+4);samples+=n;ticks+=n*delta;}if(ticks>0)fps=samples/(ticks/timescale);}
  return {handler,codec,sampleRate,width,height,hdrDolbyVision,duration:timescale?duration/timescale:0,fps};
}
function parseMoov(bytes){
  let top=boxes(bytes),moov=child(top,'moov');
  if(!moov){
    // A range taken from the end of an MP4 can begin in the middle of mdat.
    // Locate the moov type and reconstruct its box boundary from its size field.
    for(let i=4;i+4<=bytes.length;i++){if(asText(bytes,i,4)!=='moov')continue;let start=i-4,size=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(start,false),header=8;if(size===1&&start+16<=bytes.length){size=u64(new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),start+8);header=16;}if(size>=header&&start+size<=bytes.length){const isolated=bytes.subarray(start,start+size);const found=child(boxes(isolated),'moov');if(found){bytes=isolated;moov=found;break;}}}
  }
  if(!moov)return null;
  const inner=boxes(bytes,moov.data,moov.end),tracks=inner.filter(x=>x.type==='trak').map(x=>parseTrack(bytes,x)).filter(Boolean);
  const video=tracks.find(x=>x.handler==='vide'),audio=tracks.find(x=>x.handler==='soun');
  if(!video&&!audio)return null;
  const codecNames={avc1:'H.264 / AVC',avc3:'H.264 / AVC',hvc1:'H.265 / HEVC',hev1:'H.265 / HEVC',vp09:'VP9',av01:'AV1',mp4v:'MPEG-4 Visual',mp4a:'AAC','ac-3':'Dolby Digital','ec-3':'Dolby Digital Plus'};
  return {width:video?.width||0,height:video?.height||0,fps:video?.fps||0,hdrDolbyVision:video?.hdrDolbyVision||'Not exposed',videoCodec:video?(codecNames[video.codec]||video.codec):'',duration:Math.max(video?.duration||0,audio?.duration||0),audioCodec:audio?(codecNames[audio.codec]||audio.codec):'',sampleRate:audio?.sampleRate||0};
}
async function rangeFetch(url,start,end){
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),9000);
  try{
    const res=await fetch(url,{headers:{Range:`bytes=${start}-${end}`,Accept:'video/mp4,application/octet-stream;q=0.9,*/*;q=0.8'},redirect:'follow',cache:'no-store',signal:controller.signal});
    if(res.status!==206){try{await res.body?.cancel();}catch{}throw new Error(res.status===200?'The video host does not support partial byte-range reads; refusing to download the full video.':`Media server returned HTTP ${res.status}.`);}
    const cr=res.headers.get('content-range')||'';const m=cr.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);const total=m&&m[3]!=='*'?Number(m[3]):0;
    return {bytes:new Uint8Array(await res.arrayBuffer()),total,contentType:res.headers.get('content-type')||''};
  }catch(e){if(e.name==='AbortError')throw new Error('The media server took too long to respond. Please retry.');throw e;}finally{clearTimeout(timeout);}
}
async function inspectMedia(mediaUrl,apiSize){
  progress('inspect','Inspecting media…','Reading MP4 metadata from a small byte range…');
  const first=await rangeFetch(mediaUrl,0,MAX_HEADER_BYTES-1);let total=first.total||apiSize||0;
  let parsed=parseMoov(first.bytes);
  if(!parsed&&total>0){progress('inspect','Inspecting media…','Checking the end of the MP4 file for its metadata index…');const tailStart=Math.max(0,total-MAX_HEADER_BYTES);const tail=await rangeFetch(mediaUrl,tailStart,total-1);parsed=parseMoov(tail.bytes);}
  if(!parsed)throw new Error('The media was resolved, but its MP4 metadata (moov box) was not found in the available byte ranges.');
  const duration=parsed.duration||0,size=total||apiSize||0;
  const bitrate=size>0&&duration>0?size*8/duration:0;
  return {...parsed,size,bitrate,bitrateMethod:bitrate?'Calculated from total file size ÷ duration':'Not exposed'};
}
function normalizeMediaUrl(value){if(!value)throw new Error('TikWM did not return a playable media URL.');let s=String(value).replace(/\\u0026/g,'&').replace(/&amp;/g,'&');if(s.startsWith('//'))s='https:'+s;else if(s.startsWith('/'))s='https://www.tikwm.com'+s;const u=new URL(s);if(!['https:'].includes(u.protocol))throw new Error('Resolver returned a non-HTTPS media URL.');return u.href;}
async function resolverFetch(url, options={}, timeoutMs=18000){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),timeoutMs);
  try{return await fetch(url,{...options,signal:controller.signal,redirect:'follow',cache:'no-store'});}
  catch(e){if(e.name==='AbortError')throw new Error('Resolver timed out.');throw e;}
  finally{clearTimeout(timeout);}
}
async function resolveWithTikwm(inputUrl){
  progress('resolve','Resolving video…','Trying the primary media resolver…');
  const body=new URLSearchParams({url:inputUrl,hd:'1',web:'1'});
  const res=await resolverFetch(TIKWM_ENDPOINT,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Accept':'application/json'},body});
  const raw=await res.text();let data;try{data=JSON.parse(raw);}catch{data=null;}
  if(!res.ok)throw new Error((data?.msg||raw||`HTTP ${res.status}`).slice(0,220));
  if(!data||Number(data.code)!==0||!data.data)throw new Error((data?.msg||'TikWM did not return a video.').slice(0,220));
  const d=data.data;
  if(Array.isArray(d.images)&&d.images.length)throw new Error('This link is a photo post, not a video.');
  const selected=d.hdplay||d.play;
  return {mediaUrl:normalizeMediaUrl(selected),size:Number(d.hdplay?d.hd_size:d.size)||0,sourceLabel:d.hdplay?'TikWM HD rendition':'TikWM standard rendition'};
}
async function resolveWithDrummerDuck(inputUrl){
  progress('resolve','Trying backup resolver…','The primary resolver is unavailable. Trying backup 1…');
  const endpoint='https://download-tktk-video.drummerduck.com/api/extract?url='+encodeURIComponent(inputUrl);
  const res=await resolverFetch(endpoint,{headers:{'Accept':'application/json'}});
  const raw=await res.text();let json;try{json=JSON.parse(raw);}catch{throw new Error('Backup 1 returned an unreadable response.');}
  if(!res.ok||json?.ok===false){const err=json?.error;const message=typeof err==='string'?err:(err?.message||err?.code||json?.message||`Backup 1 returned HTTP ${res.status}.`);throw new Error(message);}
  const media=Array.isArray(json?.data?.media)?json.data.media:[];
  const video=media.find(x=>x?.type==='video')||media[0];
  const variants=Array.isArray(video?.variants)?video.variants:[];
  const score=x=>Number(x.width||0)*Number(x.height||0)||parseInt(String(x.quality||'').match(/\d+/)?.[0]||'0',10);
  const ranked=variants.filter(x=>x?.url||x?.download_url).sort((a,b)=>score(b)-score(a));
  const chosen=ranked[0];
  const mediaUrl=chosen?.url||chosen?.download_url||video?.url;
  if(!mediaUrl)throw new Error('Backup 1 did not return a video rendition.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:Number(chosen?.size_bytes||chosen?.size||video?.size_bytes)||0,sourceLabel:'Backup resolver 1'};
}
async function resolveWithTdown(inputUrl){
  progress('resolve','Trying backup resolver…','Trying backup 2…');
  const endpoint='https://tdownv4.sl-bjs.workers.dev/?down='+encodeURIComponent(inputUrl);
  const res=await resolverFetch(endpoint,{headers:{'Accept':'application/json'}});
  const raw=await res.text();let json;try{json=JSON.parse(raw);}catch{throw new Error('Backup 2 returned an unreadable response.');}
  if(!res.ok)throw new Error(json?.error||`Backup 2 returned HTTP ${res.status}.`);
  const mediaUrl=json?.download_url||json?.data?.download_url||json?.video_url||json?.data?.video_url||json?.url;
  if(!mediaUrl)throw new Error(json?.error||json?.message||'Backup 2 did not return a video rendition.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:Number(json?.size||json?.data?.size)||0,sourceLabel:'Backup resolver 2'};
}

function htmlLink(fragment, patterns) {
  for (const pattern of patterns) {
    const match = fragment.match(pattern);
    if (match?.[1]) return match[1].replace(/\\\//g, '/').replace(/&amp;/g, '&');
  }
  return '';
}
async function resolveWithTiklyDown(inputUrl) {
  const endpoint='https://api.tiklydown.eu.org/api/download?url='+encodeURIComponent(inputUrl);
  const res=await resolverFetch(endpoint,{headers:{'Accept':'application/json','User-Agent':'Mozilla/5.0'}},12000);
  const raw=await res.text();let data;try{data=JSON.parse(raw);}catch{data=null;}
  if(!res.ok)throw new Error(`TiklyDown HTTP ${res.status}`);
  const video=data?.video||{};
  const mediaUrl=video.noWatermark||video.watermark||video.play;
  if(!mediaUrl)throw new Error(data?.message||'TiklyDown returned no video URL.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:Number(video.size||data?.size)||0,sourceLabel:'TiklyDown'};
}
async function resolveWithDlpanda(inputUrl) {
  const res=await resolverFetch('https://dlpanda.com/wp-json/aio-dl/video-data/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Accept':'application/json','User-Agent':'Mozilla/5.0'},body:new URLSearchParams({url:inputUrl})},12000);
  const raw=await res.text();
  if(!res.ok)throw new Error(`DLPanda HTTP ${res.status}`);
  let mediaUrl='';
  try {
    const data=JSON.parse(raw);
    const walk=value=>{
      if(!value||typeof value!=='object')return '';
      if(typeof value.url==='string'&&/^https:\/\//i.test(value.url))return value.url;
      for(const child of Object.values(value)){const found=walk(child);if(found)return found;}
      return '';
    };
    mediaUrl=walk(data);
  } catch {}
  if(!mediaUrl)mediaUrl=htmlLink(raw,[/"url":"(https:[^"]+\.mp4[^"]*)"/i,/"url"\s*:\s*"(https:[^"]+)"/i]);
  if(!mediaUrl)throw new Error('DLPanda returned no video URL.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:0,sourceLabel:'DLPanda'};
}
async function resolveWithMusicalDown(inputUrl) {
  const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64)','Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Referer':'https://musicaldown.com/en'};
  const home=await resolverFetch('https://musicaldown.com/en',{headers},10000);
  const homeHtml=await home.text();
  if(!home.ok)throw new Error(`MusicalDown homepage HTTP ${home.status}`);
  const token=homeHtml.match(/name="token"\s+value="([^"]+)"/i)?.[1];
  const form=new URLSearchParams({link:inputUrl,locale:'en'});
  if(token)form.set('token',token);
  const res=await resolverFetch('https://musicaldown.com/download',{method:'POST',headers,body:form},12000);
  const html=await res.text();
  if(!res.ok)throw new Error(`MusicalDown HTTP ${res.status}`);
  const mediaUrl=htmlLink(html,[/href="([^"]+)"[^>]*>\s*(?:<[^>]+>\s*)*(?:Download\s+)?HD/i,/href="([^"]+)"[^>]*>\s*(?:<[^>]+>\s*)*Download(?:\s+Video)?(?:\s+\[No\s*Watermark\])?</i]);
  if(!mediaUrl)throw new Error('MusicalDown returned no video URL.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:0,sourceLabel:'MusicalDown'};
}
async function resolveWithSnapTik(inputUrl) {
  const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64)','Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Referer':'https://snaptik.app/en'};
  const home=await resolverFetch('https://snaptik.app/en',{headers},10000);
  const homeHtml=await home.text();
  if(!home.ok)throw new Error(`SnapTik homepage HTTP ${home.status}`);
  const token=homeHtml.match(/name="token"\s+value="([^"]+)"/i)?.[1];
  if(!token)throw new Error('SnapTik token was not present.');
  const res=await resolverFetch('https://snaptik.app/abc',{method:'POST',headers,body:new URLSearchParams({url:inputUrl,lang:'en',token})},12000);
  const html=await res.text();
  if(!res.ok)throw new Error(`SnapTik HTTP ${res.status}`);
  const mediaUrl=htmlLink(html,[/href="([^"]+)"[^>]*>\s*(?:<[^>]+>\s*)*Download/i]);
  if(!mediaUrl)throw new Error('SnapTik returned no video URL.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:0,sourceLabel:'SnapTik'};
}
async function resolveWithSsstik(inputUrl) {
  const headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64)','Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','Referer':'https://ssstik.io/en'};
  const home=await resolverFetch('https://ssstik.io/en',{headers},10000);
  const homeHtml=await home.text();
  if(!home.ok)throw new Error(`SSSTik homepage HTTP ${home.status}`);
  const token=homeHtml.match(/name="tt"\s+value="([^"]+)"/i)?.[1];
  if(!token)throw new Error('SSSTik token was not present.');
  const res=await resolverFetch('https://ssstik.io/abc?url=dl',{method:'POST',headers,body:new URLSearchParams({id:inputUrl,locale:'en',tt:token})},12000);
  const html=await res.text();
  if(!res.ok)throw new Error(`SSSTik HTTP ${res.status}`);
  const mediaUrl=htmlLink(html,[/href="([^"]+)"[^>]*id="hd_download"/i,/<a[^>]+href="(https:[^"]+)"[^>]*class="[^"]*without_watermark[^"]*"/i]);
  if(!mediaUrl)throw new Error('SSSTik returned no video URL.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:0,sourceLabel:'SSSTik'};
}


async function resolveWithTikTokEmbed(inputUrl) {
  // TikTok app share links (vt.tiktok.com / vm.tiktok.com) are redirect
  // URLs, not video IDs. Follow them first, then inspect both the final URL
  // and returned page markup for the canonical /video/<id> path.
  const canonical = await resolverFetch(inputUrl,{headers:{'Accept':'text/html,application/xhtml+xml','User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'}},12000);
  const finalUrl = canonical.url || inputUrl;
  let html = '';
  try { html = await canonical.text(); } catch {}
  if (!canonical.ok) throw new Error('TikTok share link returned HTTP '+canonical.status+'.');

  const idPatterns = [
    /\/video\/(\d{15,25})/i,
    /"itemId"\s*:\s*"(\d{15,25})"/i,
    /"item_id"\s*:\s*"(\d{15,25})"/i,
    /"videoId"\s*:\s*"(\d{15,25})"/i
  ];
  let id = '';
  for (const source of [finalUrl,inputUrl,html]) {
    for (const pattern of idPatterns) {
      const match = source.match(pattern);
      if (match?.[1]) { id = match[1]; break; }
    }
    if (id) break;
  }
  if(!id)throw new Error('TikTok share link redirected, but its video ID was not exposed. The short link may be temporarily inaccessible to this resolver.');

  const res = await resolverFetch('https://www.tiktok.com/embed/v2/'+id,{headers:{'Accept':'text/html','User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'}},12000);
  const embedHtml = await res.text();
  if(!res.ok)throw new Error('TikTok embed returned HTTP '+res.status+'.');
  const candidates=[];
  const add=value=>{if(typeof value!=='string')return;const decoded=value.replaceAll('\\/','/').replaceAll('\\u002F','/').replaceAll('\\u0026','&').replaceAll('&amp;','&');if(/^https?:\/\//i.test(decoded))candidates.push(decoded);};
  const walk=(value,depth=0)=>{
    if(!value||depth>18)return;
    if(typeof value==='string'){
      if((value.startsWith('{')||value.startsWith('['))&&value.length<800000){try{walk(JSON.parse(value),depth+1);}catch{}}
      return;
    }
    if(Array.isArray(value)){for(const item of value)walk(item,depth+1);return;}
    if(typeof value==='object'){
      for(const [key,item] of Object.entries(value)){
        if(/^(playAddr|downloadAddr|play_addr|download_addr|src)$/i.test(key))add(item);
        walk(item,depth+1);
      }
    }
  };
  const scripts=[...embedHtml.matchAll(/<script[^>]*id=["']([^"']+)["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for(const match of scripts){if(/REHYDRATION|SIGI_STATE|NEXT_DATA|__NEXT_DATA__/i.test(match[1]))walk(match[2]);}
  for(const match of embedHtml.matchAll(/<video[^>]+src=["']([^"']+)["']/gi))add(match[1]);
  for(const match of embedHtml.matchAll(/<meta[^>]+property=["']og:video["'][^>]+content=["']([^"']+)["']/gi))add(match[1]);
  const mediaUrl=candidates.find(x=>/tiktokcdn|byteoversea|ibytedtos|muscdn/i.test(x))||candidates[0];
  if(!mediaUrl)throw new Error('TikTok embed did not expose a playable video URL.');
  return {mediaUrl:normalizeMediaUrl(mediaUrl),size:0,sourceLabel:'TikTok embed'};
}

async function resolveVideo(inputUrl){
  // Race independent resolvers. The first valid playable URL wins, so a slow
  // or rate-limited provider cannot hold up the quality inspection.
  const providers=[
    {name:'TikWM',run:resolveWithTikwm},
    {name:'DrummerDuck',run:resolveWithDrummerDuck},
    {name:'Tdown',run:resolveWithTdown},
    {name:'TikTok embed',run:resolveWithTikTokEmbed},
    {name:'TiklyDown',run:resolveWithTiklyDown},
    {name:'DLPanda',run:resolveWithDlpanda},
    {name:'MusicalDown',run:resolveWithMusicalDown},
    {name:'SnapTik',run:resolveWithSnapTik},
    {name:'SSSTik',run:resolveWithSsstik}
  ];
  const failures=[];
  const attempts=providers.map(async provider=>{
    try{
      const result=await provider.run(inputUrl);
      return {...result,resolver:provider.name};
    }catch(e){
      const message=String(e?.message||e||'Unknown resolver error')
        .split(String.fromCharCode(13)).join(' ')
        .split(String.fromCharCode(10)).join(' ')
        .slice(0,150);
      failures.push({name:provider.name,message});
      throw new Error(provider.name+': '+message);
    }
  });
  try{
    return await Promise.any(attempts);
  }catch{
    const rateLimited=failures.filter(x=>/rate.?limit|api limit|daily limit|429|too many requests|quota|requests per day/i.test(x.message));
    const explicitUnavailable=failures.find(x=>/\b(video|post)\s+(?:is\s+)?(?:private|deleted|not found)\b|\b(?:private|deleted)\s+(?:video|post)\b/i.test(x.message));
    const detail=failures.map(x=>`${x.name}: ${x.message}`).join(' | ').slice(0,650);
    // A resolver login wall, age gate, or generic PROTECTED response is not
    // proof that the TikTok post itself is restricted.
    if(explicitUnavailable)throw new Error(`A resolver explicitly reported that the ${explicitUnavailable.message}. Other resolver failures: ${detail}`);
    if(rateLimited.length===providers.length)throw new Error(`All ${providers.length} TikTok resolvers are rate-limited. Try again later. Details: ${detail}`);
    throw new Error(`The video could not be inspected because the available resolvers could not access its media. A login wall or age-restriction message from one resolver does not prove your post is private or age-restricted. Try again later. Details: ${detail}`);
  }
}
async function checkTikTok(inputUrl){
  let u;try{u=new URL(inputUrl);}catch{throw new Error('Enter a valid TikTok URL.');}
  if(!/(^|\.)tiktok\.com$/i.test(u.hostname)||u.protocol!=='https:')throw new Error('Only HTTPS TikTok links are supported.');
  const resolved=await resolveVideo(u.href);
  progress('inspect','Inspecting media…','Video link resolved. Preparing the MP4 metadata check…');
  const report=await inspectMedia(resolved.mediaUrl,resolved.size);
  progress('report','Finishing report…','Formatting the measured video and audio properties…');
  return {...report,inputUrl:u.href,sourceLabel:resolved.sourceLabel};
}
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') return json({ok:true,service:'TikTok Quality Checker'});
    if (url.pathname !== '/api/check') return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return json({ok:false,error:'Use POST for video checks.'},405);
    let body;
    try { body = await request.json(); } catch { return json({ok:false,error:'Send a valid JSON request.'},400); }
    const input = String(body?.url || '').trim();
    if (!input || input.length > 2048) return json({ok:false,error:'Enter a TikTok video URL.'},400);
    try {
      const report = await checkTikTok(input);
      return json({ok:true,report});
    } catch (e) {
      return json({ok:false,error:e?.message || 'The video could not be checked.'},422);
    }
  }
};
