import crypto from "node:crypto";

const ALLOWED_FILES = new Set(["index.html","pricing.json","site-content.json","services.html","work.html","contact.html","about.html","faq.html"]);
const json = (res, status, data, headers = {}) => { res.statusCode=status; res.setHeader("Content-Type","application/json"); res.setHeader("Cache-Control","no-store"); for (const [k,v] of Object.entries(headers)) res.setHeader(k,v); res.end(JSON.stringify(data)); };
const env = (key) => process.env[key] || "";
function cookie(req,name){const raw=req.headers.cookie||"";const part=raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));return part?decodeURIComponent(part.slice(name.length+1)):"";}
function sign(payload){return crypto.createHmac("sha256",env("ADMIN_SESSION_SECRET")).update(payload).digest("base64url");}
function makeSession(username){const payload=Buffer.from(JSON.stringify({user:username,exp:Date.now()+8*60*60*1000})).toString("base64url");return payload+"."+sign(payload);}
function validSession(req){const token=cookie(req,"charisi_admin_session");const [payload,signature]=token.split(".");if(!payload||!signature||!env("ADMIN_SESSION_SECRET"))return false;const expected=sign(payload);const a=Buffer.from(signature),b=Buffer.from(expected);if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return false;try{const data=JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));return data.exp>Date.now()&&typeof data.user==="string";}catch{return false;}}
function setSession(res,value,maxAge=28800){res.setHeader("Set-Cookie","charisi_admin_session="+value+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age="+maxAge);}
async function db(path, options={}){const url=env("SUPABASE_URL"),key=env("SUPABASE_SERVICE_ROLE_KEY");if(!url||!key)throw new Error("Server setup incomplete: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");const r=await fetch(url+"/rest/v1/"+path,{...options,headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",...(options.headers||{})}});const text=await r.text();let data;try{data=text?JSON.parse(text):null}catch{data=text}if(!r.ok)throw new Error(data?.message||data?.hint||"Database request failed.");return data;}
async function getAdmin(){const rows=await db("admin_accounts?select=username,salt,password_hash&singleton=eq.true",{headers:{Prefer:"return=representation"}});return rows?.[0]||null;}
function verifyPassword(password,salt,hash){const actual=crypto.scryptSync(password,salt,64);const expected=Buffer.from(hash,"hex");return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);}
async function github(path,method="GET",content,sha){const token=env("CREO_GITHUB_TOKEN");if(!token)throw new Error("Server setup incomplete: add CREO_GITHUB_TOKEN.");const branch=env("CONTENT_BRANCH")||"main";const url="https://api.github.com/repos/kinaronana/creo-technologies/contents/"+encodeURIComponent(path).replace(/%2F/g,"/")+(method==="GET"?"?ref="+encodeURIComponent(branch):"");const headers={Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"};const options={method,headers};if(method==="PUT"){headers["Content-Type"]="application/json";options.body=JSON.stringify({message:"Update "+path+" via Charisi Labs admin",content:Buffer.from(content,"utf8").toString("base64"),sha,branch});}const r=await fetch(url,options);const data=await r.json();if(!r.ok)throw new Error(data.message||"GitHub request failed.");return data;}
async function githubUpload(path,base64){const token=env("CREO_GITHUB_TOKEN");if(!token)throw new Error("Server setup incomplete: add CREO_GITHUB_TOKEN.");const branch=env("CONTENT_BRANCH")||"main";const url="https://api.github.com/repos/kinaronana/creo-technologies/contents/"+encodeURIComponent(path).replace(/%2F/g,"/");const r=await fetch(url,{method:"PUT",headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","Content-Type":"application/json"},body:JSON.stringify({message:"Upload About image via Charisi Labs admin",content:base64,branch})});const data=await r.json();if(!r.ok)throw new Error(data.message||"Image upload failed.");return data;}
export default async function handler(req,res){
 if(req.method==="OPTIONS"){res.statusCode=204;res.setHeader("Allow","POST, OPTIONS");return res.end();}
 if(req.method!=="POST"){res.setHeader("Allow","POST");return json(res,405,{error:"Method not allowed."});}
 try{
  const body=typeof req.body==="string"?JSON.parse(req.body):(req.body||{});
  if(body.action==="register"){
   const username=String(body.username||"").trim(),password=String(body.password||""),setupToken=String(body.setupToken||"");
   if(!env("ADMIN_SETUP_TOKEN")||!env("ADMIN_SESSION_SECRET")||!env("SUPABASE_URL")||!env("SUPABASE_SERVICE_ROLE_KEY"))return json(res,503,{error:"Administrator setup is incomplete. Configure the required Vercel environment variables."});
   const provided=Buffer.from(setupToken),expected=Buffer.from(env("ADMIN_SETUP_TOKEN"));
   if(!provided.length||provided.length!==expected.length||!crypto.timingSafeEqual(provided,expected))return json(res,401,{error:"The one-time setup key is incorrect."});
   if(!/^[A-Za-z0-9._-]{3,40}$/.test(username))return json(res,400,{error:"Username must be 3–40 characters and use letters, numbers, dots, underscores or hyphens."});
   if(password.length<12||password.length>256)return json(res,400,{error:"Password must be at least 12 characters."});
   const current=await getAdmin();if(current)return json(res,409,{error:"An administrator account already exists. Registration is closed."});
   const salt=crypto.randomBytes(16).toString("hex"),password_hash=crypto.scryptSync(password,salt,64).toString("hex");
   await db("admin_accounts",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify({singleton:true,username,salt,password_hash})});
   return json(res,200,{ok:true});
  }
  if(body.action==="login"){
   const admin=await getAdmin();if(!admin||!env("ADMIN_SESSION_SECRET"))return json(res,503,{error:"Admin login is not configured yet. Complete one-time account setup."});
   const username=String(body.username||""),password=String(body.password||"");
   const u=Buffer.from(username),expected=Buffer.from(admin.username);const userOk=u.length===expected.length&&crypto.timingSafeEqual(u,expected);
   if(!userOk||!verifyPassword(password,admin.salt,admin.password_hash))return json(res,401,{error:"Incorrect username or password."});
   setSession(res,makeSession(username));return json(res,200,{ok:true});
  }
  if(body.action==="logout"){setSession(res,"",0);return json(res,200,{ok:true});}
  if(!validSession(req))return json(res,401,{error:"Your session has expired. Please sign in again."});
  if(body.action==="session")return json(res,200,{ok:true});
  if(body.action==="upload-image"){
   const filename=String(body.filename||""),mimeType=String(body.mimeType||""),base64=String(body.content||"");
   const extensions={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/avif":"avif"};
   if(!extensions[mimeType]||!new RegExp("^about-[0-9]+\\."+extensions[mimeType]+"$").test(filename))return json(res,400,{error:"Invalid image type or filename."});
   if(!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))return json(res,400,{error:"Invalid image data."});
   const bytes=Buffer.from(base64,"base64");if(!bytes.length||bytes.length>3*1024*1024)return json(res,413,{error:"The image must be 3 MB or smaller."});
   const saved=await githubUpload("images/"+filename,base64);return json(res,200,{ok:true,path:saved.content.path});
  }
  if(body.action==="get"){const path=String(body.path||"");if(!ALLOWED_FILES.has(path))return json(res,400,{error:"That file cannot be accessed."});const file=await github(path);return json(res,200,{content:Buffer.from(file.content,"base64").toString("utf8"),sha:file.sha});}
  if(body.action==="save"){const path=String(body.path||"");if(!ALLOWED_FILES.has(path)||typeof body.content!=="string"||typeof body.sha!=="string")return json(res,400,{error:"Invalid save request."});if(Buffer.byteLength(body.content,"utf8")>500000)return json(res,413,{error:"File is too large."});if(path==="pricing.json"){let parsed;try{parsed=JSON.parse(body.content)}catch{return json(res,400,{error:"Pricing data must be valid JSON."})}if(!Array.isArray(parsed.groups)||!parsed.groups.length||parsed.groups.some(g=>!Array.isArray(g.cards)))return json(res,400,{error:"Pricing data must contain service groups and cards."});}const saved=await github(path,"PUT",body.content,body.sha);return json(res,200,{ok:true,sha:saved.content.sha});}
  return json(res,400,{error:"Unknown action."});
 }catch(error){return json(res,500,{error:error.message||"The request could not be completed."});}
}
