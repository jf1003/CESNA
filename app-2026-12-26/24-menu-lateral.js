    // ===== Menu latéral administrateur : chaque bouton déclenche le MÊME bouton qu'avant (menu « Administration » / barre d'outils) =====
    (function initSideNav() {
      const nav = document.getElementById('sideNav'); if (!nav) return;
      const items = Array.from(nav.querySelectorAll('.sn-item[data-src]'));
      const srcOf = b => document.getElementById(b.dataset.src);
      const sync = () => {
        items.forEach(b => { const o = srcOf(b); b.classList.toggle('hidden', !o || o.classList.contains('hidden')); });
        const bd = document.getElementById('backupDot'), sd = document.getElementById('snBackupDot');
        if (sd) sd.classList.toggle('hidden', !bd || bd.classList.contains('hidden'));
        document.body.classList.toggle('has-sn', !nav.classList.contains('hidden'));
      };
      const obs = new MutationObserver(sync);
      const watch = el => { if (el) obs.observe(el, {attributes: true, attributeFilter: ['class']}); };
      items.forEach(b => watch(srcOf(b))); watch(nav); watch(document.getElementById('backupDot'));
      items.forEach(b => b.addEventListener('click', () => { const o = srcOf(b); if (o) o.click(); }));
      sync();
      // réduit / agrandit (mémorisé ; réduit par défaut sur les petits écrans)
      const KEY = 'cesna_sidenav_collapsed';
      let col; try { const v = localStorage.getItem(KEY); col = v === null ? window.innerWidth < 1280 : v === '1'; } catch (e) { col = window.innerWidth < 1280; }
      const setCol = c => { document.body.classList.toggle('sn-collapsed', c); try { localStorage.setItem(KEY, c ? '1' : '0'); } catch (e) {} };
      document.body.classList.toggle('sn-collapsed', col);
      document.getElementById('snToggle').addEventListener('click', () => setCol(!document.body.classList.contains('sn-collapsed')));
      // palette de recherche (Ctrl K) : actions du menu + UE
      const pal = document.getElementById('cmdPal'), q = document.getElementById('cmdQ'), list = document.getElementById('cmdList');
      let cur = [], sel = 0;
      const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const paint = () => {
        const n = norm(q.value.trim());
        const acts = items.filter(b => !b.classList.contains('hidden')).map(b => ({ic: b.querySelector('.ic').textContent, t: b.querySelector('.tx').textContent, g: 'Action', run: () => b.click()}));
        const ues = (typeof courses !== 'undefined' && n.length >= 2 ? courses : []).filter(c => norm([c.codeUE, c.titre, c.intituleUE, c.section, c.bloc, c.enseignant].join(' ')).includes(n)).slice(0, 12)
          .map(c => ({ic: '📚', t: `${c.codeUE || ''} ${c.titre || c.intituleUE || ''}`.trim(), g: [c.section, c.bloc && c.bloc !== c.section ? c.bloc : ''].filter(Boolean).join(' · ') || 'UE', run: () => onSelectOfficialCourse(c.id)}));
        cur = acts.filter(a => !n || norm(a.t).includes(n)).concat(ues);
        sel = Math.min(sel, Math.max(0, cur.length - 1));
        list.innerHTML = cur.map((a, i) => `<li data-i="${i}" class="${i === sel ? 'sel' : ''}"><span>${a.ic}</span><span>${escapeHtml(a.t)}</span><em>${escapeHtml(a.g)}</em></li>`).join('') || '<li>Aucun résultat</li>';
      };
      const open = () => { if (nav.classList.contains('hidden')) return; pal.classList.add('on'); q.value = ''; sel = 0; paint(); q.focus(); };
      const close = () => pal.classList.remove('on');
      const choose = i => { const a = cur[i]; if (!a) return; close(); a.run(); };
      document.getElementById('snSearch').addEventListener('click', open);
      pal.addEventListener('click', e => { if (e.target === pal) close(); });
      list.addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li) choose(+li.dataset.i); });
      q.addEventListener('input', () => { sel = 0; paint(); });
      document.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !nav.classList.contains('hidden')) { e.preventDefault(); open(); return; }
        if (!pal.classList.contains('on')) return;
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, cur.length - 1); paint(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
        else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
      });
    })();
