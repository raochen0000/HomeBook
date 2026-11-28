(() => {
  const select = document.getElementById('language');
  if (!select) return;
  let preference;
  try {
    preference = localStorage.getItem('homebook-website-language');
  } catch {}
  const language =
    preference === 'en' || preference === 'zh-Hans'
      ? preference
      : (navigator.language || '').toLowerCase().startsWith('zh')
        ? 'zh-Hans'
        : 'en';
  function apply(value) {
    document.documentElement.lang = value;
    select.value = value;
    const title = document.querySelector('title');
    const translatedTitle = title?.getAttribute(value === 'en' ? 'data-en' : 'data-zh');
    if (translatedTitle) document.title = translatedTitle;
    document.querySelectorAll('nav').forEach((nav) => {
      nav.setAttribute('aria-label', value === 'en' ? 'Main navigation' : '网站导航');
    });
  }
  apply(language);
  select.addEventListener('change', () => {
    apply(select.value);
    try {
      localStorage.setItem('homebook-website-language', select.value);
    } catch {}
  });
})();
