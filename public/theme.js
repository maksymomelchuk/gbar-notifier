// Light or dark is decided here only: the styles look at `data-theme` of the page. Not a module, so that it runs
// before anything is painted, and not inside index.html, where the security headers allow no script.
{
  const KEY = 'theme';
  /** --bg in app.css. */
  const PAGE_COLOR = { light: '#0024ce', dark: '#050818' };
  const darkPhone = matchMedia('(prefers-color-scheme: dark)');

  /** 'light', 'dark', or null for the same as the phone. */
  const choice = () => localStorage.getItem(KEY);

  const apply = () => {
    const theme = choice() ?? (darkPhone.matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name=color-scheme]').content = theme;
    document.querySelector('meta[name=theme-color]').content = PAGE_COLOR[theme];
  };

  window.theme = {
    choice,
    choose(theme) {
      if (theme) localStorage.setItem(KEY, theme);
      else localStorage.removeItem(KEY);
      apply();
    },
  };

  darkPhone.addEventListener('change', apply);
  apply();
}
