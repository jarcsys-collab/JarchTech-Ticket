/* Browser-only demo (no sign-in): a Settings button with the Appearance choice, so Light, Dark, and Match device can be
   tried locally. Signed-in mode has its own Settings in auth-client.js (appearance and email), so this does nothing there. */
(function () {
  if (window.JARC_SESSION || !window.JarcTheme) return;
  const right = document.querySelector('.header-right');
  if (!right) return;
  const button = document.createElement('button');
  button.className = 'secondary';
  button.id = 'settings';
  button.textContent = 'Settings';
  button.onclick = () => {
    open(`<div class="tagline">SETTINGS</div><h2>Settings</h2><p>Local demo: these settings are kept in this browser only.</p>${window.JarcTheme.section()}`);
    window.JarcTheme.bind();
  };
  right.insertBefore(button, right.querySelector('.avatar'));
})();
