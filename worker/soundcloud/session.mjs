// The database holds only a hash and ciphertext. Each device owns its random key.
const encoder = new TextEncoder();
const hash = async id => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(id)))));
const key = (id,usage) => crypto.subtle.importKey('raw',encoder.encode(id.slice(0,32)),'AES-GCM',false,[usage]);
const ttl = 30*86400000;
async function encrypt(id, tokens) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name:'AES-GCM',iv}, await key(id,'encrypt'),encoder.encode(JSON.stringify(tokens)));
    return btoa(String.fromCharCode(...iv,...new Uint8Array(data)));
}
async function decrypt(id,value) {
    const data = Uint8Array.from(atob(value),c=>c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},await key(id,'decrypt'),data.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
}
function normalize(data) {
    return {access:data.access_token,refresh:data.refresh_token,until:Date.now()+1000*(Number(data.expires_in)||3600)};
}
export async function createSession(db,id,data) {
    await db.prepare('INSERT INTO sessions(digest,payload,expires) VALUES(?,?,?)')
        .bind(await hash(id),await encrypt(id,normalize(data)),Date.now()+ttl).run();
}

const routes = { '/profile':'/me', '/likes':'/me/likes/tracks', '/playlists':'/me/playlists' };
export async function sessionRequest(env,id,url,headers) {
    const digest = await hash(id), db = env.DB;
    const respond = (data,status=200)=>Response.json(data,{headers,status});
    const remove = async ()=>{
        await db.prepare('DELETE FROM sessions WHERE digest=?').bind(digest).run();
        await db.prepare('DELETE FROM pages WHERE digest=?').bind(digest).run();
    };
    if (url.pathname === '/logout') { await remove(); return respond({ok:true}); }
    const route = routes[url.pathname];
    if (!route) return respond(null,404);
    const now = Date.now();
    const row = await db.prepare('SELECT payload FROM sessions WHERE digest=? AND expires>?').bind(digest,now).first();
    if (!row) return respond(null,401);
    let tokens = await decrypt(id,row.payload);
    const endpoint = new URL('https://api.soundcloud.com'+route);
    const position = Number(url.searchParams.get('offset') || 0);
    if (route !== '/me') {
        endpoint.searchParams.set('limit','50');
        endpoint.searchParams.set('linked_partitioning','true');
        if (route === '/me/playlists') endpoint.searchParams.set('show_tracks','false');
        if (position) {
            const page = await db.prepare('SELECT query FROM pages WHERE digest=? AND resource=? AND position=? AND expires>?')
                .bind(digest,route,position,now).first();
            if (!page) return respond(null,410);
            endpoint.search = page.query;
        }
    }
    const query = ()=>fetch(endpoint,{headers:{Authorization:'OAuth '+tokens.access},redirect:'error',signal:AbortSignal.timeout(10000)});
    let response = tokens.until > now+60000 ? await query() : null;
    if (!response || response.status === 401) {
        if (!tokens.refresh) { await remove(); return respond(null,401); }
        const lock = await db.prepare('UPDATE sessions SET busy=? WHERE digest=? AND busy<? AND payload=? RETURNING digest')
            .bind(now+30000,digest,now,row.payload).first();
        if (!lock) return respond(null,409);
        try {
            const renewed = await fetch('https://secure.soundcloud.com/oauth/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
                body:new URLSearchParams({grant_type:'refresh_token',client_id:env.CLIENT_ID,client_secret:env.CLIENT_SECRET,refresh_token:tokens.refresh})});
            if ([400,401].includes(renewed.status)) { await remove(); return respond(null,401); }
            if (!renewed.ok) return respond(null,503);
            const next = normalize(await renewed.json());
            if (!next.access) return respond(null,502);
            next.refresh ||= tokens.refresh;
            tokens = next;
            await db.prepare('UPDATE sessions SET payload=? WHERE digest=?').bind(await encrypt(id,tokens),digest).run();
        } finally { await db.prepare('UPDATE sessions SET busy=0 WHERE digest=?').bind(digest).run(); }
        response = await query();
    }
    if (!response.ok) return respond(null,response.status);
    const data = await response.json();
    if (route === '/me') {
        const {id,username,permalink,avatar_url,followers_count,followings_count,track_count,playlist_count} = data;
        return respond({id:String(id),username,permalink,avatar_url,followers_count,followings_count,track_count,playlist_count});
    }
    const items = (data.collection || data).map(item=>item.track || item).map(({id,title,permalink_url,user})=>
        ({id:String(id),title,url:permalink_url,artist:user?.username}));
    let more = false;
    if (data.next_href && items.length) {
        const next = new URL(data.next_href,endpoint);
        // Keep only pagination parameters. Never follow a host or route provided in a response.
        if (next.origin === endpoint.origin && next.pathname === endpoint.pathname) {
            const params = new URLSearchParams(endpoint.search);
            for (const k of ['offset','cursor']) {
                params.delete(k);
                if (next.searchParams.has(k)) params.set(k,next.searchParams.get(k));
            }
            if ((params.has('cursor') || params.has('offset')) && params.toString() !== endpoint.searchParams.toString()) {
                await db.prepare('INSERT OR REPLACE INTO pages(digest,resource,position,query,expires) VALUES(?,?,?,?,?)')
                    .bind(digest,route,position+items.length,params.toString(),now+900000).run();
                more = true;
            }
        }
    }
    return respond({items,more});
}
