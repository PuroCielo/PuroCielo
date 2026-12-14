import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import worker from './index.mjs';

test('PKCE, browser binding, one-use exchange, no token disclosure', async t=>{
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync(new URL('schema.sql',import.meta.url),'utf8'));
    const env = {CLIENT_ID:'demo',CLIENT_SECRET:'demo-secret',ORIGIN:'https://example.org',
        DB:{prepare:sql=>({bind:(...args)=>({first:()=>db.prepare(sql).get(...args),run:()=>db.prepare(sql).run(...args)})})}};
    const call=(path,init)=>worker.fetch(new Request(env.ORIGIN+path,init),env);
    const verifier=randomBytes(32).toString('base64url');
    const challenge=createHash('sha256').update(verifier).digest('base64url');
    const start=await call('/start?challenge='+challenge);
    const auth=new URL(start.headers.get('Location'));
    assert.equal(auth.searchParams.get('code_challenge'),challenge);
    assert.equal(auth.origin,'https://secure.soundcloud.com');
    const callback='/callback?code=ok&state='+auth.searchParams.get('state');
    const browser={headers:{Cookie:start.headers.get('Set-Cookie').split(';')[0]}};
    const finish=body=>call('/finish',{method:'POST',body});
    assert.equal((await call(callback)).status,400);
    assert.equal((await finish(verifier)).status,202);
    assert.equal((await call(callback,browser)).status,200);
    const confirm={method:'POST',headers:{...browser.headers,Origin:env.ORIGIN},body:new URLSearchParams({choice:'allow'})};
    assert.equal((await call(callback,confirm)).status,200);
    assert.equal((await call(callback,browser)).status,400);
    assert.equal((await finish(randomBytes(32).toString('base64url'))).status,202);
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        if(String(url).endsWith('/oauth/token')){
            if(options.body.get('grant_type')==='refresh_token'){
                assert.equal(options.body.get('refresh_token'),'rotate-me');
                return Response.json({access_token:'renewed',expires_in:3600});
            }
            assert.equal(options.body.get('code_verifier'),verifier);
            assert.equal(options.body.get('code'),'ok');
            return Response.json({access_token:'test-token',refresh_token:'rotate-me',expires_in:1});
        }
        if(String(url).includes('/me/likes/tracks')) {
            assert.equal(options.headers.Authorization,'OAuth renewed');
            if (url.searchParams.get('cursor') === 'page2') return Response.json({collection:[{id:11,title:'Next'}]});
            return Response.json({next_href:'https://api.soundcloud.com/me/likes/tracks?cursor=page2',collection:[{title:'Track',id:10,user:{username:'artist'}}]});
        }
        assert.equal(url,'https://api.soundcloud.com/me');
        assert.equal(options.headers.Authorization,'OAuth test-token');
        return Response.json({id:42,username:'Alice',permalink:'alice',private:'excluded'});
    });
    const {session,...user}=await (await finish(verifier)).json();
    assert.equal(session.length,43);
    assert.deepEqual(user,{id:'42',username:'Alice',permalink:'alice'});
    assert.equal((await finish(verifier)).status,202);
    const post=path=>call(path,{method:'POST',body:session});
    const stored=JSON.stringify(db.prepare('SELECT * FROM sessions').get());
    for(const secret of ['test-token','rotate-me',session]) assert.equal(stored.includes(secret),false);
    assert.equal((await (await post('/likes')).json()).items[0].title,'Track');
    assert.equal((await (await post('/likes?offset=1')).json()).items[0].title,'Next');
    assert.equal((await post('/logout')).status,200);
    assert.equal((await post('/likes')).status,401);
});
