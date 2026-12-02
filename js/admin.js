(()=>{
const $=id=>document.getElementById(id);
let pricing={},pricingSha="",siteContent={},contentSha="";
async function api(action,extra={}){const r=await fetch("/.netlify/functions/admin-api",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...extra})});const d=await r.json().catch(()=>({error:"Unexpected response"}));if(!r.ok)throw Error(d.error||"Request failed");return d}
function status(id,msg,kind=""){const e=$(id);e.textContent=msg;e.className="status "+kind}
function field(label,value,oninput,type="text",multiline=false){const w=document.createElement("label");w.className="edit-field";w.textContent=label;const i=document.createElement(multiline?"textarea":"input");if(!multiline)i.type=type;i.value=value??"";if(multiline){i.rows=3;i.style.cssText="width:100%;padding:11px;border:1px solid var(--line);border-radius:6px;font:14px 'DM Sans';resize:vertical"}i.addEventListener("input",()=>oninput(i.value));w.append(i);return w}
function setPath(obj,path,value){const keys=path.split(".");let cur=obj;for(let i=0;i<keys.length-1;i++)cur=cur[keys[i]];cur[keys.at(-1)]=value}
const contentFields=[
{section:"Homepage hero",fields:[["home.eyebrow","Small heading",false],["home.titleStart","Main title — first part",false],["home.titleAccent","Main title — highlighted part",false],["home.titleEnd","Main title — final part",false],["home.description","Hero description",true],["home.button","Hero button label",false]]},
{section:"Homepage service introductions",fields:[["home.buildTitle","Build card title",false],["home.buildDescription","Build card description",true],["home.aiTitle","AI card title",false],["home.aiDescription","AI card description",true],["home.secureTitle","Secure card title",false],["home.secureDescription","Secure card description",true]]},
{section:"Homepage proof section",fields:[["home.proofTitleStart","Heading — first part",false],["home.proofTitleAccent","Heading — highlighted part",false],["home.proofDescription","Description",true]]},
{section:"About Us text",fields:[["about.eyebrow","Small heading",false],["about.titleStart","Main title — first part",false],["about.titleAccent","Main title — highlighted part",false],["about.intro","Introduction",true],["about.detail","Additional description",true],["about.button","Button label",false]]}
];
function renderContent(){
const box=$("content-editor");box.innerHTML="";
contentFields.forEach(group=>{const section=document.createElement("div");section.className="price-card";const h=document.createElement("h3");h.textContent=group.section;section.append(h);group.fields.forEach(([path,label,multi])=>{const v=path.split(".").reduce((o,k)=>o?.[k],siteContent);section.append(field(label,v||"",value=>setPath(siteContent,path,value),"text",multi))});box.append(section)});
const imageBox=$("about-image-editor");imageBox.innerHTML="";
const preview=document.createElement("img");preview.alt="About Us image preview";preview.style.cssText="display:"+(siteContent.about?.image?"block":"none")+";max-width:100%;max-height:260px;object-fit:contain;border:1px solid var(--line);border-radius:8px;margin:8px 0";
if(siteContent.about?.image)preview.src=siteContent.about.image;
const input=document.createElement("input");input.type="file";input.accept="image/jpeg,image/png,image/webp,image/avif";input.style.display="block";input.addEventListener("change",()=>uploadAboutImage(input.files?.[0],preview));
imageBox.append(preview,input);
}
async function uploadAboutImage(file,preview){
if(!file)return;
const allowed={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/avif":"avif"};
if(!allowed[file.type]){status("image-status","Choose a JPG, PNG, WebP or AVIF image.","error");return}
if(file.size>5*1024*1024){status("image-status","The image must be 5 MB or smaller.","error");return}
status("image-status","Uploading image…");
try{
const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error("Could not read image."));reader.readAsDataURL(file)});
const base64=String(dataUrl).split(",")[1];
const result=await api("upload-image",{filename:"about-"+Date.now()+"."+allowed[file.type],mimeType:file.type,content:base64});
siteContent.about.image=result.path;preview.src=result.path;preview.style.display="block";
status("image-status","Image uploaded. Save website content to display it on the About page.","ok");
}catch(e){status("image-status",e.message,"error")}
}
function renderPricing(){
const box=$("catalog-editor");box.innerHTML="";
(pricing.groups||[]).forEach(g=>{
const panel=document.createElement("section");panel.className="panel";
const h=document.createElement("h2");h.textContent=g.name;panel.append(h,field("Section heading",g.name,v=>g.name=v),field("Section introduction",g.intro,v=>g.intro=v,"text",true));
(g.cards||[]).forEach((c,ci)=>{
const card=document.createElement("div");card.className="price-card";const title=document.createElement("h3");title.textContent="Service card "+(ci+1);card.append(title,field("Service title",c.title,v=>c.title=v),field("Description",c.description,v=>c.description=v,"text",true),field("Price amount (leave blank for custom quote)",c.price,v=>c.price=v,"number"),field("Currency",c.currency||"KES",v=>c.currency=v),field("Price note",c.priceNote||"Custom quote",v=>c.priceNote=v));
const del=document.createElement("button");del.className="secondary";del.textContent="Remove card";del.onclick=()=>{g.cards.splice(ci,1);renderPricing()};card.append(del);panel.append(card)
});
const add=document.createElement("button");add.className="secondary";add.textContent="+ Add service card";add.onclick=()=>{g.cards.push({id:"service-"+Date.now(),title:"New service",description:"",price:"",currency:"KES",priceNote:"Custom quote"});renderPricing()};panel.append(add);box.append(panel)
});
const offer=$("offer-editor");offer.innerHTML="";
offer.append(field("Offer title",pricing.offer?.title||"",v=>pricing.offer.title=v),field("Offer label",pricing.offer?.label||"",v=>pricing.offer.label=v),field("Offer price",pricing.offer?.amount||"",v=>pricing.offer.amount=v,"number"),field("Currency",pricing.offer?.currency||"KES",v=>pricing.offer.currency=v),field("Offer note",pricing.offer?.note||"",v=>pricing.offer.note=v,"text",true))
}
async function load(){
const [p,c]=await Promise.all([api("get",{path:"pricing.json"}),api("get",{path:"site-content.json"})]);
pricing=JSON.parse(p.content);pricingSha=p.sha;siteContent=JSON.parse(c.content);contentSha=c.sha;renderPricing();renderContent()
}
async function saveContent(){
const b=$("save-content");b.disabled=true;status("content-status","Saving website content…");
try{const r=await api("save",{path:"site-content.json",content:JSON.stringify(siteContent,null,2),sha:contentSha});contentSha=r.sha;status("content-status","Website text saved successfully.","ok")}
catch(e){status("content-status",e.message,"error")}finally{b.disabled=false}
}
async function savePricing(){
const b=$("save-catalog");b.disabled=true;status("catalog-status","Saving service cards and prices…");
try{const r=await api("save",{path:"pricing.json",content:JSON.stringify(pricing,null,2),sha:pricingSha});pricingSha=r.sha;status("catalog-status","Service cards and prices saved successfully.","ok")}
catch(e){status("catalog-status",e.message,"error")}finally{b.disabled=false}
}
async function login(){
const b=$("login-button");b.disabled=true;status("login-status","Signing in…");
try{await api("login",{username:$("username").value.trim(),password:$("password").value});$("login-panel").classList.add("hidden");$("workspace").classList.remove("hidden");await load()}
catch(e){status("login-status",e.message,"error")}finally{b.disabled=false}
}
async function logout(){try{await api("logout")}catch(_){}$("workspace").classList.add("hidden");$("login-panel").classList.remove("hidden")}
$("login-button").addEventListener("click",login);$("password").addEventListener("keydown",e=>{if(e.key==="Enter")login()});
$("logout").addEventListener("click",logout);$("save-catalog").addEventListener("click",savePricing);$("save-content").addEventListener("click",saveContent);
api("session").then(()=>{$("login-panel").classList.add("hidden");$("workspace").classList.remove("hidden");load().catch(e=>status("content-status",e.message,"error"))}).catch(()=>{});
})();