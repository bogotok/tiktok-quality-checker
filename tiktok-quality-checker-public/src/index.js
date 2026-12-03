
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
  if(mdhd){const p=mdhd.data,version=moovBytes[p];if(version===1){timescale=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+20);duration=u64(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+24);}else{timescale=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+12);duration=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+16);}}
  let codec='',sampleRate=0,width=0,height=0,hdrDolbyVision='Not exposed';
  if(stsd){const p=stsd.data+8;if(p+8<=stsd.end){const entrySize=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p),entryType=asText(moovBytes,p+4,4);codec=entryType;
      if(handler==='vide'&&p+entrySize<=stsd.end){
        width=u16(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+32);height=u16(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+34);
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
      if(handler==='soun'&&p+entrySize<=stsd.end){sampleRate=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),p+32)/65536;}
    }}
  let fps=0;
  if(stts&&timescale){const p=stts.data+8,count=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),stts.data+4);let samples=0,ticks=0,off=p;for(let i=0;i<count&&off+8<=stts.end;i++,off+=8){const n=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),off),delta=u32(new DataView(moovBytes.buffer,moovBytes.byteOffset,moovBytes.byteLength),off+4);samples+=n;ticks+=n*delta;}if(ticks>0)fps=samples/(ticks/timescale);}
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

