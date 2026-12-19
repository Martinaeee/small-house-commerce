/**
 * Runs inline in <head> before Next's async chunks hydrate.
 *
 * A deploy replaces the hashed /_next/static files. Tabs still holding the
 * previous HTML (or requests landing during the container swap) then get
 * 404/502 for chunks, which leaves the storefront unhydrated: dead buttons,
 * missing lazy images and an add-to-cart that never responds. One guarded
 * reload after the new build is serving recovers the page.
 */
export const CHUNK_RELOAD_GUARD_SCRIPT = `(function(){try{
var w=window;
if(w.__luwagChunkGuard)return;
var path=w.location&&w.location.pathname||"";
if(path.indexOf("/admin")===0||path.indexOf("/preview")===0)return;
w.__luwagChunkGuard=true;
var KEY="luwag_chunk_reload_v1";
var WINDOW_MS=30000;
var TIMEOUT_MS=30000;
var RETRY_MS=1000;
var handling=false;
function recentlyReloaded(){
var raw=null;
try{raw=w.sessionStorage.getItem(KEY);}catch(e){}
if(!raw)return false;
var at=parseInt(raw,10);
return !isNaN(at)&&Date.now()-at<WINDOW_MS;
}
function reloadOnce(){
if(recentlyReloaded())return;
try{w.sessionStorage.setItem(KEY,String(Date.now()));}catch(e){}
try{w.location.reload();}catch(e){}
}
function isChunkUrl(url){
return typeof url==="string"&&url.indexOf("/_next/static/")!==-1;
}
function handle(url){
if(handling||recentlyReloaded())return;
handling=true;
if(!url){w.setTimeout(function(){reloadOnce();},50);return;}
var deadline=Date.now()+TIMEOUT_MS;
function waitThenProbe(){
if(recentlyReloaded())return;
if(Date.now()>=deadline){handling=false;return;}
w.setTimeout(probe,RETRY_MS);
}
function probe(){
if(recentlyReloaded())return;
if(Date.now()>=deadline){handling=false;return;}
var done=function(status){
if(status===404||status===410||status>0&&status<400){reloadOnce();return;}
waitThenProbe();
};
try{
if(typeof w.fetch!=="function"){done(0);return;}
w.fetch(url,{cache:"no-store",credentials:"same-origin"}).then(function(res){
try{if(res.body&&res.body.cancel){var p=res.body.cancel();if(p&&p.catch)p.catch(function(){});}}catch(e){}
done(res.status);
},function(){done(0);});
}catch(e){done(0);}
}
probe();
}
w.addEventListener("error",function(event){
var t=event&&event.target;
if(!t)return;
var tag=t.tagName;
if(tag==="SCRIPT"&&isChunkUrl(t.src)){handle(t.src);return;}
if(tag==="LINK"&&(t.rel||"").toLowerCase()==="stylesheet"&&isChunkUrl(t.href)){handle(t.href);}
},true);
w.addEventListener("unhandledrejection",function(event){
var r=event&&event.reason;
var msg=r&&(r.message||String(r))||"";
if(r&&(r.name==="ChunkLoadError"||/Failed to load chunk|Loading chunk [^ ]+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i.test(msg))){
handle(null);
}
});
try{
var links=document.querySelectorAll("link[rel=stylesheet]");
for(var i=0;i<links.length;i++){
var link=links[i];
var href=link.href;
if(!isChunkUrl(href))continue;
var rules=null;
try{rules=link.sheet&&link.sheet.cssRules?link.sheet.cssRules.length:null;}catch(e){continue;}
if(rules>0)continue;
var entries=[];
try{entries=w.performance?w.performance.getEntriesByName(href):[];}catch(e){}
if(entries&&entries.length){handle(href);break;}
}
}catch(e){}
}catch(e){}})();`;
