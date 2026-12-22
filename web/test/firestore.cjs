const cp=require('child_process'),assert=require('node:assert/strict');
const port=18787,project='demo-puro',base='http://127.0.0.1:'+port+'/v1/projects/'+project+'/databases/(default)/documents';
// Run from the repository root with FIRESTORE_EMULATOR_JAR set to the local emulator JAR.
assert(process.env.FIRESTORE_EMULATOR_JAR);
const child=cp.spawn(process.env.JAVA_BIN || 'java',['-jar',process.env.FIRESTORE_EMULATOR_JAR,'--host','127.0.0.1','--port',String(port),'--project_id',project,'--rules','firestore.rules'],{windowsHide:true});
child.stderr.on('data',d=>{if(/ERROR|Error compiling|Invalid/.test(d))console.log(d.toString().slice(0,200))});
function token(uid){const enc=data=>Buffer.from(JSON.stringify(data)).toString('base64url');return enc({alg:'none',typ:'JWT'})+'.'+enc({sub:uid,user_id:uid,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600,aud:project,iss:'https://securetoken.google.com/'+project,firebase:{sign_in_provider:'password'}})+'.'}
async function test(path,uid,expected,body){
const res=await fetch(base+path,{method:body?'PATCH':'GET',headers:uid?{Authorization:'Bearer '+token(uid),'Content-Type':'application/json'}:{},body:body?JSON.stringify({fields:body}):undefined});
if(res.status!==expected) console.log((await res.text()).slice(0,170));
assert.equal(res.status,expected,path);console.log(path,uid,expected);
}
(async()=>{
try{
for(let i=0;i<60;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,300))}}
const str=stringValue=>({stringValue}),map={mapValue:{fields:{}}},list={arrayValue:{values:[]}},num={integerValue:'1'};
const sync={v:num,updatedAt:num,device:str('test'),theme:str('dark'),settings:map,plays:map,tagEdits:map,profile:map,likes:list,smart:list,playlists:list,blobs:map};
await test('/sync/alice','alice',200,sync);
await test('/sync/alice','bob',403);
await test('/sync/alice','',403);
await test('/sync/alice','alice',200);
await test('/sync/alice','alice',403,{...sync,extra:str('extra')});
await test('/sync/alice/blobs/connect-v1-host','alice',200,{kind:str('connect'),key:str('host'),data:str('{}')});
await test('/sync/alice/blobs/connect-v1-host','bob',403);
await test('/usernames','alice',403);
await test('/usernames/alice','',404);
await test('/usernames/alice','alice',403,{uid:str('alice'),at:num});
const name='projects/'+project+'/databases/(default)/documents/';
const response=await fetch(base+':commit',{method:'POST',headers:{Authorization:'Bearer '+token('alice'),'Content-Type':'application/json'},body:JSON.stringify({writes:[{update:{name:name+'users/alice',fields:{username:str('alice'),at:num}}},{update:{name:name+'usernames/alice',fields:{uid:str('alice'),at:num}}}]})});
assert.equal(response.status,200);console.log('registration OK');
}finally{child.kill()}
})()
