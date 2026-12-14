import { createSession, sessionRequest } from './session.mjs';
// The app keeps the PKCE verifier. The external browser gets only its SHA-256 digest.
const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const valid = value => /^[\w-]{43}$/.test(value || '');
const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'Access-Control-Allow-Origin':'*'};
const reply = (message,status=200) => new Response(message,{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
const invalid = () => reply('Вход недоступен или истёк. Вернитесь в Puro Cielo и попробуйте снова.',400);

async function login(req, env) {
    const url = new URL(req.url);
    if (url.origin !== env.ORIGIN || !env.CLIENT_ID || !env.CLIENT_SECRET) return invalid();
    const redirect_uri = env.ORIGIN + '/callback';
    const now = Date.now();
    const db = env.DB;
    if (url.pathname === '/start' && req.method === 'GET') {
        const challenge = url.searchParams.get('challenge');
        if (!valid(challenge)) return invalid();
        const state = random(), browser = random();
        const row = await db.prepare('INSERT OR IGNORE INTO login(challenge,state,browser,expires) VALUES(?,?,?,?) RETURNING state')
            .bind(challenge,state,browser,now+300000).first();
        if (!row) return invalid();
        const params = new URLSearchParams({client_id:env.CLIENT_ID,redirect_uri,response_type:'code',state,
            code_challenge:challenge,code_challenge_method:'S256'});
        return new Response(null,{status:302,headers:{...headers,Location:'https://secure.soundcloud.com/authorize?'+params,
            'Set-Cookie':'__Host-puro-'+state+'='+browser+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300'}});
    }
    if (url.pathname === '/callback' && ['GET','POST'].includes(req.method)) {
        const state = url.searchParams.get('state');
        if (!valid(state)) return invalid();
        const cookie = (req.headers.get('Cookie') || '').split(/;\s*/).find(c=>c.startsWith('__Host-puro-'+state+'='));
        const browser = cookie?.split('=')[1];
        const code = url.searchParams.has('error') ? '' : url.searchParams.get('code');
        if (!valid(browser) || code === null || code.length > 2048) return invalid();
        if (code && req.method === 'GET') {
            const pending = await db.prepare('SELECT challenge FROM login WHERE state=? AND browser=? AND expires>? AND code IS NULL')
                .bind(state,browser,now).first();
            if (!pending) return invalid();
            return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
                <title>Puro Cielo</title><h2>Подключить SoundCloud к Puro Cielo?</h2>
                <p>Проверьте, что в плеере на вашем устройстве показан тот же код.</p><h1>${pending.challenge.slice(0,8)}</h1>
                <p>Подтвердите только свой запрос. Устройство получит доступ к профилю, лайкам и плейлистам на 30 дней.</p>
                <form method="post"><button name="choice" value="allow">Подключить устройство</button>
                <button name="choice" value="cancel">Отмена</button></form></html>`,{headers:{...headers,
                'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'origin','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; form-action 'self'"}});
        }
        let approved = false;
        if (req.method === 'POST') {
            if (req.headers.get('Origin') !== env.ORIGIN) return invalid();
            approved = (await req.formData()).get('choice') === 'allow';
        }
        const row = await db.prepare('UPDATE login SET code=? WHERE state=? AND browser=? AND expires>? AND code IS NULL RETURNING state')
            .bind(approved ? code : '',state,browser,now).first();
        if (!row) return invalid();
        return reply(approved && code ? 'Вернитесь в Puro Cielo для завершения входа. Эту вкладку можно закрыть.' : 'Вход отменён.');
    }
    if (req.method === 'POST' && ['/profile','/likes','/playlists','/logout'].includes(url.pathname)) {
        if (Number(req.headers.get('Content-Length')) > 64) return invalid();
        const id = await req.text();
        if (!valid(id)) return invalid();
        return sessionRequest(env,id,url,headers);
    }
    if (url.pathname !== '/finish' || req.method !== 'POST' || Number(req.headers.get('Content-Length')) > 64) return invalid();
    const verifier = await req.text();
    if (!valid(verifier)) return invalid();
    const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    // Atomically consume a callback once, including a denial.
    const result = await db.prepare('DELETE FROM login WHERE challenge=? AND expires>? AND code IS NOT NULL RETURNING code').bind(challenge,now).first();
    if (!result) return reply('',202);
    if (!result.code) return reply('Cancelled',403);
    const token = await fetch('https://secure.soundcloud.com/oauth/token',{method:'POST',redirect:'error',
        body:new URLSearchParams({client_id:env.CLIENT_ID,client_secret:env.CLIENT_SECRET,redirect_uri,
            grant_type:'authorization_code',code:result.code,code_verifier:verifier})});
    if (!token.ok) return invalid();
    const tokens = await token.json();
    const {access_token} = tokens;
    if (!access_token) return invalid();
    const me = await fetch('https://api.soundcloud.com/me',{redirect:'error',headers:{Authorization:'OAuth '+access_token}});
    if (!me.ok) return invalid();
    const {id,username,permalink,avatar_url,followers_count,followings_count,track_count,playlist_count} = await me.json();
    if (!/^\d+$/.test(String(id)) || !permalink || !username) return invalid();
    const session = random();
    await createSession(db,session,tokens);
    return Response.json({id:String(id),username,permalink,avatar_url,followers_count,followings_count,track_count,playlist_count,session},{headers});
}
export default {
    async fetch(req,env) { try { return await login(req,env); } catch { return reply('Ошибка входа',502); } },
    async scheduled(_,env) {
        await env.DB.prepare('DELETE FROM login WHERE expires<=?').bind(Date.now()).run();
        await env.DB.prepare('DELETE FROM pages WHERE expires<=?').bind(Date.now()).run();
        await env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(Date.now()).run();
    }
};
