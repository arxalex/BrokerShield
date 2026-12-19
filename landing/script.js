(() => {
  const tabs = Array.from(document.querySelectorAll('.tab-btn'));
  const panels = Array.from(document.querySelectorAll('.code-panel'));
  const copyBtn = document.getElementById('copy-command');
  const menuToggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById('primary-nav');
  const yearEl = document.getElementById('year');

  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  function activateTab(targetTab) {
    const mode = targetTab.getAttribute('data-mode');
    for (const tab of tabs) {
      const selected = tab === targetTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.setAttribute('tabindex', selected ? '0' : '-1');
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== `panel-${mode}`;
    }
    resetCopyLabel();
  }

  let copyResetTimer = null;
  function resetCopyLabel() {
    if (!copyBtn) return;
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
    const label = copyBtn.querySelector('span');
    if (label) label.textContent = 'Copy';
  }

  tabs.forEach((tab, idx) => {
    tab.setAttribute('tabindex', idx === 0 ? '0' : '-1');
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const nextIndex =
        event.key === 'ArrowRight'
          ? (idx + 1) % tabs.length
          : (idx - 1 + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
      activateTab(tabs[nextIndex]);
    });
  });

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const activePanel = panels.find((panel) => !panel.hidden);
      const code = activePanel ? activePanel.querySelector('code') : null;
      if (!code) return;
      const text = code.innerText.trim();

      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
        } else {
          const area = document.createElement('textarea');
          area.value = text;
          area.setAttribute('readonly', '');
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          document.execCommand('copy');
          document.body.removeChild(area);
        }
        const label = copyBtn.querySelector('span');
        if (label) label.textContent = 'Copied';
        copyResetTimer = setTimeout(resetCopyLabel, 2000);
      } catch {
        const label = copyBtn.querySelector('span');
        if (label) label.textContent = 'Select text';
        copyResetTimer = setTimeout(resetCopyLabel, 2000);
      }
    });
  }

  if (menuToggle && nav) {
    const closeMenu = () => {
      nav.classList.remove('is-open');
      menuToggle.setAttribute('aria-expanded', 'false');
    };

    menuToggle.addEventListener('click', () => {
      const isOpen = nav.classList.toggle('is-open');
      menuToggle.setAttribute('aria-expanded', String(isOpen));
    });

    nav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', closeMenu);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeMenu();
    });
  }
})();
