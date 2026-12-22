// Keep third-party scripts in an opaque origin. The build hashes this fixed script.
export const widgetScript = `(() => {
  if (self === parent || self.origin !== 'null') return;
  const {url,token,mode} = document.currentScript.dataset;
  const send = value => parent.postMessage({token,value}, '*');
  const sc = document.createElement('script');
  sc.referrerPolicy = 'no-referrer';
  sc.onerror = () => send(null);
  if (mode === 'lyrics') {
    let captured = '';
    document.write = (...parts) => { if (captured.length < 500000) captured += parts.join(''); };
    sc.onload = () => setTimeout(() => {
      const body = document.querySelector('.rg_embed_body');
      send((captured || (body ? '<div class="rg_embed_body">' + body.innerHTML + '</div><div class="rg_embed_footer"></div>' : '')).slice(0,500000));
    },150);
  } else {
    window.puroResponse = data => send(data);
  }
  sc.src = url;
  document.body.appendChild(sc);
})();`;

export function widget(url, mode, timeout, signal) {
    return new Promise(resolve => {
        if (signal?.aborted) return resolve(null);
        const frame = document.createElement('iframe');
        frame.hidden = true;
        frame.setAttribute('sandbox','allow-scripts');
        frame.referrerPolicy = 'no-referrer';
        const token = crypto.getRandomValues(new Uint32Array(4)).join('-');
        const finish = value => {
            clearTimeout(timer);
            removeEventListener('message', receive);
            signal?.removeEventListener('abort',cancel);
            frame.remove();
            resolve(value);
        };
        const receive = event => {
            if (event.source === frame.contentWindow && event.origin === 'null' && event.data?.token === token)
                finish(event.data.value);
        };
        const cancel = () => finish(null);
        const timer = setTimeout(cancel,timeout);
        addEventListener('message', receive);
        signal?.addEventListener('abort',cancel,{once:true});
        const script = document.createElement('script');
        Object.assign(script.dataset,{url,token,mode});
        script.textContent = widgetScript;
        const id = mode === 'lyrics' && url.match(/songs\/(\d+)/)?.[1];
        const link = id ? `<div id="rg_embed_link_${id}" class="rg_embed_link" data-song-id="${id}"></div>` : '';
        frame.srcdoc = '<!doctype html><body>' + link + script.outerHTML;
        document.body.appendChild(frame);
    });
}
