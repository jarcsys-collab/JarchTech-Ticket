/* Appearance: Light (the default), Dark, or Match device. Chosen in Settings and kept in this browser only, so it never
   reaches the server. Loads in <head>, before the page is drawn, so the page never flashes the other theme.
   Sets <html data-theme="light|dark">; dark.css holds the dark colours. */
(function () {
  const KEY = 'jarctech-theme';
  const CHOICES = ['light', 'dark', 'system'];
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const read = () => { try { const v = localStorage.getItem(KEY); return CHOICES.includes(v) ? v : 'light'; } catch { return 'light'; } };
  const apply = choice => {
    const dark = choice === 'dark' || (choice === 'system' && Boolean(media && media.matches));
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  apply(read());
  // Match device follows the system setting while the page is open; other tabs follow a change made in one tab.
  if (media && media.addEventListener) media.addEventListener('change', () => { if (read() === 'system') apply('system'); });
  window.addEventListener('storage', e => { if (e.key === KEY) apply(read()); });
  const LABELS = { light: 'Light', dark: 'Dark', system: 'Match device' };
  const set = choice => {
    if (!CHOICES.includes(choice)) return;
    try { localStorage.setItem(KEY, choice); } catch {}
    apply(choice);
  };
  window.JarcTheme = Object.freeze({
    choices: CHOICES,
    get: read,
    set,
    // The Appearance part of a Settings dialog (signed-in Settings in auth-client.js, and the local demo's Settings).
    // It applies at once, so it needs no Save. Call bind() after the dialog's HTML is in the page.
    section() {
      const current = read();
      return `<h3>Appearance</h3><fieldset class="theme-choices" id="theme-choices"><legend class="sr-only">Appearance</legend>${CHOICES.map(c => `<label><input type="radio" name="theme" value="${c}" ${c === current ? 'checked' : ''}>${LABELS[c]}</label>`).join('')}</fieldset>
      <p class="read-only">Applies straight away and is remembered in this browser. Match device follows your computer's light or dark setting.</p>`;
    },
    bind() { document.querySelectorAll('#theme-choices input').forEach(input => { input.onchange = () => set(input.value); }); }
  });
})();
