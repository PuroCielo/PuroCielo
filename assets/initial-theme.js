/* Применяем тему до первого кадра, чтобы страница не вспыхивала при загрузке. */
(function(){var t='';try{t=localStorage.getItem('puro.site.theme')}catch(e){}if(t!=='light'&&t!=='dark')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t})();
