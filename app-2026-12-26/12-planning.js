    // -------------------------------------------------------------
    // PLANIFICATION DES COURS (admins) : disponibilités des enseignants + planning par bachelier / bloc
    //  - stocké dans yc('planning').doc('main') = {data: JSON {dispos, slots}} (un planning par année) ; copie locale
    //  - slot = {id, courseId, teachers:[emails], mode:'rec'|'one', dow(1-6), from, to, date, start, end, roomId, exc:[dates]}
    //  - règles refusées à l'enregistrement : même bloc/bachelier en même temps, même enseignant en même temps,
    //    même local en même temps, enseignant non disponible (si ses disponibilités sont renseignées)
    //  - périodes planifiées = séances (hors congés du calendrier académique et dates exclues) × périodes par séance (50 min)
    // -------------------------------------------------------------
    const PLAN_LS_KEY = "CESNA_PLANNING_V1" + YEAR_SUFFIX;
    const PL_DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const PL_HALF = 12 * 60 + 30;   // avant 12:30 : matin ; après : après-midi
    let plan = {dispos: {}, avail: {}, slots: [], stages: []};
    let planSaveTimer = null;
    let plFocusId = '', plSection = '', plBloc = '', plViewMode = 'bloc', plTeacherSel = '', plWeek = null, plTab = 'plan', plDispoSel = '';
    let plEdit = null;

    async function plLoad() {
      try {
        const raw = localStorage.getItem(PLAN_LS_KEY);
        if (raw) { const p = JSON.parse(raw); plan = {dispos: (p && p.dispos) || {}, avail: (p && p.avail) || {}, slots: Array.isArray(p && p.slots) ? p.slots : [], stages: Array.isArray(p && p.stages) ? p.stages : []}; }
      } catch (e) { /* ignoré */ }
      if (db) {
        try {
          const snap = await yc('planning').doc('main').get();
          if (snap.exists) {
            const p = JSON.parse((snap.data() || {}).data || 'null');
            if (p) {
              plan = {dispos: p.dispos || {}, avail: p.avail || {}, slots: Array.isArray(p.slots) ? p.slots : [], stages: Array.isArray(p.stages) ? p.stages : []};
              try { localStorage.setItem(PLAN_LS_KEY, JSON.stringify(plan)); } catch (e) { /* ignoré */ }
            }
          }
        } catch (e) { console.warn("Planning illisible :", e); plSay(e && e.code === 'permission-denied' ? "Lecture refusée par Firestore : ajoutez les règles « planning » (fichier de règles à jour)." : "Planning non lu : " + ((e && e.message) || e), true); }
      }
    }
    function plSay(txt, bad) {
      const el = document.getElementById('plSaveState');
      if (el) { el.textContent = txt; el.className = 'text-[11px] ' + (bad ? 'text-red-200 font-bold' : 'text-slate-300'); }
    }
    function plPersist() {
      try { localStorage.setItem(PLAN_LS_KEY, JSON.stringify(plan)); } catch (e) { /* ignoré */ }
      plSay('💾 Enregistrement…');
      clearTimeout(planSaveTimer);
      planSaveTimer = setTimeout(async () => {
        planSaveTimer = null;
        if (!db) { plSay('Enregistré sur cet appareil (hors ligne)'); return; }
        try {
          await yc('planning').doc('main').set({data: JSON.stringify(plan), savedAt: new Date().toISOString()});
          plSay('✔ Enregistré');
        } catch (e) {
          plSay(e && e.code === 'permission-denied' ? "Refusé par Firestore : ajoutez les règles « planning » (fichier de règles à jour)." : (e && e.code === 'read-only-year' ? "Année archivée : lecture seule" : "Enregistrement impossible : " + ((e && e.message) || e)), true);
        }
      }, 400);
    }

    const plEm = e => String(e || '').trim().toLowerCase();
    function plTeacherName(email) { const t = teachersList.find(x => plEm(x.email) === plEm(email)); return t ? teacherLabel(t) : email; }
    function plCourse(id) { return courses.find(c => c.id === id); }
    // Groupes d'étudiants d'une UE : son bloc + les blocs / formations où elle est « aussi donnée » (c.autres = [{section, bloc}])
    function grpKey(sec, bloc) { sec = sec || ''; bloc = bloc || ''; return sec + '|' + (bloc && bloc !== sec ? bloc : ''); }
    function courseGroupsOf(c) {
      if (!c) return [];
      const out = [], seen = new Set();
      const add = (sec, bloc) => { const k = grpKey(sec, bloc); if (!sec && !bloc) return; if (seen.has(k)) return; seen.add(k); out.push({section: sec || '', bloc: bloc && bloc !== sec ? bloc : '', key: k}); };
      add(c.section, c.bloc);
      (c.autres || []).forEach(a => add(a.section, a.bloc));
      return out;
    }
    function plGroup(c) { return c && (c.section || c.bloc) ? grpKey(c.section, c.bloc) : ''; }
    function plTarget(c) { return parseInt(String(c.periodes || ''), 10) || 0; }
    function plPer(s) { return sessionPeriods({start: s.start, end: s.end}) || 0; }
    function plDowOf(iso) { const d = dateFromIso(iso); return d ? ((d.getDay() + 6) % 7) + 1 : 0; }
    // ----- périodes de stage bloquées : {id, label, from, to, groups:['Section|Bloc' ou 'Section|*' (tous les blocs)]} -----
    function plStageMatch(st, keys) { return (st.groups || []).some(g => keys.some(k => g === k || (g.slice(-2) === '|*' && k.indexOf(g.slice(0, -1)) === 0))); }
    function plStageHit(keys, iso) { return (plan.stages || []).find(st => st.from && iso >= st.from && iso <= (st.to || st.from) && plStageMatch(st, keys)) || null; }
    function plStageHitCourse(c, iso) { return c ? plStageHit(courseGroupsOf(c).map(g => g.key), iso) : null; }
    function plStageGroupLabel(k) { const i = k.indexOf('|'), sec = k.slice(0, i), bloc = k.slice(i + 1); return bloc === '*' ? sec + ' (tous les blocs)' : [sec, bloc].filter(Boolean).join(' · '); }
    function plStageWhere(st) { return (st.groups || []).map(plStageGroupLabel).join(' ; '); }
    function plViewKeys() { if (plViewMode === 'teacher' || !plSection) return []; return plBloc ? [grpKey(plSection, plBloc)] : [grpKey(plSection, '')].concat(plBlocsOf(plSection).map(b => grpKey(plSection, b))); }
    function plOcc(s, noStage) {
      if (s.mode === 'one') { return s.date && dateFromIso(s.date) ? [s.date] : []; }
      const a = dateFromIso(s.from), b = dateFromIso(s.to), dow = +s.dow;
      if (!a || !b || !dow || b < a) return [];
      const exc = s.exc || [], out = [];
      const gk = (plan.stages && plan.stages.length && !noStage) ? courseGroupsOf(plCourse(s.courseId)).map(g => g.key) : null;
      const d = new Date(a.getFullYear(), a.getMonth(), a.getDate());
      d.setDate(d.getDate() + ((dow - (((d.getDay() + 6) % 7) + 1)) + 7) % 7);
      for (let n = 0; d <= b && n < 800; n++, d.setDate(d.getDate() + 7)) {
        const iso = isoOf(d);
        if (exc.includes(iso) || closedLabelOf(d)) continue;
        if (gk && plStageHit(gk, iso)) continue;   // période de stage du bloc : pas de cours
        out.push(iso);
      }
      return out;
    }
    function plPlannedOf(courseId, slots) {
      return (slots || plan.slots).filter(s => s.courseId === courseId).reduce((n, s) => n + plOcc(s).length * plPer(s), 0);
    }
    // autres séances à prendre en compte pour le contrôle (la série d'origine perd la date déplacée)
    function plOthers() {
      return plan.slots.map(x => (plEdit && plEdit.skip && x.id === plEdit.skip.id) ? Object.assign({}, x, {exc: (x.exc || []).concat(plEdit.skip.date)}) : x);
    }
    // Indisponibilités = événements façon Outlook : {id, type:'no', from, to, dows:[1-6], halves:['m','a'], note}
    //  - par défaut un enseignant est disponible ; seuls les événements « indisponible » bloquent le planning
    //  - ancien réglage hebdomadaire (plan.dispos) toujours pris en compte s'il existe
    function plConfigured(email) { const e = plEm(email); return !!((plan.avail[e] || []).some(ev => ev.type === 'no') || plan.dispos[e]); }
    function plAvailable(email, iso, half) {
      const e = plEm(email), dow = plDowOf(iso);
      if (dow < 1 || dow > 6) return true;   // dimanche : jamais bloqué
      if ((plan.avail[e] || []).some(ev => ev.type === 'no' && iso >= ev.from && iso <= ev.to && (ev.dows || []).includes(dow) && (ev.halves || []).includes(half))) return false;
      const old = plan.dispos[e];
      return !old || dow > 5 || !!old[dow + half];   // l'ancien réglage hebdomadaire ne couvre que lundi-vendredi : le samedi reste disponible
    }
    // demi-journée « m » (avant 12:30) ou « a » (après) indisponible pour l'enseignant sélectionné en vue enseignant ?
    // UE « active » (clic sur sa carte à gauche) : ses enseignants servent à afficher les plages indisponibles / déjà prises
    function plFocusCourse() {
      if (plViewMode === 'teacher') return '';
      const cs = plViewCourses();
      return (cs.find(c => c.id === plFocusId) || cs[0] || {}).id || '';
    }
    function plFocusTeachers() {
      if (plViewMode === 'teacher') return plTeacherSel ? [plEm(plTeacherSel)] : [];
      const cid = plFocusCourse(); if (!cid) return [];
      const set = new Set(plDefaultTeachers(cid));
      plan.slots.filter(s => s.courseId === cid).forEach(s => (s.teachers || []).forEach(t => set.add(plEm(t))));
      return Array.from(set);
    }
    function plBlockedBy(iso, half) { return plFocusTeachers().filter(t => !plAvailable(t, iso, half)); }
    function plBlockedFor(iso, half) { return plBlockedBy(iso, half).length > 0; }
    function plBlockMsg(iso, half) { return `${plBlockedBy(iso, half).map(plTeacherName).join(', ')} n'est pas disponible le ${PL_DAYS[plDowOf(iso) - 1]} ${half === 'm' ? 'matin' : 'après-midi'} (voir « Disponibilités des enseignants »).`; }
    function plPickFocus(id) { plFocusId = id; plRender(); }
    // résumé des absences d'un enseignant sur l'année : « lundi matin ×28, mercredi après-midi ×12 »
    function plAbsSummary(email) {
      const yb = plYearBounds(), cnt = {}; let d = dateFromIso(yb.from); const end = dateFromIso(yb.to);
      for (let n = 0; d <= end && n < 400; n++, d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
        const dow = d.getDay() === 0 ? 7 : d.getDay(); if (dow > 6 || closedLabelOf(d)) continue;
        const iso = isoOf(d);
        ['m', 'a'].forEach(hf => { if (!plAvailable(email, iso, hf)) { const k = dow + hf; cnt[k] = (cnt[k] || 0) + 1; } });
      }
      const keys = Object.keys(cnt).sort();
      return keys.length ? keys.map(k => `${PL_DAYS[+k[0] - 1].toLowerCase()} ${k[1] === 'm' ? 'matin' : 'après-midi'} ×${cnt[k]}`).join(', ') : '';
    }
    function plFocusPanel() {
      if (plViewMode === 'teacher') return '';
      const cid = plFocusCourse(); if (!cid) return '';
      const ts = plFocusTeachers();
      if (!ts.length) return `<div class="mt-2 p-2 rounded border border-amber-300 bg-amber-50 text-[11px] text-amber-900">Aucun enseignant rattaché à cette UE : ses indisponibilités ne peuvent pas être affichées. Choisissez l'enseignant en cliquant sur « + Planifier » (ou rattachez-le à l'UE).</div>`;
      return `<div class="mt-2 p-2 rounded border border-sky-300 bg-sky-50 text-[11px] text-slate-800"><div class="font-bold text-[#0a3a60] mb-1">Enseignant(s) de l'UE active</div>${ts.map(t => {
        const s = plAbsSummary(t);
        return `<div class="mb-1"><b>${escapeHtml(plTeacherName(t))}</b> : ${s ? `<span class="text-red-700">indisponible ${escapeHtml(s)}</span>` : '<span class="text-emerald-700">aucune indisponibilité encodée</span>'}</div>`;
      }).join('')}<div class="text-slate-500">Rouge hachuré dans la grille = indisponible ; orange = déjà pris par une autre UE. Cliquez ensuite sur « + Planifier » pour créer l'horaire.</div></div>`;
    }
    function plSlotLabel(o) {
      const c = plCourse(o.courseId);
      return `« ${c ? c.codeUE + ' ' + (c.titre || c.intituleUE || '') : '?'} »`;
    }
    // Contrôle d'une séance contre les autres : renvoie la liste des erreurs (vide = ok)
    function plCheck(slot, others) {
      const errs = [], c = plCourse(slot.courseId);
      const s0 = timeToMin(slot.start), e0 = timeToMin(slot.end);
      if (!c) errs.push("Choisissez une UE.");
      if (s0 === null || e0 === null || e0 <= s0) errs.push("L'heure de fin doit être après l'heure de début.");
      if (slot.mode === 'one' ? !slot.date : (!slot.from || !slot.to || !slot.dow || slot.to < slot.from)) errs.push(slot.mode === 'one' ? "Choisissez la date." : "Choisissez le jour de la semaine et une période valide (du … jusqu'au …).");
      if (errs.length) return errs;
      if (slot.mode === 'one') {
        const st = plStageHitCourse(c, slot.date);
        if (st) return [`Période de stage « ${st.label} » (du ${frOfIso(st.from)} au ${frOfIso(st.to || st.from)}, ${plStageWhere(st)}) : aucun cours ne peut être planifié le ${frOfIso(slot.date)}.`];
      }
      const occ = plOcc(slot);
      if (!occ.length) return ["Aucune date de cours dans cette période (congés du calendrier académique, périodes de stage ou dates exclues) : vérifiez les dates."];
      const oset = new Set(occ), grp = plGroup(c), grpKeys = courseGroupsOf(c).map(g => g.key), tset = slot.teachers || [];
      const seen = new Set();
      const add = (kind, o, dates, extra) => {
        const key = kind + o.id; if (seen.has(key)) return; seen.add(key);
        const d0 = dates[0];
        errs.push(`${extra} ${plSlotLabel(o)} le ${frOfIso(d0)} (${o.start}-${o.end})` + (dates.length > 1 ? ` et ${dates.length - 1} autre(s) date(s)` : ''));
      };
      for (const o of others) {
        if (o.id === slot.id) continue;
        const os = timeToMin(o.start), oe = timeToMin(o.end);
        if (os === null || oe === null || !(os < e0 && s0 < oe)) continue;
        const oc = plCourse(o.courseId);
        const sharedG = courseGroupsOf(oc).filter(g => grpKeys.includes(g.key));
        const sameGrp = sharedG.length > 0;
        const sharedT = (o.teachers || []).filter(t => tset.some(x => plEm(x) === plEm(t)));
        const sameRoom = !!slot.roomId && o.roomId === slot.roomId;
        if (!sameGrp && !sharedT.length && !sameRoom) continue;
        const dates = plOcc(o).filter(d => oset.has(d));
        if (!dates.length) continue;
        if (sameGrp) add('g', o, dates, `Même bloc (${sharedG.map(g => [g.section, g.bloc].filter(Boolean).join(' · ')).join(' / ')}) : les étudiants ont déjà cours avec`);
        if (sharedT.length) add('t', o, dates, `${sharedT.map(plTeacherName).join(', ')} a déjà cours :`);
        if (sameRoom) { const r = locaux.find(x => x.id === slot.roomId); add('r', o, dates, `Local ${r ? roomShort(r) : ''} déjà occupé par`); }
      }
      // disponibilités des enseignants (seulement s'ils les ont renseignées)
      tset.forEach(t => {
        if (!plConfigured(t)) return;
        const bad = {};
        occ.forEach(iso => {
          const dow = plDowOf(iso); if (dow < 1 || dow > 6) return;
          [['m', s0 < PL_HALF], ['a', e0 > PL_HALF]].forEach(([half, need]) => {
            if (need && !plAvailable(t, iso, half)) { const k = dow + half; (bad[k] = bad[k] || []).push(iso); }
          });
        });
        Object.keys(bad).sort().forEach(k => errs.push(`${plTeacherName(t)} n'est pas disponible le ${PL_DAYS[+k[0] - 1]} ${k[1] === 'm' ? 'matin' : 'après-midi'} (${frOfIso(bad[k][0])}${bad[k].length > 1 ? ' et ' + (bad[k].length - 1) + ' autre(s) date(s)' : ''}).`));
      });
      return errs;
    }

    // ----- fenêtre principale -----
    async function openPlanModal() {
      if (!isLoggedAdmin()) return;
      document.getElementById('plYearLbl').textContent = YEAR + (YEAR_RO ? ' (lecture seule)' : '');
      document.getElementById('planModal').classList.remove('hidden');
      try { ensureLocauxSync(); } catch (e) { /* ignoré */ }
      plSay('Chargement…');
      await Promise.all([plLoad(), loadCalendar(), teachersList.length ? null : Promise.resolve(loadTeachers()).catch(() => {})]);
      plSay('');
      if (!plSection || !plSections().includes(plSection)) { plSection = plSections()[0] || ''; plBloc = ''; }
      if (!plWeek) {
        const y1 = parseInt(String(YEAR).slice(0, 4), 10) || new Date().getFullYear();
        const t = new Date(), start = new Date(y1, 8, 1), end = new Date(y1 + 1, 7, 31);
        const firsts = plan.slots.map(s => s.mode === 'one' ? s.date : s.from).filter(Boolean).sort();
        plWeek = mondayOf(t >= start && t <= end ? t : (firsts.length ? dateFromIso(firsts[0]) : start));
      }
      plShowTab(plTab);
    }
    function closePlanModal() { document.getElementById('planModal').classList.add('hidden'); }
    function plShowTab(tab) {
      plTab = tab;
      ['plan', 'dispo', 'stage'].forEach(t => {
        document.getElementById('plPane_' + t).classList.toggle('hidden', t !== tab);
        const b = document.getElementById('plTab_' + t);
        b.className = 'px-3 py-1 rounded text-xs font-bold ' + (t === tab ? 'bg-white text-[#0a3a60]' : 'bg-white/10 text-white hover:bg-white/20');
      });
      if (tab === 'plan') plRender(); else if (tab === 'stage') plRenderStage(); else plRenderDispo();
    }
    function plSections() { return Array.from(new Set(courses.flatMap(c => courseGroupsOf(c).map(g => g.section)).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr')); }
    function plBlocsOf(sec) { return Array.from(new Set(courses.flatMap(c => courseGroupsOf(c)).filter(g => g.section === sec && g.bloc).map(g => g.bloc))).sort((a, b) => a.localeCompare(b, 'fr', {numeric: true})); }
    function plOnSection() { plSection = document.getElementById('plSection').value; plBloc = ''; plRender(); }
    function plPickBloc(b) { plBloc = b; plRender(); }
    function plOnView() { plViewMode = document.getElementById('plView').value; plRender(); }
    function plOnTeacher() { plTeacherSel = document.getElementById('plTeacher').value; plRender(); }
    let plLayout = 'week', plMonthD = null;
    function plOnLayout() {
      plLayout = document.getElementById('plLayout').value;
      if (plLayout === 'month') plMonthD = new Date(plWeek.getFullYear(), plWeek.getMonth(), plWeek.getDate() + 3);   // mois qui contient le plus de jours de la semaine affichée
      else if (plMonthD) plWeek = mondayOf(new Date(plMonthD.getFullYear(), plMonthD.getMonth(), 1));
      plRender();
    }
    function plStep(n) {
      if (plLayout === 'month') { const b = plMonthD || new Date(); plMonthD = new Date(b.getFullYear(), b.getMonth() + n, 1); plWeek = mondayOf(plMonthD); }
      else plWeek = new Date(plWeek.getFullYear(), plWeek.getMonth(), plWeek.getDate() + 7 * n);
      plRender();
    }
    function plToday() { plWeek = mondayOf(new Date()); plMonthD = new Date(); plRender(); }
    function plGoto(v) { const d = dateFromIso(v); if (d) { plWeek = mondayOf(d); plMonthD = d; plRender(); } }
    function plViewCourses() {
      if (plViewMode === 'teacher') {
        const t = teachersList.find(x => plEm(x.email) === plEm(plTeacherSel));
        if (!t) return [];
        const ids = new Set((t.courseIds || []));
        plan.slots.forEach(s => { if ((s.teachers || []).some(x => plEm(x) === plEm(t.email))) ids.add(s.courseId); });
        return courses.filter(c => ids.has(c.id));
      }
      return courses.filter(c => courseGroupsOf(c).some(g => g.section === plSection && (!plBloc || g.bloc === plBloc)))
        .sort((a, b) => String(a.bloc || '').localeCompare(String(b.bloc || ''), 'fr', {numeric: true}) || String(a.codeUE || '').localeCompare(String(b.codeUE || ''), 'fr', {numeric: true}));
    }
    function plViewSlots() {
      const ids = new Set(plViewCourses().map(c => c.id));
      if (plViewMode === 'teacher') return plan.slots.filter(s => (s.teachers || []).some(x => plEm(x) === plEm(plTeacherSel)));
      return plan.slots.filter(s => ids.has(s.courseId));
    }
    function plRender() {
      const secSel = document.getElementById('plSection');
      secSel.innerHTML = plSections().map(s => `<option value="${escapeHtml(s)}"${s === plSection ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('') || '<option value="">(aucune UE)</option>';
      document.getElementById('plView').value = plViewMode;
      const tSel = document.getElementById('plTeacher');
      tSel.classList.toggle('hidden', plViewMode !== 'teacher');
      secSel.classList.toggle('hidden', plViewMode === 'teacher');
      document.getElementById('plBlocs').classList.toggle('hidden', plViewMode === 'teacher');
      tSel.innerHTML = '<option value="">— choisissez un enseignant —</option>' + teachersList.filter(t => t.actif !== false).map(t => `<option value="${escapeHtml(t.email)}"${plEm(t.email) === plEm(plTeacherSel) ? ' selected' : ''}>${escapeHtml(teacherLabel(t))}</option>`).join('');
      const blocs = plBlocsOf(plSection);
      document.getElementById('plBlocs').innerHTML = blocs.length ? [['', 'Tous les blocs']].concat(blocs.map(b => [b, b])).map(([v, l]) =>
        `<button onclick="plPickBloc(decodeURIComponent('${encodeURIComponent(v)}'))" class="px-3 py-1.5 rounded border font-bold ${plBloc === v ? 'bg-[#0a3a60] text-white border-[#0a3a60]' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'}">${escapeHtml(l)}</button>`).join('') : '';
      document.getElementById('plLayout').value = plLayout;
      document.getElementById('plGoto').value = isoOf(plLayout === 'month' && plMonthD ? plMonthD : plWeek);
      plRenderLeft();
      if (plLayout === 'month') plRenderMonth(); else plRenderGrid();
    }
    function plPeriodTag(planned, target) {
      const cls = !target ? 'text-slate-500' : planned === target ? 'text-emerald-700' : planned > target ? 'text-red-700' : 'text-amber-700';
      const ico = !target ? '' : planned === target ? '✔ ' : planned > target ? '⚠ ' : '… ';
      return `<span class="font-bold ${cls}">${ico}${planned} / ${target || '?'} p</span>`;
    }
    function plRenderLeft() {
      const box = document.getElementById('plLeft');
      const cs = plViewCourses();
      if (plViewMode === 'teacher' && !plTeacherSel) { box.innerHTML = '<p class="text-slate-500 p-2">Choisissez un enseignant.</p>'; return; }
      if (!cs.length) { box.innerHTML = (plViewMode === 'teacher' ? plUePickerHtml() : '') + '<p class="text-slate-500 p-2">' + (plViewMode === 'teacher' ? 'Aucune UE planifiée pour cet enseignant : choisissez-en une ci-dessus.' : 'Aucune UE dans cette sélection.') + '</p>'; if (plViewMode === 'teacher') plUeRefresh(); return; }
      let totP = 0, totT = 0;
      const pickBox = plViewMode === 'teacher' ? plUePickerHtml() : '';
      const rows = cs.map(c => {
        const planned = plPlannedOf(c.id), target = plTarget(c);
        totP += planned; totT += target;
        const slots = plan.slots.filter(s => s.courseId === c.id);
        const names = Array.from(new Set(slots.flatMap(s => s.teachers || []))).map(plTeacherName).join(', ') || String(c.enseignant || '');
        return `<div class="border rounded mb-2 bg-white ${plViewMode !== 'teacher' && c.id === plFocusCourse() ? 'border-sky-500 ring-2 ring-sky-300' : 'border-slate-300'}">
          <div onclick="plPickFocus('${c.id}')" class="px-2 py-1.5 flex items-start gap-2 cursor-pointer" style="border-left:5px solid ${courseColor(c.id)}">
            <div class="flex-1 min-w-0"><div class="font-bold text-slate-800 leading-tight">${escapeHtml(c.codeUE || '')} ${escapeHtml(c.titre || c.intituleUE || '')}</div>
              <div class="text-[11px] text-slate-500 truncate">${escapeHtml(plViewMode === 'teacher' ? courseGroupsOf(c).map(g => [g.section, g.bloc].filter(Boolean).join(' · ')).join(' + ') : names)}</div>${plViewMode !== 'teacher' && (c.autres || []).length ? `<div class="text-[10px] text-sky-700 truncate">Commun avec : ${escapeHtml(courseGroupsOf(c).filter(g => !(g.section === plSection && (!plBloc || g.bloc === plBloc))).map(g => [g.section, g.bloc].filter(Boolean).join(' · ')).join(' + '))}</div>` : ''}
              <div class="text-[11px]">${plPeriodTag(planned, plTarget(c))}${plViewMode === 'teacher' ? ` <span class="text-slate-500">· dont ${plShareOf(c.id, plTeacherSel)} p avec cet enseignant</span>` : ''}</div></div>
            <button onclick="event.stopPropagation(); plNewSlot('${c.id}')" class="px-2 py-1 bg-sky-100 hover:bg-sky-200 text-sky-800 rounded font-semibold shrink-0">+ Planifier</button></div>
          ${slots.map(s => {
            const per = plPer(s), n = plOcc(s).length;
            const when = s.mode === 'one' ? `${frOfIso(s.date)}` : `${PL_DAYS[s.dow - 1]} · ${frOfIso(s.from)} → ${frOfIso(s.to)}`;
            const r = locaux.find(x => x.id === s.roomId);
            return `<button onclick="plOpenSlot('${s.id}')" class="block w-full text-left px-2 py-1 border-t border-slate-100 hover:bg-slate-50 text-[11px]"><b>${escapeHtml(s.start)}-${escapeHtml(s.end)}</b> ${escapeHtml(when)} <span class="text-slate-500">· ${n} × ${per} p${r ? ' · ' + escapeHtml(roomShort(r)) : ' · local ?'}</span></button>`;
          }).join('')}</div>`;
      }).join('');
      box.innerHTML = pickBox + rows + `<div class="border-2 border-[#0a3a60] rounded px-2 py-1.5 bg-slate-50 font-bold">Total : ${plPeriodTag(totP, totT)}</div>
        ${plFocusPanel()}
        <p class="mt-1 text-[11px] text-slate-500">Vert : toutes les périodes de l'UE sont planifiées. Ambre : il en manque. Rouge : trop de périodes.</p>`;
      if (plViewMode === 'teacher') plUeRefresh();
    }

    // --- Planification par enseignant : choix d'une UE (recherche + liste) sous l'enseignant ---
    let plUeSel = '', plUeQ = '';
    function plShareOf(courseId, email) {
      const e = plEm(email);
      return plan.slots.filter(s => s.courseId === courseId && (s.teachers || []).some(x => plEm(x) === e)).reduce((n, s) => n + plOcc(s).length * plPer(s), 0);
    }
    function plUeLabel(c) { return `${c.bloc && c.bloc !== c.section ? c.bloc + ' · ' : ''}${c.codeUE || ''} ${c.titre || c.intituleUE || ''}`.trim(); }
    function plUePickerHtml() {
      if (!plTeacherSel) return '';
      return `<div class="border-2 border-sky-400 rounded bg-sky-50 p-2 mb-2">
        <div class="font-bold text-[#0a3a60] mb-1">UE à planifier pour ${escapeHtml(plTeacherName(plTeacherSel))}</div>
        <input id="plUeQ" type="search" value="${escapeHtml(plUeQ)}" oninput="plUeQ=this.value; plUeRefresh()" placeholder="Rechercher une UE (code, titre, bloc…)" class="w-full border border-slate-300 rounded px-2 py-1 mb-1 bg-white">
        <select id="plUeSel" onchange="plUeSel=this.value; plUeStats()" class="w-full bg-white border border-slate-300 rounded px-2 py-1.5 mb-1"></select>
        <div id="plUeStats" class="text-[11px] mb-1"></div>
        <button onclick="plNewSlot(plUeSel)" class="w-full px-2 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded font-bold">+ Planifier cette UE pour cet enseignant</button></div>`;
    }
    function plUeRefresh() {
      const sel = document.getElementById('plUeSel'); if (!sel) return;
      const q = locSearchNorm(plUeQ);
      const list = courses.filter(c => !q || locSearchNorm([c.section, c.bloc, c.codeUE, c.titre, c.intituleUE, c.enseignant].join(' ')).includes(q))
        .sort((a, b) => String(a.section || '').localeCompare(String(b.section || ''), 'fr') || String(a.bloc || '').localeCompare(String(b.bloc || ''), 'fr', {numeric: true}) || String(a.codeUE || '').localeCompare(String(b.codeUE || ''), 'fr', {numeric: true}));
      if (!list.some(c => c.id === plUeSel)) plUeSel = (list[0] && list[0].id) || '';
      sel.innerHTML = list.map(c => `<option value="${c.id}"${c.id === plUeSel ? ' selected' : ''}>${escapeHtml(plUeLabel(c))}</option>`).join('') || '<option value="">(aucune UE trouvée)</option>';
      plUeStats();
    }
    function plUeStats() {
      const box = document.getElementById('plUeStats'); if (!box) return;
      const c = plCourse(plUeSel);
      if (!c) { box.innerHTML = ''; return; }
      const target = plTarget(c), planned = plPlannedOf(c.id), mine = plShareOf(c.id, plTeacherSel);
      const others = Array.from(new Set(plan.slots.filter(s => s.courseId === c.id).flatMap(s => s.teachers || []).map(plEm))).filter(e => e !== plEm(plTeacherSel)).map(plTeacherName);
      box.innerHTML = `<span style="display:inline-block;width:10px;height:10px;background:${courseColor(c.id)};border-radius:2px"></span>
        Nbre de périodes total : <b>${target || '?'}</b> · planifiées (tous profs) : <b>${planned}</b>${target ? ` · <b>reste ${Math.max(0, target - planned)}</b>` : ''}<br>
        Avec cet enseignant : <b>${mine}</b> p${others.length ? ` · aussi planifiée avec : ${escapeHtml(others.join(', '))}` : ''}`;
    }
    function plRenderGrid() {
      const box = document.getElementById('plGrid');
      const days = Array.from({length: 6}, (_, i) => { const d = new Date(plWeek); d.setDate(d.getDate() + i); return d; });
      document.getElementById('plWeekLbl').textContent = `Semaine du ${fmtDM(days[0])}/${days[0].getFullYear()} au ${fmtDM(days[5])}/${days[5].getFullYear()}`;
      if (plViewMode === 'teacher' && !plTeacherSel) { box.innerHTML = '<p class="text-slate-500 p-6 text-center">Choisissez un enseignant pour voir son planning.</p>'; return; }
      const slots = plViewSlots();
      const wk = new Set(days.map(isoOf));
      const ents = [];
      slots.forEach(s => {
        const errs = plCheck(s, plan.slots);
        plOcc(s).filter(i => wk.has(i)).forEach(iso => ents.push({s, iso, st: timeToMin(s.start), en: timeToMin(s.end), bad: errs}));
      });
      const h0 = Math.min(8, ...ents.map(e => Math.floor(e.st / 60))), h1 = Math.max(21, ...ents.map(e => Math.ceil(e.en / 60)));
      const PX = 38, H = (h1 - h0) * PX, todayIso = isoOf(new Date());
      const hours = Array.from({length: h1 - h0}, (_, i) => `<div class="text-[10px] text-slate-500 text-right pr-1 border-t border-slate-200" style="height:${PX}px">${String(h0 + i).padStart(2, '0')}:00</div>`).join('');
      const cols = days.map(d => {
        const iso = isoOf(d), closed = closedLabelOf(d), stg = plStageHit(plViewKeys(), iso);
        const list = ents.filter(e => e.iso === iso).sort((a, b) => a.st - b.st || a.en - b.en);
        let clusterEnd = -1, cluster = [];
        const place = () => { const n = Math.max(...cluster.map(c => c.col)) + 1; cluster.forEach(c => { c.n = n; }); cluster = []; };
        list.forEach(e => {
          if (cluster.length && e.st >= clusterEnd) { place(); clusterEnd = -1; }
          const used = cluster.filter(c => c.e.en > e.st).map(c => c.col);
          let col = 0; while (used.includes(col)) col++;
          const cell = {e, col}; cluster.push(cell); clusterEnd = Math.max(clusterEnd, e.en); e._c = cell;
        });
        if (cluster.length) place();
        const blocks = list.map(e => {
          const c = e._c, c0 = plCourse(e.s.courseId), bad = e.bad.length > 0;
          const r = locaux.find(x => x.id === e.s.roomId);
          return `<div onmousedown="plBlockDown(event,'${e.s.id}','${iso}',${e.st},${e.en},${PX})" onclick="event.stopPropagation()" title="${escapeHtml(bad ? '⚠ ' + e.bad.join('\n') : 'Cliquer pour modifier')}" class="absolute rounded text-white overflow-hidden px-1 py-0.5 shadow cursor-pointer ${bad ? 'outline outline-2 outline-red-600' : ''}" style="top:${(e.st - h0 * 60) / 60 * PX}px;height:${Math.max(22, (e.en - e.st) / 60 * PX - 2)}px;left:calc(${c.col / c.n * 100}% + 1px);width:calc(${100 / c.n}% - 2px);background:${courseColor(e.s.courseId)}">
            <div class="text-[10px] font-bold leading-tight">${escapeHtml(e.s.start)}-${escapeHtml(e.s.end)} ${escapeHtml(c0 ? c0.codeUE : '?')}</div>
            <div class="text-[9px] leading-tight truncate">${escapeHtml(c0 ? (c0.titre || c0.intituleUE || '') : '')}</div>
            <div class="text-[9px] leading-tight truncate">${escapeHtml((e.s.teachers || []).map(plTeacherName).join(', '))}</div>
            <div class="text-[9px] leading-tight font-semibold">${r ? '📍 ' + escapeHtml(roomShort(r)) : 'local ?'}</div>
            ${e.s.note ? `<div class="text-[9px] leading-tight italic" title="${escapeHtml(e.s.note)}">📝 ${escapeHtml(e.s.note)}</div>` : ''}
            <div onmousedown="plResizeDown(event,'${e.s.id}','${iso}',${e.st},${e.en},${PX})" class="absolute left-0 right-0 bottom-0 h-1.5 cursor-ns-resize bg-white/30 hover:bg-white/60"></div></div>`;
        }).join('');
        return `<div class="flex-1 min-w-[120px] border-l border-slate-300"><div class="text-center text-[11px] font-bold py-1 ${iso === todayIso ? 'bg-amber-400 text-slate-900' : 'bg-[#0a3a60] text-white'}">${PL_DAYS[plDowOf(iso) - 1]} ${fmtDM(d)}</div>
          <div class="relative select-none ${(closed && !stg) ? 'bg-slate-200' : ''}" data-pliso="${iso}" data-plh0="${h0}" onmousedown="plColDown(event,'${iso}',${h0},${PX})" style="height:${H}px;cursor:cell;background-image:repeating-linear-gradient(to bottom,#e2e8f0 0,#e2e8f0 1px,transparent 1px,transparent ${PX}px)">
            ${(closed && !stg) ? `<div class="absolute inset-x-0 top-1 text-center text-[10px] font-semibold text-slate-600 px-1">${escapeHtml(closed)}</div>` : ''}${stg ? `<div class="absolute inset-0 pointer-events-none flex items-start justify-center text-center text-[10px] font-bold text-violet-900 px-1 pt-1" style="background-image:repeating-linear-gradient(45deg,rgba(139,92,246,.30) 0,rgba(139,92,246,.30) 5px,rgba(237,233,254,.55) 5px,rgba(237,233,254,.55) 10px)" title="${escapeHtml(stg.label + ' — aucun cours possible')}">⛔ ${escapeHtml(stg.label)}</div>` : ''}${plBlockOverlay(iso, h0, h1, PX)}${blocks}</div></div>`;
      }).join('');
      box.innerHTML = `<div class="border border-slate-300 rounded overflow-auto max-h-[70vh]"><div class="flex min-w-[860px]"><div class="w-12 shrink-0"><div class="py-1 text-[11px]">&nbsp;</div>${hours}</div>${cols}</div></div>
        <p class="mt-1 text-[11px] text-slate-500">Cliquez dans une colonne pour planifier un cours à cette heure, ou sur un cours pour le modifier. Gris : congé du calendrier académique. Contour rouge : séance qui ne respecte plus une règle.</p>`;
    }
    // ----- souris façon Outlook : glisser pour créer, déplacer, redimensionner -----
    let plDrag = null;
    const plSnap = (m, step) => Math.round(m / (step || 10)) * (step || 10);
    function plDragStart(d) {
      plDrag = d;
      document.addEventListener('mousemove', plDragMove);
      document.addEventListener('mouseup', plDragUp);
    }
    // séances d'autres UE où les enseignants de l'UE active sont déjà pris ce jour-là
    function plBusyOn(iso) {
      const tset = new Set(plFocusTeachers()), cid = plFocusCourse(), out = [];
      if (!tset.size) return out;
      plan.slots.forEach(s => {
        if (s.courseId === cid || !(s.teachers || []).some(t => tset.has(plEm(t))) || !plOcc(s).includes(iso)) return;
        out.push({s, who: (s.teachers || []).filter(t => tset.has(plEm(t))).map(t => plTeacherName(t).split(' ').slice(-1)[0]).join(', ')});
      });
      return out;
    }

    // ----- onglet « Périodes de stage » -----
    let plStageEdit = null;
    function plStageGroupsAll() { const out = []; plSections().forEach(sec => { out.push({key: sec + '|*', label: sec + ' — tous les blocs'}); plBlocsOf(sec).forEach(b => out.push({key: grpKey(sec, b), label: sec + ' · ' + b})); }); return out; }
    function plRenderStage() {
      const box = document.getElementById('plStageBody'); if (!box) return;
      const ro = !!YEAR_RO, list = (plan.stages || []).slice().sort((a, b) => String(a.from).localeCompare(String(b.from)));
      const rows = list.map(st => `<div class="flex flex-wrap items-center gap-2 border border-violet-200 bg-violet-50 rounded px-2 py-1.5 mb-1">
          <span class="font-bold text-violet-800">⛔ ${escapeHtml(st.label)}</span>
          <span>du <b>${frOfIso(st.from)}</b> au <b>${frOfIso(st.to || st.from)}</b></span>
          <span class="flex-1 text-slate-600">${escapeHtml(plStageWhere(st))}</span>
          <button ${ro ? 'disabled' : ''} onclick="plStageOpen('${st.id}')" class="px-2 py-0.5 text-sky-700 hover:bg-sky-100 rounded font-semibold">✏ Modifier</button>
          <button ${ro ? 'disabled' : ''} onclick="plStageDel('${st.id}')" class="px-2 py-0.5 text-red-700 hover:bg-red-100 rounded font-semibold">🗑</button></div>`).join('');
      let form = '';
      if (plStageEdit) {
        const e = plStageEdit, groups = plStageGroupsAll();
        form = `<div class="border border-slate-300 rounded p-3 mb-3 bg-white">
          <h4 class="font-bold text-[#0a3a60] mb-2">${e.id ? 'Modifier la période' : 'Nouvelle période de stage'}</h4>
          <div class="grid sm:grid-cols-[2fr_1fr_1fr] gap-2 mb-2">
            <div><label class="block font-semibold mb-0.5">Libellé</label><input id="plgLabel" type="text" value="${escapeHtml(e.label || '')}" placeholder="Période de stage XXXX" class="w-full border border-slate-300 rounded px-2 py-1.5"></div>
            <div><label class="block font-semibold mb-0.5">Du</label><input id="plgFrom" type="date" value="${escapeHtml(e.from || '')}" class="w-full border border-slate-300 rounded px-2 py-1.5"></div>
            <div><label class="block font-semibold mb-0.5">Au</label><input id="plgTo" type="date" value="${escapeHtml(e.to || '')}" class="w-full border border-slate-300 rounded px-2 py-1.5"></div></div>
          <div class="font-semibold mb-1">Bloc(s) / formation(s) concerné(s) <span class="font-normal text-slate-500">(plusieurs possibles)</span></div>
          <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-0.5 max-h-48 overflow-auto border border-slate-200 rounded p-2 mb-2">${groups.map(g => `<label class="flex items-center gap-1.5 ${g.key.slice(-2) === '|*' ? 'font-bold mt-1' : 'pl-4'}"><input type="checkbox" name="plgGrp" value="${escapeHtml(g.key)}" ${(e.groups || []).includes(g.key) ? 'checked' : ''}> ${escapeHtml(g.label)}</label>`).join('') || '<span class="text-slate-500">Aucune UE encodée : créez d\'abord les UE avec leur bachelier / bloc.</span>'}</div>
          <div id="plgErr" class="hidden mb-2 p-2 bg-red-50 border border-red-300 text-red-800 rounded"></div>
          <div class="flex gap-2"><button onclick="plStageSave()" class="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-bold shadow">Enregistrer</button><button onclick="plStageCancel()" class="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded">Annuler</button></div></div>`;
      }
      box.innerHTML = `<p class="mb-2 max-w-3xl">Pendant une période de stage, <b>aucun cours ne peut être planifié</b> pour les blocs concernés (blocage strict). Les séries hebdomadaires sautent automatiquement ces dates, comme pour les congés ; la période apparaît en violet dans le planning et dans l'horaire annuel des étudiants. Les autres blocs ne sont pas touchés.</p>
        <button ${ro ? 'disabled' : ''} onclick="plStageOpen('')" class="px-3 py-1.5 bg-violet-700 hover:bg-violet-800 text-white rounded font-bold shadow mb-3">➕ Ajouter une période de stage</button>
        ${form}${rows || '<p class="text-slate-500">Aucune période de stage encodée.</p>'}`;
    }
    function plStageOpen(id) {
      const st = (plan.stages || []).find(x => x.id === id);
      plStageEdit = st ? JSON.parse(JSON.stringify(st)) : {id: '', label: '', from: '', to: '', groups: plSection && plBloc ? [grpKey(plSection, plBloc)] : []};
      plRenderStage();
    }
    function plStageCancel() { plStageEdit = null; plRenderStage(); }
    function plStageSave() {
      if (YEAR_RO) { roBlock(); return; }
      const g = id => document.getElementById(id), errs = [];
      const label = g('plgLabel').value.trim(), from = g('plgFrom').value, to = g('plgTo').value || from;
      const groups = Array.from(document.querySelectorAll('input[name="plgGrp"]:checked')).map(x => x.value);
      if (!label) errs.push("Écrivez un libellé (par exemple « Période de stage Orthoptie Bloc 2 »).");
      if (!from || !dateFromIso(from)) errs.push("Choisissez la date de début.");
      else if (to < from) errs.push("La date de fin doit être après la date de début.");
      if (!groups.length) errs.push("Cochez au moins un bloc ou une formation.");
      if (errs.length) { const eb = g('plgErr'); eb.classList.remove('hidden'); eb.innerHTML = errs.map(escapeHtml).join('<br>'); return; }
      const before = new Map(plan.slots.map(x => [x.id, plOcc(x).length]));
      const st = {id: plStageEdit.id || ('stg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)), label, from, to, groups};
      if (!plan.stages) plan.stages = [];
      const i = plan.stages.findIndex(x => x.id === st.id);
      if (i >= 0) plan.stages[i] = st; else plan.stages.push(st);
      const lost = {}, moved = [];
      plan.slots.forEach(x => {
        const c = plCourse(x.courseId), nm = c ? (c.codeUE || c.titre || '?') : '?';
        if (x.mode === 'one') { if (x.date >= from && x.date <= to && plStageHitCourse(c, x.date) && plStageHitCourse(c, x.date).id === st.id) moved.push(`${nm} le ${frOfIso(x.date)}`); return; }
        const d = (before.get(x.id) || 0) - plOcc(x).length; if (d > 0) lost[nm] = (lost[nm] || 0) + d;
      });
      plStageEdit = null; plPersist(); plRenderStage();
      const lk = Object.keys(lost), msgs = [];
      if (lk.length) msgs.push(`${lk.reduce((n, k) => n + lost[k], 0)} séance(s) du planning tombent dans la période et sont retirées automatiquement : ${lk.map(k => k + ' (' + lost[k] + ')').join(', ')}.`);
      if (moved.length) msgs.push(`À déplacer (séance ponctuelle en période de stage, marquée en rouge dans le planning) : ${moved.join(', ')}.`);
      if (msgs.length) alert("Période enregistrée.\n\n" + msgs.join('\n\n') + "\n\nCliquez ensuite sur « Générer » pour mettre à jour les UE.");
    }
    function plStageDel(id) {
      if (YEAR_RO) { roBlock(); return; }
      const st = (plan.stages || []).find(x => x.id === id); if (!st) return;
      if (!confirm(`Supprimer la période « ${st.label} » ? Les séries de cours reprennent à ces dates (cliquez ensuite sur « Générer » pour mettre à jour les UE).`)) return;
      plan.stages = plan.stages.filter(x => x.id !== id); plPersist(); plRenderStage();
    }
    function plBlockOverlay(iso, h0, h1, PX) {
      const hatch = 'background-image:repeating-linear-gradient(45deg,rgba(248,113,113,.45) 0,rgba(248,113,113,.45) 4px,rgba(254,226,226,.55) 4px,rgba(254,226,226,.55) 8px)';
      const hatch2 = 'background-image:repeating-linear-gradient(-45deg,rgba(251,146,60,.5) 0,rgba(251,146,60,.5) 4px,rgba(255,237,213,.6) 4px,rgba(255,237,213,.6) 8px)';
      let out = '';
      const cut = (PL_HALF - h0 * 60) / 60 * PX, H = (h1 - h0) * PX;
      const lbl = 'absolute inset-x-0 pointer-events-none flex items-start justify-center text-center text-[10px] font-semibold text-red-900 leading-tight';
      const nm = half => plBlockedBy(iso, half).map(t => plTeacherName(t).split(' ').slice(-1)[0] || plTeacherName(t)).join(', ');
      if (h0 * 60 < PL_HALF && plBlockedFor(iso, 'm')) out += `<div class="${lbl}" style="top:0;height:${Math.min(cut, H)}px;${hatch}">indisponible · ${escapeHtml(nm('m'))}</div>`;
      if (plBlockedFor(iso, 'a')) { const top = Math.max(0, cut); out += `<div class="${lbl}" style="top:${top}px;height:${H - top}px;${hatch}">indisponible · ${escapeHtml(nm('a'))}</div>`; }
      // enseignant déjà pris par une autre séance (hors vue enseignant, où ces séances sont déjà affichées)
      if (plViewMode !== 'teacher') {
        const tset = new Set(plFocusTeachers()), cid = plFocusCourse();
        if (tset.size) plan.slots.forEach(s => {
          if (s.courseId === cid || !(s.teachers || []).some(t => tset.has(plEm(t))) || !plOcc(s).includes(iso)) return;
          const top = (timeToMin(s.start) - h0 * 60) / 60 * PX, ht = (timeToMin(s.end) - timeToMin(s.start)) / 60 * PX;
          if (top + ht <= 0 || top >= H) return;
          const c = plCourse(s.courseId), who = (s.teachers || []).filter(t => tset.has(plEm(t))).map(t => plTeacherName(t).split(' ').slice(-1)[0]).join(', ');
          out += `<div class="${lbl}" style="top:${Math.max(0, top)}px;height:${ht}px;${hatch2}" title="${escapeHtml(who + ' donne déjà ' + (c ? c.codeUE : '') + ' ' + s.start + '-' + s.end)}">déjà pris · ${escapeHtml(who)} · ${escapeHtml(c ? c.codeUE : '')}</div>`;
        });
      }
      return out;
    }
    function plColDown(ev, iso, h0, PX) {
      if (ev.button !== 0 || ev.target.closest('[data-plblock]')) return;
      if (YEAR_RO) { roBlock(); return; }
      const col = ev.currentTarget, rect = col.getBoundingClientRect();
      const clickMin = h0 * 60 + (ev.clientY - rect.top) / PX * 60;
      if (plBlockedFor(iso, clickMin < PL_HALF ? 'm' : 'a')) { alert(plBlockMsg(iso, clickMin < PL_HALF ? 'm' : 'a')); ev.preventDefault(); return; }
      plDragStart({kind: 'create', iso, h0, PX, col, top: rect.top, y0: ev.clientY, moved: false, ghost: null});
      ev.preventDefault();
    }
    function plBlockDown(ev, id, iso, st, en, PX) {
      if (ev.button !== 0) return;
      ev.stopPropagation(); ev.currentTarget.setAttribute('data-plblock', '1');
      plDragStart({kind: 'move', id, iso, st, en, PX, el: ev.currentTarget, x0: ev.clientX, y0: ev.clientY, moved: false});
      ev.preventDefault();
    }
    function plResizeDown(ev, id, iso, st, en, PX) {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      const el = ev.currentTarget.parentElement; el.setAttribute('data-plblock', '1');
      plDragStart({kind: 'resize', id, iso, st, en, PX, el, h: el.offsetHeight, y0: ev.clientY, moved: false});
      ev.preventDefault();
    }
    function plDragMove(ev) {
      const d = plDrag; if (!d) return;
      const dy = ev.clientY - d.y0;
      if (!d.moved && Math.abs(dy) < 5 && !(d.x0 !== undefined && Math.abs(ev.clientX - d.x0) >= 5)) return;
      d.moved = true;
      if (d.kind === 'move') { d.el.style.transform = `translate(${ev.clientX - d.x0}px,${dy}px)`; d.el.style.opacity = '.75'; d.el.style.zIndex = '40'; d.el.style.pointerEvents = 'none'; }
      else if (d.kind === 'resize') { d.el.style.height = Math.max(22, d.h + dy) + 'px'; }
      else if (d.kind === 'create') {
        if (!d.ghost) { d.ghost = document.createElement('div'); d.ghost.className = 'absolute left-0 right-0 bg-sky-300/60 border border-sky-600 rounded pointer-events-none'; d.col.appendChild(d.ghost); }
        const a = Math.min(d.y0, ev.clientY) - d.top, b = Math.max(d.y0, ev.clientY) - d.top;
        d.ghost.style.top = a + 'px'; d.ghost.style.height = Math.max(6, b - a) + 'px';
      }
    }
    function plDragUp(ev) {
      document.removeEventListener('mousemove', plDragMove); document.removeEventListener('mouseup', plDragUp);
      const d = plDrag; plDrag = null; if (!d) return;
      const dy = ev.clientY - d.y0;
      if (d.kind === 'create') {
        if (d.ghost) d.ghost.remove();
        const lo = Math.min(d.y0, ev.clientY) - d.top, hi = Math.max(d.y0, ev.clientY) - d.top;
        const toMin = y => d.h0 * 60 + plSnap(Math.max(0, y) / d.PX * 60, 10);
        if (!d.moved) { plNewSlot('', d.iso, d.h0 * 60 + plSnap(Math.max(0, d.y0 - d.top) / d.PX * 60, 30)); return; }
        const s = toMin(lo); let e = toMin(hi); if (e - s < 30) e = s + 30;
        plNewSlot('', d.iso, s, Math.min(e, 23 * 60 + 55)); return;
      }
      if (!d.moved) { d.el.removeAttribute('data-plblock'); plOpenSlot(d.id, d.iso); return; }
      if (d.kind === 'resize') {
        const ne = Math.max(d.st + 30, plSnap(d.en + dy / d.PX * 60, 10));
        plRender(); if (ne !== d.en) plMoveOccurrence(d.id, d.iso, d.iso, d.st, ne); return;
      }
      // déplacement : colonne (jour) sous le curseur + décalage vertical
      const under = document.elementsFromPoint(ev.clientX, ev.clientY).map(e => e.closest && e.closest('[data-pliso]')).find(Boolean);
      const delta = plSnap(dy / d.PX * 60, 10);
      if (!under || (under.dataset.pliso === d.iso && delta === 0)) { plRender(); return; }
      plRender();
      plMoveOccurrence(d.id, d.iso, under.dataset.pliso, Math.max(0, d.st + delta), Math.min(24 * 60 - 5, d.en + delta));
    }
    // déplace / redimensionne une occurrence ; pour une série, demande « cette occurrence » ou « toute la série »
    function plMoveOccurrence(id, iso, newIso, ns, ne) {
      if (YEAR_RO) { roBlock(); return; }
      const s = plan.slots.find(x => x.id === id); if (!s) return;
      const tt = plFmtT;
      const refuse = errs => alert("Déplacement impossible :\n\n• " + errs.join("\n• "));
      const doOne = () => {   // cours à date unique, ou occurrence isolée d'une série
        const cand = Object.assign({}, s, {mode: 'one', date: newIso, start: tt(ns), end: tt(ne), exc: []});
        if (s.mode === 'one') cand.id = s.id; else cand.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const others = s.mode === 'one' ? plan.slots : plan.slots.map(x => x.id === s.id ? Object.assign({}, x, {exc: (x.exc || []).concat(iso)}) : x);
        const errs = plCheck(cand, others); if (errs.length) { refuse(errs); return; }
        if (s.mode === 'one') plan.slots[plan.slots.findIndex(x => x.id === s.id)] = cand;
        else { s.exc = (s.exc || []).concat(iso); plan.slots.push(cand); }
        plPersist(); plRender();
      };
      const doSeries = () => {
        const nd = s.dow + (plDowOf(newIso) - plDowOf(iso));
        const cand = Object.assign({}, s, {dow: nd >= 1 && nd <= 6 ? nd : s.dow, start: tt(ns), end: tt(ne)});
        const errs = plCheck(cand, plan.slots); if (errs.length) { refuse(errs); return; }
        plan.slots[plan.slots.findIndex(x => x.id === s.id)] = cand;
        plPersist(); plRender();
      };
      if (s.mode === 'one') { doOne(); return; }
      plChoice('Déplacer un cours récurrent', `${frOfIso(iso)} → ${frOfIso(newIso)} · ${tt(ns)}-${tt(ne)}`, [
        {label: '📅 Cette occurrence seulement', fn: doOne},
        {label: '🔁 Toute la série', fn: doSeries}]);
    }


    // ----- vue mensuelle : chaque jour est découpé en 3 plages (matin, après-midi, soir) -----
    const PL_BANDS = [{k: 'Matin', cls: 'bg-amber-50', def: 9 * 60}, {k: 'Après-midi', cls: 'bg-sky-50', def: 13 * 60 + 30}, {k: 'Soir', cls: 'bg-indigo-50', def: 18 * 60}];
    function plBand(startMin) { return startMin < PL_HALF ? 0 : startMin < 17 * 60 ? 1 : 2; }
    function plRenderMonth() {
      const box = document.getElementById('plGrid');
      const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
      const base = plMonthD || new Date(), y = base.getFullYear(), m = base.getMonth();
      document.getElementById('plWeekLbl').textContent = `${MONTHS[m][0].toUpperCase() + MONTHS[m].slice(1)} ${y}`;
      if (plViewMode === 'teacher' && !plTeacherSel) { box.innerHTML = '<p class="text-slate-500 p-6 text-center">Choisissez un enseignant pour voir son planning.</p>'; return; }
      const byDay = {};
      plViewSlots().forEach(s => {
        const errs = plCheck(s, plan.slots), st = timeToMin(s.start), en = timeToMin(s.end);
        plOcc(s).forEach(iso => { (byDay[iso] = byDay[iso] || []).push({s, st, en, bad: errs}); });
      });
      const todayIso = isoOf(new Date()), last = new Date(y, m + 1, 0);
      let cur = mondayOf(new Date(y, m, 1)), rows = '';
      for (let w = 0; w < 6 && cur <= last; w++) {
        let tds = '';
        for (let i = 0; i < 6; i++) {
          const iso = isoOf(cur), inM = cur.getMonth() === m, closed0 = closedLabelOf(cur), stg = plStageHit(plViewKeys(), iso), closed = stg ? null : closed0, list = (byDay[iso] || []).slice().sort((a, b) => a.st - b.st);
          const bands = PL_BANDS.map((b, bi) => {
            const chips = list.filter(e => plBand(e.st) === bi).map(e => {
              const c0 = plCourse(e.s.courseId), r = locaux.find(x => x.id === e.s.roomId);
              return `<div onclick="event.stopPropagation();plOpenSlot('${e.s.id}','${iso}')" title="${escapeHtml((c0 ? c0.codeUE + ' ' + (c0.titre || c0.intituleUE || '') : '') + '\n' + e.s.start + '-' + e.s.end + '\n' + (e.s.teachers || []).map(plTeacherName).join(', ') + (r ? '\n' + roomShort(r) : '\nlocal ?') + (e.s.note ? '\n📝 ' + e.s.note : '') + (e.bad.length ? '\n⚠ ' + e.bad.join('\n⚠ ') : ''))}" class="mt-0.5 px-1 rounded text-white text-[10px] leading-4 truncate cursor-pointer ${e.bad.length ? 'outline outline-2 outline-red-600' : ''}" style="background:${courseColor(e.s.courseId)}">${escapeHtml(e.s.start)}-${escapeHtml(e.s.end)} <b>${escapeHtml(c0 ? c0.codeUE : '?')}</b>${(e.s.teachers || []).length ? ' - ' + escapeHtml((e.s.teachers || []).map(plTeacherName).join(', ')) : ''}${e.s.note ? ' - ' + escapeHtml(e.s.note) : ''}${r ? ' · ' + escapeHtml(r.numero) : ''}</div>`;
            }).join('');
            const blkT = closed ? [] : plBlockedBy(iso, bi === 0 ? 'm' : 'a'), blk = blkT.length > 0;
            const busy = (!closed && plViewMode !== 'teacher') ? plBusyOn(iso).filter(x => plBand(timeToMin(x.s.start)) === bi) : [];
            const sty = blk ? 'background-image:repeating-linear-gradient(45deg,rgba(248,113,113,.45) 0,rgba(248,113,113,.45) 4px,rgba(254,226,226,.55) 4px,rgba(254,226,226,.55) 8px)'
              : busy.length ? 'background-image:repeating-linear-gradient(-45deg,rgba(251,146,60,.5) 0,rgba(251,146,60,.5) 4px,rgba(255,237,213,.6) 4px,rgba(255,237,213,.6) 8px)' : '';
            const note = blk ? `<div class="text-[9px] font-semibold text-red-900 leading-tight">indisponible · ${escapeHtml(blkT.map(t => plTeacherName(t).split(' ')[0]).join(', '))}</div>`
              : busy.map(x => { const c1 = plCourse(x.s.courseId); return `<div class="text-[9px] font-semibold text-orange-900 leading-tight" title="${escapeHtml(x.who + ' donne déjà ' + (c1 ? c1.codeUE : '') + ' ' + x.s.start + '-' + x.s.end)}">déjà pris · ${escapeHtml(x.who)} · ${escapeHtml(c1 ? c1.codeUE : '')}</div>`; }).join('');
            return `<div onclick="plMonthBandClick('${iso}',${bi})" ${blk ? 'title="Enseignant indisponible"' : ''} style="${sty}" class="${sty ? '' : b.cls} border-t border-slate-200 px-0.5 pb-0.5 min-h-[26px] cursor-cell"><span class="text-[8px] uppercase tracking-wide text-slate-400">${b.k}</span>${note}${chips}</div>`;
          }).join('');
          tds += `<td class="align-top border border-slate-300 p-0 min-w-[130px] ${inM ? (closed ? 'bg-slate-200' : (stg ? 'bg-violet-100' : 'bg-white')) : 'bg-slate-100 opacity-60'}">
            <div class="flex items-center justify-between px-1 py-0.5"><span class="text-[11px] font-bold ${iso === todayIso ? 'bg-amber-400 text-slate-900 rounded px-1' : 'text-slate-700'}">${cur.getDate()}</span>${closed ? `<span class="text-[9px] text-slate-600 truncate ml-1">${escapeHtml(closed)}</span>` : (stg ? `<span class="text-[9px] font-bold text-violet-800 truncate ml-1" title="${escapeHtml(stg.label + ' — aucun cours possible')}">⛔ ${escapeHtml(stg.label)}</span>` : '')}</div>${bands}</td>`;
          cur.setDate(cur.getDate() + 1);
        }
        cur.setDate(cur.getDate() + 1);   // dimanche : pas de cours
        rows += `<tr>${tds}</tr>`;
      }
      const WD = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
      box.innerHTML = `<div class="border border-slate-300 rounded overflow-auto max-h-[75vh]"><table class="w-full text-xs border-collapse"><thead class="bg-[#0a3a60] text-white sticky top-0"><tr>${WD.map(d => `<th class="px-1 py-1 text-center">${d}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
        <p class="mt-1 text-[11px] text-slate-500">Matin : début avant 12h30 · Après-midi : de 12h30 à 17h · Soir : dès 17h. Cliquez sur une plage pour planifier, sur un cours pour le modifier. Gris : congé du calendrier académique. Contour rouge : règle non respectée.</p>`;
    }
    function plMonthBandClick(iso, bi) {
      if (YEAR_RO) { roBlock(); return; }
      const m0 = PL_BANDS[bi].def;
      if (plBlockedFor(iso, bi === 0 ? 'm' : 'a')) { alert(plBlockMsg(iso, bi === 0 ? 'm' : 'a')); return; }
      plNewSlot('', iso, m0, m0 + (bi === 2 ? 4 * PERIOD_MINUTES : 4 * PERIOD_MINUTES));
    }

    // ----- fenêtre d'une séance -----
    function plFmtT(m) { return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
    function plDefaultTeachers(courseId) {
      const c = plCourse(courseId); if (!c) return [];
      const byIds = teachersList.filter(t => (t.courseIds || []).includes(courseId)).map(t => plEm(t.email));
      if (byIds.length) return byIds;
      const e = locSearchNorm(c.enseignant);
      if (!e || /definir/.test(e)) return [];
      const direct = teachersList.filter(t => locSearchNorm(t.nom) && e.includes(locSearchNorm(t.nom))).map(t => plEm(t.email));
      if (direct.length) return direct;
      const words = new Set(e.split(/[^a-z0-9]+/).filter(Boolean));   // « Jean-François SMEERS », « Smeers J-F »…
      return teachersList.filter(t => { const w = locSearchNorm(t.nom).split(/[^a-z0-9]+/).filter(Boolean); return w.length && w.every(x => words.has(x)); }).map(t => plEm(t.email));
    }
    function plFillForm(s, dateIso) {
      const cs = plViewMode === 'teacher' ? courses : (plViewCourses().length ? plViewCourses() : courses);
      const list = cs.some(c => c.id === s.courseId) ? cs : cs.concat(plCourse(s.courseId) || []);
      document.getElementById('plsCourse').innerHTML = list.map(c => `<option value="${c.id}"${c.id === s.courseId ? ' selected' : ''}>${escapeHtml((c.bloc && c.bloc !== c.section ? c.bloc + ' · ' : '') + c.codeUE + ' ' + (c.titre || c.intituleUE || ''))}</option>`).join('');
      plRenderTeacherChecks(s.teachers || []);
      document.querySelectorAll('input[name=plsMode]').forEach(r => { r.checked = r.value === (s.mode || 'rec'); });
      document.getElementById('plsDow').value = String(s.dow || 1);
      document.getElementById('plsFrom').value = s.from || ''; document.getElementById('plsTo').value = s.to || '';
      document.getElementById('plsDate').value = s.date || '';
      document.getElementById('plsStart').value = s.start || '09:00'; document.getElementById('plsEnd').value = s.end || '12:20';
      document.getElementById('plsRoom').innerHTML = '<option value="">— aucun local —</option>' + sortedLocaux().map(r => `<option value="${r.id}"${r.id === s.roomId ? ' selected' : ''}>${escapeHtml(roomLong(r))}</option>`).join('');
      document.getElementById('plsNote').value = s.note || '';
      plSyncPeriods();
      plEdit.exc = (s.exc || []).slice();
      plRenderExc();
    }
    function plSyncPeriods() {
      const sel = document.getElementById('plsNP'); if (!sel) return;
      if (!sel.options.length) sel.innerHTML = '<option value="">—</option>' + Array.from({length: 12}, (_, i) => `<option value="${i + 1}">${i + 1} période${i ? 's' : ''} (${(i + 1) * PERIOD_MINUTES} min)</option>`).join('');
      const a = timeToMin(document.getElementById('plsStart').value), b = timeToMin(document.getElementById('plsEnd').value);
      const n = a !== null && b !== null && b > a ? Math.floor((b - a) / PERIOD_MINUTES) : 0;
      sel.value = n >= 1 && n <= 12 ? String(n) : '';
    }
    function plPeriodsPicked() {
      const n = parseInt(document.getElementById('plsNP').value, 10), a = timeToMin(document.getElementById('plsStart').value);
      if (!n || a === null) return;
      document.getElementById('plsEnd').value = plFmtT(Math.min(a + n * PERIOD_MINUTES, 23 * 60 + 55));
      plSlotChanged();
    }
    function plRenderTeacherChecks(sel) {
      const set = new Set((sel || []).map(plEm));
      document.getElementById('plsTeachers').innerHTML = teachersList.filter(t => t.actif !== false || set.has(plEm(t.email))).map(t =>
        `<label class="inline-flex items-center gap-1"><input type="checkbox" value="${escapeHtml(plEm(t.email))}" ${set.has(plEm(t.email)) ? 'checked' : ''} onchange="plSlotChanged()"> ${escapeHtml(teacherLabel(t))}</label>`).join('') || '<span class="text-slate-500">Aucun enseignant (créez-les via « Gérer les enseignants »).</span>';
    }
    function plNewSlot(courseId, iso, mins, endMins) {
      if (YEAR_RO) { roBlock(); return; }
      const cs = plViewCourses();
      const cid = courseId || (plViewMode === 'teacher' ? plUeSel : '') || plFocusCourse() || (cs[0] && cs[0].id) || '';
      if (!cid) { alert("Aucune UE à planifier dans cette sélection."); return; }
      plEdit = {id: null, dateIso: null, exc: [], skip: null};
      document.getElementById('plsModeRow').classList.remove('hidden');
      const m0 = mins != null ? mins : 9 * 60, per = endMins != null ? endMins - m0 : 4 * PERIOD_MINUTES;
      const last = plan.slots.filter(s => s.courseId === cid && s.mode !== 'one').sort((a, b) => String(b.to).localeCompare(String(a.to)))[0];
      const defT = (plViewMode === 'teacher' && plTeacherSel) ? [plEm(plTeacherSel)] : plDefaultTeachers(cid);
      const s = {courseId: cid, teachers: defT, mode: 'rec', dow: iso ? plDowOf(iso) || 1 : 1, from: iso || isoOf(plWeek), to: last ? last.to : '', start: plFmtT(m0), end: plFmtT(Math.min(m0 + per, 23 * 60 + 55)), roomId: '', exc: []};
      document.getElementById('plsTitle').textContent = 'Planifier un cours';
      document.getElementById('plsDelBtn').classList.add('hidden'); document.getElementById('plsSkipBtn').classList.add('hidden');
      plFillForm(s); plShowSlot();
    }
    function plChoice(title, msg, buttons) {
      document.getElementById('plcTitle').textContent = title;
      document.getElementById('plcMsg').textContent = msg || '';
      const box = document.getElementById('plcBtns'); box.innerHTML = '';
      plChoiceFns = [];
      buttons.forEach((b, i) => {
        plChoiceFns.push(b.fn);
        const el = document.createElement('button');
        el.className = 'px-3 py-2 rounded font-semibold text-left ' + (b.cls || 'bg-slate-100 hover:bg-slate-200 text-slate-800');
        el.textContent = b.label;
        el.onclick = () => { document.getElementById('planChoiceModal').classList.add('hidden'); if (b.fn) b.fn(); };
        box.appendChild(el);
      });
      const c = document.createElement('button'); c.className = 'px-3 py-1.5 text-slate-500 hover:bg-slate-100 rounded'; c.textContent = 'Annuler';
      c.onclick = () => { document.getElementById('planChoiceModal').classList.add('hidden'); plRender(); };
      box.appendChild(c);
      document.getElementById('planChoiceModal').classList.remove('hidden');
    }
    let plChoiceFns = [];
    // clic sur un cours : comme Outlook, « cette occurrence » ou « toute la série »
    function plOpenSlot(id, dateIso) {
      const s = plan.slots.find(x => x.id === id); if (!s) return;
      if (s.mode !== 'one' && dateIso && !YEAR_RO) {
        plChoice('Cours récurrent', `${plCourse(s.courseId) ? plCourse(s.courseId).codeUE : ''} · ${frOfIso(dateIso)} : que voulez-vous modifier ?`, [
          {label: '📅 Cette occurrence seulement (' + frOfIso(dateIso) + ')', fn: () => plOpenOccurrence(id, dateIso)},
          {label: '🔁 Toute la série', fn: () => plOpenSeries(id)}]);
        return;
      }
      plOpenSeries(id);
    }
    function plOpenSeries(id) {
      const s = plan.slots.find(x => x.id === id); if (!s) return;
      plEdit = {id, dateIso: null, exc: (s.exc || []).slice(), skip: null};
      document.getElementById('plsTitle').textContent = s.mode === 'one' ? 'Modifier ce cours' : 'Modifier toute la série';
      const del = document.getElementById('plsDelBtn'); del.classList.toggle('hidden', !!YEAR_RO); del.textContent = s.mode === 'one' ? '🗑 Supprimer' : '🗑 Supprimer la série';
      document.getElementById('plsSkipBtn').classList.add('hidden');
      document.getElementById('plsModeRow').classList.remove('hidden');
      plFillForm(s); plShowSlot();
    }
    // une seule occurrence d'une série : devient un cours à date unique (la date est retirée de la série à l'enregistrement)
    function plOpenOccurrence(id, iso) {
      const s = plan.slots.find(x => x.id === id); if (!s) return;
      plEdit = {id: null, dateIso: iso, exc: [], skip: {id, date: iso}};
      document.getElementById('plsTitle').textContent = 'Modifier cette occurrence · ' + frOfIso(iso);
      const del = document.getElementById('plsDelBtn'); del.classList.toggle('hidden', !!YEAR_RO); del.textContent = '🗑 Supprimer cette occurrence';
      document.getElementById('plsSkipBtn').classList.add('hidden');
      document.getElementById('plsModeRow').classList.add('hidden');
      plFillForm(Object.assign({}, s, {mode: 'one', date: iso, exc: []})); plShowSlot();
    }
    function plShowSlot() { document.getElementById('planSlotModal').classList.remove('hidden'); plSlotChanged(); }
    function plCloseSlot() { document.getElementById('planSlotModal').classList.add('hidden'); plEdit = null; }
    function plReadSlot() {
      const g = id => document.getElementById(id);
      const mode = (document.querySelector('input[name=plsMode]:checked') || {}).value || 'rec';
      return {id: plEdit && plEdit.id || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
        courseId: g('plsCourse').value, teachers: Array.from(g('plsTeachers').querySelectorAll('input:checked')).map(i => i.value),
        mode, dow: parseInt(g('plsDow').value, 10) || 1, from: g('plsFrom').value, to: g('plsTo').value, date: g('plsDate').value,
        start: g('plsStart').value, end: g('plsEnd').value, roomId: g('plsRoom').value, note: (g('plsNote').value || '').trim(), exc: (plEdit && plEdit.exc || []).slice()};
    }
    function plSlotChanged(courseChanged) {
      if (!plEdit) return;
      const g = id => document.getElementById(id);
      if (courseChanged) plRenderTeacherChecks(plDefaultTeachers(g('plsCourse').value));
      plSyncPeriods();
      const s = plReadSlot();
      const one = s.mode === 'one';
      g('plsRecBox').classList.toggle('hidden', one); g('plsOneBox').classList.toggle('hidden', !one); g('plsExcBox').classList.toggle('hidden', one);
      const c = plCourse(s.courseId), occ = plOcc(s), per = plPer(s);
      const others = plOthers().filter(x => x.id !== s.id);
      const planned = plPlannedOf(s.courseId, others) + occ.length * per, target = c ? plTarget(c) : 0;
      let stSkip = ''; if (!one && c && (plan.stages || []).length) { const all = plOcc(s, true).filter(i => !occ.includes(i)); if (all.length) { const labs = Array.from(new Set(all.map(i => (plStageHitCourse(c, i) || {}).label).filter(Boolean))); stSkip = `<br><span class="text-violet-800 font-semibold">⛔ ${all.length} date(s) ignorée(s) : période de stage « ${escapeHtml(labs.join(' / '))} ».</span>`; } }
      g('plsInfo').innerHTML = `<b>${occ.length}</b> séance(s) × <b>${per}</b> période(s) = <b>${occ.length * per}</b> p pour cette planification.${stSkip}<br>
        UE : ${plPeriodTag(planned, target)} (total planifié / périodes de l'UE)`
        + (one ? '' : `<br>ou <input id="plsN" type="number" min="1" max="60" value="${plNVal}" oninput="plNVal=this.value" class="w-14 border border-slate-300 rounded px-1 py-0.5"> séance(s) <button type="button" onclick="plFillN()" class="px-2 py-0.5 bg-sky-100 hover:bg-sky-200 text-sky-800 rounded font-semibold">Placer ce nombre de séances</button>`)
        + (one || !c || !target ? '' : ` <button type="button" onclick="plFillTo()" class="ml-2 px-2 py-0.5 bg-sky-100 hover:bg-sky-200 text-sky-800 rounded font-semibold">🎯 Calculer la date de fin pour atteindre ${target} p</button>`);
      const errs = plCheck(s, plOthers());
      const eb = g('plsErr'); eb.classList.toggle('hidden', !errs.length);
      eb.innerHTML = errs.length ? '<b>Enregistrement impossible :</b><ul class="list-disc pl-5 mt-1">' + errs.map(e => `<li>${escapeHtml(e)}</li>`).join('') + '</ul>' : '';
    }
    function plRenderExc() {
      const el = document.getElementById('plsExcList');
      el.innerHTML = (plEdit.exc || []).slice().sort().map(d => `<span class="inline-flex items-center gap-1 bg-amber-100 text-amber-900 rounded px-1.5 py-0.5">${frOfIso(d)} <button type="button" onclick="plDelExc('${d}')" class="font-bold hover:text-red-700">✕</button></span>`).join('');
    }
    function plAddExc() { const v = document.getElementById('plsExcIn').value; if (v && !plEdit.exc.includes(v)) { plEdit.exc.push(v); plRenderExc(); plSlotChanged(); } document.getElementById('plsExcIn').value = ''; }
    function plDelExc(d) { plEdit.exc = plEdit.exc.filter(x => x !== d); plRenderExc(); plSlotChanged(); }
    // date de fin = première date où le total des périodes de l'UE atteint la cible
    let plNVal = 4;
    function plFillN() {
      const s = plReadSlot(); const n = parseInt(plNVal, 10);
      if (!s.from || !n || n < 1) return;
      const far = Object.assign({}, s, {to: isoOf(new Date(dateFromIso(s.from).getFullYear() + 2, 11, 31))});
      const occ = plOcc(far);
      if (occ.length) { document.getElementById('plsTo').value = occ[Math.min(n, occ.length) - 1]; plSlotChanged(); }
    }
    function plFillTo() {
      const s = plReadSlot(), c = plCourse(s.courseId); if (!c || s.mode === 'one' || !s.from) return;
      const per = plPer(s), need = plTarget(c) - plPlannedOf(s.courseId, plOthers().filter(x => x.id !== s.id));
      if (!per || need <= 0) { document.getElementById('plsErr').classList.remove('hidden'); document.getElementById('plsErr').textContent = need <= 0 ? "Les périodes de l'UE sont déjà toutes planifiées par ailleurs." : "Heures invalides."; return; }
      let acc = 0, last = null;
      const far = Object.assign({}, s, {to: isoOf(new Date(dateFromIso(s.from).getFullYear() + 2, 11, 31))});
      for (const iso of plOcc(far)) { acc += per; last = iso; if (acc >= need) break; }
      if (last) { document.getElementById('plsTo').value = last; plSlotChanged(); }
    }
    function plSaveSlot() {
      if (YEAR_RO) { roBlock(); return; }
      const s = plReadSlot(), errs = plCheck(s, plOthers());
      if (errs.length) { plSlotChanged(); return; }
      if (plEdit && plEdit.skip) { const ser = plan.slots.find(x => x.id === plEdit.skip.id); if (ser) ser.exc = (ser.exc || []).concat(plEdit.skip.date); }
      const i = plan.slots.findIndex(x => x.id === s.id);
      if (i >= 0) plan.slots[i] = s; else plan.slots.push(s);
      plPersist(); plCloseSlot(); plRender();
    }
    function plDeleteSlot() {
      if (YEAR_RO || !plEdit) return;
      if (plEdit.skip) {   // supprimer une seule occurrence de la série
        if (!confirm("Supprimer cette occurrence (" + frOfIso(plEdit.skip.date) + ") ?")) return;
        const ser = plan.slots.find(x => x.id === plEdit.skip.id);
        if (ser) ser.exc = (ser.exc || []).concat(plEdit.skip.date);
        plPersist(); plCloseSlot(); plRender(); return;
      }
      if (!plEdit.id) return;
      if (!confirm("Supprimer cette planification (toutes ses séances) ?")) return;
      plan.slots = plan.slots.filter(x => x.id !== plEdit.id);
      plPersist(); plCloseSlot(); plRender();
    }
    function plSkipThisDate() {
      if (YEAR_RO || !plEdit || !plEdit.id || !plEdit.dateIso) return;
      const s = plan.slots.find(x => x.id === plEdit.id); if (!s) return;
      s.exc = (s.exc || []).concat(plEdit.dateIso);
      plPersist(); plCloseSlot(); plRender();
    }


    // ----- génération des séances dans les UE à partir du planning (ajoute seulement ; ne supprime ni ne modifie rien) -----
    function plWanted(c) {
      const seen = new Set(), out = [];
      const byKey = {};
      plan.slots.filter(s => s.courseId === c.id).forEach(s => plOcc(s).forEach(iso => {
        if (plStageHitCourse(c, iso)) return;   // blocage dur : aucune séance créée pendant un stage du bloc
        const k = iso + '|' + s.start + '|' + s.end;
        if (seen.has(k)) { (s.teachers || []).forEach(t => { if (!byKey[k].teachers.includes(plEm(t))) byKey[k].teachers.push(plEm(t)); }); if (s.note && !byKey[k].note.split(' / ').includes(s.note)) byKey[k].note = byKey[k].note ? byKey[k].note + ' / ' + s.note : s.note; return; }
        seen.add(k);
        byKey[k] = {iso, start: s.start, end: s.end, roomId: s.roomId || '', teachers: (s.teachers || []).map(plEm), note: s.note || ''};   // enseignant(s) de la séance : sert à imputer les pointages manquants
        out.push(byKey[k]);
      }));
      return out.sort((a, b) => (a.iso + a.start).localeCompare(b.iso + b.start));
    }
    function plSessKey(p, s) { const d = parseDateInPayload(p, s.date); return d ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}|${s.start}|${s.end}` : null; }
    function plSortPayloadSessions(p) {
      p.sessions.sort((a, b) => { const x = plSessKey(p, a), y = plSessKey(p, b); return (x || '~').localeCompare(y || '~'); });
    }
    // Synchronise les séances d'une UE avec le planning. dry = true : ne modifie rien, renvoie seulement ce qui serait fait.
    // Les séances créées par le planning portent plan:true ; seules celles-là peuvent être mises à jour / retirées (et jamais si un pointage y est encodé).
    function plSyncSessions(p, want, c, dry, noDel) {
      const out = {add: [], upd: [], del: [], keep: []};
      const wk = {}; want.forEach(w => { wk[`${w.iso}|${w.start}|${w.end}`] = w; });
      const sameT = (a, b) => (a || []).map(plEm).sort().join() === (b || []).map(plEm).sort().join();
      const roomOf = x => { const o = (c.localSessions || {})[x.id]; return o ? o.id : (c.localId || ''); };
      const att = p.attendanceData || {};
      p.sessions = p.sessions || [];
      const have = new Set();
      p.sessions.slice().forEach(x => {
        const k = plSessKey(p, x), w = k && wk[k];
        if (k) have.add(k);
        if (w) {
          let ch = false;
          if (x.plan) {
            if (w.teachers.length && !sameT(x.teachers, w.teachers)) { ch = true; if (!dry) x.teachers = w.teachers.slice(); }
            if ((x.note || '') !== (w.note || '')) { ch = true; if (!dry) { if (w.note) x.note = w.note; else delete x.note; } }
            if (w.roomId && roomOf(x) !== w.roomId) ch = true;
          } else {
            if (!(x.teachers && x.teachers.length) && w.teachers.length) { ch = true; if (!dry) x.teachers = w.teachers.slice(); }
            if (!x.note && w.note) { ch = true; if (!dry) x.note = w.note; }
          }
          if (ch) out.upd.push({s: x, roomId: w.roomId});
        } else if (x.plan) {
          const used = Object.keys(att).some(a => a.endsWith('_' + x.id) && att[a] && att[a].status && att[a].status !== '?');
          (used ? out.keep : out.del).push(x);
        }
      });
      const ts = Date.now();
      want.filter(w => !have.has(`${w.iso}|${w.start}|${w.end}`)).forEach((w, i) => {
        const x = {id: `sess_${ts}_p${i}`, date: normalizeSessionDate(frOfIso(w.iso)), start: w.start, end: w.end, plan: true};
        if (w.teachers && w.teachers.length) x.teachers = w.teachers.slice();
        if (w.note) x.note = w.note;
        out.add.push({s: x, roomId: w.roomId});
        if (!dry) p.sessions.push(x);
      });
      if (!dry && !noDel) {
        out.del.forEach(x => {
          const i = p.sessions.indexOf(x); if (i >= 0) p.sessions.splice(i, 1);
          Object.keys(att).forEach(a => { if (a.endsWith('_' + x.id)) delete att[a]; });
        });
      }
      if (!dry) plSortPayloadSessions(p);
      return out;
    }
    async function plGenerate() {
      if (YEAR_RO) { roBlock(); return; }
      const cs = plViewCourses().filter(c => plan.slots.some(s => s.courseId === c.id));
      if (!cs.length) { alert("Aucune UE planifiée dans la sélection affichée (bachelier / bloc / enseignant)."); return; }
      plSay('Analyse des séances existantes…');
      const items = []; let total = 0, tagTotal = 0, delTotal = 0;
      try {
        for (const c of cs) {
          const want = plWanted(c);
          const p = await payloadOfCourse(c.id);
          const r = plSyncSessions(p || {sessions: []}, want, c, true);
          items.push({c, want, add: r.add, upd: r.upd, del: r.del, keep: r.keep, tag: r.upd.length, dup: want.length - r.add.length}); total += r.add.length; tagTotal += r.upd.length; delTotal += r.del.length;
        }
      } catch (e) { plSay(''); alert("Analyse impossible : " + ((e && e.message) || e)); return; }
      plSay('');
      const lines = items.map(i => `• ${i.c.codeUE} ${i.c.titre || i.c.intituleUE || ''} : ${i.add.length} séance(s) à créer` + (i.dup ? ` (${i.dup} déjà présente(s))` : '') + (i.upd.length ? ` · ${i.upd.length} à mettre à jour (enseignant, remarque, local)` : '') + (i.del.length ? ` · ${i.del.length} séance(s) du planning supprimée(s) ou déplacée(s) et SANS pointage : à retirer` : '') + (i.keep.length ? ` · ⚠ ${i.keep.length} séance(s) qui n'est plus au planning mais contient des pointages : conservée(s), à vérifier` : ''));
      const warn = YEAR === (YEAR_CFG && YEAR_CFG.active) ? `\n\n⚠ ${YEAR} est l'année EN COURS : les séances seront ajoutées aux registres que les enseignants utilisent. Aucun pointage n'est jamais supprimé, mais vérifiez bien.` : `\n\nAnnée ${YEAR}.`;
      if (!total && !tagTotal && !delTotal) { alert("Rien à faire : toutes les séances du planning sont déjà à jour dans les UE.\n\n" + lines.join('\n')); return; }
      plChoice(`Synchroniser le planning · ${YEAR}`, lines.join('\n') + warn + "\n\nLes séances sont créées ou mises à jour d'après le planning (enseignant, remarque, local). Seules les séances créées par le planning peuvent être modifiées ou retirées, et jamais si un pointage y est encodé. Les étudiants et les points ne sont pas touchés.", [
        {label: `✅ Appliquer (${total} à créer, ${tagTotal} à mettre à jour${delTotal ? `, ${delTotal} à retirer` : ''})`, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white', fn: () => plGenRun(items)}].concat(delTotal ? [
        {label: `Appliquer sans retirer les ${delTotal} séance(s) obsolète(s)`, cls: 'bg-slate-200 hover:bg-slate-300 text-slate-800', fn: () => plGenRun(items, true)}] : []));
    }
    async function plGenRun(items, noDel) {
      if (YEAR === (YEAR_CFG && YEAR_CFG.active) && !confirm(`Dernière vérification : synchroniser ces séances dans l'année EN COURS ${YEAR} ?`)) return;
      let made = 0, madeUpd = 0, madeDel = 0; const errors = [];
      for (const it of items) {
        if (!it.add.length && !it.tag && !(it.del.length && !noDel)) continue;
        const c = it.c; plSay('Création : ' + c.codeUE + '…');
        try {
          let added = [], updated = [], removed = [];
          const addTo = p => {
            const r = plSyncSessions(p, it.want, c, false, noDel);
            added = r.add; updated = r.upd; removed = noDel ? [] : r.del;
          };
          if (c.id === currentCourseId) {
            const p = {sessions, adminMetadata, attendanceData};
            addTo(p); sortSessions(); saveToStorage(); renderTable();
          } else {
            const base = () => registreForNewYear({courseTitle: c.titre || c.intituleUE || '', adminMetadata: {codeUE: c.codeUE, intituleUE: c.intituleUE || c.titre || '', section: c.section, teacher: c.enseignant, periods: c.periodes}}, YEAR);
            const pack = p => { p.savedAt = new Date().toISOString(); return {data: JSON.stringify(p), savedAt: p.savedAt, codeUE: (p.adminMetadata && p.adminMetadata.codeUE) || '', courseTitle: p.courseTitle || ''}; };
            let final = null;
            if (db) {
              const ref = yearCollection(REMOTE_COLLECTION).doc(c.id);
              const work = snap => { let p = base(); if (snap.exists) { const x = snap.data(); p = typeof x.data === 'string' ? JSON.parse(x.data) : x.data; } p.sessions = p.sessions || []; addTo(p); final = p; return pack(p); };
              if (typeof db.runTransaction === 'function') await db.runTransaction(async tx => { tx.set(ref, work(await tx.get(ref))); });
              else ref.set(work(await ref.get()));
            } else { final = (await payloadOfCourse(c.id)) || base(); final.sessions = final.sessions || []; addTo(final); }
            try { storeOnlineCopy(c.id, final); } catch (e) { /* ignoré */ }
          }
          // locaux : local par défaut de l'UE (s'il n'y en a pas) + exceptions par séance
          const rooms = added.concat(updated).filter(a => a.roomId && locaux.some(r => r.id === a.roomId));
          if (rooms.length || removed.length) {
            const freq = {}; rooms.forEach(a => { freq[a.roomId] = (freq[a.roomId] || 0) + 1; });
            const main = c.localId || Object.keys(freq).sort((x, y) => freq[y] - freq[x])[0] || '';
            const mr = locaux.find(r => r.id === main);
            const ls = Object.assign({}, c.localSessions || {});
            removed.forEach(x => { delete ls[x.id]; });
            rooms.forEach(a => { if (a.roomId !== main) { const r = locaux.find(x => x.id === a.roomId); ls[a.s.id] = {id: r.id, label: roomShort(r), num: r.numero}; } else delete ls[a.s.id]; });
            upsertCourse(Object.assign({}, c, {localId: main, localLabel: mr ? roomShort(mr) : (c.localLabel || ''), localSessions: ls}));
          }
          made += added.length; madeUpd += updated.length; madeDel += removed.length;
        } catch (e) { errors.push(`${c.codeUE} : ${(e && e.code === 'permission-denied') ? 'refusé par Firestore' : ((e && e.message) || e)}`); }
      }
      plSay(errors.length ? 'Terminé avec erreurs' : '✔ Séances synchronisées');
      plRender();
      alert(`${made} séance(s) créée(s), ${madeUpd} mise(s) à jour, ${madeDel} retirée(s) dans les UE.` + (errors.length ? `\n\nErreurs :\n• ${errors.join('\n• ')}` : '') + `\n\nElles apparaissent dans « Séances » de chaque UE (pointage), avec le local du planning.`);
    }

    // ----- disponibilités des enseignants (événements façon Outlook + aperçu semaine par semaine) -----
    let plDEdit = null;
    function plYearBounds() { const y1 = parseInt(String(YEAR).slice(0, 4), 10) || new Date().getFullYear(); return {from: `${y1}-09-01`, to: `${y1 + 1}-08-31`}; }
    function plRenderDispoList() {
      const q = locSearchNorm((document.getElementById('plDSearch') || {}).value || '');
      const list = teachersList.filter(t => t.actif !== false && (!q || locSearchNorm(teacherLabel(t) + ' ' + t.email).includes(q)));
      document.getElementById('plDList').innerHTML = list.map(t => {
        const cfg = plConfigured(t.email);
        return `<button onclick="plPickDispo(decodeURIComponent('${encodeURIComponent(t.email)}'))" class="block w-full text-left px-2 py-1.5 border-b border-slate-100 hover:bg-sky-50 ${plEm(t.email) === plEm(plDispoSel) ? 'bg-sky-100 font-bold' : ''}">${escapeHtml(teacherLabel(t))} <span class="${cfg ? 'text-red-700' : 'text-slate-400'}">${cfg ? '⛔ indisponibilités' : ''}</span></button>`;
      }).join('') || '<p class="p-2 text-slate-500">Aucun enseignant.</p>';
    }
    function plPickDispo(email) { plDispoSel = email; plRenderDispo(); }
    function plEvText(ev) {
      const days = (ev.dows || []).map(d => PL_DAYS[d - 1].slice(0, 3)).join(', ');
      const halves = (ev.halves || []).length === 2 ? 'matin + après-midi' : (ev.halves || [])[0] === 'm' ? 'matin' : 'après-midi';
      const same = ev.from === ev.to ? frOfIso(ev.from) : `du ${frOfIso(ev.from)} au ${frOfIso(ev.to)}`;
      return `${same} · ${days} · ${halves}`;
    }
    function plRenderDispo() {
      plRenderDispoList();
      const box = document.getElementById('plDBody');
      const t = teachersList.find(x => plEm(x.email) === plEm(plDispoSel));
      if (!t) { box.innerHTML = '<p class="text-slate-500 p-4">Choisissez un enseignant dans la liste, puis ajoutez ses indisponibilités comme des événements (période, jours, matin / après-midi). Sans indisponibilité, l\'enseignant est considéré comme toujours disponible.</p>'; return; }
      const e = plEm(t.email), evs = (plan.avail[e] || []).filter(x => x.type === 'no').sort((a, b) => String(a.from).localeCompare(String(b.from))), old = plan.dispos[e], ro = !!YEAR_RO;
      const cfg = plConfigured(t.email);
      const rows = evs.map(ev => `<div class="flex items-center gap-2 border border-slate-200 rounded px-2 py-1.5 mb-1 bg-red-50">
          <span class="font-bold text-red-700">⛔ Indisponible</span>
          <span class="flex-1">${escapeHtml(plEvText(ev))}${ev.note ? ` <span class="text-slate-500">· ${escapeHtml(ev.note)}</span>` : ''}</span>
          <button ${ro ? 'disabled' : ''} onclick="plOpenDEvent('${ev.id}')" class="px-2 py-0.5 text-sky-700 hover:bg-sky-100 rounded font-semibold">✏ Modifier</button>
          <button ${ro ? 'disabled' : ''} onclick="plDelDEvent('${ev.id}')" class="px-2 py-0.5 text-red-700 hover:bg-red-100 rounded font-semibold">🗑</button></div>`).join('');
      const bad = cfg ? plan.slots.filter(s => (s.teachers || []).some(x => plEm(x) === e) && plCheck(s, plan.slots).some(m => m.includes("n'est pas disponible"))).length : 0;
      box.innerHTML = `<h3 class="font-bold text-sm text-[#0a3a60] mb-1">${escapeHtml(teacherLabel(t))}</h3>
        <p class="mb-2 ${cfg ? 'text-emerald-700' : 'text-amber-700'}">${cfg ? "Les plages indisponibles sont bloquées dans le planning ; partout ailleurs l'enseignant reste disponible." : "Aucune indisponibilité : l'enseignant est disponible partout."}</p>
        <div class="flex flex-wrap gap-2 mb-2">
          <button ${ro ? 'disabled' : ''} onclick="plOpenDEvent('', 'no')" class="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded font-bold shadow">⛔ Ajouter une période d'indisponibilité</button>
          ${evs.length ? `<button ${ro ? 'disabled' : ''} onclick="plDispoWipe()" class="px-3 py-1.5 text-red-700 hover:bg-red-50 rounded font-semibold border border-red-200">🗑 Tout effacer (${evs.length})</button>` : ''}</div>
        ${old ? `<div class="flex items-center gap-2 border border-slate-200 rounded px-2 py-1.5 mb-1 bg-slate-50"><span class="flex-1">Ancien réglage hebdomadaire (toute l'année) : ${[1, 2, 3, 4, 5].map(d => PL_DAYS[d - 1].slice(0, 3) + ' ' + (old[d + 'm'] ? 'M' : '') + (old[d + 'a'] ? 'A' : '') ).join(' · ')}</span><button ${ro ? 'disabled' : ''} onclick="plDispoClear()" class="px-2 py-0.5 text-red-700 hover:bg-red-100 rounded font-semibold">🗑</button></div>` : ''}
        ${bad ? `<p class="mt-2 text-red-700 font-semibold">⚠ ${bad} planification(s) existante(s) ne respectent plus ces disponibilités (en rouge dans le planning).</p>` : ''}
        <h4 class="font-bold text-slate-700 mt-4 mb-1">Aperçu de l'année, semaine par semaine <span class="font-normal text-slate-500">(cliquez sur les cases pour basculer disponible / indisponible, ou glissez la souris pour en peindre plusieurs ; la date à gauche ouvre la fenêtre de la semaine)</span></h4>
        ${plRenderDispoYear(t)}`;
    }
    function plRenderDispoYear(t) {
      const yb = plYearBounds(), cfg = plConfigured(t.email);
      let cur = mondayOf(dateFromIso(yb.from)), end = dateFromIso(yb.to), rows = '';
      const WD = ['L', 'M', 'M', 'J', 'V', 'S'];
      for (let n = 0; cur <= end && n < 60; n++) {
        const mon = isoOf(cur), cells = [];
        let allClosed = true;
        for (let i = 0; i < 6; i++) {
          const d = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + i), iso = isoOf(d), closed = !!closedLabelOf(d);
          if (!closed) allClosed = false;
          ['m', 'a'].forEach(half => {
            const ok = plAvailable(t.email, iso, half);
            cells.push(`<td ${closed ? '' : `data-c="${iso}${half}" onmousedown="plCellDown(event,'${iso}','${half}')" onmouseenter="plCellOver(event,'${iso}','${half}')"`} class="border border-white w-5 h-5 ${closed ? 'bg-slate-200' : (ok ? 'bg-emerald-100 hover:bg-emerald-300 cursor-pointer' : 'bg-red-400 hover:bg-red-300 cursor-pointer')}" title="${escapeHtml(PL_DAYS[i] + ' ' + frOfIso(iso) + ' ' + (half === 'm' ? 'matin' : 'après-midi') + (closed ? ' · congé' : ok ? '' : ' · indisponible'))}"></td>`);
          });
        }
        const fri = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 5);   // jusqu'au samedi
        rows += `<tr><td title="Ouvrir la fenêtre pour cette semaine" onclick="plOpenDEvent('', 'no', '${mon}', '${isoOf(fri)}')" class="pr-2 text-[10px] text-sky-700 underline cursor-pointer whitespace-nowrap">${fmtDM(cur)} → ${fmtDM(fri)}</td>${cells.join('')}</tr>`;
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7);
      }
      return `<div class="max-h-[40vh] overflow-auto border border-slate-200 rounded p-2 inline-block"><table class="border-collapse"><thead><tr><th></th>${WD.map(d => `<th colspan="2" class="text-[10px] text-slate-600">${d}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
        <p class="mt-1 text-[11px] text-slate-500">Chaque jour : colonne gauche = matin, droite = après-midi (clic sur une case = basculer). Vert clair : disponible · Rouge : indisponible · Gris : congé du calendrier académique.</p>`;
    }
    // clic / glissé directement sur les cases de l'aperçu
    let plPaint = null;
    function plCellState(iso, half) { return plAvailable(plDispoSel, iso, half); }
    function plCellDown(ev, iso, half) {
      if (ev.button !== 0) return;
      if (YEAR_RO) { roBlock(); return; }
      ev.preventDefault();
      const e = plEm(plDispoSel), old = plan.dispos[e], dow = plDowOf(iso);
      if (old && !old[dow + half] && !(plan.avail[e] || []).some(x => x.type === 'no')) { alert("Cet enseignant a un ancien réglage hebdomadaire : supprimez-le (🗑) pour modifier ses plages ici."); return; }
      plPaint = {mode: plCellState(iso, half) ? 'add' : 'remove', cells: new Map()};
      plCellOver(ev, iso, half);
    }
    function plCellOver(ev, iso, half) {
      if (!plPaint || !(ev.buttons & 1)) return;
      const k = iso + half; if (plPaint.cells.has(k)) return;
      plPaint.cells.set(k, [iso, half]);
      ev.currentTarget.className = ev.currentTarget.className.replace(/bg-(red|emerald)-\d+/g, '').replace(/hover:bg-\S+/g, '') + (plPaint.mode === 'add' ? ' bg-red-400 outline outline-1 outline-red-700' : ' bg-emerald-100 outline outline-1 outline-emerald-700');
    }
    document.addEventListener('mouseup', () => { if (plPaint) { const p = plPaint; plPaint = null; plPaintApply(p); } });
    function plIsoAdd(iso, n) { const d = dateFromIso(iso); return isoOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); }
    // retire une demi-journée des événements « indisponible » qui la couvrent (scinde l'événement si besoin)
    function plFreeCell(e, iso, half) {
      const dow = plDowOf(iso), out = [];
      (plan.avail[e] || []).forEach(ev => {
        const cover = ev.type === 'no' && iso >= ev.from && iso <= ev.to && (ev.dows || []).includes(dow) && (ev.halves || []).includes(half);
        if (!cover) { out.push(ev); return; }
        const nid = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        if (ev.from < iso) out.push({...ev, id: ev.id, to: plIsoAdd(iso, -1)});
        const rest = (ev.halves || []).filter(x => x !== half);
        if (rest.length) out.push({...ev, id: nid(), from: iso, to: iso, dows: [dow], halves: rest});
        if (ev.to > iso) out.push({...ev, id: nid(), from: plIsoAdd(iso, 1)});
        const other = (ev.dows || []).filter(x => x !== dow);
        // les autres jours de la semaine de la même date restent bloqués (le jour est traité à part ci-dessus)
        // — les dates de la période hors du jour cliqué sont couvertes par les morceaux avant/après
      });
      plan.avail[e] = out;
    }
    function plPaintApply(p) {
      const e = plEm(plDispoSel); if (!e || !p.cells.size) return;
      const cells = Array.from(p.cells.values());
      if (p.mode === 'remove') cells.forEach(([iso, half]) => { if (!plAvailable(plDispoSel, iso, half)) plFreeCell(e, iso, half); });
      else {
        const groups = {};   // une indisponibilité par semaine et par plage (ex. lundi + mardi matin)
        cells.forEach(([iso, half]) => {
          if (!plAvailable(plDispoSel, iso, half)) return;
          const wk = isoOf(mondayOf(dateFromIso(iso))), k = wk + half; (groups[k] = groups[k] || {half, list: []}).list.push(iso);
        });
        Object.values(groups).forEach(g => {
          const isos = g.list.sort();
          (plan.avail[e] = plan.avail[e] || []).push({id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type: 'no', from: isos[0], to: isos[isos.length - 1], dows: isos.map(plDowOf).filter((x, i, a) => a.indexOf(x) === i), halves: [g.half], note: ''});
        });
      }
      if (!(plan.avail[e] || []).length) delete plan.avail[e];
      const box = document.querySelector('#plDBody .overflow-auto'), top = box ? box.scrollTop : 0;
      plPersist(); plRenderDispo();
      const nb = document.querySelector('#plDBody .overflow-auto'); if (nb) nb.scrollTop = top;
    }
    function plOpenDEvent(id, type, from, to) {
      if (YEAR_RO) { roBlock(); return; }
      if (!plDispoSel) return;
      const ev = id ? (plan.avail[plEm(plDispoSel)] || []).find(x => x.id === id) : null;
      const yb = plYearBounds();
      plDEdit = {id: id || null};
      const g = i => document.getElementById(i);
      const mon = mondayOf(new Date()), wk = isoOf(mon), wkEnd = isoOf(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 5));
      const e = ev || {type: 'no', from: from || (wk >= yb.from && wk <= yb.to ? wk : yb.from), to: to || (wk >= yb.from && wk <= yb.to ? wkEnd : yb.from), dows: [], halves: [], note: ''};
      g('pdsTitle').textContent = (id ? 'Modifier une indisponibilité' : 'Ajouter une indisponibilité') + ' · ' + plTeacherName(plDispoSel);
      g('pdsFrom').value = e.from; g('pdsTo').value = e.to; g('pdsNote').value = e.note || '';
      document.querySelectorAll('.pdsDay').forEach(c => { c.checked = (e.dows || []).includes(+c.value); });
      document.querySelectorAll('.pdsHalf').forEach(c => { c.checked = (e.halves || []).includes(c.value); });
      g('pdsErr').classList.add('hidden');
      g('pdsDelBtn').classList.toggle('hidden', !id);
      g('planDispoModal').classList.remove('hidden');
    }
    function plPdsPreset(kind) {
      const yb = plYearBounds(), g = i => document.getElementById(i);
      if (kind === 'year') { g('pdsFrom').value = yb.from; g('pdsTo').value = yb.to; }
      if (kind === 'week') { const f = dateFromIso(g('pdsFrom').value) || new Date(); const m = mondayOf(f); g('pdsFrom').value = isoOf(m); g('pdsTo').value = isoOf(new Date(m.getFullYear(), m.getMonth(), m.getDate() + 5)); }
    }
    function plClosePds() { document.getElementById('planDispoModal').classList.add('hidden'); plDEdit = null; }
    function plSavePds() {
      if (YEAR_RO) { roBlock(); return; }
      const g = i => document.getElementById(i);
      const ev = {id: (plDEdit && plDEdit.id) || ('d' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)),
        type: 'no', from: g('pdsFrom').value, to: g('pdsTo').value,
        dows: Array.from(document.querySelectorAll('.pdsDay:checked')).map(c => +c.value), halves: Array.from(document.querySelectorAll('.pdsHalf:checked')).map(c => c.value), note: g('pdsNote').value.trim()};
      const err = !ev.from || !ev.to || ev.to < ev.from ? "Choisissez une période valide (du … au …)." : !ev.dows.length ? "Cochez au moins un jour." : !ev.halves.length ? "Cochez matin et/ou après-midi." : '';
      if (err) { g('pdsErr').textContent = err; g('pdsErr').classList.remove('hidden'); return; }
      const e = plEm(plDispoSel); plan.avail[e] = plan.avail[e] || [];
      const i = plan.avail[e].findIndex(x => x.id === ev.id);
      if (i >= 0) plan.avail[e][i] = ev; else plan.avail[e].push(ev);
      plPersist(); plClosePds(); plRenderDispo();
    }
    function plDelDEvent(id) {
      if (YEAR_RO) { roBlock(); return; }
      if (!confirm("Supprimer cette indisponibilité ?")) return;
      const e = plEm(plDispoSel); plan.avail[e] = (plan.avail[e] || []).filter(x => x.id !== id);
      if (!plan.avail[e].length) delete plan.avail[e];
      plPersist(); plClosePds(); plRenderDispo();
    }
    function plDispoWipe() {
      if (YEAR_RO) { roBlock(); return; }
      if (!confirm("Effacer TOUTES les indisponibilités de cet enseignant ?")) return;
      delete plan.avail[plEm(plDispoSel)]; plPersist(); plRenderDispo();
    }
    function plDispoClear() {
      if (YEAR_RO) { roBlock(); return; }
      delete plan.dispos[plEm(plDispoSel)]; plPersist(); plRenderDispo();
    }

