// Короткие анимации интерфейса: только видимые элементы, без постоянных циклов.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const active = new Set(), byElement = new WeakMap();
export const motionEnabled = () => !reduced.matches && !document.documentElement.classList.contains('no-anim');
export function cancelMotion() {
    for (const animation of active) animation.cancel();
}
if (reduced.addEventListener) reduced.addEventListener('change', () => { if (reduced.matches) cancelMotion(); });
function animate(el, frames, options) {
    byElement.get(el)?.cancel();
    if (!motionEnabled() || !el?.animate) return null;
    const animation = el.animate(frames, { duration: 360, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'backwards', ...options });
    byElement.set(el, animation);
    active.add(animation);
    const clean = () => {
        active.delete(animation);
        if (byElement.get(el) === animation) byElement.delete(el);
    };
    animation.finished.then(clean, clean);
    return animation;
}
export function revealElement(el, { distance = 8, delay = 0, duration = 360 } = {}) {
    if (!el || !motionEnabled()) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return;
    return animate(el, distance ? [
        { opacity: 0, transform: `translateY(${distance}px)` },
        { opacity: 1, transform: 'translateY(0)' },
    ] : [{ opacity: .25 }, { opacity: 1 }], { delay, duration });
}
export function revealView(view) {
    if (!motionEnabled()) return;
    let count = 0, inspected = 0;
    for (const el of view.querySelectorAll('.card, .lrow, .row, .setting, .empty')) {
        if (++inspected > 80) break;
        if (revealElement(el, { delay: count * 22, duration: 380 })) count++;
        if (count >= 12) break;
    }
}
export function dismissElement(el) {
    // Уходящее меню сразу перестаёт перехватывать мышь и клавиатуру.
    el.inert = true;
    el.style.pointerEvents = 'none';
    el.setAttribute('aria-hidden', 'true');
    const animation = animate(el, [{ opacity: getComputedStyle(el).opacity }, { opacity: 0, transform: 'translateY(4px) scale(.985)' }], { duration: 160, fill: 'forwards' });
    if (animation) animation.finished.then(() => el.remove(), () => el.remove());
    else el.remove();
}

// Restore continuity when a setting replaces its own DOM during a click.
export function prepareControlMotion(control) {
    if (!motionEnabled() || !control.closest('.settings-page')) return;
    const toggle = control.matches('.switch');
    const group = control.closest('.seg');
    if (!toggle && !group) return;
    const selector = toggle ? '.settings-page .switch' : '.settings-page .seg';
    const index = [...document.querySelectorAll(selector)].indexOf(group || control);
    const previous = toggle ? control : group.querySelector('.on,.active');
    if (!previous || previous === control && !toggle) return;
    const left = previous.offsetLeft, width = previous.offsetWidth;
    const track = toggle && getComputedStyle(control).backgroundColor;
    const checked = control.classList.contains('on');
    return () => {
        if (!motionEnabled()) return;
        const next = document.querySelectorAll(selector)[index];
        if (!next) return;
        if (toggle) {
            if (next.dataset.k !== control.dataset.k || next.classList.contains('on') === checked) return;
            animate(next, [{backgroundColor:track}, {backgroundColor:getComputedStyle(next).backgroundColor}], {duration:230});
            const start = checked ? 20 : 0, end = 20 - start;
            animate(next.querySelector('i'), [
                {transform:'translateX('+start+'px) scaleX(1.12)'},
                {transform:'translateX('+end+'px) scaleX(1)'}
            ], {duration:340, easing:'cubic-bezier(.22,1.24,.36,1)'});
            return;
        }
        const selected = next.querySelector('.on,.active');
        if (!selected || !selected.offsetWidth || selected.dataset.v !== control.dataset.v) return;
        selected.style.setProperty('--from-x', (left-selected.offsetLeft)+'px');
        selected.style.setProperty('--from-width', width/selected.offsetWidth);
        selected.classList.add('sliding-choice');
        const clear = () => selected.classList.remove('sliding-choice');
        selected.addEventListener('animationend', clear, {once:true});
        selected.addEventListener('animationcancel', clear, {once:true});
    };
}
