    // -------------------------------------------------------------
    // « MES POINTAGES À FAIRE » : séances passées non (entièrement) pointées, pour les UE de l'utilisateur
    // -------------------------------------------------------------
    let myTasks = [];
    async function payloadOfCourse(id) {
      if (id === currentCourseId) return buildPayload();
      if (db) {
        try {
          const snap = await yc(REMOTE_COLLECTION).doc(id).get();
          if (snap.exists) { const x = snap.data(); return typeof x.data === 'string' ? JSON.parse(x.data) : x.data; }
        } catch (e) { /* copie locale ci-dessous */ }
      }
      try { const raw = localStorage.getItem(storageKeyFor(id)); if (raw) return JSON.parse(raw); } catch (e) { /* ignoré */ }
      return null;
    }
    // Séance imputée à un enseignant précis (champ « teachers » posé par le planning) ; sans indication : à tous les enseignants de l'UE
    function sessionIsMine(s) {
      const t = (s && s.teachers) || [];
      if (!t.length || !sessionUser || !sessionUser.email) return true;
      const mine = [sessionUser.email].concat(Array.isArray(sessionUser.aliases) ? sessionUser.aliases : []).map(x => String(x).toLowerCase());
      return t.some(x => mine.includes(String(x).toLowerCase()));
    }
    // Pointer : un enseignant ne peut pointer que les séances prévues à son planning (il voit toutes les séances de l'UE) ; l'admin peut tout pointer
    function canPointSession(s) {
      if (isLoggedAdmin() && !(typeof viewAs !== 'undefined' && viewAs)) return true;
      return sessionIsMine(s);
    }
    function sessionOwnerText(s) {
      return ((s && s.teachers) || []).map(t => { try { return plTeacherName(t); } catch (e) { return t; } }).join(', ');
    }
    function denyPointage(s) { alert(`Cette séance (${s.date}) est prévue à l'horaire de ${sessionOwnerText(s)} : seul(e) cet enseignant (ou un administrateur) peut la pointer.`); }
    // « Dupont (3), Martin (1) » : séances à pointer par enseignant, si l'UE a plusieurs enseignants imputés
    function anaLateBy(a) {
      const by = {}; let any = false;
      (a.late || []).forEach(r => {
        const t = (r.s && r.s.teachers) || [];
        if (!t.length) { by['(non attribué)'] = (by['(non attribué)'] || 0) + 1; return; }
        any = true; t.forEach(e => { const n = plTeacherName(e); by[n] = (by[n] || 0) + 1; });
      });
      return any ? Object.keys(by).map(k => `${k} (${by[k]})`).join(', ') : '';
    }
    async function loadMyTasks() {
      if (!sessionUser) return [];
      const ids = (sessionUser.courseIds || []).filter(id => courses.some(c => c.id === id));
      const now = anaNow(), out = [];
      for (const id of ids) {
        const c = courses.find(x => x.id === id);
        const p = await payloadOfCourse(id);
        if (!p) continue;
        const a = analyseCourse(c, p, now);
        const mine = a.late.filter(r => sessionIsMine(r.s));   // séance d'un autre enseignant de l'UE : pas à mon compte
        if (mine.length) out.push({c, rows: mine.map(r => ({sid: r.s.id, date: r.date, start: r.s.start, end: r.s.end, miss: r.miss})), students: a.active});
      }
      out.sort((x, y) => x.rows[0].date - y.rows[0].date);
      return out;
    }
    function updateTasksBadge() {
      const btn = document.getElementById('tasksBtn');
      if (!btn) return;
      const n = myTasks.reduce((s, t) => s + t.rows.length, 0);
      const has = !!(sessionUser && (sessionUser.courseIds || []).length);
      btn.classList.toggle('hidden', !has);
      const mb = document.getElementById('myAgendaBtn');
      if (mb) mb.classList.toggle('hidden', !has || sessionUser.role === 'admin');
      const b = document.getElementById('tasksCount');
      if (b) { b.textContent = n; b.className = 'ml-0.5 min-w-[1.1rem] text-center px-1 rounded-full text-[10px] font-bold ' + (n ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white'); }
    }
    async function refreshMyTasks(autoOpen) {
      try { myTasks = await loadMyTasks(); } catch (e) { console.warn("Pointages à faire :", e); myTasks = []; }
      updateTasksBadge();
      if (autoOpen && myTasks.length) {
        let seen = false;
        try { seen = sessionStorage.getItem('CESNA_TASKS_SEEN') === '1'; sessionStorage.setItem('CESNA_TASKS_SEEN', '1'); } catch (e) { /* ignoré */ }
        if (!seen) openTasksModal();
      }
    }
    function openTasksModal() {
      renderTasks();
      document.getElementById('tasksModal').classList.remove('hidden');
      refreshMyTasks(false).then(renderTasks);
    }
    function closeTasksModal() { document.getElementById('tasksModal').classList.add('hidden'); }
    function renderTasks() {
      const box = document.getElementById('tasksBody');
      if (!box) return;
      if (!myTasks.length) { box.innerHTML = '<div class="rounded border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold px-3 py-3">✔ Tous vos pointages sont à jour.</div>'; return; }
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const fr = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
      box.innerHTML = myTasks.map(t => `<div class="mb-3">
        <div class="font-bold text-[#0a3a60] text-sm">${escapeHtml(t.c.codeUE || '')} <span class="font-normal text-slate-600">${escapeHtml(t.c.titre || t.c.intituleUE || '')}</span></div>
        ${t.rows.map(r => { const days = Math.round((today - r.date) / 86400000);
          return `<button onclick="goToSession('${t.c.id}','${r.sid}')" class="w-full text-left flex items-center justify-between gap-2 px-2 py-1.5 mt-1 rounded border ${days > 7 ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'} hover:brightness-95">
            <span class="font-semibold">${fr(r.date)} <span class="font-normal text-slate-500">${escapeHtml(r.start || '')}–${escapeHtml(r.end || '')}</span></span>
            <span class="text-xs ${days > 7 ? 'text-red-700' : 'text-amber-700'}">${r.miss} étudiant(s) à pointer${days > 0 ? ' · ' + days + ' j de retard' : ''}</span></button>`; }).join('')}
      </div>`).join('');
    }
    // ouvre l'UE et met la colonne de la séance en évidence
    function goToSession(courseId, sessionId) {
      closeTasksModal();
      if (courseId !== currentCourseId) {
        const sel = document.getElementById('courseSelector');
        if (sel) sel.value = courseId;
        onSelectOfficialCourse(courseId);
      }
      setTimeout(() => {
        const sess = sessions.find(x => x.id === sessionId);
        if (!sess) return;
        const th = [...document.querySelectorAll('#attendanceTable thead th')].find(x => x.textContent.trim().startsWith(sess.date));
        if (th && th.scrollIntoView) { th.scrollIntoView({behavior: 'smooth', inline: 'center', block: 'nearest'}); th.classList.add('ring-4', 'ring-amber-400'); setTimeout(() => th.classList.remove('ring-4', 'ring-amber-400'), 3500); }
      }, 250);
    }