function decodeTikTokValue(value){
  return String(value||'').replace(/\\u002F/gi,'/').replace(/\\u0026/gi,'&').replace(/\\u003D/gi,'=').replace(/\\u0025/gi,'%').replace(/\\\//g,'/').replace(/&amp;/g,'&').replace(/&quot;/g,'"');
}
function normalizeMediaUrl(value){
  const decoded=decodeTikTokValue(value);
  if(!/^https:\/\//i.test(decoded))throw new Error('TikTok did not expose a secure playable media URL.');
  const u=new URL(decoded);
  if(!/(^|\.)((tiktokcdn|byteoversea|ibytedtos|muscdn|tiktokv)\.com|bytecdn\.cn)$/i.test(u.hostname)&&!/(^|\.)tiktokcdn-us\.com$/i.test(u.hostname))throw new Error('TikTok metadata returned an unrecognized media host; refusing to inspect an unrelated URL.');
  return u.href;
}
function findTikTokVideoId(...sources){
  for(const source of sources){if(typeof source!=='string')continue;for(const pattern of [/\/video\/(\d{15,25})/i,/"itemId"\s*:\s*"(\d{15,25})"/i,/"item_id"\s*:\s*"(\d{15,25})"/i,/"videoId"\s*:\s*"(\d{15,25})"/i]){const m=source.match(pattern);if(m?.[1])return m[1];}}
  return '';
}
function parseTikTokState(html){
  const states=[],patterns=[/<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i,/<script[^>]+id=["']SIGI_STATE["'][^>]*>([\s\S]*?)<\/script>/i,/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i];
  for(const pattern of patterns){const m=html.match(pattern);if(m?.[1])try{states.push(JSON.parse(m[1]));}catch{}}
  return states;
}
function collectTikTokRenditions(value,out=[],depth=0){
  if(!value||depth>24)return out;
  if(Array.isArray(value)){for(const item of value)collectTikTokRenditions(item,out,depth+1);return out;}
  if(typeof value!=='object')return out;
  const playAddr=value.playAddr||value.play_addr||value.downloadAddr||value.download_addr;
  const bitrateInfo=Array.isArray(value.bitrateInfo)?value.bitrateInfo:(Array.isArray(value.bitrate_info)?value.bitrate_info:[]);
  if(typeof playAddr==='string')out.push({url:playAddr,bitrate:Number(value.bitrate||0),width:Number(value.width||0),height:Number(value.height||0),size:Number(value.dataSize||value.size||0)});
  for(const item of bitrateInfo){const url=item?.PlayAddr?.UrlList?.[0]||item?.playAddr?.urlList?.[0]||item?.playAddr||item?.play_addr?.url_list?.[0]||item?.play_addr;if(typeof url==='string')out.push({url,bitrate:Number(item.Bitrate||item.bitrate||0),width:Number(item.Width||item.width||0),height:Number(item.Height||item.height||0),size:Number(item.DataSize||item.dataSize||0)});}
  for(const child of Object.values(value))collectTikTokRenditions(child,out,depth+1);
  return out;
}
function chooseTikTokRendition(states,html){
  const candidates=[];for(const state of states)collectTikTokRenditions(state,candidates);
  const unique=new Map();for(const item of candidates){try{const url=normalizeMediaUrl(item.url);const old=unique.get(url);if(!old||item.bitrate>old.bitrate)unique.set(url,{...item,url});}catch{}}
  return [...unique.values()].sort((a,b)=>(b.bitrate||b.width*b.height||b.size)-(a.bitrate||a.width*a.height||a.size))[0]||null;
}
async function resolverFetch(url,options={},timeoutMs=15000){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),timeoutMs);
  try{return await fetch(url,{...options,signal:controller.signal,redirect:'follow',cache:'no-store'});}
  catch(e){if(e.name==='AbortError')throw new Error('TikTok request timed out.');throw e;}finally{clearTimeout(timeout);}
}
async function fetchTikTokPage(url){
  const response=await resolverFetch(url,{headers:{'Accept':'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8','Accept-Language':'en-US,en;q=0.9','User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'}});
  const html=await response.text();if(!response.ok)throw new Error('TikTok page returned HTTP '+response.status+'.');
  return {html,finalUrl:response.url||url};
}
async function resolveVideo(inputUrl){
  progress('resolve','Resolving TikTok media…','Reading the public TikTok video page and its media metadata…');
  let page;try{page=await fetchTikTokPage(inputUrl);}catch(e){throw new Error('TikTok did not allow the checker to read the public video page. '+String(e.message||e));}
  const id=findTikTokVideoId(page.finalUrl,inputUrl,page.html);
  let rendition=chooseTikTokRendition(parseTikTokState(page.html),page.html);
  if(!rendition&&id){try{const embed=await fetchTikTokPage('https://www.tiktok.com/embed/v2/'+id);rendition=chooseTikTokRendition(parseTikTokState(embed.html),embed.html);}catch{}}
  if(!rendition){if(!id)throw new Error('TikTok did not expose a video ID or playable media metadata for this share link. The post may still be public; anonymous page access can be limited.');throw new Error('TikTok exposed the video page but did not provide a playable media rendition to an anonymous request. This does not prove the post is private or age-restricted.');}
  return {mediaUrl:rendition.url,size:Number(rendition.size)||0,sourceLabel:'TikTok public playback metadata',renditionWidth:rendition.width||0,renditionHeight:rendition.height||0,renditionBitrate:rendition.bitrate||0};
}
async function rangeFetch(url,start,end){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),9000);
  try{
    const res=await fetch(url,{headers:{Range:'bytes='+start+'-'+end,Accept:'video/mp4,application/octet-stream;q=0.9,*/*;q=0.8'},redirect:'follow',cache:'no-store',signal:controller.signal});
    if(res.status!==206){try{await res.body?.cancel();}catch{}throw new Error(res.status===200?'The video host does not support partial byte-range reads; refusing to download the full video.':'Media server returned HTTP '+res.status+'.');}
    const cr=res.headers.get('content-range')||'',m=cr.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i),total=m&&m[3]!=='*'?Number(m[3]):0;
    return {bytes:new Uint8Array(await res.arrayBuffer()),total,contentType:res.headers.get('content-type')||''};
  }catch(e){if(e.name==='AbortError')throw new Error('The media server took too long to respond. Please retry.');throw e;}finally{clearTimeout(timeout);}
}
async function inspectMedia(mediaUrl,apiSize){
  progress('inspect','Inspecting media…','Reading MP4 metadata from a small byte range…');
  const first=await rangeFetch(mediaUrl,0,MAX_HEADER_BYTES-1);let total=first.total||apiSize||0,parsed=parseMoov(first.bytes);
  if(!parsed&&total>0){progress('inspect','Inspecting media…','Checking the end of the MP4 file for its metadata index…');const tail=await rangeFetch(mediaUrl,Math.max(0,total-MAX_HEADER_BYTES),total-1);parsed=parseMoov(tail.bytes);}
  if(!parsed)throw new Error('The media was resolved, but its MP4 metadata (moov box) was not found in the available byte ranges.');
  const duration=parsed.duration||0,size=total||apiSize||0,bitrate=size>0&&duration>0?size*8/duration:0;
  return {...parsed,size,bitrate,bitrateMethod:bitrate?'Estimated from total file size ÷ duration (includes audio and container overhead)':'Not exposed'};
}
async function checkTikTok(inputUrl){
  let u;try{u=new URL(inputUrl);}catch{throw new Error('Enter a valid TikTok URL.');}
  if(!/(^|\.)tiktok\.com$/i.test(u.hostname)||u.protocol!=='https:')throw new Error('Only HTTPS TikTok links are supported.');
  const resolved=await resolveVideo(u.href);
  progress('inspect','Inspecting media…','Video link resolved. Preparing the MP4 metadata check…');
  const report=await inspectMedia(resolved.mediaUrl,resolved.size);
  progress('report','Finishing report…','Formatting the measured video and audio properties…');
  return {...report,inputUrl:u.href,sourceLabel:resolved.sourceLabel,renditionWidth:resolved.renditionWidth||0,renditionHeight:resolved.renditionHeight||0,renditionBitrate:resolved.renditionBitrate||0};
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
