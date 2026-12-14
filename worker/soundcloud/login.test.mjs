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
        DB:{prepare:sql=>({bind:(...args)=>({first:()=>db.prepare(sql).get(...args)})})}};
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
    assert.equal((await call(callback,browser)).status,400);
    assert.equal((await finish(randomBytes(32).toString('base64url'))).status,202);
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        if(url.endsWith('/oauth/token')){
            assert.equal(options.body.get('code_verifier'),verifier);
            assert.equal(options.body.get('code'),'ok');
            return Response.json({access_token:'test-token'});
        }
        assert.equal(url,'https://api.soundcloud.com/me');
        assert.equal(options.headers.Authorization,'OAuth test-token');
        return Response.json({id:42,username:'Alice',permalink:'alice',private:'excluded'});
    });
    assert.deepEqual(await (await finish(verifier)).json(),{id:'42',username:'Alice',permalink:'alice'});
    assert.equal((await finish(verifier)).status,202);
});
