    // -------------------------------------------------------------
    // MENUS DÉROULANTS DE LA BARRE D'OUTILS
    // -------------------------------------------------------------
    function closeMenus() {
      document.querySelectorAll('.dd-menu').forEach(m => m.classList.add('hidden'));
      document.querySelectorAll('[data-dd]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    }
    function toggleMenu(id, ev) {
      if (ev) ev.stopPropagation();
      const m = document.getElementById(id);
      if (!m) return;
      const wasClosed = m.classList.contains('hidden');
      closeMenus();
      if (wasClosed) {
        m.classList.remove('hidden');
        const b = document.querySelector(`[data-dd="${id}"]`);
        if (b) b.setAttribute('aria-expanded', 'true');
      }
    }
    document.addEventListener('click', e => { if (!e.target.closest('.dd-wrap') || e.target.closest('.dd-item')) closeMenus(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });

    // -------------------------------------------------------------
    // CALENDRIER ACADÉMIQUE (commun à toutes les UE d'une année) + GÉNÉRATION DES SÉANCES
    //  - jours fermés = vacances, jours fériés, journées sans cours : {from, to, label} en dates ISO (AAAA-MM-JJ)
    //  - stocké dans yc('calendrier').doc('annee') ; copie locale pour le hors-ligne
    // -------------------------------------------------------------
    const CAL_LS_KEY = "CESNA_CALENDRIER_V1" + YEAR_SUFFIX;
    let calendarClosed = [];
    let calendarLoaded = false;

    function isoOf(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    function dateFromIso(iso) { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
    function frOfIso(iso) { const d = dateFromIso(iso); return d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : ''; }

    async function loadCalendar(force) {
      if (calendarLoaded && !force) return calendarClosed;
      try { const raw = localStorage.getItem(CAL_LS_KEY); if (raw) calendarClosed = JSON.parse(raw) || []; } catch (e) { /* ignoré */ }
      if (db) {
        try {
          const snap = await yc('calendrier').doc('annee').get();
          if (snap.exists) {
            calendarClosed = (snap.data() && snap.data().closed) || [];
            try { localStorage.setItem(CAL_LS_KEY, JSON.stringify(calendarClosed)); } catch (e) { /* ignoré */ }
          }
          calendarLoaded = true;
        } catch (e) { console.warn("Calendrier académique illisible :", e); }
      }
      return calendarClosed;
    }
    // jour fermé ? renvoie le libellé ou null
    function closedLabelOf(date) {
      const iso = isoOf(date);
      const hit = calendarClosed.find(c => c.from && iso >= c.from && iso <= (c.to || c.from));
      return hit ? (hit.label || 'Jour fermé') : null;
    }
    // Pâques (calcul grégorien) pour les jours fériés mobiles
    function easterOf(y) {
      const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
      const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
      const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
      return new Date(y, month - 1, day);
    }
    function belgianHolidays(y1) {   // année scolaire septembre y1 -> août y1+1
      const y2 = y1 + 1, add = (dt, n) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n), fx = (y, m, d) => new Date(y, m - 1, d);
      const easter = easterOf(y2);
      return [
        [fx(y1, 9, 27), "Fête de la Communauté française"], [fx(y1, 11, 1), "Toussaint"], [fx(y1, 11, 11), "Armistice"], [fx(y1, 12, 25), "Noël"],
        [fx(y2, 1, 1), "Nouvel An"], [add(easter, 1), "Lundi de Pâques"], [fx(y2, 5, 1), "Fête du travail"], [add(easter, 39), "Ascension"],
        [add(easter, 50), "Lundi de Pentecôte"], [fx(y2, 7, 21), "Fête nationale"], [fx(y2, 8, 15), "Assomption"]
      ].map(([d, label]) => ({from: isoOf(d), to: isoOf(d), label}));
    }

    // --- modale « Calendrier académique » (admin) ---
    function openCalendarModal() {
      if (!isLoggedAdmin()) return;
      loadCalendar(true).then(() => { renderCalendarList(); });
      document.getElementById('calYearLabel').textContent = YEAR;
      document.getElementById('calendarModal').classList.remove('hidden');
      renderCalendarList();
    }
    function calOpenStages() { closeCalendarModal(); plTab = 'stage'; openPlanModal(); }
    function closeCalendarModal() { document.getElementById('calendarModal').classList.add('hidden'); }
    function renderCalendarList() {
      const box = document.getElementById('calList');
      const list = calendarClosed.slice().sort((a, b) => String(a.from).localeCompare(String(b.from)));
      box.innerHTML = list.length ? list.map((c, i) => `<div class="flex items-center gap-2 py-1 border-b border-slate-100">
          <span class="font-mono w-44 shrink-0">${frOfIso(c.from)}${c.to && c.to !== c.from ? ' → ' + frOfIso(c.to) : ''}</span>
          <span class="flex-1 truncate">${escapeHtml(c.label || '')}</span>
          <button onclick="calRemove(${calendarClosed.indexOf(c)})" class="text-red-600 hover:text-red-800 font-bold" title="Retirer">✕</button></div>`).join('')
        : '<p class="text-slate-400 py-3 text-center">Aucun jour fermé pour cette année.</p>';
    }
    function calAdd() {
      const from = document.getElementById('calFrom').value, to = document.getElementById('calTo').value || from;
      const label = document.getElementById('calLabel').value.trim();
      if (!from) { alert("Choisissez au moins une date de début."); return; }
      if (to < from) { alert("La date de fin doit être après la date de début."); return; }
      calendarClosed.push({from, to, label: label || 'Jour fermé'});
      document.getElementById('calFrom').value = document.getElementById('calTo').value = document.getElementById('calLabel').value = '';
      renderCalendarList();
    }
    function calRemove(i) { calendarClosed.splice(i, 1); renderCalendarList(); }
    // Congés scolaires de la Fédération Wallonie-Bruxelles (lundi → dimanche) par année scolaire, à vérifier avec le calendrier de l'établissement
    const FWB_SCHOOL_BREAKS = {
      2026: [['2026-10-19', '2026-11-01', "Vacances d'automne (Toussaint)"], ['2026-12-21', '2027-01-03', "Vacances d'hiver (Noël)"], ['2027-02-22', '2027-03-07', 'Congé de détente (Carnaval)'], ['2027-04-26', '2027-05-09', 'Vacances de printemps (Pâques)']],
      2027: [['2027-10-25', '2027-11-07', "Vacances d'automne (Toussaint)"], ['2027-12-27', '2028-01-09', "Vacances d'hiver (Noël)"], ['2028-02-28', '2028-03-12', 'Congé de détente (Carnaval)'], ['2028-05-01', '2028-05-14', 'Vacances de printemps (Pâques)']]
    };
    function calAddSchoolBreaks() {
      const y1 = parseInt(String(YEAR).slice(0, 4), 10), list = FWB_SCHOOL_BREAKS[y1];
      if (!list) { calSay(`Les congés scolaires ${YEAR} ne sont pas préenregistrés : ajoutez-les à la main (du … au …).`, 'text-amber-700'); return; }
      let n = 0;
      list.forEach(([from, to, label]) => { if (!calendarClosed.some(c => c.from === from && c.to === to)) { calendarClosed.push({from, to, label}); n++; } });
      renderCalendarList();
      calSay(n ? `${n} période(s) de congés scolaires ajoutée(s) pour ${YEAR}. Vérifiez-les avec le calendrier de l'établissement, puis enregistrez.` : "Les congés scolaires sont déjà dans la liste.");
    }
    function calAddHolidays() {
      const y1 = parseInt(String(YEAR).slice(0, 4), 10);
      let n = 0;
      belgianHolidays(y1).forEach(h => { if (!calendarClosed.some(c => c.from === h.from && c.to === h.to)) { calendarClosed.push(h); n++; } });
      renderCalendarList();
      calSay(n ? `${n} jour(s) férié(s) ajouté(s). Ajoutez ensuite les vacances scolaires, puis enregistrez.` : "Les jours fériés sont déjà dans la liste.");
    }
    function calSay(m, cls) { const e = document.getElementById('calStatus'); if (e) { e.textContent = m; e.className = 'text-xs mt-2 ' + (cls || 'text-slate-600'); } }
    async function calSave() {
      if (!isLoggedAdmin()) return;
      try { localStorage.setItem(CAL_LS_KEY, JSON.stringify(calendarClosed)); } catch (e) { /* ignoré */ }
      if (!db) { calSay("Enregistré sur cet appareil seulement (hors ligne).", 'text-amber-700'); return; }
      try {
        await yc('calendrier').doc('annee').set({closed: calendarClosed, savedAt: new Date().toISOString()});
        calendarLoaded = true;
        calSay(`✅ Calendrier ${YEAR} enregistré (${calendarClosed.length} entrée(s)).`, 'text-emerald-700 font-semibold');
      } catch (e) {
        calSay(e && e.code === 'permission-denied' ? "Refusé par Firestore : ajoutez les règles « calendrier » (fichier de règles à jour)." : "Enregistrement impossible : " + ((e && e.message) || e), 'text-red-700 font-semibold');
      }
    }

    // --- générateur de séances (dans « Ajouter des séances ») ---
    function genInit() {
      loadCalendar().then(() => genRefreshInfo());
      const f = adminMetadata.dateDebut, t = adminMetadata.dateFin;
      if (f && !document.getElementById('genFrom').value) document.getElementById('genFrom').value = f;
      if (t && !document.getElementById('genTo').value) document.getElementById('genTo').value = t;
      genRefreshInfo();
    }
    function genRefreshInfo() {
      const el = document.getElementById('genCalInfo');
      if (el) el.textContent = calendarClosed.length ? `${calendarClosed.length} jour(s)/période(s) fermés dans le calendrier ${YEAR}` : `Calendrier ${YEAR} vide : aucun jour ne sera ignoré (un admin peut le remplir).`;
    }
    function genRun() {
      const days = [...document.querySelectorAll('.genDay:checked')].map(c => +c.value);
      const from = dateFromIso(document.getElementById('genFrom').value), to = dateFromIso(document.getElementById('genTo').value);
      const skipClosed = document.getElementById('genSkip').checked;
      const out = document.getElementById('genResult');
      if (!days.length) { out.textContent = "Cochez au moins un jour de la semaine."; return; }
      if (!from || !to || to < from) { out.textContent = "Choisissez une période valide (du … au …)."; return; }
      const start = document.getElementById('sessionStartInput').value || "17:00", end = document.getElementById('sessionEndInput').value || "22:15";
      const have = new Set(sessions.filter(s => s.start === start && s.end === end).map(s => { const d = parseSessionDate(s.date); return d ? `${d.year}-${d.month}-${d.day}` : ''; }));
      const dates = [], skipped = [];
      for (let d = new Date(from); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        if (!days.includes(d.getDay())) continue;
        const lab = skipClosed ? closedLabelOf(d) : null;
        if (lab) { skipped.push(`${frOfIso(isoOf(d))} (${lab})`); continue; }
        if (have.has(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`)) { skipped.push(`${frOfIso(isoOf(d))} (déjà existante)`); continue; }
        dates.push(frOfIso(isoOf(d)));
      }
      const ta = document.getElementById('sessionDateInput');
      ta.value = dates.join(' ');
      previewParsedDates(ta.value);
      out.innerHTML = `<strong>${dates.length}</strong> date(s) générée(s)` + (skipped.length ? ` · ignorée(s) : <span class="text-slate-500">${escapeHtml(skipped.join(', '))}</span>` : '') + `. Vérifiez la liste ci-dessus, puis « Créer les séances ».`;
    }

