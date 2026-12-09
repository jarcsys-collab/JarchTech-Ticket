/* Layout preferences kept in this browser only (they never reach the server):
   - The sidebar can be collapsed to a narrow rail of icons. Loads in <head>, so the page is drawn at the chosen width
     without a jump; the toggle button is added to the sidebar once the page has loaded.
   - window.JarcLayout.open(key) / toggle(key) remember whether a panel is open (the Admin overview in list-view.js). */
(function () {
  const SIDEBAR = 'jarctech-sidebar';
  const PANELS = 'jarctech-panels';
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const root = document.documentElement;
  const collapsed = () => read(SIDEBAR) === 'collapsed';
  root.classList.toggle('sidebar-collapsed', collapsed());

  function button() {
    const b = document.getElementById('sidebar-toggle');
    if (!b) return;
    const shut = root.classList.contains('sidebar-collapsed');
    b.setAttribute('aria-expanded', String(!shut));
    b.setAttribute('aria-label', shut ? 'Expand the sidebar' : 'Collapse the sidebar');
    b.title = shut ? 'Expand the sidebar' : 'Collapse the sidebar';
  }
  // Animates only on the toggle itself, never when the window is resized across the small-screen layout.
  let animating = null;
  function setSidebar(shut) {
    root.classList.add('sidebar-animate');
    clearTimeout(animating);
    animating = setTimeout(() => root.classList.remove('sidebar-animate'), 250);
    root.classList.toggle('sidebar-collapsed', shut);
    write(SIDEBAR, shut ? 'collapsed' : 'expanded');
    button();
  }
  function addToggle() {
    const aside = document.querySelector('aside');
    if (!aside || document.getElementById('sidebar-toggle')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'sidebar-toggle';
    b.className = 'sidebar-toggle';
    b.innerHTML = '<span aria-hidden="true">‹</span>';
    b.onclick = () => setSidebar(!root.classList.contains('sidebar-collapsed'));
    aside.querySelector('.brand').after(b);
    button();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addToggle); else addToggle();
  // Another tab changed it: follow along.
  window.addEventListener('storage', e => {
    if (e.key === SIDEBAR) { root.classList.toggle('sidebar-collapsed', collapsed()); button(); }
  });

  // Panels: open unless this browser closed them.
  const panels = () => { try { return JSON.parse(read(PANELS)) || {}; } catch { return {}; } };
  window.JarcLayout = Object.freeze({
    open: key => panels()[key] !== 'closed',
    toggle(key) {
      const all = panels();
      all[key] = all[key] === 'closed' ? 'open' : 'closed';
      write(PANELS, JSON.stringify(all));
      return all[key] === 'open';
    }
  });
})();
