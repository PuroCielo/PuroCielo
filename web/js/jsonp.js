import { widget } from './widget.js';

// JSONP responses must never execute in the account's browsing context.
export async function jsonp(url, param = 'callback', timeout = 9000) {
    const src = new URL(url);
    if (!['https://api.deezer.com','https://itunes.apple.com'].includes(src.origin) ||
        src.username || src.password || param !== 'callback') return null;
    src.searchParams.set(param,'puroResponse');
    return widget(src.href,'catalog',timeout);
}
